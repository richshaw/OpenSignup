/**
 * The New signup page. Every link to it is built from this, and so is the
 * sign-in page's wording for someone headed there (`SIGN_IN_DESTINATIONS` in
 * `src/auth/sign-in-destination.ts`), so moving the page means changing only
 * this.
 */
export const NEW_SIGNUP_PATH = '/app/signups/new';

/** The tabs of a signup's organizer pages, each a route under `/app/signups/<id>/`. */
export type SignupTab = 'build' | 'preview' | 'responses' | 'settings';

/**
 * The path of one of a signup's organizer tabs, relative so a link or a
 * redirect stays on the origin the organizer came in on.
 *
 * No imports in this file: client components (the tab strip, Magic Compose,
 * the sign-up sheet) use it, and `links.ts` would bring the server env into
 * their bundles.
 */
export function signupTabPath(signupId: string, tab: SignupTab): string {
  return `/app/signups/${signupId}/${tab}`;
}
