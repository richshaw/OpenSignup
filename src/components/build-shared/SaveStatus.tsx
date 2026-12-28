'use client';

import { AlertCircle, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSiteWords } from '@/lib/use-site-words';
import { Spinner } from '@/components/ui/spinner';
import { saveErrorMessage } from './save-error-message';
import type { SaveStatus } from './useBuildState';

type SaveStatusProps = {
  status: SaveStatus;
};

export function SaveStatus({ status }: SaveStatusProps) {
  const build = useTranslations('organizer.build');
  const errors = useTranslations('organizer.errors');
  const saveNotice = useTranslations('organizer.saveNotice');
  const site = useSiteWords('organizer');
  if (status.kind === 'idle') return null;

  // A flex item of the Build tab's top bar, the one that gives up room there.
  // Saving and Saved stay beside the chip, with no width of their own to
  // claim (basis 0), so the bar never wraps for them and keeps its height on
  // each save. Where the room runs out, as in German on a 320px phone, the
  // word drops out whole and its icon shows alone, never a cut-off word: the
  // word can't break, so it wraps to a second line, which the notice's
  // one-line height clips. Screen readers still read it. (Saved looks as
  // SavedNotice does elsewhere, which can't drop its word.) A tooltip
  // wouldn't do instead, since a phone has no hover. On a phone a refusal
  // takes a row of its own under the chip and the Fields button, so it wraps
  // across the bar's width rather than squeezing between them; from sm up it
  // sits between them and wraps there.
  if (status.kind !== 'error') {
    const saving = status.kind === 'saving';
    return (
      <span
        className={`flex h-4 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden text-xs leading-4 ${saving ? 'text-ink-soft' : 'font-semibold text-success'}`}
      >
        {/* Each icon's margins make its line the full 16px, so a word that
            has dropped to the next line starts below the clip. */}
        {saving ? (
          <Spinner className="my-0.5 size-3 shrink-0 border-[1.5px]" />
        ) : (
          <Check size={11} className="my-[2.5px] shrink-0" />
        )}
        <span className="whitespace-nowrap">
          {saving ? build('rail.saving') : saveNotice('saved')}
        </span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex min-w-0 flex-1 items-start gap-1.5 text-xs text-danger max-sm:order-last max-sm:basis-full"
      role="status"
    >
      {/* Top-aligned with the first line, so it stays beside the start of a
          message that wraps. */}
      <AlertCircle size={12} className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">
        {saveErrorMessage(status, { build, errors, site })}
      </span>
    </span>
  );
}
