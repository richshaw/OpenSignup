import { isIP } from 'node:net';
import { headers } from 'next/headers';
import { clientIpHeader } from '@/lib/env';

/**
 * The client's IP address, which per-IP rate limits charge, or null when the
 * request gives none that parses (`ipSubject` then charges a shared bucket).
 *
 * Only what the proxy in front of the app wrote can be believed: a header the
 * client sent arrives too. With `CLIENT_IP_HEADER` set, it names the header
 * that proxy sets to the address it accepted the connection from, replacing
 * any copy the client sent, and that header is read alone. Otherwise, and on
 * a request without that header, it is the last entry of `X-Forwarded-For`:
 * a proxy adds the address it saw to the end of whatever list the client
 * sent, so the entries before it are the client's to choose. With no proxy,
 * Next.js sets `X-Forwarded-For` to the connection's address when a request
 * has none.
 */
export function extractClientIp(h: Headers): string | null {
  const trusted = clientIpHeader();
  const raw =
    (trusted && h.get(trusted)?.trim()) ||
    h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ||
    h.get('x-real-ip')?.trim() ||
    null;
  return raw && isIP(raw) ? raw : null;
}

/**
 * Read the IP of the current Next.js request. Works inside server
 * actions, route handlers, and RSCs — anywhere `next/headers` is valid.
 * Returns null when called outside any request scope (e.g. background
 * jobs) so callers can fall back to a shared bucket.
 */
export async function getCurrentRequestIp(): Promise<string | null> {
  let h: Headers;
  try {
    h = await headers();
  } catch {
    return null;
  }
  // Outside the try, so a CLIENT_IP_HEADER that isn't a header name fails
  // loudly rather than pooling every visitor into the shared bucket.
  return extractClientIp(h);
}

/**
 * Read the current Next.js request's `Accept-Language` header, as sent, or
 * null when it has none or there is no request (outside any request scope),
 * as `getCurrentRequestIp` does. Account creation reads it once, for the new
 * organizer's language (`newOrganizerLocale`): Auth.js creates the account
 * in the callback request, which the browser that signs in makes itself,
 * whether from the magic link, the six-digit code or a sign-in provider such
 * as Google.
 */
export async function getCurrentRequestAcceptLanguage(): Promise<string | null> {
  try {
    return (await headers()).get('accept-language');
  } catch {
    return null;
  }
}
