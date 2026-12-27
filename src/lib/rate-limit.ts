import { isIP } from 'node:net';
import { lt, sql } from 'drizzle-orm';
import { rateLimits } from '@/db/schema/rate-limits';
import type { Db } from '@/db/client';
import { serviceError, ServiceException } from './errors';
import { LOGIN_CODE_MAX_AGE_MS } from '@/auth/login-code-lifetime';

export interface RateLimitPolicy {
  bucket: string;
  max: number;
  windowSeconds: number;
}

/**
 * The subject a per-IP limit charges for a request whose client IP is `ip`.
 * A request with no readable IP (neither x-forwarded-for nor x-real-ip set,
 * or set to something that isn't a bare IP, such as one with a port) is
 * charged to one shared bucket rather than skipping the limit, so a missing
 * or odd header degrades to a shared cap, never to no cap at all.
 *
 * Each address is written one way, so the same IPv6 address spelled
 * differently (`2001:DB8::1`, `2001:db8:0:0::1`) is one subject, and an IPv4
 * address carried in IPv6, mapped (`::ffff:203.0.113.5`) or through NAT64's
 * well-known prefix (`64:ff9b::203.0.113.5`), is charged as itself.
 */
export function ipSubject(ip: string | null): string {
  const address = readIp(ip);
  return typeof address === 'string' ? address : address.map((g) => g.toString(16)).join(':');
}

/**
 * How many times a per-IP limit the /64 an IPv6 address is in may spend in
 * all (`ipCharges`). Everyone on one network, a school's or a venue's Wi-Fi,
 * shares a /64, and a room signing up from a QR code at once can be dozens of
 * phones, so it is many addresses' worth. (Behind IPv4 NAT, the same room
 * shares one address's.) What it bounds is one client rotating through
 * 2^64 addresses.
 */
const IPV6_NETWORK_SHARE = 16;

/**
 * The charges a per-IP limit makes for a request from `ip`, to be made in
 * order, stopping at the first that is over. The first is the address itself
 * (`ipSubject`). For an IPv6 address the second is its /64, under the same
 * bucket name with `.net` added and `IPV6_NETWORK_SHARE` times the limit: one
 * subscriber, home or phone, is usually given a whole /64 and can send from
 * any address in it, so without it each address would be a fresh quota.
 * Since the /64 is charged only after the address is within its limit, one
 * device sending too much spends no more of its network's quota than its own.
 */
export function ipCharges(policy: RateLimitPolicy, ip: string | null): [RateLimitPolicy, string][] {
  const address = readIp(ip);
  const charges: [RateLimitPolicy, string][] = [[policy, ipSubject(ip)]];
  if (typeof address !== 'string') {
    const network = `${address
      .slice(0, 4)
      .map((group) => group.toString(16))
      .join(':')}::/64`;
    charges.push([
      {
        bucket: `${policy.bucket}.net`,
        max: policy.max * IPV6_NETWORK_SHARE,
        windowSeconds: policy.windowSeconds,
      },
      network,
    ]);
  }
  return charges;
}

/**
 * `ip` as a string when it is charged as written (an IPv4 address, IPv4
 * carried in IPv6, or the shared bucket when there is none), else the eight
 * 16-bit groups of an IPv6 address.
 */
function readIp(ip: string | null): string | number[] {
  if (ip === null) return 'unknown';
  if (isIP(ip) !== 6) return ip;
  const groups = ipv6Groups(ip);
  if (!groups) return ip;
  const [g0, g1, g2, g3, g4, g5, high = 0, low = 0] = groups;
  const zeroes = g2 === 0 && g3 === 0 && g4 === 0;
  const mapped = g0 === 0 && g1 === 0 && zeroes && g5 === 0xffff;
  const nat64 = g0 === 0x64 && g1 === 0xff9b && zeroes && g5 === 0;
  if (mapped || nat64) return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  return groups;
}

/**
 * The eight 16-bit groups of an IPv6 address that `isIP` accepted, or null if
 * it can't be read: `::` filled in, a trailing dotted IPv4 part turned into
 * two groups, and a zone (`%eth0`) dropped.
 */
