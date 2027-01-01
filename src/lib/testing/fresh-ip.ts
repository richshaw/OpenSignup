import { randomInt } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { rateLimits } from '@/db/schema/rate-limits';
import { ipCharges, type RateLimitPolicy } from '@/lib/rate-limit';

/**
 * A documentation address (2001:db8::/32) in a /64 of its own, for a test
 * that sends requests a per-IP limit charges. Per-IP limits charge an IPv6
 * address's /64 too (`ipCharges`), so two addresses in one /64 would share
 * that quota, and a rerun would find the last run's spent.
 */
export function freshTestIp(): string {
  const group = () => randomInt(0x10000).toString(16);
  return `2001:db8:${group()}:${group()}::1`;
}

/** Deletes the rows `policy` wrote for requests from `ips`: each address's, and each /64's. */
export async function clearIpRateLimits(
  db: Db,
  policy: RateLimitPolicy,
  ips: readonly string[],
): Promise<void> {
  for (const ip of ips) {
    for (const [charged, subject] of ipCharges(policy, ip)) {
      await db
        .delete(rateLimits)
        .where(and(eq(rateLimits.bucket, charged.bucket), eq(rateLimits.subject, subject)));
    }
  }
}
