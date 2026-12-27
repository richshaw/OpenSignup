'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Hash, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  FIELD_TYPE_META,
  FIELD_VALUE_INPUT_CLASS,
  fieldValueControl,
} from '../build-shared/fieldTypes';
import { InlineNote } from '@/components/ui/inline-note';
import { SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';
import { buildLines } from '@/site/build-lines';
import { TimeRangeSelect } from '../build-shared/TimeRangeSelect';
import { EnumPicker } from './EnumPicker';
import { useSignupLanguage } from './signup-language';
import { SiteCellLine } from './site-lines';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';

type SlotEditorProps = {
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
   * How many of `taken` were only held: nobody emails the people holding those
   * about a new date or time until their site confirms them (`notifiableRules`
   * in src/jobs/notify-rules.ts). Deleting the slot takes them all the same.
   */
  held?: number;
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
 * The fields' grid: as many columns as fit, each at least 160px, or 240px
 * where a Time field is among them (`slot-fields-timed` in
 * tailwind.config.ts). A Time cell holds two lists, its start and its end,
 * which need about 230px side by side in English and Swedish. With four or
 * more fields every computer's columns were 204px (the sheet's width is set by
 * `sheetMaxWidthClass`), so the end always went under its start. Now What,
 * Date, Time and Where make two rows of two, each Time on one line. German
 * needs 261px, so it still stacks in the three-field sheet's 241px columns
 * (`TimeRangeSelect`'s `CELL_ROW`). A Time field's lists are the only
 * `<select>` in the editor (a List field's picker, `EnumPicker`, is a
 * button), so the grid asks in CSS, with `:has(select)`, rather than the page
 * shipping a check of the fields.
 */
const FIELD_GRID = 'grid grid-cols-slot-fields gap-2.5 has-[select]:grid-cols-slot-fields-timed';

/**
 * Inline accordion editor for a single slot. Auto-fit grid keeps small
 * schemas tight while letting wider schemas wrap naturally. Spots takes a
 * row of its own, so its hint can sit on one line beside the box rather
 * than wrapping in whatever part of a row the fields leave over.
 */
export function SlotEditor({
  row,
  label,
  fields,
  focusOnOpen = false,
  onFocused,
  taken,
  held = 0,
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
  const emailed = taken - held;
  // Nobody is emailed about a move when every spot is only held.
  const willEmailMove = remindersOn && moved && emailed > 0;
  const movedNote =
    held > 0
      ? t('editor.movedHeld', { emailed, minutes: SLOT_CHANGE_SETTLE_MINUTES })
      : t('editor.moved', { taken, minutes: SLOT_CHANGE_SETTLE_MINUTES });
  const signedUpNote =
    held > 0 && remindersOn
      ? t('editor.signedUpHeld', { taken, emailed })
      : t('editor.signedUp', { taken, reminders: remindersOn ? 'on' : 'off' });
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
          <InlineNote className="mb-2.5">{willEmailMove ? movedNote : signedUpNote}</InlineNote>
        )
      )}
      {/* A note's new text isn't announced, so the Spots warning and the
          moved line are said here too, once, when they appear: the note
          itself stays a note rather than a live region read out whole on
          every change. */}
      <span role="status" className="sr-only">
        {needsNote ?? (willEmailMove ? movedNote : '')}
      </span>
      <div ref={gridRef} className={FIELD_GRID}>
        {fields.map((f) => {
          const fieldType = f.config.fieldType;
          const TypeIcon = FIELD_TYPE_META[fieldType].icon;
          // A list cell is a div, not a label. A label passes every click inside
          // it on to its first control, the picker's trigger. Picking an option
          // or "Add to list" removes the clicked button before the browser checks
          // where the click came from, so the click reached the trigger too:
          // picking reopened the menu, and "Add to list" closed its input as
          // soon as it appeared. The trigger has its own aria-label.
          // A time cell is a div too: its two lists, start and end, are named
          // each on its own.
          const control = fieldValueControl(f.config);
          const Cell = control.kind === 'enum' || control.kind === 'time' ? 'div' : 'label';
          const cell = (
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
                <TimeRangeSelect
                  value={row.values[f.ref] ?? ''}
                  onChange={(v) => onCellChange(f.ref, v)}
                  startLabel={t('editor.startTime', { field: f.name })}
                  endLabel={t('editor.endTime', { field: f.name })}
                  noTimeLabel={t('editor.noTime')}
                  noEndLabel={t('editor.noEndTime')}
                  nextDayLabel={t('editor.nextDay')}
                  locale={locale}
                  className={FIELD_VALUE_INPUT_CLASS}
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
          // Beside the cell, not in it: a cell that's a label would pass a click
          // on the line, or on a link in it, on to the cell's box.
          return buildLines ? (
            <div key={f.id} className="flex flex-col gap-1">
              {cell}
              <SiteCellLine field={f} value={row.values[f.ref] ?? ''} />
            </div>
          ) : (
            cell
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
