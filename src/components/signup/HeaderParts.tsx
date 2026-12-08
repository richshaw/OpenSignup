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
 * to send until it's published. A crossed-out eye, then both sentences run
 * together on one line where there's room, so it reads as where the signup
 * stands rather than as its description. Each sentence is its own element.
 */
export function DraftLine({ text }: { text: DraftLineText }) {
  return (
    <p className="flex items-start gap-2 text-[13px] leading-5 text-ink-muted">
      <EyeOff size={15} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="text-pretty">
        <span>{text.onlyYou}</span> <span>{text.howPeopleSignUp}</span>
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
