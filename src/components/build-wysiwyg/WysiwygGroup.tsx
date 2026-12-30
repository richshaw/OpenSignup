'use client';

import { memo, useCallback, useMemo, useRef, type RefObject } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { parseTimeValue } from '@/lib/reminder-fields';
import { Editable } from './Editable';
import { EnumPicker } from './EnumPicker';
import { WysiwygSlot } from './WysiwygSlot';
import { prettyHeader, emptyHeaderCopy } from './prettyHeader';
import { neighborInGroup } from './slotRow';
import { useSignupLanguage } from './signup-language';
import { fieldValueControl } from '../build-shared/fieldTypes';
import { TimeRangeSelect } from '../build-shared/TimeRangeSelect';
import type { UseReorderableResult } from '../build-shared/useReorderable';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';

export type SlotGroup = {
  /** Stable key — group field value, or `'__empty__'` for the no-value bucket. */
  key: string;
  /** Raw group-field value at the time of partitioning ('' for empty bucket). */
  rawValue: string;
  rows: BuildRow[];
};

type WysiwygGroupProps = {
  group: SlotGroup;
  groupField: BuildField | null;
  fields: BuildField[];
  /** Spots taken per slot id; a slot with none is absent. */
  takenBySlot: Record<string, number>;
  /** How many of those are only held; a slot with none is absent. */
  heldBySlot: Record<string, number>;
  /** Whether the signup sends reminders, and so emails about a moved slot. */
  remindersOn: boolean;
  /** Whether a save has moved a slot, so its people are to be emailed (`slotMoved`). */
  slotMoved: (rowId: string) => boolean;
  /** The spots taken a slot's refused Spots number was below (`capacityRefusal`). */
  capacityRefusal: (rowId: string) => number | undefined;
  expandedRowId: string | null;
  /** The row whose editor takes focus when it opens: a copy just made by Duplicate. */
  focusRowId: string | null;
  /** Called once that row's editor has taken focus. */
  onRowFocused: () => void;
  /** Opens a row's editor (`byKeyboard` as `WysiwygSlot`'s `onExpand`), or closes it with null. */
  onExpandRow: (rowId: string | null, byKeyboard?: boolean) => void;
  onEditCell: (rowId: string, fieldRef: string, value: string) => void;
  onSetCapacity: (rowId: string, capacity: number | null) => void;
  /** Threaded through to EnumPicker. */
  onAddEnumOption: (fieldId: string, value: string) => void;
  /**
   * Move up or Move down in a slot's editor: put the slot in `neighborId`'s
   * place, the slot before or after it in this group.
   */
  onMoveRow: (rowId: string, neighborId: string) => void;
  onDuplicateRow: (rowId: string) => void;
  onDeleteRow: (rowId: string) => void;
  onAddSlot: (groupKey: string) => void;
  onRenameGroup: (oldKey: string, newKey: string) => void;
  /** The last change to this header didn't save, and it is back to its saved value. */
  renameFailed: boolean;
  /** Shared drag-reorder bindings for slot rows. */
  reorder: UseReorderableResult;
};

