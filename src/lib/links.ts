import { getEnv } from './env';
import { signupTabPath } from './organizer-paths';
import { commitmentApiPath, printSheetPath, publicSignupPath } from './participant-paths';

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
 * The `_links` of a signup just made, as `POST /api/signups`,
 * `POST /api/signups/[id]/copy` and `POST /api/signups/magic-compose` return
 * them: the signup in the API, how to publish it, and the address participants
 * will use once it's published.
 */
export function newSignupLinks(signup: { id: string; slug: string }) {
  return {
    self: link(`/api/signups/${signup.id}`),
    publish: link(`/api/signups/${signup.id}/publish`, 'POST'),
    public: link(publicSignupUrl(signup.slug)),
  };
}

/**
 * A signup's embed (`/s/[slug]/embed`), the address another website frames
 * to show its slots, which the share panel's code points at. Whether embeds
 * are on (`embedsEnabled`) is the caller's to ask.
 */
export function signupEmbedUrl(slug: string): string {
  return absoluteUrl(`${publicSignupPath(slug)}/embed`);
}

/** A signup's sheet to print (`printSheetPath`), which the share panel's Print sheet opens. */
export function signupPrintUrl(slug: string): string {
  return absoluteUrl(printSheetPath(slug));
}

/** The organizer's build page for a signup, absolute so an assistant can hand it to a person. */
export function buildPageUrl(signupId: string): string {
  return absoluteUrl(signupTabPath(signupId, 'build'));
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

/** Which way a submit of the confirm page turned reminders: back on, or off. */
export type UnsubscribeSide = 'on' | 'off';

/** What the opt-out route tells the confirm page after a submit. */
export type UnsubscribeStatus = `${'done' | 'error'}=${UnsubscribeSide}`;

function unsubscribeSide(value: unknown): UnsubscribeSide | undefined {
  return value === 'on' || value === 'off' ? value : undefined;
}

/**
 * The confirm page's reading of an `UnsubscribeStatus` from its search params.
 * Any other value (an old `error=1`, a repeated param) is dropped rather than
 * refused: the page decides nothing from the query string alone.
 */
export function readUnsubscribeStatus(params: { done?: unknown; error?: unknown }): {
  done?: UnsubscribeSide;
  error?: UnsubscribeSide;
} {
  const done = unsubscribeSide(params.done);
  const error = unsubscribeSide(params.error);
  return { ...(done ? { done } : {}), ...(error ? { error } : {}) };
}

/** The route the confirm page's forms and a mail provider's one-click POST go to. */
export const REMINDER_OPTOUT_API_PATH = '/api/public/reminder-optout';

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
  return absoluteUrl(`${REMINDER_OPTOUT_API_PATH}?${optOutQuery(participantId, token)}`);
}
