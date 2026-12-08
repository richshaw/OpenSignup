'use client';

import { useState } from 'react';
import { Copy, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { SlotEditor } from './SlotEditor';
import { emptyHeaderCopy } from './prettyHeader';
import { slotActionLabels, slotRowLabel, takenText } from './slotRow';
import { useSignupLanguage } from './signup-language';
import { renderFieldValue } from '@/lib/slot-label';
import type { UseReorderableResult } from '../build-shared/useReorderable';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';

type WysiwygSlotProps = {
  /** The signup the slot is on, for its open editor's link to Responses. */
  signupId: string;
  row: BuildRow;
  /**
   * Spots people have taken on this slot, counted as the public page counts
   * them (`committedBySlot`). A snapshot from when the page loaded.
   */
  taken: number;
  /** Whether the signup sends reminders, and so emails about a moved slot. */
  remindersOn: boolean;
  /** A save has moved the slot since the page loaded, so its people are to be emailed. */
  moved?: boolean;
  /** The spots taken the server refused this slot's Spots number below, while that stands. */
  refusedTaken?: number | undefined;
  fields: BuildField[];
  /**
   * All non-group fields in organizer-chosen order. `displayFields[0]` becomes
   * the collapsed row's primary anchor (large, bold). The rest form the summary
   * shown next to it.
   */
  displayFields: BuildField[];
  expanded: boolean;
  /** Move focus into the editor when it opens. */
  focusOnOpen?: boolean;
  /** Called once the editor has taken focus. */
  onFocused?: () => void;
  /**
   * Opens the editor. `byKeyboard` is true when Enter or Space pressed the
   * row or the toolbar's Edit, so the editor can take focus without a click or
   * tap raising a phone's keyboard.
   */
  onExpand: (byKeyboard: boolean) => void;
  onCollapse: () => void;
  onEditCell: (fieldRef: string, value: string) => void;
  onSetCapacity: (capacity: number | null) => void;
  /** Threaded through to EnumPicker. */
  onAddEnumOption: (fieldId: string, value: string) => void;
  /** The slot's place in its group, from 1, and the group's size, for the editor's Move up and Move down. */
  position: number;
  groupSize: number;
  onMove: (direction: 'up' | 'down') => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Optional drag-reorder bindings. When omitted, the grip is hidden. */
  reorder?: UseReorderableResult;
};

/**
 * Slot row. Collapsed by default; clicking expands into a SlotEditor.
 * Hover or focus-within on the collapsed row reveals a floating toolbar
 * with Edit / Duplicate / Delete affordances (keyboard parity via
 * focus-within, per the design's "one mode cue" feedback).
 */
export function WysiwygSlot({
  signupId,
  row,
  taken,
  remindersOn,
  moved = false,
  refusedTaken,
  fields,
  displayFields,
  expanded,
  focusOnOpen = false,
  onFocused,
  onExpand,
  onCollapse,
  onEditCell,
  onSetCapacity,
  onAddEnumOption,
  position,
  groupSize,
  onMove,
  onDuplicate,
  onDelete,
  reorder,
}: WysiwygSlotProps) {
  const t = useTranslations('organizer.build');
  const { locale, lang } = useSignupLanguage();
  // Whether the row is hovered or has focus within. Drives `inert` on the
  // floating toolbar so its buttons don't pollute the tab order (and stay
  // hidden from assistive tech) when the row is dormant. CSS already handles
  // the visual reveal via group-hover / group-focus-within; this state mirrors
  // those triggers for the JS-only attributes that CSS cannot set.
  const [interactive, setInteractive] = useState(false);
  // Anchor = first field in the organizer's chosen order. No type-based
  // promotion: a time field later in the list must not win over field 0.
  // Values render as the public page renders them, in the signup's language,
  // so the organizer sees "Wed, Sep 30 · 6:30 PM" here too, not the stored
  // "2026-09-30 · 18:30".
  const display = (f: BuildField): string =>
    renderFieldValue(
      { ref: f.ref, label: f.name, fieldType: f.config.fieldType },
      row.values[f.ref],
      locale,
    ) ?? '';
  const anchorField = displayFields[0] ?? null;
  const anchorValue = anchorField ? display(anchorField) : '';
  const summary = displayFields
    .slice(1)
    .map(display)
    .filter((v) => v.length > 0)
    .join(' \u00b7 ');

  // Anchor placeholder shares one source of truth with the group header
  // (see emptyHeaderCopy) so identical fields read identically in both
  // surfaces — "Set a date" / "Set a time" for those types, "Set <label>"
  // (lowercased unless the signup's language capitalizes nouns) for everything
  // else, "Set a value" without a label.
  const isTimeAnchor = anchorField?.config.fieldType === 'time';
  const placeholder = anchorField
    ? emptyHeaderCopy(t, anchorField.config.fieldType, locale, anchorField.name)
    : null;

  // aria-label must mirror what the row shows — the primary label, including
  // the empty-state placeholder, so multiple empty rows aren't exposed as
  // identical "Edit slot" to assistive tech, then the count.
  // (aria-label overrides the button's text content.) The toolbar's buttons
  // and the open editor are named for the slot the same way.
  const nameParts = { anchor: anchorValue, time: isTimeAnchor, prompt: placeholder };
  const actions = slotActionLabels(t, nameParts);
  const count = takenText(t, taken, row.capacity);

  if (expanded) {
    return (
      <div
        data-testid={`wysiwyg-slot-${row.id}`}
        className="border-b border-t border-surface-sunk bg-surface-raised first:rounded-t-[13px] first:border-t-0"
      >
        <SlotEditor
          signupId={signupId}
          row={row}
          label={actions.editing}
          fields={fields}
          focusOnOpen={focusOnOpen}
          {...(onFocused ? { onFocused } : {})}
          taken={taken}
          remindersOn={remindersOn}
          moved={moved}
          {...(refusedTaken !== undefined ? { refusedTaken } : {})}
          onCellChange={onEditCell}
          onCapacity={onSetCapacity}
          onAddEnumOption={onAddEnumOption}
          position={position}
          groupSize={groupSize}
          onMove={onMove}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
          onClose={onCollapse}
        />
      </div>
    );
  }

  const ariaLabel = slotRowLabel(t, { ...nameParts, count });

  const anchorSizing = summary ? 'max-w-[60%] shrink-0' : 'min-w-0';

  const isDragging = reorder?.dragId === row.id;
  const isDropTarget = reorder?.overId === row.id && reorder?.dragId && reorder?.dragId !== row.id;
  const dragTargetProps = reorder?.target(row.id) ?? {};

  return (
    <div
      data-testid={`wysiwyg-slot-${row.id}`}
      {...dragTargetProps}
      onMouseEnter={() => setInteractive(true)}
      onMouseLeave={() => setInteractive(false)}
      onFocus={() => setInteractive(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setInteractive(false);
        }
      }}
      className={
        'group relative border-t transition-colors duration-180 first:rounded-t-[13px] first:border-t-0 ' +
        (isDragging
          ? 'border-transparent bg-brand-soft opacity-50'
          : isDropTarget
            ? 'border-t-2 border-brand bg-surface-raised'
            : 'border-transparent focus-within:bg-surface-raised/50 hover:bg-surface-raised/50')
      }
    >
      {reorder && (
        <span
          {...reorder.source(row.id)}
          aria-hidden="true"
          className="absolute -left-1 top-1/2 z-10 inline-flex h-6 w-4 -translate-y-1/2 cursor-grab items-center justify-center text-ink-soft opacity-0 transition-opacity duration-180 group-focus-within:opacity-95 group-hover:opacity-95"
        >
          <GripVertical size={11} />
        </span>
      )}
      <button
        type="button"
        onClick={(e) => onExpand(e.detail === 0)}
        aria-label={ariaLabel}
        // Where BuildWysiwyg finds the row to put focus back on when its
        // editor closes.
        data-slot-row={row.id}
        // While the toolbar shows (on the same hover and focus-within that
        // reveal it), the right padding clears it, 80px wide and 8px in from
        // the edge, so the count slides left beside it rather than under it.
        // The summary gives up the room; a row at rest is unchanged.
        className="flex w-full items-center justify-between gap-2.5 border-none bg-transparent px-3.5 py-2.5 text-left group-focus-within:pr-24 group-hover:pr-24"
      >
        {/* The anchor keeps its natural width (capped, so a long first value
            still leaves room) and the summary absorbs the truncation. Left to
            shrink together, a short anchor like a date lost to the longer
            summary on a phone: "Wed, S…" beside a mostly visible location.
            With no summary beside it the cap would only waste the space, so
            the anchor then simply truncates at the row's edge. */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {anchorValue ? (
            <span className={`${anchorSizing} truncate text-sm font-semibold text-ink`} lang={lang}>
              {anchorValue}
            </span>
          ) : placeholder ? (
            <span className={`${anchorSizing} truncate text-sm font-normal italic text-ink-soft`}>
              {placeholder}
            </span>
          ) : (
            <span className="shrink-0 text-sm font-semibold text-ink">{t('slot.untitled')}</span>
          )}
          {summary && (
            <span className="min-w-0 truncate text-xs text-ink-muted" lang={lang}>
              {summary}
            </span>
          )}
        </div>
        {/* Spots taken, not left: organizers want to know how many signed up.
            The public page counts what's left. */}
        <span className="shrink-0 text-[11px] tabular-nums text-ink-soft">{count}</span>
      </button>
      <div
        className="pointer-events-none absolute right-2 top-1.5 flex gap-px rounded-md border border-surface-sunk bg-white p-0.5 opacity-0 shadow-sm transition-opacity duration-180 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
        inert={!interactive}
      >
        <ToolbarButton label={actions.edit} onClick={(e) => onExpand(e.detail === 0)}>
          <Pencil size={11} />
        </ToolbarButton>
        <ToolbarButton label={actions.duplicate} onClick={onDuplicate}>
          <Copy size={11} />
        </ToolbarButton>
        {/* Disabled while anyone holds a spot, so a slot people signed up for
            is deleted from its open editor, under the note that says what
            deleting does. Still focusable, so the reason can be read. */}
        <ToolbarButton
          label={actions.delete}
          danger
          onClick={onDelete}
          {...(taken > 0 ? { disabledReason: t('slot.deleteDisabled', { taken }) } : {})}
        >
          <Trash2 size={11} />
        </ToolbarButton>
      </div>
    </div>
  );
}

function ToolbarButton({
  label,
  danger,
  onClick,
  disabledReason,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /**
   * Why the button can't be used now. It then does nothing, looks disabled,
   * and stays focusable (`aria-disabled`, not `disabled`), with the reason as
   * its tooltip and its accessible description.
   */
  disabledReason?: string;
  children: React.ReactNode;
}) {
  const disabled = disabledReason !== undefined;
  return (
    <button
      type="button"
      aria-label={label}
      {...(disabled ? { 'aria-disabled': true, title: disabledReason } : {})}
      onClick={(e) => {
        // Don't bubble into the parent expand-on-click button.
        e.stopPropagation();
        if (!disabled) onClick(e);
      }}
      className={
        'inline-flex h-6 w-6 items-center justify-center rounded border-none bg-transparent transition-colors duration-180 ' +
        (disabled
          ? 'cursor-not-allowed text-ink-soft/40'
          : 'text-ink-soft ' +
            (danger
              ? 'hover:bg-danger/10 hover:text-danger'
              : 'hover:bg-surface-raised hover:text-ink'))
      }
    >
      {children}
    </button>
  );
}
