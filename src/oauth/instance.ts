import { hkdfSync } from 'node:crypto';
import type Provider from 'oidc-provider';
import { getDb, type Db } from '@/db/client';
import { eq } from 'drizzle-orm';
import { organizers } from '@/db/schema/organizers';
import { signInLocale } from '@/i18n/locale';
import { getEnv } from '@/lib/env';
import { log } from '@/lib/log';
import { RateLimits, chargeRateLimit } from '@/lib/rate-limit';
import { DrizzleOidcAdapter } from './adapter';
import { mcpResourceUrl, oauthIssuer } from './config';
import { clientHasLiveGrant, findGrantIdFor, touchGrantUsed } from './grants';
import { loadOrCreateSigningKeys, markSigningKeyInUse, type SigningKeySet } from './keys';
import { buildProvider } from './provider';
import { parseStaticClients } from './static-clients';

/**
 * Process-wide singletons, cached on `globalThis` so `next dev`'s module
 * reloads do not build a second provider with its own CIMD cache and cookie
 * keys. Built lazily on first use: constructing the provider reads the
 * database (signing keys), which must never happen at import time or
 * `next build`'s page-data collection would need a live Postgres.
 */
declare global {
  var __signup_oidc_provider__: Promise<Provider> | undefined;
  var __signup_oidc_keys__: Promise<SigningKeySet> | undefined;
}

function getSigningKeys(): Promise<SigningKeySet> {
  if (!globalThis.__signup_oidc_keys__) {
    globalThis.__signup_oidc_keys__ = loadOrCreateSigningKeys(getDb()).catch((err) => {
      globalThis.__signup_oidc_keys__ = undefined;
      throw err;
    });
  }
  return globalThis.__signup_oidc_keys__;
}

export function getProvider(): Promise<Provider> {
  if (!globalThis.__signup_oidc_provider__) {
    globalThis.__signup_oidc_provider__ = build().catch((err) => {
      globalThis.__signup_oidc_provider__ = undefined;
      throw err;
    });
  }
  return globalThis.__signup_oidc_provider__;
}

/**
 * Auth.js already uses AUTH_SECRET for its own key derivation; the provider
 * signs cookies with HMAC. Deriving a separate key keeps the two systems
 * from sharing raw key material without asking operators for another secret.
 */
function cookieSigningKey(authSecret: string): string {
  return Buffer.from(
    hkdfSync('sha256', authSecret, 'opensignup-oauth', 'oauth-cookie-signing', 32),
  ).toString('base64url');
}

/**
 * Whether a client's metadata document may be fetched now: false for a bad
 * URL, or once the client's origin is over its limit. A client an organizer
 * has approved (a live grant) is charged to a larger ceiling of its own: the
 * library fetches a connected client's document again whenever the cached
 * copy expires, on every machine, which in normal use goes past the budget
 * meant for a client being connected for the first time.
 */
export async function allowCimdFetch(db: Db, clientId: string): Promise<boolean> {
  let origin: string;
  try {
    origin = new URL(clientId).origin;
  } catch {
    return false;
  }
  const policy = (await clientHasLiveGrant(db, clientId))
    ? RateLimits.oauthCimdConnectedPerOrigin
    : RateLimits.oauthCimdPerOrigin;
  if ((await chargeRateLimit(db, policy, origin)) === null) return true;
  log.warn({ origin, bucket: policy.bucket }, 'oauth: CIMD fetch rate-limited');
  return false;
}

async function build(): Promise<Provider> {
  const env = getEnv();
  const db = getDb();
  const keys = await getSigningKeys();
  const signingKid = keys.privateKeys[0]?.kid;
  // Best effort, so not awaited: an unstamped key only makes `oauth:keys
  // retire` refuse the key before it, which is the safe way round.
  if (signingKid) {
    void markSigningKeyInUse(db, signingKid).catch((err: unknown) =>
      log.warn({ err, kid: signingKid }, 'oauth: could not record the signing key in use'),
    );
  }
  const provider = buildProvider({
    issuer: oauthIssuer(),
    resource: mcpResourceUrl(),
    jwks: { keys: keys.privateKeys },
    cookieKeys: [cookieSigningKey(env.AUTH_SECRET)],
    adapter: DrizzleOidcAdapter,
    staticClients: parseStaticClients(env.OAUTH_STATIC_CLIENTS),
    organizerExists: async (id) => {
      const [row] = await db
        .select({ id: organizers.id })
        .from(organizers)
        .where(eq(organizers.id, id))
        .limit(1);
      return Boolean(row);
    },
    findGrantId: (accountId, clientId) => findGrantIdFor(db, accountId, clientId),
    allowCimdFetch: (clientId) => allowCimdFetch(db, clientId),
    onGrantUsed: (grantId) => touchGrantUsed(db, grantId),
    errorPageLocale: signInLocale(),
  });
  log.info(
    { issuer: oauthIssuer(), resource: mcpResourceUrl(), keys: keys.privateKeys.length },
    'oauth: provider ready',
  );
  return provider;
}
