'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useRegisterBuildTab,
  useReportSaves,
  useReportSlotCount,
} from '@/components/signup/BuildBridge';
import {
  useBuildState,
  type BuildField,
  type BuildRow,
  type BuildSlot,
} from '../build-shared/useBuildState';
import { useReorderable } from '../build-shared/useReorderable';
import { Editable } from './Editable';
import { EditingRail } from './EditingRail';
import { FieldsPopover } from './FieldsPopover';
import type { FieldDefaults } from './InlineFieldForm';
import { WysiwygGroup, type SlotGroup } from './WysiwygGroup';
import { SignupLanguage, useSignupLanguage } from './signup-language';
import { saveSiteAnswer, SiteLines, type SiteLinesData } from './site-lines';
import type { CatalogLocale } from '@/i18n/config';
import { isBlankSlotValue } from '@/lib/blank-slot-value';
import { MAX_CHOICES } from '@/schemas/slot-field-basics';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import type { SignupSettings } from '@/schemas/signups';
import { buildLines } from '@/site/build-lines';

/** Server-loaded chrome snapshot. Title + description are then edited in-place via updateSignupMeta. */
type SignupMeta = {
  title: string;
  description: string;
};

type BuildWysiwygProps = {
  signupId: string;
  signupMeta: SignupMeta;
  initialFields: SlotFieldDefinition[];
  initialSlots: BuildSlot[];
  initialSettings: SignupSettings;
  /**
   * Spots taken per slot id when the page loaded; a slot with none is absent.
   * Slots added in this session start empty, so they read 0 without an entry.
   */
  committedBySlot: Record<string, number>;
  /**
   * How many of those spots are only held, waiting for the site to confirm
   * them; a slot with none is absent.
   */
  heldBySlot: Record<string, number>;
  /**
   * The signup's language, the one its participants get. Group headings sort
   * in its alphabetical order, so the server's render and the browser's
   * agree: each sorting in its own language could disagree. Its dates and
   * times are formatted in it, and its own words marked with it where it
   * isn't the organizer's (`useSignupLanguage`). The tab's own words are the
   * organizer's, from the messages its page gives `ClientMessages`, so a
   * signup in one language can be built in another.
   */
  locale: CatalogLocale;
  /** What a new field gets for what the organizer leaves unset, in the signup's language. */
  fieldDefaults: FieldDefaults;
  /** What a site's own lines show (`src/site/build-tab.tsx`), on a site that has some. */
  siteLines?: SiteLinesData;
};

const EMPTY_GROUP_KEY = '__empty__';

/**
 * A value for the group field in the one spelling its group goes by. A row
 * keeps a number as it was typed until the page loads again, so "12.50" and
 * the 12.5 the server gives back would otherwise be two groups, under one
 * heading when they're money.
 */
function groupSpelling(field: BuildField, value: string): string {
  const { fieldType } = field.config;
  if ((fieldType !== 'number' && fieldType !== 'money') || isBlankSlotValue(value)) return value;
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : value;
}

/**
 * The group a row is in: its value for the group field, or `__empty__` when
 * it is blank by the same rule the public page groups by.
 */
function groupKeyOf(row: BuildRow, field: BuildField): string {
  const raw = row.values[field.ref];
  return raw === undefined || isBlankSlotValue(raw) ? EMPTY_GROUP_KEY : groupSpelling(field, raw);
}

/** The way back from `groupKeyOf`: what a group's rows hold in the group field, `''` for none. */
function groupValueOf(key: string): string {
  return key === EMPTY_GROUP_KEY ? '' : key;
}

/**
 * Maximum sheet width grows with field count above the `md` breakpoint —
 * keeps small schemas tight, wide ones legible. Below `md` the sheet goes
 * full-bleed so cramped phone screens don't waste margins.
 */
function sheetMaxWidthClass(fieldCount: number): string {
  if (fieldCount <= 3) return 'md:max-w-[580px]';
  if (fieldCount === 4) return 'md:max-w-[720px]';
  return 'md:max-w-[960px]';
}

/**
 * Bucket rows by the group field's value, in `locale`'s alphabetical order.
 * Empty / missing values go into `__empty__`, last.
 * Dates are YYYY-MM-DD, so they come out earliest first, as the signup's page
 * lists them (`groupSlots` in `src/app/s/[slug]/slot-groups.ts`).
 */