export function WysiwygGroup({
  group,
  groupField,
  fields,
  takenBySlot,
  heldBySlot,
  remindersOn,
  slotMoved,
  capacityRefusal,
  expandedRowId,
  focusRowId,
  onRowFocused,
  onExpandRow,
  onEditCell,
  onSetCapacity,
  onAddEnumOption,
  onMoveRow,
  onDuplicateRow,
  onDeleteRow,
  onAddSlot,
  onRenameGroup,
  renameFailed,
  reorder,
}: WysiwygGroupProps) {
  const t = useTranslations('organizer.build');
  // Non-group fields in organizer order. WysiwygSlot treats index 0 as the
  // collapsed row's anchor — order matters, no type-based promotion here.
  const groupRef = groupField?.ref;
  const displayFields = useMemo(() => fields.filter((f) => f.ref !== groupRef), [fields, groupRef]);
  // The handlers above are new on most renders of the tab. Each row reads
  // them from here when it's used, so a row's props stay the same while
  // nothing about it changed, and typing in one slot renders that slot alone.
  const latest: RowHandlers = {
    rows: group.rows,
    onRowFocused,
    onExpandRow,
    onEditCell,
    onSetCapacity,
    onAddEnumOption,
    onMoveRow,
    onDuplicateRow,
    onDeleteRow,
  };
  const handlers = useRef(latest);
  handlers.current = latest;

  return (
    <div>
      {groupField && (
        <div className="-ml-1.5 mb-2">
          <GroupHeader
            group={group}
            groupField={groupField}
            onRenameGroup={onRenameGroup}
            onAddEnumOption={onAddEnumOption}
          />
          {renameFailed && (
            <p role="alert" className="ml-1.5 mt-1 text-[11px] text-danger">
              {t('group.renameFailed')}
            </p>
          )}
        </div>
      )}
      {/* Rounded as the participant page's slot list is, so the sheet shows
          what people will see. No overflow-hidden: it cut off a List field's
          menu at the group's bottom edge, hiding "Add to list". The rows and
          the button below round their own corners instead, at 13px:
          rounded-lg (14px) less the 1px border. */}
      <div className="flex flex-col gap-0 rounded-lg border border-surface-sunk bg-white">
        {group.rows.map((row, i) => (
          <GroupRow
            key={row.id}
            row={row}
            taken={takenBySlot[row.id] ?? 0}
            held={heldBySlot[row.id] ?? 0}
            remindersOn={remindersOn}
            moved={slotMoved(row.id)}
            refusedTaken={capacityRefusal(row.id)}
            fields={fields}
            displayFields={displayFields}
            expanded={expandedRowId === row.id}
            focusOnOpen={focusRowId === row.id}
            position={i + 1}
            groupSize={group.rows.length}
            reorder={reorder}
            handlers={handlers}
          />
        ))}
        <button
          type="button"
          onClick={() => onAddSlot(group.key)}
          className={
            'inline-flex w-full items-center gap-1.5 rounded-b-[13px] px-3.5 py-2.5 text-left text-xs font-medium text-ink-muted first:rounded-t-[13px] ' +
            'transition-colors duration-180 hover:bg-brand-soft hover:text-brand ' +
            (group.rows.length > 0 ? 'border-t border-dashed border-surface-sunk' : '')
          }
        >
          <Plus size={12} />
          {t('group.addSlot')}
        </button>
      </div>
    </div>
  );
}

/** What a group's rows call back, as the group last rendered it. */
type RowHandlers = Pick<
  WysiwygGroupProps,
  | 'onRowFocused'
  | 'onExpandRow'
  | 'onEditCell'
  | 'onSetCapacity'
  | 'onAddEnumOption'
  | 'onMoveRow'
  | 'onDuplicateRow'
  | 'onDeleteRow'
> & { rows: BuildRow[] };

type GroupRowProps = Omit<
  Parameters<typeof WysiwygSlot>[0],
  | 'onFocused'
  | 'onExpand'
  | 'onCollapse'
  | 'onEditCell'
  | 'onSetCapacity'
  | 'onAddEnumOption'
  | 'onMove'
  | 'onDuplicate'
  | 'onDelete'
> & { handlers: RefObject<RowHandlers> };

/**
 * One slot row of a group, rendered again only when its own props change.
 * Its callbacks read the group's handlers when they're called, not when the
 * row rendered, so a row that skipped a render never calls an old one.
 */
