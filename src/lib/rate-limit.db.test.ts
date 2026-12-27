import { afterEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { rateLimits } from '@/db/schema/rate-limits';
import { ServiceException } from './errors';
import { RateLimits, chargeRateLimit, consumeRateLimit, consumeRateLimits } from './rate-limit';

const TEST_BUCKETS = [
  RateLimits.magicLinkPerEmail.bucket,
  RateLimits.magicLinkPerIp.bucket,
  RateLimits.commitmentPerIp.bucket,
  RateLimits.commitmentPerNetwork.bucket,
];

async function clearBucket(bucket: string, subject: string) {
  const db = getDb();
  await db
    .delete(rateLimits)
    .where(and(eq(rateLimits.bucket, bucket), eq(rateLimits.subject, subject)));
}

describe('consumeRateLimit (db)', () => {
  afterEach(async () => {
    const db = getDb();
    for (const bucket of TEST_BUCKETS) {
      await db.delete(rateLimits).where(eq(rateLimits.bucket, bucket));
    }
  });

  it('allows up to magicLinkPerEmail.max calls and rejects the next one', async () => {
    const db = getDb();
    const subject = `rl-test-${Date.now()}@example.test`;
    await clearBucket(RateLimits.magicLinkPerEmail.bucket, subject);

    for (let i = 0; i < RateLimits.magicLinkPerEmail.max; i += 1) {
      await consumeRateLimit(db, RateLimits.magicLinkPerEmail, subject);
    }

    let caught: unknown;
    try {
      await consumeRateLimit(db, RateLimits.magicLinkPerEmail, subject);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ServiceException);
    expect((caught as ServiceException).serviceError.code).toBe('rate_limited');
    expect((caught as ServiceException).serviceError.details?.bucket).toBe(
      RateLimits.magicLinkPerEmail.bucket,
    );
  });

  it('keeps separate counts per subject', async () => {
    const db = getDb();
    const a = `a-${Date.now()}@example.test`;
    const b = `b-${Date.now()}@example.test`;

    for (let i = 0; i < RateLimits.magicLinkPerEmail.max; i += 1) {
      await consumeRateLimit(db, RateLimits.magicLinkPerEmail, a);
    }
    // Subject `b` is still under the limit and should not throw.
    await expect(consumeRateLimit(db, RateLimits.magicLinkPerEmail, b)).resolves.toBeUndefined();
  });

  it('treats null-IP commitment traffic as a shared "unknown" bucket', async () => {
    const db = getDb();

    for (let i = 0; i < RateLimits.commitmentPerIp.max; i += 1) {
      await consumeRateLimit(db, RateLimits.commitmentPerIp, 'unknown');
    }

    await expect(consumeRateLimit(db, RateLimits.commitmentPerIp, 'unknown')).rejects.toMatchObject(
      {
        serviceError: { code: 'rate_limited' },
      },
    );
  });
});

describe('consumeRateLimits (db)', () => {
  afterEach(async () => {
    const db = getDb();
    for (const bucket of TEST_BUCKETS) {
      await db.delete(rateLimits).where(eq(rateLimits.bucket, bucket));
    }
  });

  const network = '2001:db8:5:6::/64';
  const addresses = Array.from({ length: 11 }, (_, i) => `2001:db8:5:6:0:0:0:${i + 1}`);
  const chargesFor = (address: string) => [
    { policy: RateLimits.commitmentPerIp, subject: address },
    { policy: RateLimits.commitmentPerNetwork, subject: network },
  ];

  async function counts() {
    const rows = await getDb()
      .select({ bucket: rateLimits.bucket, subject: rateLimits.subject, count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, network));
    return rows.map(({ bucket, count }) => [bucket, count]);
  }

  it('charges every limit it is given', async () => {
    const db = getDb();
    await consumeRateLimits(db, chargesFor(addresses[0] ?? ''));
    await consumeRateLimits(db, chargesFor(addresses[1] ?? ''));
    expect(await counts()).toEqual([[RateLimits.commitmentPerNetwork.bucket, 2]]);
    const [own] = await db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(
        and(
          eq(rateLimits.bucket, RateLimits.commitmentPerIp.bucket),
          eq(rateLimits.subject, addresses[0] ?? ''),
        ),
      );
    expect(own?.count).toBe(1);
  });

  it('refuses once any one is over, naming that one', async () => {
    const db = getDb();
    // Each address stays well under its own limit; together they pass the network's.
    for (let i = 0; i < RateLimits.commitmentPerNetwork.max; i += 1) {
      await consumeRateLimits(db, chargesFor(addresses[i % addresses.length] ?? ''));
    }
    const refused = await consumeRateLimits(db, chargesFor(addresses[0] ?? '')).catch(
      (err: unknown) => err,
    );
    expect(refused).toBeInstanceOf(ServiceException);
    expect((refused as ServiceException).serviceError.details?.bucket).toBe(
      RateLimits.commitmentPerNetwork.bucket,
    );
  });

  it('names the per-address limit when that is the one over', async () => {
    const db = getDb();
    const address = addresses[0] ?? '';
    for (let i = 0; i < RateLimits.commitmentPerIp.max; i += 1) {
      await consumeRateLimits(db, chargesFor(address));
    }
    const refused = await consumeRateLimits(db, chargesFor(address)).catch((err: unknown) => err);
    expect((refused as ServiceException).serviceError.details?.bucket).toBe(
      RateLimits.commitmentPerIp.bucket,
    );
  });
});

describe('chargeRateLimit (db)', () => {
  afterEach(async () => {
    await getDb()
      .delete(rateLimits)
      .where(eq(rateLimits.bucket, RateLimits.magicLinkPerEmail.bucket));
  });

  it('returns null while under the limit, then the seconds left in the window', async () => {
    const db = getDb();
    const subject = `check-${Date.now()}@example.test`;

    for (let i = 0; i < RateLimits.magicLinkPerEmail.max; i += 1) {
      expect(await chargeRateLimit(db, RateLimits.magicLinkPerEmail, subject)).toBeNull();
    }

    const retry = await chargeRateLimit(db, RateLimits.magicLinkPerEmail, subject);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(RateLimits.magicLinkPerEmail.windowSeconds);
  });

  it('charges the given cost', async () => {
    const db = getDb();
    const subject = `cost-${Date.now()}@example.test`;
    const { max } = RateLimits.magicLinkPerEmail;

    expect(await chargeRateLimit(db, RateLimits.magicLinkPerEmail, subject, max)).toBeNull();
    expect(await chargeRateLimit(db, RateLimits.magicLinkPerEmail, subject)).not.toBeNull();
  });
});

describe('sweepExpiredRateLimits', () => {
  it('removes only windows that closed long ago', async () => {
    const { sweepExpiredRateLimits } = await import('./rate-limit');
    const { rateLimits } = await import('@/db/schema/rate-limits');
    const { eq } = await import('drizzle-orm');
    const db = getDb();
    // Clear anything already expired, so the count below is this test's alone.
    await sweepExpiredRateLimits(db);
    await db.insert(rateLimits).values([
      {
        bucket: 'sweep.test',
        subject: 'old',
        windowStart: new Date(Date.now() - 3 * 24 * 3600 * 1000),
        count: 1,
      },
      { bucket: 'sweep.test', subject: 'fresh', windowStart: new Date(), count: 1 },
    ]);
    expect(await sweepExpiredRateLimits(db)).toBe(1);
    const rows = await db
      .select({ subject: rateLimits.subject })
      .from(rateLimits)
      .where(eq(rateLimits.bucket, 'sweep.test'));
    expect(rows.map((r) => r.subject)).toEqual(['fresh']);
    await db.delete(rateLimits).where(eq(rateLimits.bucket, 'sweep.test'));
  });
});
