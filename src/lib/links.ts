import { getEnv } from './env';
import { signupTabPath } from './organizer-paths';
import { commitmentApiPath, publicSignupPath } from './participant-paths';
import { runAgainPath, type RunAgainEntryPoint } from './run-again';

export type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface LinkObject {
  href: string;
  method: Method;
}

export function link(href: string, method: Method = 'GET'): LinkObject {
  return { href, method };
}

/** `path` (starting with `/`) on this site, whether or not the configured origin ends in a slash. */
function absoluteUrl(path: string): string {
  return `${getEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, '')}${path}`;
}

export function publicSignupUrl(slug: string): string {
  return absoluteUrl(publicSignupPath(slug));
}

/**
 * The signup's sheet to print (src/app/s/[slug]/print), at its public link
 * with `/print` after it, absolute for an email. The share panel builds its
 * own from the link it's given.
 */
export function printSheetUrl(slug: string): string {
  return absoluteUrl(`${publicSignupPath(slug)}/print`);
}

/** The organizer's build page for a signup, absolute so an assistant can hand it to a person. */
export function buildPageUrl(signupId: string): string {
  return absoluteUrl(signupTabPath(signupId, 'build'));
}

/**
 * The Run it again card on a signup's Settings tab, saying where it was
 * chosen (`runAgainPath`), absolute for the button in an email.
 */
export function runAgainUrl(signupId: string, via: RunAgainEntryPoint): string {
  return absoluteUrl(runAgainPath(signupId, via));
}

/** The organizer's preview of the public page, which works while the signup is still a draft. */
export function previewPageUrl(signupId: string): string {
  return absoluteUrl(signupTabPath(signupId, 'preview'));
}

/** A sign-up's edit page path, relative so a redirect stays on the origin the person came in on. */
export function commitmentEditPath(slug: string, commitmentId: string, token: string): string {
  return `${publicSignupPath(slug)}/c/${encodeURIComponent(commitmentId)}?token=${encodeURIComponent(token)}`;
}

export function commitmentEditUrl(slug: string, commitmentId: string, token: string): string {
  return absoluteUrl(commitmentEditPath(slug, commitmentId, token));
}

/**
 * A new commitment's edit page URL and its `_links`, as signing up and moving a
 * sign-up both return them. `self` and `cancel` stay relative, like the rest of
 * the API's links.
 */
export function commitmentLinks(
  slug: string,
  commitmentId: string,
  token: string,
): {
  editUrl: string;
  links: { edit: LinkObject; self: LinkObject; cancel: LinkObject };
} {
  const editUrl = commitmentEditUrl(slug, commitmentId, token);
  const self = commitmentApiPath(commitmentId, token);
  return {
    editUrl,
    links: { edit: link(editUrl), self: link(self), cancel: link(self, 'DELETE') },
  };
}

/** The credentials every reminder opt-out link carries, encoded so neither can add a parameter. */
function optOutQuery(participantId: string, token: string): string {
  return `p=${encodeURIComponent(participantId)}&token=${encodeURIComponent(token)}`;
}

/** What the opt-out route tells the confirm page after a submit. */
export type UnsubscribeStatus = 'done=on' | 'done=off' | 'error=on' | 'error=off';

/**
 * The reminder opt-out confirm page's path, which the email links to and the
 * redirects send people back to, with the outcome of a submit when there is one.
 */
export function unsubscribePath(
  slug: string,
  participantId: string,
  token: string,
  status?: UnsubscribeStatus,
): string {
  const query = optOutQuery(participantId, token);
  return `${publicSignupPath(slug)}/unsubscribe?${status ? `${query}&${status}` : query}`;
}

/** Human-visible link: lands on a confirm page, opts out only on submit. */
export function reminderUnsubscribeUrl(slug: string, participantId: string, token: string): string {
  return absoluteUrl(unsubscribePath(slug, participantId, token));
}

/**
 * Target for `List-Unsubscribe` / RFC 8058 one-click.
 *
 * This MUST be the API route, not the confirm page: a mail provider POSTs here
 * unattended and reads only the status code. Pointed at the page, Next renders
 * the confirm HTML and returns 200 — the provider reports success to the user
 * while nothing is opted out, and repeated silent failures hurt sender
 * reputation at exactly the providers that offer the button.
 */
export function reminderUnsubscribePostUrl(participantId: string, token: string): string {
  return absoluteUrl(`/api/public/reminder-optout?${optOutQuery(participantId, token)}`);
}

/**
 * The page that turns an organizer's emails about their signups off or back
 * on (src/app/(organizer)/login/organizer-emails/page.tsx). Under `/login`, the
 * root layout for pages nobody need be signed in on: the organizer opens it
 * from their inbox, signed out as often as not.
 */
const ORGANIZER_EMAIL_OPT_OUT_PAGE = '/login/organizer-emails';

/** The credentials every organizer email opt-out link carries, encoded so neither can add a parameter. */
function organizerEmailOptOutQuery(organizerId: string, token: string): string {
  return `o=${encodeURIComponent(organizerId)}&token=${encodeURIComponent(token)}`;
}

/**
 * The organizer email opt-out page's path, which the email links to and the
 * opt-out route sends people back to, with the outcome of a submit when there
 * is one (the same outcomes as the reminder opt-out's).
 */
export function organizerEmailUnsubscribePath(
  organizerId: string,
  token: string,
  status?: UnsubscribeStatus,
): string {
  const query = organizerEmailOptOutQuery(organizerId, token);
  return `${ORGANIZER_EMAIL_OPT_OUT_PAGE}?${status ? `${query}&${status}` : query}`;
}

/** Human-visible link in an organizer email: lands on a confirm page, opts out only on submit. */
export function organizerEmailUnsubscribeUrl(organizerId: string, token: string): string {
  return absoluteUrl(organizerEmailUnsubscribePath(organizerId, token));
}

/**
 * An organizer email's `List-Unsubscribe` / RFC 8058 one-click target: the API
 * route, never the page, for the reason `reminderUnsubscribePostUrl` gives.
 */
export function organizerEmailUnsubscribePostUrl(organizerId: string, token: string): string {
  return absoluteUrl(
    `/api/public/organizer-email-optout?${organizerEmailOptOutQuery(organizerId, token)}`,
  );
}
