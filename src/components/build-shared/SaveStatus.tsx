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

  if (status.kind === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
        <Spinner className="size-3 border-[1.5px]" />
        {build('rail.saving')}
      </span>
    );
  }

  if (status.kind === 'saved') return <SavedNotice>{saveNotice('saved')}</SavedNotice>;

  // A flex item of the Build tab's top bar, the one that gives up room there.
  // On a phone a refusal takes a row of its own under the chip and the Fields
  // button, so it wraps across the bar's width rather than squeezing between
  // them; from sm up it sits between them and wraps there. Saving and Saved
  // are short and stay beside the chip, so the bar keeps its height.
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
