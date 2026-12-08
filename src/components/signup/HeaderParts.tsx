// Parts of the signup header that never change on the page, rendered by
// `SignupHeader` on the server. The phone's header is a client component, so
// it takes these as nodes rather than rendering them, which keeps them out of
// every signup tab's JavaScript.
import Link from 'next/link';
import { Eye, EyeOff, Repeat } from 'lucide-react';
import { PublicLinkChip } from '@/components/PublicLinkChip';
import type { PublicLinkChipText } from '@/components/share/share-text';
import type { SignupStatus } from '@/schemas/signups';
import { SHEET_ITEM } from './header-buttons';

/** A draft's two sentences under its title. */
export interface DraftLineText {
  /** `organizer.signup.draftLine`: who can see it. */
  onlyYou: string;
  /**
   * `organizer.signup.draftHowPeopleSignUp`: where names go, since the Build
   * tab looks like the page people sign up on but takes no names itself.
   */
  howPeopleSignUp: string;
}

/**
 * Under a draft's title, on a computer and a phone, in place of the public
 * link: the link only says the signup isn't ready yet, so there's nothing
 * to send until it's published. A note in a box like the link's, so it reads
 * as where the signup stands rather than as its description, sized to its
 * text. Each sentence is its own element on its own line, the first darker:
 * run together, the second broke at a different word at each width.
 */
export function DraftLine({ text }: { text: DraftLineText }) {
  return (
    <p className="flex w-fit max-w-full items-start gap-2 rounded-lg border border-surface-sunk bg-surface-raised px-3 py-1.5 text-[13px] leading-5 text-ink-muted">
      <EyeOff size={15} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span>
        <span className="block font-medium text-ink">{text.onlyYou}</span>{' '}
        <span className="block text-pretty">{text.howPeopleSignUp}</span>
      </span>
    </p>
  );
}

/**
 * Under the title on a phone: a draft's line, or the public link with a
 * closed or archived signup's count under it. An open signup's count is in
 * the bar at the bottom, beside Share.
 */
export function PhoneStanding({
  signupId,
  status,
  publicUrl,
  chip,
  spotsTaken,
  draftLine,
}: {
  /** For the chip, which records a copy against the signup. */
  signupId: string;
  status: SignupStatus;
  publicUrl: string;
  /** The chip's words. */
  chip: PublicLinkChipText;
  /** From `spotsTakenLine`; null for a draft. */
  spotsTaken: string | null;
  /** `DraftLine`'s text. */
  draftLine: DraftLineText;
}) {
  if (status === 'draft') return <DraftLine text={draftLine} />;
  return (
    <div className="flex flex-col gap-1.5">
      <PublicLinkChip url={publicUrl} text={chip} signupId={signupId} />
      {status !== 'open' && spotsTaken ? (
        <p className="text-[13px] text-ink-muted">{spotsTaken}</p>
      ) : null}
    </div>
  );
}

/** Preview in a phone's More actions sheet: a new tab, as on a computer. */
export function PhonePreviewItem({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} target="_blank" rel="noreferrer" className={SHEET_ITEM}>
      <Eye size={16} aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}

/**
 * Run it again in a phone's More actions sheet, on a finished signup: the
 * Settings tab's Run it again card, in this tab (`runAgainPath`, `menu`).
 */
export function PhoneRunAgainItem({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={SHEET_ITEM}>
      <Repeat size={16} aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}
