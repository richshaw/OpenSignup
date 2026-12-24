'use client';

import { AlertCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSiteWords } from '@/lib/use-site-words';
import { SavedNotice } from '@/components/ui/save-notice';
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
  // each save; where the room runs out, as in German on a 320px phone, their
  // text cuts short instead. On a phone a refusal takes a row of its own
  // under the chip and the Fields button, so it wraps across the bar's width
  // rather than squeezing between them; from sm up it sits between them and
  // wraps there.
  if (status.kind === 'saving') {
    return (
      <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-xs text-ink-soft">
        <Spinner className="size-3 shrink-0 border-[1.5px]" />
        <span className="truncate">{build('rail.saving')}</span>
      </span>
    );
  }

  if (status.kind === 'saved') {
    return (
      <span className="flex min-w-0 flex-1">
        <SavedNotice oneLine>{saveNotice('saved')}</SavedNotice>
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
