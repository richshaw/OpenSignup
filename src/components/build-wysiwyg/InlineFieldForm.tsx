'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { InlineNote } from '@/components/ui/inline-note';
import { FIELD_TYPE_META } from '../build-shared/fieldTypes';
import {
  FIELD_TYPES,
  LABEL_MAX_LENGTH,
  configFor,
  type FieldType,
} from '@/schemas/slot-field-basics';
import { CURRENCIES, type Currency } from '@/lib/currencies';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { buildLines } from '@/site/build-lines';
import type { BuildField, FieldPatch } from '../build-shared/useBuildState';
import { LengthCount } from './LengthCount';
import { useSignupLanguage } from './signup-language';
import { SiteFieldLine, SiteNewFieldLine } from './site-lines';

/** `field` is the field as it is now, which can change while its form is open. */
type InlineFieldFormMode = { mode: 'edit'; field: BuildField } | { mode: 'create' };

/**
 * What a saved field gets for what the organizer left unset: the name of a
 * field saved without one, and the option a list field starts with (the
 * server needs at least one). Participants read both, so the page passes them
 * in the signup's language, with the currency a money field starts in there.
 */
export type FieldDefaults = { name: string; firstChoice: string; currency: Currency };

type FormValues = { name: string; type: FieldType; currency: Currency; reminder: boolean };

type InlineFieldFormProps = {
  formMode: InlineFieldFormMode;
  defaults: FieldDefaults;
  /** Ref of the field reminders are sent for, or null when they are off. */
  reminderFieldRef: string | null;
  /** Label of that field, for telling the organizer which one holds the reminder. */
  reminderFieldLabel: string | null;
  /**
   * Given a new field's name and config, or only what was changed of a saved
   * one, which can be nothing. `reminder` is whether a saved date field should
   * be the one reminders are sent for. `siteAnswer` is what was answered to a
   * site's own question about a new field.
   */
  onSave: (input: FieldPatch & { reminder?: boolean; siteAnswer?: string }) => void;
  onCancel: () => void;
  onDelete?: () => void;
};

