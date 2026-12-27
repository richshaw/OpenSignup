/** Your signups, the organizer's list and the first page after sign-in. */
export const DASHBOARD_PATH = '/app';

/** Account Settings: the organizer's own, not a signup's Settings tab. */
export const ACCOUNT_SETTINGS_PATH = '/app/settings';

/** Connected apps, under account Settings: the AI assistants with access to the account. */
export const CONNECTED_APPS_PATH = '/app/settings/connected-apps';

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
