'use client';

import { useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSiteWords } from '@/lib/use-site-words';
import { FormError, SuccessNotice } from '@/components/ui/form-error';
import { commitmentApiPath } from '@/lib/participant-paths';
import { wasCancelled } from '../../cancelled-message';
import { errorCopyText, participantErrorCopy } from '../../participant-error';
import { Field, NotesAndSpots } from '../../participant-fields';

interface EditFormProps {
  commitmentId: string;
  token: string;
  initialName: string;
  initialNotes: string;
  initialQuantity: number;
  /**
   * The most places this commitment could hold, or `null` on an unlimited
   * slot (see `editLimitsForCommitment`). At 1 there is nothing to change, so
   * the quantity field is left out; above 1 it is the field's `max`.
   */
  maxQuantity: number | null;
  /**
   * Its quantity can't change, because it is only held or the site says so
   * (src/site/edit-page.tsx), so the field is left out.
   */
  lockQuantity?: boolean;
  /** A site's own line beside the Cancel button. */
  beforeCancel?: ReactNode;
  /** A site's own words for the Cancel button. */
  cancelLabel?: string | undefined;
}

export default function EditForm({
  commitmentId,
  token,
  initialName,
  initialNotes,
  initialQuantity,
  maxQuantity,
  lockQuantity = false,
  beforeCancel,
  cancelLabel,
}: EditFormProps) {
  const router = useRouter();
  const t = useTranslations('participant.editForm');
  const tFields = useTranslations('participant.fields');
  const tErrors = useTranslations('participant.errors');
  const tSite = useSiteWords('participant');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // Holding more than the slot now allows can't happen (capacity can't drop
  // below what is taken), but if it did, keep the field so it can be lowered.
  const askQuantity =
    !lockQuantity && (maxQuantity === null || maxQuantity > 1 || initialQuantity > 1);
  // After a capacity error, the server's limit is newer than the page's. Kept
  // here rather than re-read with router.refresh(), which would re-run the
  // page and log another edit-link visit for what was only a failed save.
  const [reportedMax, setReportedMax] = useState<number | null>(null);
  const currentMax = reportedMax ?? maxQuantity;
  // Never below what is already held, or the form could not be saved at all.
  const spotsMax = currentMax === null ? null : Math.max(currentMax, initialQuantity);
  // Said once at the top of the form, as the sign-up sheet says it in its
  // header, rather than on a row of its own under the narrow Spots field.
  const showSpotsMax = askQuantity && spotsMax !== null;
  const spotsMaxId = useId();
  // Beside the Cancel button, or under it on a phone, and still there, under
  // the question, once that is pressed.
  const beforeCancelId = useId();
  const cancelLine = beforeCancel ? (
    <div
      id={beforeCancelId}
      className="order-last min-w-0 basis-full break-words text-sm text-ink-muted sm:order-none sm:flex-1 sm:basis-48"
    >
      {beforeCancel}
    </div>
  ) : null;
  const cancelLineId = cancelLine ? beforeCancelId : undefined;

  /**
   * What a refused save or cancel says. Every error the API sends has a code,
   * and comes after it has undone anything it began, so its copy may say the
   * change didn't happen. An answer without one may come from a proxy after
   * the server made the change, so its copy doesn't say whether it did, only
   * to press the button again, which does no harm if it did.
   */
  function refusalText(failure: { code?: string } | undefined, context: 'save' | 'cancel') {
    if (!failure?.code) return t(`${context}Unreadable`);
    return errorCopyText(participantErrorCopy(failure, context, tErrors, tSite));
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const data = new FormData(e.currentTarget);
    const quantity = data.get('quantity');
    const body = {
      // Trimmed as the sign-up dialog trims it: NameSchema checks its 100
      // characters before trimming, so spaces after a name near the limit
      // would otherwise get it refused. Only spaces still arrive empty and
      // are refused.
      name: String(data.get('name') ?? '').trim(),
      notes: String(data.get('notes') ?? ''),
      // With no quantity field, send none, so saving a name or notes change
      // leaves the quantity exactly as it is.
      ...(quantity === null ? {} : { quantity: Number(quantity) }),
    };
    let res: Response;
    try {
      res = await fetch(commitmentApiPath(commitmentId, token), {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      // No answer came: offline, or the connection dropped, perhaps after the
      // server saved. So the copy doesn't say whether it did, only to save
      // again, which sends the same values.
      setMessage({ kind: 'err', text: t('saveUnreachable') });
      setSaving(false);
      return;
    }
    // A refusal whose answer isn't ours to read, such as an error page from a
    // proxy, reads as null.
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      // Cancelled, or moved to another slot, since this page loaded, most
      // likely in another tab. Every save would be refused, so reload: the
      // page then says which in place of this form. `saving` stays on, so
      // nothing here can be pressed again meanwhile.
      if (wasCancelled(payload?.error)) {
        router.refresh();
        return;
      }
      // `remaining` here is the most this commitment can hold, not the spots
      // still free, so the copy is the edit page's own.
      setMessage({ kind: 'err', text: refusalText(payload?.error, 'save') });
      // Someone else took spots since this page loaded, so the line at the
      // top and the field's max take the error's number.
      const remaining = payload?.error?.details?.remaining;
      if (payload?.error?.code === 'capacity_full' && typeof remaining === 'number') {
        setReportedMax(remaining);
      }
    } else {
      setMessage({ kind: 'ok', text: t('saved') });
      // The refresh brings a fresh maxQuantity, but this form stays mounted,
      // so an older error's number would otherwise keep overriding it.
      setReportedMax(null);
      router.refresh();
    }
    setSaving(false);
  }

  async function handleConfirmCancel() {
    setSaving(true);
    setMessage(null);
    let res: Response;
    try {
      res = await fetch(commitmentApiPath(commitmentId, token), {
        method: 'DELETE',
      });
    } catch {
      // As for a save: the cancel may have gone through, and cancelling a
      // cancelled spot succeeds.
      setMessage({ kind: 'err', text: t('cancelUnreachable') });
      setConfirmingCancel(false);
      setSaving(false);
      return;
    }
    if (res.ok) {
      // Reload rather than go back to the sheet, whose banner may name another
      // sign-up this browser holds: the page then says the spot was cancelled
      // and links back. `saving` stays on until it does.
      router.refresh();
      return;
    }
    const payload = await res.json().catch(() => null);
    setMessage({ kind: 'err', text: refusalText(payload?.error, 'cancel') });
    setConfirmingCancel(false);
    setSaving(false);
  }

  return (
    <form
      onSubmit={handleSave}
      className="space-y-5 rounded-xl border border-surface-sunk bg-white p-6"
    >
      {showSpotsMax ? (
        <p id={spotsMaxId} className="text-sm text-ink-muted">
          {t('spotsMax', { max: spotsMax })}
        </p>
      ) : null}
      <Field label={tFields('name')} type="text" name="name" required defaultValue={initialName} />
      <NotesAndSpots
        notes={{ defaultValue: initialNotes }}
        spots={
          askQuantity
            ? {
                max: spotsMax ?? undefined,
                defaultValue: initialQuantity,
                describedBy: showSpotsMax ? spotsMaxId : undefined,
              }
            : undefined
        }
      />
      {message?.kind === 'ok' ? (
        <SuccessNotice>{message.text}</SuccessNotice>
      ) : message ? (
        <FormError>{message.text}</FormError>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {confirmingCancel ? (
          <div
            role="alertdialog"
            aria-label={t('confirmCancel')}
            aria-describedby={cancelLineId}
            className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-danger/10 px-3 py-2 text-sm"
          >
            <span className="font-medium text-danger">{t('cancelQuestion')}</span>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmingCancel(false)}
                disabled={saving}
                className="rounded-lg border border-surface-sunk bg-white px-3 py-1.5 text-xs font-medium transition disabled:opacity-50"
              >
                {t('keep')}
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={saving}
                className="rounded-lg bg-danger px-3 py-1.5 text-xs font-medium text-white transition disabled:opacity-50"
              >
                {saving ? t('cancelling') : t('yesCancel')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setConfirmingCancel(true)}
              disabled={saving}
              aria-describedby={cancelLineId}
              className="rounded-lg border border-surface-sunk px-4 py-2 text-sm font-medium text-danger transition disabled:opacity-50"
            >
              {cancelLabel || t('cancel')}
            </button>
            {cancelLine}
            <button
              type="submit"
              disabled={saving}
              className="ml-auto rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-50"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </>
        )}
        {confirmingCancel ? cancelLine : null}
      </div>
    </form>
  );
}
