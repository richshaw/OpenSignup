import { isConsentPath } from '@/oauth/config';
import { safeCallbackUrl } from './callback-url';

/**
 * Where someone signing in is headed, as a closed set: making a new signup
 * (the New signup page, whatever its query), connecting an app (an OAuth
 * consent page), or anywhere else. `/login` words its heading and intro by
 * it.
 */
export type SignInDestination = 'new_signup' | 'connect' | 'other';

const NEW_SIGNUP_PATH = '/app/signups/new';

/**
 * The destination of a sign-in that comes back to `callbackUrl`. Only the
 * path `safeCallbackUrl` makes of it counts, so a callback the page wouldn't
 * go to is `other`, as it falls back to the dashboard, and nothing in its
 * query or fragment can choose the wording. `safeCallbackUrl` writes back a
 * parsed path, whose own `?` and `#` are percent-encoded, so the path is what
 * comes before the first of them. An encoded path (`/app/signups/%6Eew`) is
 * compared as written: it is `other`, the wording the page had before.
 */
export function signInDestination(
  callbackUrl: string | string[] | undefined | null,
): SignInDestination {
  const [path] = safeCallbackUrl(callbackUrl).split(/[?#]/, 1);
  if (path === NEW_SIGNUP_PATH) return 'new_signup';
  if (path !== undefined && isConsentPath(path)) return 'connect';
  return 'other';
}
