import { randomUUID } from 'node:crypto';
import { and, eq, inArray, like } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { oauthRecords } from '@/db/schema/oauth';
import { rateLimits } from '@/db/schema/rate-limits';
import { makeId } from '@/lib/ids';
import { chargeRateLimit, type RateLimitPolicy, RateLimits } from '@/lib/rate-limit';
import { DrizzleOidcAdapter } from './adapter';
import { OAUTH_TTL } from './config';
import { allowCimdFetch } from './instance';

/**
 * The CIMD fetch gate against real Postgres: the origin's hourly budget, the
 * grants that move a client to its own ceiling, written the way the provider
 * writes them, and that ceiling.
 */

const db = getDb();
const ORIGIN = 'https://assistant.example';
/** A client an organizer has approved. */
const APPROVED = `${ORIGIN}/oauth/client.json`;
/** Another client on the same host that nobody has approved yet. */
const NEW_CLIENT = `${ORIGIN}/oauth/new-client.json`;
const grants = new DrizzleOidcAdapter('Grant', db);

const BUCKETS: RateLimitPolicy[] = [
  RateLimits.oauthCimdPerOrigin,
  RateLimits.oauthCimdConnectedPerOrigin,
];

async function wipe() {
  await db.delete(rateLimits).where(
    and(
      inArray(
        rateLimits.bucket,
        BUCKETS.map((b) => b.bucket),
      ),
      eq(rateLimits.subject, ORIGIN),
    ),
  );
  await db.delete(oauthRecords).where(like(oauthRecords.clientId, `${ORIGIN}/%`));
}

/** An organizer's grant for `clientId`, as the provider saves one on approval. */
async function grantFor(clientId: string): Promise<string> {
  const id = randomUUID();
  await grants.upsert(
    id,
    { kind: 'Grant', jti: id, accountId: makeId('org'), clientId },
    OAUTH_TTL.GRANT_MAX,
  );
  return id;
}

/** Fetch NEW_CLIENT until the origin's budget for this hour is spent. */
async function spendOriginBudget() {
  for (let i = 0; i < RateLimits.oauthCimdPerOrigin.max; i += 1) {
    expect(await allowCimdFetch(db, NEW_CLIENT)).toBe(true);
  }
  expect(await allowCimdFetch(db, NEW_CLIENT)).toBe(false);
}

/** What ORIGIN has been charged in `policy`'s bucket, all windows together. */
async function charged(policy: RateLimitPolicy = RateLimits.oauthCimdPerOrigin): Promise<number> {
  const rows = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.bucket, policy.bucket), eq(rateLimits.subject, ORIGIN)));
  return rows.reduce((sum, r) => sum + r.count, 0);
}

describe('allowCimdFetch (db)', () => {
  beforeEach(wipe);
  afterEach(wipe);

  it("doesn't refuse a client with a live grant when its origin's budget is spent", async () => {
    await grantFor(APPROVED);
    await spendOriginBudget();
    const spent = await charged();

    expect(await allowCimdFetch(db, APPROVED)).toBe(true);
    expect(await allowCimdFetch(db, APPROVED)).toBe(true);
    // Its fetches go to the connected ceiling, leaving the origin's budget to
    // clients not yet approved.
    expect(await charged()).toBe(spent);
    expect(await charged(RateLimits.oauthCimdConnectedPerOrigin)).toBe(2);
  });

  it("charges clients without a grant to the origin's budget, not the ceiling", async () => {
    await grantFor(APPROVED);
    // Other clients on the same host, past the origin's budget.
    for (let i = 0; i < RateLimits.oauthCimdPerOrigin.max * 2; i += 1) {
      await allowCimdFetch(db, `${ORIGIN}/oauth/other-${i}.json`);
    }
    expect(await charged(RateLimits.oauthCimdConnectedPerOrigin)).toBe(0);
    expect(await allowCimdFetch(db, APPROVED)).toBe(true);
  });

  it('refuses a client with a live grant once its ceiling is spent', async () => {
    await grantFor(APPROVED);
    const ceiling = RateLimits.oauthCimdConnectedPerOrigin;
    await chargeRateLimit(db, ceiling, ORIGIN, ceiling.max);
    expect(await allowCimdFetch(db, APPROVED)).toBe(false);
    // The ceiling is the connected clients' own: the origin's budget is untouched.
    expect(await charged()).toBe(0);
    expect(await allowCimdFetch(db, NEW_CLIENT)).toBe(true);
  });

  it('still refuses a client with no grant once its origin is over the limit', async () => {
    // A grant lifts the limit for that client id, not for its whole host.
    await grantFor(APPROVED);
    await spendOriginBudget();
    expect(await allowCimdFetch(db, NEW_CLIENT)).toBe(false);
    expect(await allowCimdFetch(db, `${ORIGIN}/oauth/client.json?v=2`)).toBe(false);
  });

  it('refuses a client id that is not a URL, without charging anything', async () => {
    expect(await allowCimdFetch(db, 'not a url')).toBe(false);
    expect(await charged()).toBe(0);
    expect(await charged(RateLimits.oauthCimdConnectedPerOrigin)).toBe(0);
  });

  it("doesn't count the client's other records as a grant", async () => {
    // A refresh token or an authorization code names its client too, but only
    // an organizer's grant says the client was approved. Written straight to
    // the table: the adapter won't store a token whose grant doesn't exist.
    const expiresAt = new Date(Date.now() + OAUTH_TTL.REFRESH_TOKEN * 1000);
    await db.insert(oauthRecords).values(
      (['RefreshToken', 'AuthorizationCode', 'Session'] as const).map((model) => {
        const id = randomUUID();
        return {
          model,
          id,
          payload: { kind: model, jti: id, clientId: APPROVED },
          clientId: APPROVED,
          grantId: randomUUID(),
          expiresAt,
        };
      }),
    );
    await spendOriginBudget();
    expect(await allowCimdFetch(db, APPROVED)).toBe(false);
  });

  it('does not count a grant that was revoked', async () => {
    // Disconnect destroys the grant row (`revokeConnectedApp`).
    await grants.destroy(await grantFor(APPROVED));
    await spendOriginBudget();
    expect(await allowCimdFetch(db, APPROVED)).toBe(false);
  });

  it('does not count a grant that has expired', async () => {
    const id = await grantFor(APPROVED);
    await db
      .update(oauthRecords)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(and(eq(oauthRecords.model, 'Grant'), eq(oauthRecords.id, id)));
    await spendOriginBudget();
    expect(await allowCimdFetch(db, APPROVED)).toBe(false);
  });
});
