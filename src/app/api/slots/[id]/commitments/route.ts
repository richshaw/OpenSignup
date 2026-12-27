import { after, type NextRequest } from 'next/server';
import { getDb } from '@/db/client';
import { fail, handle, ok, readJson } from '@/lib/api-response';
import { rememberNewCommitment } from '@/lib/returning-participant';
import { heldNextPath } from '@/lib/held-next';
import { commitmentLinks, link } from '@/lib/links';
import { notifyCommitmentCreated } from '@/email/notify';
import {
  addressSubject,
  consumeRateLimit,
  consumeRateLimits,
  ipSubject,
  RateLimits,
} from '@/lib/rate-limit';
import { normalizeEmail } from '@/schemas/common';
import { commitToSlot } from '@/services/commitments';
import { extractClientIp } from '@/auth/request-context';

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id: slotId } = await ctx.params;
    const db = getDb();
    // Per address, so everyone on one network (a venue's Wi-Fi, say) has a
    // quota of their own, and per IPv6 /64, so a client that can send from
    // every address in its /64 can't use each as a fresh quota. One
    // statement for both. For IPv4 the two are the same subject, and only
    // the first is charged.
    const ip = extractClientIp(req.headers);
    const address = addressSubject(ip);
    const network = ipSubject(ip);
    await consumeRateLimits(db, [
      { policy: RateLimits.commitmentPerIp, subject: address },
      ...(network === address
        ? []
        : [{ policy: RateLimits.commitmentPerNetwork, subject: network }]),
    ]);
    const body = await readJson(req);
    // Per-address limit as well as per-IP, consumed before commitToSlot so a
    // rejected request never reaches the send. The address is unverified and
    // this endpoint now produces outbound mail, so the IP bucket alone would
    // let one caller spray a stranger's inbox across a signup's slots. Shape is
    // only checked here; commitToSlot's Zod parse remains the authority. A
    // blank or missing email, which a signup can make optional, skips it:
    // without an address nothing is mailed.
    const claimedEmail =
      typeof body === 'object' && body !== null ? (body as { email?: unknown }).email : undefined;
    if (typeof claimedEmail === 'string' && claimedEmail.includes('@')) {
      await consumeRateLimit(db, RateLimits.commitmentPerEmail, normalizeEmail(claimedEmail));
    }
    const result = await commitToSlot(db, slotId, body);
    if (!result.ok) return fail(result.error);

    const { signupSlug, slotAt, repeated, held, ...responseValue } = result.value;
    const { editUrl, links } = commitmentLinks(
      signupSlug,
      responseValue.commitment.id,
      responseValue.editToken,
    );
    // Where a held sign-up goes on, on a site with a page of its own for it.
    const next = held
      ? heldNextPath({
          slug: signupSlug,
          commitmentId: responseValue.commitment.id,
          editToken: responseValue.editToken,
        })
      : null;
    const response = ok(
      { ...responseValue, ...(held ? { held } : {}), editUrl },
      { links: next ? { ...links, next: link(next) } : links },
    );
    // Remembered until a week after the slot, so someone who signs up far
    // ahead, perhaps without an email, can still find their way back.
    rememberNewCommitment(response, req, {
      commitmentId: responseValue.commitment.id,
      token: responseValue.editToken,
      signupId: responseValue.commitment.signupId,
      slotAt,
    });

    // After the response, so a slow mail server never holds up a participant
    // who has already got their slot. Failures are logged, never surfaced. A
    // repeat of a sign-up already made sends nothing: the first one's
    // confirmation went, or the participant gave no email. Its response is
    // the first one's again, cookie and all, since that is what never arrived.
    // Nor does one the site's rule holds: it isn't final yet, and the site
    // sends the confirmation once it is (src/services/held-commitments.ts).
    if (!repeated && !held) {
      after(() =>
        notifyCommitmentCreated(db, responseValue.commitment.id, responseValue.editToken),
      );
    }

    return response;
  });
}