function ipv6Groups(ip: string): number[] | null {
  let address = ip.split('%')[0] ?? '';
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    address = `${address.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part: string | undefined) =>
    part ? part.split(':').map((group) => parseInt(group, 16)) : [];
  const head = toGroups(halves[0]);
  const tail = toGroups(halves[1]);
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array<number>(fill).fill(0), ...tail];
  return groups.length === 8 && groups.every((group) => group >= 0 && group <= 0xffff)
    ? groups
    : null;
}

/**
 * Sliding-ish fixed-window rate limit backed by Postgres.
 * Cheap and sufficient for v1. For per-IP hot paths we rely on HTTP
 * edge/CDN layer in production as well.
 *
 * Charges `cost` units to `subject` and returns null while it is still within
 * the limit, or the seconds until its window resets once it is over. Every
 * call spends quota, so never call it just to see how much is left.
 */
export async function chargeRateLimit(
  db: Db,
  policy: RateLimitPolicy,
  subject: string,
  /**
   * Units this request costs. Defaults to one. A caller that does N pieces of
   * metered work in a single request (a JSON-RPC batch) charges N, so the
   * limit bounds the work rather than the request count.
   */
  cost = 1,
): Promise<number | null> {
  const now = new Date();
  const windowStart = new Date(
    Math.floor(now.getTime() / (policy.windowSeconds * 1000)) * (policy.windowSeconds * 1000),
  );

  const [bumped] = await db
    .insert(rateLimits)
    .values({
      bucket: policy.bucket,
      subject,
      windowStart,
      count: cost,
    })
    .onConflictDoUpdate({
      target: [rateLimits.bucket, rateLimits.subject, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + ${cost}` },
    })
    .returning({ count: rateLimits.count });

  if (!bumped) {
    throw new ServiceException(serviceError('internal', 'rate limit check failed'));
  }

  if (bumped.count <= policy.max) return null;
  return Math.ceil((windowStart.getTime() + policy.windowSeconds * 1000 - now.getTime()) / 1000);
}

/**
 * The JSON 429 the OAuth endpoints and the MCP route send, in OAuth's error
 * shape. One copy, so its body and headers can't drift between the two.
 */
export function tooManyRequestsJson(retryAfterSeconds: number): Response {
  return Response.json(
    { error: 'too_many_requests', error_description: 'too many requests' },
    {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' },
    },
  );
}

/**
 * `chargeRateLimit` for one unit, throwing a `rate_limited` ServiceException when over the
 * limit, for route handlers and tools that turn it into the API's 429. Code
 * that answers a rate limit its own way calls `chargeRateLimit` and reads the
 * result instead of catching this.
 */
export async function consumeRateLimit(
  db: Db,
  policy: RateLimitPolicy,
  subject: string,
): Promise<void> {
  const retryAfter = await chargeRateLimit(db, policy, subject);
  if (retryAfter === null) return;
  throw new ServiceException(
    serviceError('rate_limited', 'too many requests', {
      details: { retryAfterSeconds: retryAfter, bucket: policy.bucket },
      suggestion: `wait ${retryAfter}s and retry`,
    }),
  );
}

