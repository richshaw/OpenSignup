'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Check, Copy, Hash, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  FIELD_TYPE_META,
  FIELD_VALUE_INPUT_CLASS,
  fieldValueControl,
} from '../build-shared/fieldTypes';
import { InlineNote } from '@/components/ui/inline-note';
import { signupTabPath } from '@/lib/organizer-paths';
import { SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';
import { TimeSelect } from '../build-shared/TimeSelect';
import { EnumPicker } from './EnumPicker';
import { useSignupLanguage } from './signup-language';
import { useSlotPeople } from './useSlotPeople';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';

type SlotEditorProps = {
  /** The signup the slot is on, for the note's link to its Responses tab. */
  signupId: string;
  row: BuildRow;
  /**
   * The editor's accessible name, for the slot it edits ("Editing slot —
   * Cupcakes"), so its Duplicate, Delete and Done are heard with their slot.
   */
  label: string;
  fields: BuildField[];
  /** Focus the first field's control when the editor opens. */
  focusOnOpen?: boolean;
  /** Called once the editor has taken focus, so the request can be cleared. */
  onFocused?: () => void;
  /** Spots taken on this slot when the page loaded (`committedBySlot`). */
  taken: number;
  /**
   * Whether the people holding this slot are emailed when its date or time
   * changes: the signup sends reminders. The change email follows the same
   * switch (src/jobs/slot-changes.ts).
   */
  remindersOn: boolean;
  /**
   * A save has moved the slot since the page loaded, with reminders on, so
   * the people holding it are to be emailed once it settles
   * (`slotMoved` in useBuildState).
   */
  moved?: boolean;
  /**
   * The spots the server said were taken when it refused this slot's Spots
   * number, until Spots changes again (`capacityRefusal` in useBuildState).
   */
  refusedTaken?: number;
  onCellChange: (fieldRef: string, value: string) => void;
  onCapacity: (capacity: number | null) => void;
  /** Append `value` to the field's enum choices config. Only called for enum cells. */
  onAddEnumOption: (fieldId: string, value: string) => void;
  /** The slot's place in its group, from 1, and how many slots the group has. */
  position: number;
  groupSize: number;
  /**
   * Move up or Move down: swap places with the slot before or after it in its
   * group. Not called at that end of the group.
   */
  onMove: (direction: 'up' | 'down') => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Done, or Escape in any of the editor's boxes. */
  onClose: () => void;
};

/**
 * A link in the note. The darker blue, as Done is, for AA on the note's tint
 * at this size.
 */
const NOTE_LINK_CLASS = 'font-medium text-brand-hover underline';

/** A line of the note's list of people. */
const NOTE_ITEM_CLASS = 'flex min-h-6 items-center [overflow-wrap:anywhere]';

/** What the editor's status line last said about a move. */
type MoveNote = 'movedTo' | 'atTop' | 'atBottom' | null;

const EDITOR_ACTION_CLASS =
  'inline-flex items-center gap-1 rounded-md border-none bg-transparent px-1.5 py-1 text-[11px] font-medium';

/**
 * Move up and Move down: dimmed, and still focusable, at their end of the
 * group. On a phone they're arrows alone, at least 24px square, so the
 * header's buttons fit on one line; their words stay as their names.
 */
const MOVE_CLASS = `${EDITOR_ACTION_CLASS} min-h-6 min-w-6 justify-center text-ink-muted hover:bg-surface-raised hover:text-ink aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-muted`;

/**
 * Inline accordion editor for a single slot. Auto-fit grid keeps small
 * schemas tight while letting wider schemas wrap naturally. Spots takes a
 * row of its own, so its hint can sit on one line beside the box rather
 * than wrapping in whatever part of a row the fields leave over.
 */
export function SlotEditor({
  signupId,
  row,
  label,
  fields,
  focusOnOpen = false,
  onFocused,
  taken,
  remindersOn,
  moved = false,
  refusedTaken,
  onCellChange,
  onCapacity,
  onAddEnumOption,
  position,
  groupSize,
  onMove,
  onDuplicate,
  onDelete,
  onClose,
}: SlotEditorProps) {
  const t = useTranslations('organizer.build');
  const { locale, lang } = useSignupLanguage();
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusOnOpen) return;
    gridRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    onFocused?.();
  }, [focusOnOpen, onFocused]);

  // Move up and Move down, the keyboard's way to reorder slots (the grip is
  // for dragging only). Each says on the status line where the slot went, or
  // that it's already at that end. At an end its button is aria-disabled,
  // not disabled, so focus stays on it rather than dropping to the page.
  const [moveNote, setMoveNote] = useState<MoveNote>(null);
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  // The button pressed, to put focus back on once the move has rendered, if
  // it was lost: React keeps the editor mounted, but on a move down it
  // re-inserts the editor's node at the slot's new place. Chromium keeps
  // focus through that; this is for a browser that drops it.
  const refocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const button = refocus.current;
    if (!button) return;
    refocus.current = null;
    if (document.activeElement !== button) button.focus();
  });
  const atTop = position <= 1;
  const atBottom = position >= groupSize;
  const move = (direction: 'up' | 'down') => {
    const atEnd = direction === 'up' ? atTop : atBottom;
    if (atEnd) {
      setMoveNote(direction === 'up' ? 'atTop' : 'atBottom');
      return;
    }
    refocus.current = direction === 'up' ? upRef.current : downRef.current;
    setMoveNote('movedTo');
    onMove(direction);
  };

  const spotsHelpId = useId();
  // The wait the worker keeps before it emails (src/jobs/notify-rules.ts).
  const movedNote = t('editor.moved', { taken, minutes: SLOT_CHANGE_SETTLE_MINUTES });
  // Deleting the slot tells nobody, so the note names who it would take off,
  // for the organizer to tell them: the first few, each linked to their
  // email if they gave one, and a link to the Responses tab for the rest.
  // Until the names have come, or if they can't, it says only how many.
  const named = useSlotPeople(row.id, taken > 0);
  const people = named?.people ?? [];
  const total = named?.total ?? 0;
  const reminders = remindersOn ? 'on' : 'off';
  const minutes = SLOT_CHANGE_SETTLE_MINUTES;
  const note =
    remindersOn && moved
      ? people.length
        ? t('editor.movedNamed', { taken, minutes, people: total })
        : movedNote
      : people.length
        ? t('editor.signedUpNamed', { taken, reminders, people: total })
        : t('editor.signedUp', { taken, reminders });
  // Spots below the spots taken: the server's count once it has refused the
  // number, else, while one is typed, the count the page loaded. The save is
  // still sent, since people may have signed up or cancelled since.
  const needs = refusedTaken ?? (row.capacity !== null && row.capacity < taken ? taken : undefined);
  const needsNote = needs === undefined ? null : t('editor.needsSpots', { taken: needs });
  return (
    <div
      role="group"
      aria-label={label}
      // Escape closes the editor as Done does, its edits kept: they save as
      // they're typed. Not when a control inside has used the key itself, as
      // a list's menu or its box for a new item does to close only that.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      className="px-3.5 pb-3.5 pt-3"
      data-testid={`slot-editor-${row.id}`}
      // Where BuildWysiwyg finds the editor, and each field's box in it, to
      // put focus in when Publish's check opens this slot.
      data-slot-editor={row.id}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {/* Not on a phone, where it would push the buttons onto a second
            line. The open editor is plain to see there, and its group's name
            says the same to a screen reader. */}
        <span className="hidden text-[10px] font-bold uppercase tracking-[0.08em] text-ink-soft sm:inline">
          {t('editor.title')}
        </span>
        <div className="ml-auto flex flex-wrap justify-end gap-0.5 sm:gap-1">
          <button
            ref={upRef}
            type="button"
            onClick={() => move('up')}
            aria-disabled={atTop}
            className={MOVE_CLASS}
          >
            <ArrowUp size={11} />
            <span className="sr-only sm:not-sr-only">{t('editor.moveUp')}</span>
          </button>
          <button
            ref={downRef}
            type="button"
            onClick={() => move('down')}
            aria-disabled={atBottom}
            className={MOVE_CLASS}
          >
            <ArrowDown size={11} />
            <span className="sr-only sm:not-sr-only">{t('editor.moveDown')}</span>
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className={`${EDITOR_ACTION_CLASS} text-ink-muted hover:bg-surface-raised hover:text-ink`}
          >
            <Copy size={11} />
            {t('editor.duplicate')}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className={`${EDITOR_ACTION_CLASS} text-danger hover:bg-danger/10`}
          >
            <Trash2 size={11} />
            {t('editor.delete')}
          </button>
          {/* The darker blue: the brand's own is 4.4:1 on the open editor's
              grey, under AA's 4.5:1 for text this small. */}
          <button
            type="button"
            onClick={onClose}
            className={`${EDITOR_ACTION_CLASS} text-brand-hover hover:bg-brand-soft`}
          >
            <Check size={11} />
            {t('editor.done')}
          </button>
        </div>
      </div>
      {/* Where a move took the slot, for a screen reader: on screen the slot
          itself has moved. */}
      <p role="status" className="sr-only">
        {moveNote === 'movedTo'
          ? t('editor.movedTo', { position, count: groupSize })
          : moveNote
            ? t(`editor.${moveNote}`)
            : ''}
      </p>
      {needsNote !== null ? (
        <InlineNote tone="warning" className="mb-2.5">
          {needsNote}
        </InlineNote>
      ) : (
        taken > 0 && (
          <InlineNote className="mb-2.5">
            {note}
            {people.length > 0 && (
              // A line each, 24px apart, so each email link is a target a
              // finger can pick out. What a participant gave stays as
              // written, unmarked, like the Responses tab's names, and
              // wraps anywhere: a name typed as an email has no spaces, and
              // on a phone would push the page sideways.
              <ul className="mt-1">
                {people.map((p) => (
                  <li key={p.id} className={NOTE_ITEM_CLASS}>
                    {p.email ? (
                      <a href={`mailto:${p.email}`} className={NOTE_LINK_CLASS}>
                        {p.name}
                      </a>
                    ) : (
                      p.name
                    )}
                  </li>
                ))}
                {total > people.length && (
                  <li className={NOTE_ITEM_CLASS}>
                    <Link href={signupTabPath(signupId, 'responses')} className={NOTE_LINK_CLASS}>
                      {t('editor.andMore', { count: total - people.length })}
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </InlineNote>
        )
      )}
      {/* A note's new text isn't announced, so the Spots warning and the
          moved line are said here too, once, when they appear: the note
          itself stays a note rather than a live region read out whole on
          every change. */}
      <span role="status" className="sr-only">
        {needsNote ?? (taken > 0 && remindersOn && moved ? movedNote : '')}
      </span>
      <div ref={gridRef} className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5">
        {fields.map((f) => {
          const fieldType = f.config.fieldType;
          const TypeIcon = FIELD_TYPE_META[fieldType].icon;
          // A list cell is a div, not a label. A label passes every click inside
          // it on to its first control, the picker's trigger. Picking an option
          // or "Add to list" removes the clicked button before the browser checks
          // where the click came from, so the click reached the trigger too:
          // picking reopened the menu, and "Add to list" closed its input as
          // soon as it appeared. The trigger has its own aria-label.
          const control = fieldValueControl(f.config);
          const Cell = control.kind === 'enum' ? 'div' : 'label';
          return (
            <Cell
              key={f.id}
              data-field-ref={f.ref}
              className="flex flex-col gap-1 text-[11px] text-ink-muted"
            >
              <span className="inline-flex items-center gap-1" lang={lang}>
                <TypeIcon size={10} className="text-ink-soft" />
                {f.name}
              </span>
              {control.kind === 'enum' ? (
                <EnumPicker
                  value={row.values[f.ref] ?? ''}
                  options={control.choices}
                  ariaLabel={t('editor.value', { field: f.name })}
                  lang={lang}
                  onChange={(v) => onCellChange(f.ref, v)}
                  onAddOption={(v) => onAddEnumOption(f.id, v)}
                />
              ) : control.kind === 'time' ? (
                <TimeSelect
                  value={row.values[f.ref] ?? ''}
                  onChange={(v) => onCellChange(f.ref, v)}
                  noTimeLabel={t('editor.noTime')}
                  locale={locale}
                  className={FIELD_VALUE_INPUT_CLASS}
                  aria-label={t('editor.value', { field: f.name })}
                />
              ) : (
                <input
                  {...control.input}
                  placeholder={t(`placeholder.${control.fieldType}`)}
                  value={row.values[f.ref] ?? ''}
                  onChange={(e) => onCellChange(f.ref, e.target.value)}
                  className={FIELD_VALUE_INPUT_CLASS}
                  aria-label={t('editor.value', { field: f.name })}
                />
              )}
            </Cell>
          );
        })}
        <label className="col-span-full flex flex-col gap-1 text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <Hash size={10} className="text-ink-soft" />
            {t('editor.spots')}
          </span>
          <span className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              value={row.capacity ?? ''}
              placeholder={t('editor.noLimit')}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onCapacity(null);
                  return;
                }
                const parsed = parseInt(raw, 10);
                onCapacity(Math.max(1, Number.isFinite(parsed) ? parsed : 1));
              }}
              aria-label={t('editor.spots')}
              aria-describedby={spotsHelpId}
              // Wide enough for its placeholder in every catalog language,
              // beside the room Chrome keeps for the arrows: Swedish
              // "Obegränsat" needs 73px of text where English "No limit"
              // needs 46px, and the 80px box cut it off.
              className="w-28 shrink-0 rounded-md border border-surface-sunk bg-white px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-brand"
            />
            <span id={spotsHelpId} className="min-w-0 text-[11px] text-ink-soft">
              {t('editor.spotsHelp')}
            </span>
          </span>
        </label>
      </div>
    </div>
  );
}
