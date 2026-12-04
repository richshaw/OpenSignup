import { NEW_SIGNUP_PATH } from './organizer-paths';

export const LANDING_CTAS = ['start_signup', 'demo_video'] as const;

export type LandingCta = (typeof LANDING_CTAS)[number];

/**
 * Which of this site's own links brought a visitor to the home page. The
 * home page records it on `landing.viewed` and carries it on Start a signup
 * as `?ref=`, which survives sign-in in `callbackUrl`, and New signup records
 * it on `signup.draft_started`, so an operator can count how many people who
 * signed up for a slot went on to start a signup of their own
 * (docs/telemetry.md).
 *
 * - `signup_brand`: the site's name at the top of a signup's page.
 * - `dialog_done`: the line under Done on the sign-up sheet's "You're in."
 *
 * A closed list, as `LANDING_CTAS` is: a value not on it is dropped, so
 * nothing typed into an address is ever stored. The values are stored, so
 * don't rename them. Imports only `organizer-paths`, which has none of its
 * own: the sign-up sheet, a client component, links with `homePath`.
 */
export const INVITE_REFS = ['signup_brand', 'dialog_done'] as const;

export type InviteRef = (typeof INVITE_REFS)[number];

/**
 * `raw` when it is a ref on the list, else undefined. A query value can be
 * anything (an array, when the key repeats), and whatever isn't on the list is
 * dropped without a word.
 */
export function inviteRef(raw: unknown): InviteRef | undefined {
  return (INVITE_REFS as readonly unknown[]).includes(raw) ? (raw as InviteRef) : undefined;
}

/** The home page, as one of this site's own links to it, `ref` saying which. */
export function homePath(ref: InviteRef): string {
  return `/?ref=${ref}`;
}

/** New signup, carrying on the ref the home page was opened with, if any. */
export function newSignupPath(ref: InviteRef | undefined): string {
  return ref ? `${NEW_SIGNUP_PATH}?ref=${ref}` : NEW_SIGNUP_PATH;
}