export const RateLimits = {
  magicLinkPerEmail: { bucket: 'auth.magic.email', max: 5, windowSeconds: 3600 },
  magicLinkPerIp: { bucket: 'auth.magic.ip', max: 20, windowSeconds: 3600 },
  // Guesses at the six-digit sign-in code. A code lives at most 15 minutes
  // (`LOGIN_CODE_MAX_AGE_MS`, regardless of the link's own expiry) and is keyed
  // to its email, so 5 tries per 15-minute window caps an attacker at 5 guesses
  // per code — one in two hundred thousand. Real people mistype once, maybe twice.
  // The per-IP bucket is charged alongside it, over the same window: both are
  // one code lifetime, so they move together if the lifetime changes.
  loginCodePerEmail: {
    bucket: 'auth.code.email',
    max: 5,
    windowSeconds: LOGIN_CODE_MAX_AGE_MS / 1000,
  },
  loginCodePerIp: {
    bucket: 'auth.code.ip',
    max: 30,
    windowSeconds: LOGIN_CODE_MAX_AGE_MS / 1000,
  },
  commitmentPerIp: { bucket: 'commit.ip', max: 10, windowSeconds: 60 },
  // Per-address, mirroring magicLinkPerEmail. A commit now sends a confirmation
  // to an address nobody has verified, so without this one IP can put a
  // stranger's address on every slot of a signup and turn each into an
  // unsolicited token-bearing email. Well above what a real participant needs:
  // one address committing to more than this many slots an hour is not a person
  // signing up for a rota.
  commitmentPerEmail: { bucket: 'commit.email', max: 10, windowSeconds: 3600 },
  // Anonymous token-authenticated reads/edits on /api/commitments/[id]:
  // generous for legitimate participants, hostile to edit-token brute force
  // and unmetered DB hits.
  commitmentTokenOpsPerIp: { bucket: 'commit.token.ip', max: 30, windowSeconds: 60 },
  signupCreatePerOrganizer: { bucket: 'signup.create', max: 60, windowSeconds: 3600 },
  // Every call to the AI counts, so a description that gets questions takes
  // two: the first call and the one with the answers (the route's retry after
  // the answers is free). 12 rather than 10 makes up for a couple of those.
  magicComposePerOrganizer: { bucket: 'magic.compose', max: 12, windowSeconds: 3600 },
  // The organizer's link beacon (copies and shares). Signed in, but a viewer
  // can send it too, and each one is a row in the append-only activity log, so
  // it is metered. Far above a person sharing a link: past it, they go uncounted.
  signupLinkEventsPerOrganizer: { bucket: 'signup.link_events', max: 60, windowSeconds: 3600 },
  // Unsubscribe is unauthenticated and token-guarded. Generous on purpose:
  // RFC 8058 one-click POSTs arrive from a handful of provider egress IPs on
  // behalf of every recipient, so a tight per-IP cap would become an
  // instance-wide ceiling on unsubscribes — the one request we must never
  // drop. The downside is small: a wrong token is rejected before the
  // participant lookup, so a bogus request costs this bucket's own upsert and
  // an HMAC, nothing more.
  reminderOptOutPerIp: { bucket: 'reminder.optout.ip', max: 300, windowSeconds: 3600 },
  // Unauthenticated writes into the append-only activity log.
  telemetryPerIp: { bucket: 'telemetry.ip', max: 30, windowSeconds: 3600 },
  // OAuth token endpoint: authorization-code exchange and refresh. The main
  // brute-force target (codes are single-use and short-lived, but a guess costs
  // us a DB round trip). Sized for machine traffic: a client that has just
  // connected exchanges once and then refreshes on a schedule measured in
  // minutes, so even several clients behind one NAT stay far under this. Set
  // too tight, a rejected refresh sends the client back through the whole
  // authorization flow, which is worse for everyone.
  oauthTokenPerIp: { bucket: 'oauth.token.ip', max: 60, windowSeconds: 60 },
  // OAuth authorization endpoint. Cheap for us to serve but each request can
  // trigger a CIMD metadata fetch to a third party, so it is metered before
  // the provider sees it. A human clicking Connect hits this a handful of
  // times an hour at most.
  oauthAuthorizePerIp: { bucket: 'oauth.authorize.ip', max: 30, windowSeconds: 600 },
  // Everything else under /api/oauth (jwks, revocation, discovery). Generous:
  // these are cacheable reads and revocations, not credential guesses.
  oauthOtherPerIp: { bucket: 'oauth.other.ip', max: 120, windowSeconds: 60 },
  // Consent approve/deny submissions, per organizer. Nobody approves more than
  // a few connections an hour; this stops a stolen session being used to mint
  // grants in bulk.
  oauthConsentPerOrganizer: { bucket: 'oauth.consent.org', max: 30, windowSeconds: 3600 },
  // Outbound CIMD metadata fetches, per client origin. An authorization
  // request names a client by URL and we fetch that URL, so an attacker can
  // make us hammer a third party (or burn our own egress) by inventing client
  // ids on one host. This budget is for clients nobody has approved: a client
  // being connected for the first time needs a handful of fetches at most.
  oauthCimdPerOrigin: { bucket: 'oauth.cimd.origin', max: 30, windowSeconds: 3600 },
  // The same fetches for a client an organizer has approved (a live grant;
  // `allowCimdFetch` in src/oauth/instance.ts picks the bucket). The library
  // fetches a connected client's document again each time its copy expires
  // (five minutes at least, see `cacheDuration` in src/oauth/provider.ts), in
  // each process and after each restart, which for a busy client adds up to
  // more than the budget above, so these have their own. It is a ceiling,
  // not a budget normal use comes near: it only bites when a connected
  // client's document keeps failing to load, which the library doesn't cache,
  // so every request for that client would fetch again.
  oauthCimdConnectedPerOrigin: { bucket: 'oauth.cimd.connected', max: 300, windowSeconds: 600 },
  // The MCP endpoint's unauthenticated face: every request costs a signature
  // check before any identity exists, and an unknown key id costs a signing-key
  // reload. Hosted assistants (the Claude app, ChatGPT) call from a small pool
  // of shared egress addresses, so one address may carry several organizers at
  // once; the per-IP bucket is sized for that and the per-organizer bucket
  // below is what bounds any one account.
  mcpPerIp: { bucket: 'mcp.ip', max: 600, windowSeconds: 60 },
  // After the token has resolved: one connected assistant's tool traffic.
  // A session is chatty (initialize, tools/list, one POST per tool call) but a
  // runaway loop is what this stops.
  mcpPerOrganizer: { bucket: 'mcp.organizer', max: 240, windowSeconds: 60 },
  // Rows `mcp.call_failed` writes for one organizer. Each is a row in the
  // append-only activity log, and an assistant stuck in a loop could fail
  // every call it makes under `mcpPerOrganizer`. The first failures are the
  // ones that say whether the assistant tried: past this, they are logged
  // and not recorded until the next hour starts.
  mcpFailedCallsPerOrganizer: { bucket: 'mcp.failed_calls', max: 60, windowSeconds: 3600 },
} as const;

/** Longest window any policy uses; rows older than this can never be read again. */
const LONGEST_WINDOW_SECONDS = Math.max(...Object.values(RateLimits).map((p) => p.windowSeconds));

/**
 * Delete counters whose window closed. Subjects are partly attacker-chosen
 * (client IPs, CIMD origins), so without this the table only ever grows.
 * Returns the number of rows removed.
 */
export async function sweepExpiredRateLimits(db: Db): Promise<number> {
  const cutoff = new Date(Date.now() - 2 * LONGEST_WINDOW_SECONDS * 1000);
  const { count } = await db.delete(rateLimits).where(lt(rateLimits.windowStart, cutoff));
  return count;
}
