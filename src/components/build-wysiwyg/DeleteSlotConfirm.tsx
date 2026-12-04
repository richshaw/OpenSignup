'use client';

import { useId, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { Popover } from '@/components/ui/Popover';
import type { DeleteOutcome } from '../build-shared/useBuildState';

/** Deletes the slot, forced or not (`deleteRow` in useBuildState). */
export type DeleteSlot = (force: boolean) => Promise<DeleteOutcome>;

/**
 * A slot's Delete. It deletes at once when nobody has signed up; when the
 * server refuses because people have, it holds the spots they hold now, which
 * opens `DeleteSlotConfirm`. Asking from the server's count, not the page's,
 * catches someone who signed up after the page loaded.
 */
export function useDeleteSlot(deleteSlot: DeleteSlot) {
  const [signedUp, setSignedUp] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  async function run(force: boolean) {
    if (pending) return;
    setPending(true);
    const outcome = await deleteSlot(force);
    setPending(false);
    setSignedUp(typeof outcome === 'object' ? outcome.signedUp : null);
  }

  return {
    triggerRef,
    signedUp,
    pending,
    /** What the Delete button does. */
    ask: () => void run(false),
    /** The confirm's Delete slot. */
    confirm: () => void run(true),
    /** The confirm's Keep it, and Escape or a click elsewhere. */
    keep: () => {
      if (!pending) setSignedUp(null);
    },
  };
}

type DeleteSlotConfirmProps = Pick<
  ReturnType<typeof useDeleteSlot>,
  'signedUp' | 'pending' | 'confirm' | 'keep'
> & { triggerRef: RefObject<HTMLButtonElement | null> };

/**
 * Asks, beside the Delete that was pressed, before a slot people have signed
 * up for is deleted with their places. Keep it, the safe choice, has focus.
 * The caller wraps its Delete and this in a `relative` box.
 */
export function DeleteSlotConfirm({
  signedUp,
  pending,
  confirm,
  keep,
  triggerRef,
}: DeleteSlotConfirmProps) {
  const t = useTranslations('organizer.build.deleteSlot');
  const keepRef = useRef<HTMLButtonElement>(null);
  const questionId = useId();
  return (
    <Popover
      open={signedUp !== null}
      onClose={keep}
      triggerRef={triggerRef}
      initialFocusRef={keepRef}
      labelledBy={questionId}
      className="w-72 p-3"
    >
      {/* Escape answers this question only: marked as used, so the open
          slot's editor around it stays open (SlotEditor). The panel's own
          listener then keeps the slot. */}
      <div
        className="space-y-3"
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.preventDefault();
        }}
      >
        <p id={questionId} className="text-sm leading-normal text-ink">
          {t('question', { count: signedUp ?? 0 })}
        </p>
        <div className="flex justify-end gap-2">
          <button
            ref={keepRef}
            type="button"
            disabled={pending}
            onClick={keep}
            className="rounded-lg border border-surface-sunk bg-white px-3 py-1.5 text-xs font-medium transition hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-70"
          >
            {t('keep')}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={confirm}
            className="rounded-lg border border-danger bg-danger px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {t('delete')}
          </button>
        </div>
      </div>
    </Popover>
  );
}