export function InlineFieldForm({
  formMode,
  defaults,
  reminderFieldRef,
  reminderFieldLabel,
  onSave,
  onCancel,
  onDelete,
}: InlineFieldFormProps) {
  const t = useTranslations('organizer.build');
  const { lang } = useSignupLanguage();
  // In the organizer's language, as the form around them is.
  const organizerLocale = useLocale();
  const currencies = useMemo(() => {
    const names = new Intl.DisplayNames(organizerLocale, { type: 'currency' });
    return CURRENCIES.map((code) => ({ code, label: `${code} · ${names.of(code) ?? code}` }));
  }, [organizerLocale]);
  const field = formMode.mode === 'edit' ? formMode.field : undefined;
  const current: FormValues = {
    name: field ? field.name : '',
    type: field ? field.config.fieldType : 'text',
    currency:
      field && field.config.fieldType === 'money' ? field.config.currency : defaults.currency,
    reminder: !!field && reminderFieldRef === field.ref,
  };
  // Only what was typed, picked or ticked here. The rest follows the field, so
  // a form opened while a save is on its way shows what that save changes, and
  // never sends back a value it only showed (#1490).
  const [changed, setChanged] = useState<Partial<FormValues>>({});
  const { name, type, currency, reminder } = { ...current, ...changed };
  // What was answered to a site's own question about a new field of this type,
  // which another type, or another currency, asks again.
  const [siteAnswer, setSiteAnswer] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const reminderTitleId = useId();
  const reminderHelpId = useId();
  const reminderNoteId = useId();
  const lengthHintId = useId();

  // Only one date field per signup carries the reminder. Creating a field
  // never shows the control: the server anchors the first date field itself.
  const showReminder = field && type === 'date';
  const reminderBlocked = reminderFieldRef !== null && !current.reminder;

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  const config = configFor(type, [defaults.firstChoice], currency);
  const save = () => {
    // The box stops at the limit; the cut covers a value set some other way.
    const trimmed = (name.trim() || defaults.name).slice(0, LABEL_MAX_LENGTH);
    // An untouched name can differ once trimmed: only the form trims it.
    const renamed = name !== current.name && trimmed !== current.name;
    const reconfigured =
      type !== current.type || (type === 'money' && currency !== current.currency);
    // When the type changes on an existing field, reset its config to the
    // type's default. Enum options land via the inline EnumPicker, not here:
    // the server schema requires choices.min(1), so an enum field starts with
    // a placeholder option that the organizer renames (or replaces).
    onSave({
      ...((!field || renamed) && { name: trimmed }),
      ...((!field || reconfigured) && { config }),
      ...(showReminder && reminder !== current.reminder && { reminder }),
      ...(!field && siteAnswer !== null && { siteAnswer }),
    });
  };

  const form = (
    <div>
      <div className="-mt-1 mb-2.5">
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('fieldForm.backLabel')}
          className="inline-flex h-6 items-center gap-1 rounded-md border-none bg-transparent px-1 text-[11px] font-medium text-ink-muted hover:bg-surface-raised"
        >
          <ArrowLeft size={11} />
          {t('fieldForm.back')}
        </button>
      </div>

      <label className="mb-1.5 block">
        <span className="text-[11px] font-medium text-ink-muted">{t('fieldForm.name')}</span>
        <input
          ref={nameRef}
          value={name}
          maxLength={LABEL_MAX_LENGTH}
          onChange={(e) => setChanged({ ...changed, name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
          }}
          placeholder={t('fieldForm.namePlaceholder')}
          aria-label={t('fieldForm.nameLabel')}
          aria-describedby={lengthHintId}
          className="mt-0.5 w-full rounded-md border border-surface-sunk bg-white px-2 py-1 text-xs text-ink outline-none focus:border-brand"
        />
        <LengthCount
          length={name.length}
          max={LABEL_MAX_LENGTH}
          hintId={lengthHintId}
          testId="name-count"
        />
      </label>

      <div className="mb-2.5">
        <span className="text-[11px] font-medium text-ink-muted">{t('fieldForm.type')}</span>
        <div className="mt-0.5 grid grid-cols-3 gap-1.5">
          {FIELD_TYPES.map((option) => {
            const TypeIcon = FIELD_TYPE_META[option].icon;
            const active = type === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => {
                  setChanged({ ...changed, type: option });
                  if (option !== type) setSiteAnswer(null);
                }}
                aria-pressed={active}
                className={
                  'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-1 text-[11px] font-medium transition-colors duration-180 ' +
                  (active
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-surface-sunk bg-white text-ink hover:bg-surface-raised')
                }
              >
                <TypeIcon size={10} />
                {t(`fieldType.${option}`)}
              </button>
            );
          })}
        </div>
      </div>

      {type === 'money' && (
        <label className="mb-2.5 block">
          <span className="text-[11px] font-medium text-ink-muted">{t('fieldForm.currency')}</span>
          <select
            value={currency}
            onChange={(e) => {
              setChanged({ ...changed, currency: e.target.value as Currency });
              setSiteAnswer(null);
            }}
            className="mt-0.5 w-full rounded-md border border-surface-sunk bg-white px-2 py-1 text-xs text-ink outline-none focus:border-brand"
          >
            {currencies.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}

      {showReminder && (
        <div className="mb-2.5 border-t border-surface-sunk pt-2.5">
          <label
            className={
              'flex items-start gap-2 ' +
              (reminderBlocked ? 'cursor-not-allowed opacity-[0.55]' : 'cursor-pointer')
            }
          >
            {/*
              Named by the title alone; the helper is a description. Left to
              the wrapping label, the checkbox's name would be both sentences.
            */}
            <input
              type="checkbox"
              checked={reminder}
              disabled={reminderBlocked}
              onChange={(e) => setChanged({ ...changed, reminder: e.target.checked })}
              aria-labelledby={reminderTitleId}
              aria-describedby={reminderBlocked ? reminderNoteId : reminderHelpId}
              className="mt-px h-3.5 w-3.5 shrink-0 rounded border-surface-sunk text-brand focus:ring-1 focus:ring-brand disabled:cursor-not-allowed"
            />
            <span className="flex flex-col gap-0.5">
              <span id={reminderTitleId} className="text-[11px] font-medium text-ink">
                {t('fieldForm.reminder')}
              </span>
              {!reminderBlocked && (
                <span id={reminderHelpId} className="text-[11px] leading-[1.35] text-ink-muted">
                  {t('fieldForm.reminderHelp', { hours: REMINDER_LEAD_HOURS })}
                </span>
              )}
            </span>
          </label>
          {reminderBlocked && (
            <InlineNote id={reminderNoteId} className="mt-2">
              {t.rich('fieldForm.reminderTaken', {
                label: reminderFieldLabel ?? '',
                field: (chunks) => (
                  <strong className="font-medium text-ink" lang={lang}>
                    {chunks}
                  </strong>
                ),
              })}
            </InlineNote>
          )}
        </div>
      )}

      {buildLines && !field ? (
        <SiteNewFieldLine config={config} answer={siteAnswer} onAnswer={setSiteAnswer} />
      ) : null}

      <div className="mt-3 flex items-center justify-between">
        <div>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="cursor-pointer border-none bg-transparent text-[11px] font-medium text-danger hover:underline"
            >
              {t('fieldForm.remove')}
            </button>
          )}
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-surface-sunk bg-white px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface-raised"
          >
            {t('fieldForm.cancel')}
          </button>
          <button
            type="button"
            onClick={save}
            className="rounded-md border border-brand bg-brand px-3 py-1 text-[11px] font-medium text-white hover:bg-brand-hover"
          >
            {field ? t('fieldForm.save') : t('fieldForm.add')}
          </button>
        </div>
      </div>
    </div>
  );
  return buildLines && field ? (
    <>
      {form}
      <SiteFieldLine field={field} />
    </>
  ) : (
    form
  );
}
