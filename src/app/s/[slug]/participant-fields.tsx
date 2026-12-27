import type { InputHTMLAttributes, Ref } from 'react';
import { useTranslations } from 'next-intl';
import { NOTES_MAX_LENGTH, QUANTITY_MAX } from '@/lib/participant-limits';

const INPUT_CLASS =
  'focus:border-brand focus:ring-brand w-full rounded-lg border border-surface-sunk px-4 py-3 focus:outline-none focus:ring-1';

/**
 * A labelled text box on the sign-up sheet or the edit page. Anything said
 * about the box goes after this, not inside it: inside the label it would
 * become part of the box's name.
 */
export function Field({
  label,
  className = 'block',
  inputRef,
  ...input
}: {
  label: string;
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={className}>
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <input ref={inputRef} {...input} className={INPUT_CLASS} />
    </label>
  );
}

/**
 * Notes, and beside it the Spots box when `spots` is given. A slot with one
 * place open (or a sign-up that can only hold one) has nothing to ask, so its
 * form leaves `spots` out and sends no quantity of its own. Their labels come
 * from `participant.fields`, which both forms' pages give `ClientMessages`.
 */
export function NotesAndSpots({
  notes,
  spots,
}: {
  notes: { defaultValue?: string; placeholder?: string };
  spots?: { max: number | undefined; defaultValue: number; describedBy: string | undefined };
}) {
  const t = useTranslations('participant.fields');
  // A slot can have more spots open, or no limit, but one sign-up can't ask for
  // more than this.
  const quantityMax = Math.min(spots?.max ?? QUANTITY_MAX, QUANTITY_MAX);
  return (
    <div className={spots ? 'grid grid-cols-[1fr_auto] gap-3' : undefined}>
      <Field label={t('notes')} type="text" name="notes" maxLength={NOTES_MAX_LENGTH} {...notes} />
      {spots ? (
        <Field
          label={t('spots')}
          className="block w-20"
          type="number"
          name="quantity"
          required
          min={1}
          max={quantityMax}
          defaultValue={spots.defaultValue}
          aria-describedby={spots.describedBy}
        />
      ) : null}
    </div>
  );
}
