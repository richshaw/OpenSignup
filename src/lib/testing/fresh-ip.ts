import { randomInt } from 'node:crypto';

/**
 * A documentation address (2001:db8::/32) in a /64 of its own, for a test
 * that sends requests a per-IP limit charges. Per-IP limits charge an IPv6
 * address by its /64 (`ipSubject`), so two addresses in one /64 would spend
 * one quota, and a rerun would find the last run's spent. Delete its row by
 * `ipSubject(ip)`, not by the address.
 */
export function freshTestIp(): string {
  const group = () => randomInt(0x10000).toString(16);
  return `2001:db8:${group()}:${group()}::1`;
}
