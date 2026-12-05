'use client';

import { lazy, Suspense, useEffect, useState } from 'react';
import { Banner } from '@/components/banner';
import { useDismissibleQueryFlag } from '@/hooks/useDismissibleQueryFlag';
import type { CatalogLocale } from '@/i18n/config';
import type { messagesFor } from '@/i18n/translator';
import { AI_DRAFT_WARNINGS_KEY_PREFIX, clearAiDraft, withStorage } from './ai-draft-storage';

// Worded in the browser, from codes kept in the tab's storage, so they need
// the messages provider. Only a draft with warnings loads it. If its code
// won't load, as when a deploy has replaced it since the page opened, the
// warnings are left out rather than taking the signup's page down.
const AiDraftWarnings = lazy(() =>
  import('./AiDraftWarnings').then(
    (m) => ({ default: m.AiDraftWarnings }),
    () => ({ default: () => null }),
  ),
);

/**
 * The banner on a draft Magic Compose just made (`?aiDraft=1`), with what it
 * changed in the AI's draft, if anything, and a link to try again from the
 * description. Its text is worded by the signup's layout, and the warnings in
 * the browser from `warningMessages`, both in the organizer's language
 * (`locale`). Once it's dismissed, or the signup isn't a draft, the tab
 * forgets what it kept for the draft.
 */
export function AiDraftBanner({
  signupId,
  signupStatus,
  text,
  redraft,
  locale,
  warningMessages,
}: {
  signupId: string;
  signupStatus: string;
  /** The banner's title (with the draft's counts), body and ✕'s name. */
  text: { title: string; body: string; dismiss: string };
  /** "Change your description", to New signup with `?redraft=`; none while Magic Compose is off. */
  redraft?: { href: string; label: string };
  locale: CatalogLocale;
  /** `organizer.aiDraft.warnings`, for `AiDraftWarnings`; none for a signup that isn't a draft. */
  warningMessages: ReturnType<typeof messagesFor> | null;
}) {
  const [shown, dismiss] = useDismissibleQueryFlag('aiDraft');
  const [kept, setKept] = useState<unknown[]>([]);

  useEffect(() => {
    if (signupStatus !== 'draft') {
      clearAiDraft(signupId);
      return;
    }
    if (!shown) return;
    setKept(readAiDraftWarnings(signupId));
  }, [shown, signupId, signupStatus]);

  if (signupStatus !== 'draft' || !shown) return null;

  const onDismiss = () => {
    clearAiDraft(signupId);
    dismiss();
  };

  return (
    <div className="flex flex-col gap-3">
      <Banner
        kind="aiDraft"
        title={text.title}
        body={text.body}
        link={redraft}
        onDismiss={onDismiss}
        dismissLabel={text.dismiss}
      />
      {kept.length > 0 && warningMessages && (
        <Suspense fallback={null}>
          <AiDraftWarnings locale={locale} messages={warningMessages} kept={kept} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * What the tab kept for a draft, unchecked: the warnings box shows only the
 * entries that are warnings it knows (`isDraftWarning`), so an English
 * sentence kept by a tab opened before warnings had codes is left out there.
 * Checked there rather than here, so the check loads only with the box.
 */
export function readAiDraftWarnings(signupId: string): unknown[] {
  return withStorage([], (s) => {
    const raw = s.getItem(AI_DRAFT_WARNINGS_KEY_PREFIX + signupId);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  });
}