const GroupRow = memo(function GroupRow({ handlers, ...props }: GroupRowProps) {
  const id = props.row.id;
  const h = () => handlers.current;
  // The editor focuses itself again whenever this changes, so it stays one function.
  const onFocused = useCallback(() => handlers.current.onRowFocused(), [handlers]);
  return (
    <WysiwygSlot
      {...props}
      onFocused={onFocused}
      onExpand={(byKeyboard) => h().onExpandRow(id, byKeyboard)}
      onCollapse={() => h().onExpandRow(null)}
      onEditCell={(ref, v) => h().onEditCell(id, ref, v)}
      onSetCapacity={(c) => h().onSetCapacity(id, c)}
      onAddEnumOption={(fieldId, value) => h().onAddEnumOption(fieldId, value)}
      onMove={(direction) => {
        const neighborId = neighborInGroup(h().rows, id, direction);
        if (neighborId) h().onMoveRow(id, neighborId);
      }}
      onDuplicate={() => h().onDuplicateRow(id)}
      onDelete={() => h().onDeleteRow(id)}
    />
  );
});

/** A header's type, which a time header's dash takes too. */
const HEADER_TYPE = 'text-lg font-semibold tracking-tight text-ink';
const HEADER_CLASSES = `rounded px-1.5 py-0.5 break-words ${HEADER_TYPE}`;

type GroupHeaderProps = Pick<WysiwygGroupProps, 'group' | 'onRenameGroup' | 'onAddEnumOption'> & {
  groupField: BuildField;
};

/**
 * A group's header, edited with the same control as the slot editor's cell for
 * that field (`fieldValueControl`), so it can only be set to a value the server
 * takes: the list's choices for a List field, a start and an end time list
 * for a Time field, a date or number input for a Date or Number field, free
 * text for Text.
 */
function GroupHeader({ group, groupField, onRenameGroup, onAddEnumOption }: GroupHeaderProps) {
  const t = useTranslations('organizer.build');
  const { lang, locale } = useSignupLanguage();
  const { fieldType } = groupField.config;
  const display = prettyHeader(t, group.rawValue, groupField.config, locale, groupField.name);
  const placeholder = emptyHeaderCopy(t, fieldType, locale, groupField.name);
  const ariaLabel = t('group.header', { heading: display });
  const rename = (next: string) => onRenameGroup(group.key, next);
  const control = fieldValueControl(groupField.config);

  if (control.kind === 'enum') {
    return (
      <EnumPicker
        triggerClassName={`${HEADER_CLASSES} inline-flex items-center gap-1 hover:bg-brand-soft focus:bg-brand-soft focus:outline-none`}
        value={group.rawValue}
        options={control.choices}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        lang={lang}
        onChange={(next) => {
          if (next !== group.rawValue) rename(next);
        }}
        onAddOption={(v) => onAddEnumOption(groupField.id, v)}
      />
    );
  }

  if (control.kind === 'time') {
    return (
      <TimeRangeSelect
        value={group.rawValue}
        // The empty choice prompts for a time in a group that has none. A
        // header is never cleared from here, as a date header isn't.
        onChange={(next) => {
          if (next !== '' && next !== group.rawValue) rename(next);
        }}
        // With an end beside it, the start is named as the start.
        startLabel={
          parseTimeValue(group.rawValue)?.end
            ? t('group.headerStart', { heading: display })
            : ariaLabel
        }
        endLabel={t('group.headerEnd', { heading: display })}
        noTimeLabel={placeholder}
        noEndLabel={t('editor.noEndTime')}
        nextDayLabel={t('editor.nextDay')}
        locale={locale}
        variant="heading"
        className={`${HEADER_CLASSES} cursor-pointer border-none bg-transparent hover:bg-brand-soft focus:bg-brand-soft focus:outline-none`}
        dashClassName={HEADER_TYPE}
      />
    );
  }

  // Plain text keeps the header's own box; a typed value is edited
  // in the slot editor's input for its type.
  const typed = control.fieldType !== 'text';
  return (
    <Editable
      value={group.rawValue}
      display={display}
      // A date or number input reports '' until it holds a whole date or a
      // number, so an empty commit is half-typed, not a request to clear the
      // header.
      onChange={(next) => {
        if (typed && next === '') return;
        rename(next);
      }}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      lang={lang}
      className={`${HEADER_CLASSES} inline-block`}
      {...(typed ? { input: control.input } : {})}
      {...(control.input.maxLength !== undefined ? { maxLength: control.input.maxLength } : {})}
    />
  );
}
