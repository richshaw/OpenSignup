'use client';

import { useId } from 'react';
import { currencySign } from '@/lib/money';
import { FIELD_VALUE_INPUT_CLASS, type FieldValueInput } from '../build-shared/fieldTypes';
import { useSignupLanguage } from './signup-language';

type ValueInputProps = Omit<React.ComponentProps<'input'>, keyof FieldValueInput | 'className'> &
  FieldValueInput;

/**
 * The boxed input a field's value is typed into (`fieldValueControl`), in a
 * slot editor's cell and in a group's heading. An amount of money has its
 * currency's sign in the box with it, on the side the signup's language writes
 * it: the same sign, in the same place, as the row and the signup's page show.
 */
export function ValueInput({ currency, ...input }: ValueInputProps) {
  const { locale, lang } = useSignupLanguage();
  const signId = useId();
  if (!currency) return <input {...input} className={FIELD_VALUE_INPUT_CLASS} />;

  const { text, after } = currencySign(currency, locale);
  const sign = (
    <span
      id={signId}
      lang={lang}
      // Pressing the sign mustn't take focus from the input: in a group's
      // heading that would end the edit.
      onMouseDown={(e) => e.preventDefault()}
      className="shrink-0 cursor-text select-none text-ink-soft"
    >
      {text}
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-surface-sunk bg-white px-2.5 text-[13px] text-ink focus-within:border-brand">
      {!after && sign}
      <input
        {...input}
        aria-describedby={signId}
        className="min-w-0 flex-1 border-none bg-transparent p-0 py-1.5 outline-none"
      />
      {after && sign}
    </span>
  );
}
