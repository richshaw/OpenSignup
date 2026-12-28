'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import { buildIcs, calendarFileName } from '@/lib/ics';

/**
 * The two buttons someone keeps their spot with: Add to calendar, and Save
 * your link or Copy link. The sign-up sheet shows them once a sign-up is made,
 * and so can a page of a site's own where a held one becomes final
 * (`src/site/held-next.ts`). Its text is the `participant.saveSpot` section, in
 * the signup's language, which the page gives `ClientMessages`.
 */
export function SaveSpot({
  slug,
  signupTitle,
  slotTitle,
  slotName,
  slotAt,
  slotHasTime,
  slotEndAt,
  commitmentId,
  editUrl,
  emailed,
}: {
  slug: string;
  signupTitle: string;
  /** The slot's title alone, which the calendar event and its file are named after. */
  slotTitle: string;
  /** The slot's name for reading, group and every value (`slotDisplayName`). */
  slotName: string;
  /** Null for a slot with no date, which leaves out Add to calendar. */
  slotAt: string | null;
  /**
   * Whether the slot carries a time of its own. A date-only slot's `slotAt` is
   * a noon-UTC anchor (see `extractSlotAt`), not a time anyone typed, so its
   * calendar event is an all-day one.
   */
  slotHasTime: boolean;
  /** When the slot ends, so its calendar event does too. */
  slotEndAt: string | null;
  commitmentId: string;
  /** The link that changes or cancels the spot, absolute. */
  editUrl: string;
  /** Whether an email took them the link. Without one, the button copies it. */
  emailed: boolean;
}) {
  const t = useTranslations('participant.saveSpot');
  // Both buttons copy the same link and only one is on screen at a time, so one
  // hook covers them. It owns the "Link copied" window, and clears the previous
  // timer on a second copy — the hand-written versions here did not.
  const linkCopy = useClipboardCopy();
  // What happened to the last Copy link, said in a live region.
  const [copyFailed, setCopyFailed] = useState(false);
  // Save your link and Copy link each say "Link copied" on themselves after a copy.
  const linkCopied = linkCopy.copied && !copyFailed;

  function handleDownloadIcs() {
    if (!slotAt) return;
    const ics = buildIcs({
      uid: `${commitmentId}@opensignup.org`,
      title: t('calendarTitle', { title: signupTitle, slot: slotTitle }),
      description: t('calendarDescription', { url: editUrl }),
      url: editUrl,
      start: new Date(slotAt),
      end: slotEndAt ? new Date(slotEndAt) : null,
      allDay: !slotHasTime,
    });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = calendarFileName(slug, slotTitle);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  // The link changes or cancels this person's spot, so the share sheet is for
  // keeping it (Notes, a message to yourself or a partner), not for telling
  // the group: the button and the text it fills in both say so, and the text
  // says to keep the link private in every language (tested for each).
  async function handleShare() {
    const shareData = {
      title: signupTitle,
      text: t('shareText', { slot: slotName }),
      url: editUrl,
    };
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (typeof nav.share === 'function') {
      try {
        await nav.share(shareData);
        return;
      } catch {
        // user cancelled or share failed; fall through to copy
      }
    }
    // last resort: if the clipboard refuses, do nothing — the link is on screen
    await linkCopy.copy(editUrl);
  }

  // Someone without an email gets Copy link, not Save your link: the link is how
  // they change or cancel, and a share sheet invites them to post it.
  async function handleCopy() {
    // No clipboard over plain HTTP, or the browser refused: say so in the region.
    setCopyFailed(!(await linkCopy.copy(editUrl)));
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {slotAt ? (
          <button
            type="button"
            onClick={handleDownloadIcs}
            className="flex-1 rounded-lg border border-surface-sunk px-3 py-2 text-sm font-medium transition hover:bg-surface-raised"
          >
            {t('addToCalendar')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={emailed ? handleShare : handleCopy}
          className="flex-1 rounded-lg border border-surface-sunk px-3 py-2 text-sm font-medium transition hover:bg-surface-raised"
        >
          {linkCopied ? t('linkCopied') : emailed ? t('saveYourLink') : t('copyLink')}
        </button>
      </div>
      {emailed ? null : (
        // In the page from the start, so a screen reader hears it
        // change. Not display:none while empty, which would stop that.
        // A copy shows on the button itself, so only the failure, which
        // says what to do next, shows here on screen.
        <p role="status" className={copyFailed ? 'mt-2 text-sm text-ink-muted' : 'sr-only'}>
          {copyFailed ? t('copyFailed') : linkCopied ? t('copied') : null}
        </p>
      )}
    </div>
  );
}
