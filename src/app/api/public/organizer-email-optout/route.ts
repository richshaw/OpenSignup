import { getDb } from '@/db/client';
import { extractClientIp } from '@/auth/request-context';
import { fail, handle } from '@/lib/api-response';
import { consumeRateLimit, ipSubject, RateLimits } from '@/lib/rate-limit';
import { organizerEmailUnsubscribePath, type UnsubscribeStatus } from '@/lib/links';
import { log } from '@/lib/log';
import { readFormData } from '@/lib/request-body';
import { optInToOrganizerEmails, optOutOfOrganizerEmails } from '@/services/organizer-email-optout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The confirm page posts an id, a token and a choice; anything bigger is not from it. */
const MAX_FORM_BYTES = 16 * 1024;

/**
 * Sends a person to the confirm page for a link that was opened rather than
 * POSTed: a client that ignores `List-Unsubscribe-Post`, or someone copying
 * the URL out of the headers. Reads and changes nothing; the page checks the
 * token.
 */
export function GET(request: Request) {
  const url = new URL(request.url);
  const organizerId = url.searchParams.get('o') ?? '';
  const token = url.searchParams.get('token') ?? '';
  return Response.redirect(
    new URL(organizerEmailUnsubscribePath(organizerId, token), url.origin),
    302,
  );
}

/**
 * Turns the organizer's emails about their signups off (the email about an
 * unpublished draft, the one when nobody has signed up, and the one after a
 * signup is over), or back on when the
 * confirm page asks to, as the reminder opt-out route does for a participant's
 * reminders (see its comments for the why of each choice). POST, so a link
 * scanner can't unsubscribe anyone, and the target of `List-Unsubscribe` /
 * RFC 8058 one-click, which a mail provider calls unattended: the token
 * authenticates it and repeating it changes nothing.
 *
 * Unauthenticated, so it charges the per-IP limit before anything else, the
 * token check included.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const form = await readFormData(request, MAX_FORM_BYTES);

  // The confirm page always posts `page`; one-click sends only
  // `List-Unsubscribe=One-Click`. A person gets a page back, a provider a
  // status code.
  const fromConfirmPage = form?.has('page') ?? false;
  // Only the confirm page turns it back on; one-click always means stop.
  const turningOn = String(form?.get('action') ?? '') === 'start';

  return handle(async () => {
    const organizerId = String(form?.get('o') ?? url.searchParams.get('o') ?? '');
    const token = String(form?.get('token') ?? url.searchParams.get('token') ?? '');
    const toPage = (status: UnsubscribeStatus) =>
      Response.redirect(
        new URL(organizerEmailUnsubscribePath(organizerId, token, status), url.origin),
        303,
      );

    try {
      const db = getDb();
      await consumeRateLimit(
        db,
        RateLimits.organizerEmailOptOutPerIp,
        ipSubject(extractClientIp(request.headers)),
      );

      const result = turningOn
        ? await optInToOrganizerEmails(db, organizerId, token)
        : await optOutOfOrganizerEmails(db, organizerId, token);
      if (!result.ok) {
        if (fromConfirmPage) return toPage(turningOn ? 'error=on' : 'error=off');
        // One-click for an account that no longer exists: nothing is left to
        // email, which is what the provider asked for, and RFC 8058 expects
        // 2xx. A bad token or a spent rate limit still fails as itself.
        if (result.error.code === 'not_found') return new Response(null, { status: 200 });
        return fail(result.error);
      }
      if (fromConfirmPage) return toPage(turningOn ? 'done=on' : 'done=off');
      return new Response(null, { status: 200 });
    } catch (err) {
      // The rate limit throws, and so would an unreachable database; without
      // this a person would see the failure with nothing in the log. The
      // token stays out of the line.
      log.error({ err, organizerId, turningOn }, 'organizer email opt-out failed');
      if (fromConfirmPage) return toPage(turningOn ? 'error=on' : 'error=off');
      throw err;
    }
  });
}
