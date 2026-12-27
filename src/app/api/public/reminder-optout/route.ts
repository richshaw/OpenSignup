import { getDb } from '@/db/client';
import { extractClientIp } from '@/auth/request-context';
import { fail, handle } from '@/lib/api-response';
import { addressSubject, consumeRateLimit, RateLimits } from '@/lib/rate-limit';
import { unsubscribePath, type UnsubscribeSide, type UnsubscribeStatus } from '@/lib/links';
import { log } from '@/lib/log';
import { isSlug } from '@/lib/signup-path';
import { readFormData } from '@/lib/request-body';
import { previewReminderOptOut, setReminderOptOut } from '@/services/reminder-optout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sends a person to the confirm page for a link that was opened rather than
 * POSTed.
 *
 * RFC 8058 clients POST, but clients that predate or ignore
 * `List-Unsubscribe-Post` — some webmail unsubscribe affordances, and anyone
 * copying the URL out of "show original" — just open it, and a 405 tells them
 * nothing. Redirecting mutates nothing, so it stays as scanner-safe as the POST
 * requirement makes it.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const participantId = url.searchParams.get('p') ?? '';
  const token = url.searchParams.get('token') ?? '';
  const target = await previewReminderOptOut(getDb(), participantId, token);
  // With no slug to send them to, '-' lets the page decide which invalid-link
  // state to show. Keep `p` and `token`: without them it says "This link is
  // incomplete" and tells a person whose signup was deleted to open the very
  // link they just opened. With them it runs the same preview, fails the same
  // way, and says "This link isn't valid". A link that really lacked them
  // still arrives without them and is still called incomplete.
  const slug = target.ok ? target.value.signupSlug : '-';
  return Response.redirect(new URL(unsubscribePath(slug, participantId, token), url.origin), 302);
}

/**
 * Applies a reminder opt-out, or turns reminders back on when the confirm page
 * asks to.
 *
 * POST rather than GET so that link scanners and mail-client prefetchers
 * cannot unsubscribe someone by merely following a link. It is also the target
 * of `List-Unsubscribe` / `List-Unsubscribe-Post: One-Click`, so a mail
 * provider may call it unattended — which is safe: the token authenticates the
 * request and the operation is idempotent.
 *
 * Two callers with different needs, separated by the confirm page's `slug`
 * field (see `fromConfirmPage`): a provider reads only the status code and
 * ignores the body, while a person submitting the confirm page must land on a
 * page rather than a raw JSON envelope.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const form = await readFormData(request);

  /**
   * Whether a person submitted the confirm page, as opposed to a mail
   * provider's unattended one-click POST.
   *
   * Read from a field the confirm page always posts, never from `Accept`.
   * Sniffing that header looks equivalent and is not: anything submitting the
   * form without a document-navigation `Accept` — a fetch-based submit, a
   * browser or extension that normalises the header — took the machine path,
   * got a bare 200 with nowhere to go, and left the person on the old page
   * with their opt-out silently applied and no confirmation that their click
   * had worked. A person who cannot tell whether unsubscribing worked clicks
   * again, or reports the mail as spam.
   *
   * RFC 8058 one-click sends `List-Unsubscribe=One-Click` and never this
   * marker, so the two callers are separable without guessing at a header.
   * Presence is the signal; validity below only decides where a failure can
   * redirect to.
   */
  const fromConfirmPage = form?.has('slug') ?? false;

  // The confirm page posts its own slug so we can send the person back to it
  // even when the opt-out fails and we never loaded the signup.
  const formSlug = String(form?.get('slug') ?? '');
  const fallbackSlug = isSlug(formSlug) ? formSlug : null;
  // Only the confirm page asks to turn reminders back on; a provider's
  // one-click POST carries no form body and always means "stop".
  const turningOn = String(form?.get('action') ?? '') === 'start';
  const side: UnsubscribeSide = turningOn ? 'on' : 'off';

  return handle(async () => {
    const participantId = String(form?.get('p') ?? url.searchParams.get('p') ?? '');
    const token = String(form?.get('token') ?? url.searchParams.get('token') ?? '');
    const toPage = (slug: string, status: UnsubscribeStatus) =>
      Response.redirect(
        new URL(unsubscribePath(slug, participantId, token, status), url.origin),
        303,
      );
    // Back to the confirm page saying the submit failed, when a person sent it
    // from there; null for a provider's one-click POST, which has no page.
    const failedToPage = () =>
      fromConfirmPage && fallbackSlug ? toPage(fallbackSlug, `error=${side}`) : null;

    try {
      const db = getDb();
      await consumeRateLimit(
        db,
        RateLimits.reminderOptOutPerIp,
        addressSubject(extractClientIp(request.headers)),
      );

      const result = await setReminderOptOut(db, participantId, token, !turningOn);
      if (!result.ok) {
        const back = failedToPage();
        if (back) return back;
        // One-click: a signup that no longer exists means there is nothing left
        // to unsubscribe from, which is the outcome the provider asked for.
        // RFC 8058 §3.2 expects 2xx, and a `List-Unsubscribe` URL that answers
        // 404 forever — for every reminder already sitting in inboxes when an
        // organizer deletes a signup — is exactly the deliverability signal
        // this endpoint exists to protect. A bad token and a spent rate limit
        // are real failures and still surface as themselves.
        if (result.error.code === 'not_found') return new Response(null, { status: 200 });
        return fail(result.error);
      }
      if (fromConfirmPage) {
        return toPage(result.value.signupSlug, `done=${side}`);
      }
      // One-click: the provider wants a bare success and ignores the body.
      return new Response(null, { status: 200 });
    } catch (err) {
      // Rate limiting throws, but so does an unreachable database or a bug in
      // the service — and `handle()` is what logs unhandled route errors, so
      // without this every browser unsubscribe would render "That didn't work"
      // with not one line anywhere saying why.
      log.error({ err, participantId, turningOn }, 'reminder opt-out failed');
      const back = failedToPage();
      if (back) return back;
      throw err;
    }
  });
}