function partitionRows(
  rows: BuildRow[],
  groupField: BuildField | null,
  locale: CatalogLocale,
): SlotGroup[] {
  if (!groupField) {
    return [{ key: '__flat__', rawValue: '', rows }];
  }
  const buckets = new Map<string, BuildRow[]>();
  for (const r of rows) {
    const key = groupKeyOf(r, groupField);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(r);
  }
  const keys = [...buckets.keys()].sort((a, b) => {
    if (a === EMPTY_GROUP_KEY) return 1;
    if (b === EMPTY_GROUP_KEY) return -1;
    return a.localeCompare(b, locale);
  });
  return keys.map((k) => ({
    key: k,
    rawValue: groupValueOf(k),
    rows: buckets.get(k) ?? [],
  }));
}

/** The Build tab, which gives the signup's language to every part of it (`useSignupLanguage`). */
export function BuildWysiwyg(props: BuildWysiwygProps) {
  return (
    <SignupLanguage value={props.locale}>
      {buildLines ? (
        <SiteLines value={props.siteLines}>
          <BuildSheet {...props} />
        </SiteLines>
      ) : (
        <BuildSheet {...props} />
      )}
    </SignupLanguage>
  );
}

function BuildSheet({
  signupId,
  signupMeta,
  initialFields,
  initialSlots,
  initialSettings,
  committedBySlot,
  heldBySlot,
  locale,
  fieldDefaults,
  siteLines,
}: BuildWysiwygProps) {
  const t = useTranslations('organizer.build.sheet');
  const { lang } = useSignupLanguage();
  const router = useRouter();
  const reportSaves = useReportSaves();
  const {
    state,
    counted,
    sheetRef,
    slotMoved,
    capacityRefusal,
    updateSignupMeta,
    addField,
    updateField,
    deleteField,
    moveField,
    setGroupBy,
    setReminderField,
    addRow,
    duplicateRow,
    deleteRow,
    editCell,
    renameGroup,
    setCapacity,
    moveRow,
    flushPendingSaves,
  } = useBuildState(
    signupId,
    initialFields,
    initialSlots,
    initialSettings,
    signupMeta,
    reportSaves,
  );

  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  // The slot whose editor gets focus once it's open, in the field named or
  // else its first. Add a slot and Publish's check scroll the editor to the
  // middle of the screen; a slot opened from its row by keyboard, or a copy
  // just made by Duplicate, says `center: false` and scrolls only as far as
  // focus needs.
  const [focusRequest, setFocusRequest] = useState<{
    rowId: string;
    fieldRef?: string;
    center?: boolean;
  } | null>(null);
  // The slot Publish's check opened, until any other editor opens or this
  // one closes: Done on it, or Enter, hands focus back to Publish and share.
  const fixRow = useRef<string | null>(null);
  // Opens a slot's editor, or with null closes the one open, as the
  // organizer's own choice: a fix's slot is a fix's no longer.
  const expandRow = (rowId: string | null) => {
    fixRow.current = null;
    setExpandedRowId(rowId);
  };
  // The slot whose row takes focus back once Done or Escape has closed its
  // editor, which took the focused control with it.
  const [rowToRefocus, setRowToRefocus] = useState<string | null>(null);
  // The group whose header change the server refused; its rows are back
  // under their saved value, so this is that value's key.
  const [failedRenameKey, setFailedRenameKey] = useState<string | null>(null);

  const { taken, held } = counted ?? { taken: committedBySlot, held: heldBySlot };

  const groupField = state.groupByFieldRef
    ? (state.fields.find((f) => f.ref === state.groupByFieldRef) ?? null)
    : null;

  const groups = useMemo(
    () => partitionRows(state.rows, groupField, locale),
    [state.rows, groupField, locale],
  );
  // Groups are keyed by their value, so a heading rename would remount the
  // group. A click outside the heading's picker commits it on mousedown, and
  // the remount before mouseup lost the click: Add a slot under the renamed
  // group did nothing. So a renamed group keeps the React key it had, by
  // mapping each new value to the key it started under.
  const [renamedFrom, setRenamedFrom] = useState<Record<string, string>>({});
  const groupKey = (key: string) => {
    const from = renamedFrom[key];
    return from && !groups.some((g) => g.key === from) ? from : key;
  };

  const slotReorder = useReorderable<BuildRow>({
    items: state.rows,
    onReorder: (fromIdx, toIdx) => {
      void moveRow(fromIdx, toIdx);
    },
    ...(groupField
      ? {
          getGroupKey: (row) => groupKeyOf(row, groupField),
          onTransfer: (rowId, toGroupKey, toIdx) => {
            const newGroupValue = groupValueOf(toGroupKey ?? '');
            const fromIdx = state.rows.findIndex((r) => r.id === rowId);
            void moveRow(fromIdx, toIdx, { fieldRef: groupField.ref, value: newGroupValue });
          },
        }
      : {}),
  });

  const handleAddSlot = (groupKey: string) => {
    // A slot added under a heading belongs there, so it starts with the
    // heading's value. An ungrouped list, or the group without one, has none.
    const groupValue = groupKey === '__flat__' ? '' : groupValueOf(groupKey);
    const seedValues: Record<string, string> =
      groupField && groupValue ? { [groupField.ref]: groupValue } : {};
    // Open the new slot, as Duplicate opens its copy, with focus in its first
    // field without a value: under a day, that's past the day it already has.
    void addRow({ values: seedValues }).then((id) => {
      if (id === null) return;
      expandRow(id);
      const firstEmpty = state.fields.find((f) => !(f.ref in seedValues));
      setFocusRequest({ rowId: id, ...(firstEmpty ? { fieldRef: firstEmpty.ref } : {}) });
    });
  };

  const handleAddDate = () => {
    // Add date is only rendered for date-typed group fields; empty seed lands
    // the new row in the "Set a date" bucket the user can rename inline.
    void addRow({ values: {} });
  };

  const showSlot = (rowId: string) => {
    expandRow(rowId);
    fixRow.current = rowId;
    setFocusRequest({ rowId });
  };

  /**
   * Opens a slot's editor (a new slot when `slotId` is null), focus in its
   * first field, and says whether it could: a slot added elsewhere since the
   * page loaded isn't here to open.
   */
  const openSlot = (slotId: string | null): boolean => {
    if (slotId === null) {
      void addRow().then((id) => {
        if (id) showSlot(id);
      });
      return true;
    }
    if (!state.rows.some((r) => r.id === slotId)) return false;
    showSlot(slotId);
    return true;
  };

  // The header's Publish saves what's pending here first, and a check's fix
  // opens the slot it's about, here or once this tab has loaded.
  const handBack = useRegisterBuildTab({ flushPendingSaves, openSlot });
  // The count beside the Build tab, which follows slots as they come and go.
  const slotCount = state.rows.length;
  useReportSlotCount({ count: slotCount, spoken: t('slotCount', { count: slotCount }) });

  // What a row asks for: its own editor, or null when Done or Escape closes
  // the one that's open. An editor opened by Enter or Space takes the focus;
  // one opened by a click or tap doesn't, so a phone's keyboard stays down. When that's the slot the
  // check opened, Publish and share takes the focus, without waiting for the
  // slot's last edits to save: Publish sends them first. Otherwise, as once
  // the signup is published, the slot's row does. Deleting the slot, or
  // Duplicate opening its copy, closes it some other way and hands nothing
  // back.
  const rowAsks = (rowId: string | null, byKeyboard?: boolean) => {
    if (rowId === null) {
      const closing = expandedRowId;
      if (!(fixRow.current === closing && handBack())) setRowToRefocus(closing);
      expandRow(null);
      return;
    }
    expandRow(rowId);
    if (byKeyboard) setFocusRequest({ rowId, center: false });
  };

  useEffect(() => {
    if (!rowToRefocus) return;
    setRowToRefocus(null);
    sheetRef.current?.querySelector<HTMLElement>(`[data-slot-row="${rowToRefocus}"]`)?.focus();
  }, [rowToRefocus, sheetRef]);

  // In the editor the check opened, Enter in a one-line box (text, number,
  // date, time) does what Done does, as the design has it, as long as Publish
  // and share takes the focus: once the signup is published there's none, and
  // the editor stays open rather than drop focus on the page. Not while
  // typing a new list item, whose box takes Enter itself, nor while an input
  // method is composing (Safari ends the composition first, then sends Enter
  // as key 229). An editor opened by hand keeps Enter as it was.
  const enterIsDone = (e: KeyboardEvent<HTMLElement>) => {
    const box = e.target as HTMLInputElement;
    if (
      e.key === 'Enter' &&
      !e.defaultPrevented &&
      !e.nativeEvent.isComposing &&
      e.nativeEvent.keyCode !== 229 &&
      /^(text|number|date)$/.test(box.type) &&
      box.closest<HTMLElement>('[data-slot-editor]')?.dataset.slotEditor === fixRow.current &&
      handBack()
    ) {
      e.preventDefault();
      expandRow(null);
    }
  };

  // Focus goes in the field asked for, or the slot's first, once its editor
  // is open; with no fields, in Spots. Once for each request, so this depends
  // on the request alone: in a signup grouped by date, changing the slot's
  // date remounts its editor in the new group, which must not take focus
  // again.
  useEffect(() => {
    if (!focusRequest) return;
    const editor = sheetRef.current?.querySelector<HTMLElement>(
      `[data-slot-editor="${focusRequest.rowId}"]`,
    );
    if (!editor) return;
    const boxes = Array.from(editor.querySelectorAll<HTMLElement>('[data-field-ref]'));
    const box = boxes.find((el) => el.dataset.fieldRef === focusRequest.fieldRef) ?? boxes[0];
    const control = box
      ? box.querySelector<HTMLElement>('input, select, button')
      : editor.querySelector<HTMLElement>('input');
    if (focusRequest.center === false) {
      control?.focus();
      return;
    }
    editor.scrollIntoView?.({ block: 'center' });
    control?.focus({ preventScroll: true });
  }, [focusRequest, sheetRef]);

  const handleRenameGroup = (oldKey: string, typed: string) => {
    if (!groupField) return;
    const newKey = groupSpelling(groupField, typed);
    if (newKey === oldKey) return;
    // Every row in the group takes the new group value.
    const ref = groupField.ref;
    const rowIds = state.rows.filter((r) => groupKeyOf(r, groupField) === oldKey).map((r) => r.id);
    setFailedRenameKey(null);
    setRenamedFrom((prev) => {
      const from = prev[oldKey] ?? oldKey;
      const next = Object.fromEntries(Object.entries(prev).filter(([, k]) => k !== from));
      if (from !== newKey) next[newKey] = from;
      return next;
    });
    void renameGroup(ref, rowIds, newKey).then((saved) => {
      if (!saved) setFailedRenameKey(oldKey);
    });
  };

  // Below md the sheet runs to the screen's edges, past the page's side
  // padding, with no side borders. Framed there too, it sat in a margin of its
  // own and boxed the slot list a second time, which cost the rows the width
  // their details needed.
  return (
    <div
      ref={sheetRef}
      onKeyDown={enterIsDone}
      className="-mx-4 -mb-8 -mt-6 min-h-[calc(100vh-12rem)] bg-surface-raised pb-24 pt-6 sm:-mx-6 md:mx-0 md:pb-32 md:pt-10"
    >
      <div
        className={`mx-auto w-full rounded-none border border-t-[3px] border-surface-sunk border-t-brand bg-white shadow-card transition-[max-width] duration-180 ease-emphasized max-md:border-x-0 md:rounded-xl ${sheetMaxWidthClass(state.fields.length)}`}
      >
        <EditingRail
          fieldCount={state.fields.length}
          fieldsOpen={fieldsOpen}
          onOpenFields={() => setFieldsOpen((o) => !o)}
          saveStatus={state.saveStatus}
        />

        <div className="px-4 pb-5 pt-4 md:px-7 md:pb-6 md:pt-5">
          <Editable
            value={state.title}
            onChange={(next) => updateSignupMeta({ title: next })}
            placeholder={t('titlePlaceholder')}
            ariaLabel={t('titleLabel')}
            lang={lang}
            className="-mx-1 -my-0.5 block px-1 py-0.5 text-[22px] font-bold tracking-[-0.02em] text-ink"
          />

          <div className="mt-2">
            <Editable
              value={state.description}
              onChange={(next) => updateSignupMeta({ description: next })}
              placeholder={t('descriptionPlaceholder')}
              multiline
              ariaLabel={t('descriptionLabel')}
              lang={lang}
              className="-mx-1 -my-0.5 block px-1 py-0.5 text-[13px] leading-snug text-ink-muted"
            />
          </div>

          <div className="mt-5 flex flex-col gap-4 md:mt-6 md:gap-5">
            {groups.map((g) => (
              <WysiwygGroup
                key={groupKey(g.key)}
                group={g}
                groupField={groupField}
                fields={state.fields}
                takenBySlot={taken}
                heldBySlot={held}
                remindersOn={state.reminderFieldRef !== null}
                slotMoved={slotMoved}
                capacityRefusal={capacityRefusal}
                expandedRowId={expandedRowId}
                onExpandRow={rowAsks}
                onEditCell={editCell}
                onSetCapacity={(rowId, c) => setCapacity(rowId, c)}
                onAddEnumOption={(fieldId, value) => {
                  const field = state.fields.find((f) => f.id === fieldId);
                  if (!field || field.config.fieldType !== 'enum') return;
                  if (field.config.choices.includes(value)) return;
                  // The picker hides "Add to list" at the cap; this is the backstop.
                  if (field.config.choices.length >= MAX_CHOICES) return;
                  // Slot saves wait for this one, so the server never sees
                  // the new value before it is in `choices`.
                  void updateField(fieldId, {
                    config: { fieldType: 'enum', choices: [...field.config.choices, value] },
                  });
                }}
                onMoveRow={(rowId, neighborId) => {
                  // Into the neighbor's place: moving up lands just before
                  // it, moving down just after, as a drag onto it does.
                  const fromIdx = state.rows.findIndex((r) => r.id === rowId);
                  const toIdx = state.rows.findIndex((r) => r.id === neighborId);
                  if (fromIdx < 0 || toIdx < 0) return;
                  void moveRow(fromIdx, toIdx);
                }}
                onDuplicateRow={(rowId) => {
                  // Open the copy: the next thing changed is usually its date (#557).
                  void duplicateRow(rowId).then((copyId) => {
                    if (copyId === null) return;
                    expandRow(copyId);
                    setFocusRequest({ rowId: copyId, center: false });
                  });
                }}
                onDeleteRow={(rowId) => {
                  if (expandedRowId === rowId) expandRow(null);
                  // The people who held it go with it, and the Responses
                  // tab's count is the layout's, so it loads again to stop
                  // counting them; this tab's state stays as it is (#1312).
                  const wasTaken = taken[rowId];
                  void deleteRow(rowId).then((deleted) => {
                    if (deleted && wasTaken) router.refresh();
                  });
                }}
                onAddSlot={handleAddSlot}
                onRenameGroup={handleRenameGroup}
                renameFailed={failedRenameKey === g.key}
                reorder={slotReorder}
              />
            ))}
          </div>

          {groupField?.config.fieldType === 'date' && (
            <button
              type="button"
              onClick={handleAddDate}
              className="mt-5 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-surface-sunk bg-transparent px-3.5 py-1.5 text-xs font-medium text-ink-muted transition-colors duration-180 hover:border-brand hover:bg-brand-soft hover:text-brand"
            >
              <Plus size={12} />
              {t('addDate')}
            </button>
          )}
        </div>
      </div>

      <FieldsPopover
        open={fieldsOpen}
        onOpenChange={setFieldsOpen}
        fields={state.fields}
        fieldDefaults={fieldDefaults}
        groupByFieldRef={state.groupByFieldRef}
        reminderFieldRef={state.reminderFieldRef}
        onAddField={(name, config, siteAnswer) => {
          if (buildLines && siteAnswer !== undefined) {
            void addField(name, config, async (field) => {
              const res = await saveSiteAnswer(siteLines, field, siteAnswer);
              // The site's lines show what was answered once the page reads it.
              // Only then: with no connection a refresh leaves the tab for the
              // browser's error page.
              if (res?.ok) router.refresh();
              return res;
            });
          } else {
            void addField(name, config);
          }
        }}
        onUpdateField={(fieldId, patch) => {
          void updateField(fieldId, patch);
        }}
        onDeleteField={(fieldId) => {
          void deleteField(fieldId);
        }}
        onMoveField={(fieldId, toIdx) => {
          void moveField(fieldId, toIdx);
        }}
        onGroupByChange={(ref) => {
          void setGroupBy(ref);
        }}
        onSetReminder={(ref) => {
          void setReminderField(ref);
        }}
      />
    </div>
  );
}
