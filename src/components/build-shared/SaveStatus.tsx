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
        <Spinner className="size-3 shrink-0 border-[1.5px]" />
        {build('rail.saving')}
      </span>
    );
  }

  if (status.kind === 'saved') return <SavedNotice>{saveNotice('saved')}</SavedNotice>;

  return (
    <span className="inline-flex min-w-0 items-start gap-1.5 text-xs text-danger" role="status">
      {/* Top-aligned with the first line, so it stays beside the start of a
          message that wraps. */}
      <AlertCircle size={12} className="mt-0.5 shrink-0" />
      <span className="min-w-0">{saveErrorMessage(status, { build, errors, site })}</span>
    </span>
  );
}
