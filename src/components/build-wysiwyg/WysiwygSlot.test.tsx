// @vitest-environment jsdom
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render as renderUi, screen, fireEvent } from '@testing-library/react';
import { WysiwygSlot } from './WysiwygSlot';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';
import type { UseReorderableResult } from '../build-shared/useReorderable';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

/** Drag-reorder bindings for a test that doesn't drag: nothing held, nothing bound. */
const NO_REORDER: UseReorderableResult = {
  dragId: null,
  overId: null,
  source: () => ({ draggable: true, onDragStart: () => {}, onDragEnd: () => {} }),
  target: () => ({ onDragOver: () => {}, onDrop: () => {} }),
};

function makeField(overrides: Partial<BuildField> = {}): BuildField {
  return {
    id: 'f1',
    ref: 'shift',
    name: 'Shift',
    config: { fieldType: 'time' },
    sortOrder: 0,
    ...overrides,
  };
}

function makeRow(overrides: Partial<BuildRow> = {}): BuildRow {
  return {
    id: 'r1',
    capacity: 2,
    sortOrder: 0,
    values: { shift: '09:00', notes: 'Bring sunscreen' },
    ...overrides,
  };
}

type RenderProps = {
  expanded?: boolean;
  row?: BuildRow;
  taken?: number;
  /** Every field, the group's too. */
  fields?: BuildField[];
  /** The field the slots are grouped by, if any. */
  groupRef?: string | null;
  onExpand?: Mock<(byKeyboard: boolean) => void>;
  onCollapse?: Mock<() => void>;
  onEditCell?: Mock<(fieldRef: string, value: string) => void>;
  onSetCapacity?: Mock<(capacity: number | null) => void>;
  onAddEnumOption?: Mock<(fieldId: string, value: string) => void | Promise<void>>;
  onDuplicate?: Mock<() => void>;
  onDelete?: Mock<() => void>;
};

function renderSlot(overrides: RenderProps = {}) {
  const onExpand = overrides.onExpand ?? vi.fn<(byKeyboard: boolean) => void>();
  const onCollapse = overrides.onCollapse ?? vi.fn<() => void>();
  const onEditCell = overrides.onEditCell ?? vi.fn<(fieldRef: string, value: string) => void>();
  const onSetCapacity = overrides.onSetCapacity ?? vi.fn<(capacity: number | null) => void>();
  const onAddEnumOption =
    overrides.onAddEnumOption ?? vi.fn<(fieldId: string, value: string) => void | Promise<void>>();
  const onDuplicate = overrides.onDuplicate ?? vi.fn<() => void>();
  const onDelete = overrides.onDelete ?? vi.fn<() => void>();
  const defaultFields: BuildField[] = [
    makeField({ ref: 'shift', name: 'Shift' }),
    makeField({
      id: 'f2',
      ref: 'notes',
      name: 'Notes',
      config: { fieldType: 'text', maxLength: 200 },
    }),
  ];
  const utils = render(
    <WysiwygSlot
      row={overrides.row ?? makeRow()}
      taken={overrides.taken ?? 0}
      held={0}
      remindersOn={false}
      fields={overrides.fields ?? defaultFields}
      groupRef={overrides.groupRef ?? null}
      expanded={overrides.expanded ?? false}
      onExpand={onExpand}
      onCollapse={onCollapse}
      onEditCell={onEditCell}
      onSetCapacity={onSetCapacity}
      onAddEnumOption={onAddEnumOption}
      position={1}
      groupSize={1}
      onMove={vi.fn()}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      moved={false}
      refusedTaken={undefined}
      focusOnOpen={false}
      onFocused={vi.fn()}
      reorder={NO_REORDER}
    />,
  );
  return {
    ...utils,
    onExpand,
    onCollapse,
    onEditCell,
    onSetCapacity,
    onAddEnumOption,
    onDuplicate,
    onDelete,
  };
}

describe('WysiwygSlot — collapsed', () => {
  it('renders time, summary, and capacity', () => {
    renderSlot();
    expect(screen.getByText('9:00 AM')).toBeTruthy();
    expect(screen.getByText('Bring sunscreen')).toBeTruthy();
    expect(screen.getByText('0 of 2 taken')).toBeTruthy();
  });

  it('shows how many spots are taken on a slot people have signed up for', () => {
    renderSlot({ row: makeRow({ capacity: 3 }), taken: 3 });
    expect(screen.getByText('3 of 3 taken')).toBeTruthy();
    expect(screen.queryByText('0 of 3 taken')).toBeNull();
  });

  it('shows only the spots taken on an unlimited slot', () => {
    renderSlot({ row: makeRow({ capacity: null }), taken: 4 });
    expect(screen.getByText('4 taken')).toBeTruthy();
  });

  it('falls back to "Set a time" placeholder when the anchor is a time field with no value', () => {
    renderSlot({ row: makeRow({ values: { shift: '', notes: '' } }) });
    expect(screen.getByText('Set a time')).toBeTruthy();
  });

  it('renders "0 taken" when capacity is null (unlimited)', () => {
    renderSlot({ row: makeRow({ capacity: null }) });
    expect(screen.getByText('0 taken')).toBeTruthy();
  });

  it('clicking the row body calls onExpand, saying whether the keyboard pressed it', () => {
    const { onExpand } = renderSlot();
    const row = screen.getByRole('button', { name: 'Edit slot at 9:00\u00a0AM, 0 of 2 taken' });
    fireEvent.click(row, { detail: 0 });
    fireEvent.click(row, { detail: 1 });
    expect(onExpand.mock.calls).toEqual([[true], [false]]);
  });

  it('toolbar Edit button calls onExpand, saying whether the keyboard pressed it', () => {
    const { onExpand } = renderSlot();
    const edit = screen.getByRole('button', { name: 'Edit slot at 9:00\u00a0AM' });
    fireEvent.click(edit, { detail: 0 });
    fireEvent.click(edit, { detail: 1 });
    expect(onExpand.mock.calls).toEqual([[true], [false]]);
  });

  it('toolbar Duplicate calls onDuplicate and stops propagation (no expand)', () => {
    const { onExpand, onDuplicate } = renderSlot();
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate slot at 9:00\u00a0AM' }));
    expect(onDuplicate).toHaveBeenCalled();
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('toolbar Delete calls onDelete and stops propagation', () => {
    const { onExpand, onDelete } = renderSlot();
    const del = screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' });
    expect(del.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(del);
    expect(onDelete).toHaveBeenCalled();
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('disables toolbar Delete while people hold spots, saying why, so the slot is deleted from its editor', () => {
    const { onExpand, onDelete } = renderSlot({ row: makeRow({ capacity: 3 }), taken: 2 });
    const del = screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' });
    expect(del.getAttribute('aria-disabled')).toBe('true');
    // Still focusable, so a keyboard or screen reader gets the reason.
    expect(del.hasAttribute('disabled')).toBe(false);
    expect(del.getAttribute('title')).toBe('2 people are signed up. Open the slot to delete it.');
    expect(screen.getByRole('button', { description: /Open the slot to delete it/ })).toBe(del);
    fireEvent.click(del);
    expect(onDelete).not.toHaveBeenCalled();
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('says "1 person" on the disabled Delete of a slot one person holds', () => {
    renderSlot({ row: makeRow({ capacity: 3 }), taken: 1 });
    expect(
      screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' }).getAttribute('title'),
    ).toBe('1 person is signed up. Open the slot to delete it.');
  });

  describe('anchor = first field by order', () => {
    const date = makeField({
      id: 'f-date',
      ref: 'date',
      name: 'Date',
      config: { fieldType: 'date' },
    });
    const category = makeField({
      id: 'f-cat',
      ref: 'category',
      name: 'Item Category',
      config: { fieldType: 'enum', choices: ['Mains', 'Sides'] },
    });
    const time = makeField({
      id: 'f-time',
      ref: 'time',
      name: 'Time',
      config: { fieldType: 'time' },
    });
    const activity = makeField({
      id: 'f-act',
      ref: 'activity',
      name: 'Activity',
      config: { fieldType: 'text', maxLength: 200 },
    });
    const location = makeField({
      id: 'f-loc',
      ref: 'location',
      name: 'Location',
      config: { fieldType: 'text', maxLength: 200 },
    });

    it('uses the first field by order as the anchor, even when a later field is time-typed', () => {
      // Regression: Potluck signup (Date, Item Category, Time) used to highlight
      // Time because of the type-based promotion. Now Date — field 0 — wins.
      renderSlot({
        fields: [date, category, time],
        row: makeRow({ values: { date: '2026-05-29', category: 'Mains', time: '17:00' } }),
      });
      expect(screen.getByText('Fri, May 29')).toBeTruthy();
      expect(screen.getByText('Mains \u00b7 5:00 PM')).toBeTruthy();
    });

    it('leaves the group field out of the title and the summary', () => {
      // Grouped by Date: the group's header shows it, so the row starts at
      // Item Category, as the slot's row on the public page does.
      renderSlot({
        fields: [date, category, time],
        groupRef: 'date',
        row: makeRow({ values: { date: '2026-05-29', category: 'Mains', time: '17:00' } }),
      });
      expect(screen.getByText('Mains')).toBeTruthy();
      expect(screen.getByText('5:00 PM')).toBeTruthy();
      expect(screen.queryByText(/Fri, May 29/)).toBeNull();
    });

    it('promotes the first field value and drops it from the summary', () => {
      renderSlot({
        fields: [activity, location],
        row: makeRow({ values: { activity: 'Surfing', location: 'Cordoba' } }),
      });
      expect(screen.getByText('Surfing')).toBeTruthy();
      expect(screen.getByText('Cordoba')).toBeTruthy();
      expect(screen.queryByText(/Surfing \u00b7 Cordoba/)).toBeNull();
      expect(screen.queryByText('Slot')).toBeNull();
    });

    it('shows "Set <label>" placeholder (lowercased) when the anchor (non-date/time) is empty', () => {
      renderSlot({
        fields: [activity],
        row: makeRow({ values: { activity: '' } }),
      });
      expect(screen.getByText('Set activity')).toBeTruthy();
      expect(screen.queryByText('Slot')).toBeNull();
    });

    it('uses "Set a date" placeholder when the anchor is an empty date field', () => {
      renderSlot({
        fields: [date],
        row: makeRow({ values: { date: '' } }),
      });
      expect(screen.getByText('Set a date')).toBeTruthy();
    });

    it('keeps the index-0 placeholder even when later fields have values (no skip-to-next-non-empty)', () => {
      renderSlot({
        fields: [activity, location],
        row: makeRow({ values: { activity: '', location: 'Cordoba' } }),
      });
      expect(screen.getByText('Set activity')).toBeTruthy();
      expect(screen.getByText('Cordoba')).toBeTruthy();
    });

    it('falls back to literal "Slot" when there are no fields at all', () => {
      renderSlot({
        fields: [],
        row: makeRow({ values: {} }),
      });
      expect(screen.getByText('Slot')).toBeTruthy();
    });

    it('aria-label reflects the promoted non-time value with em-dash separator', () => {
      renderSlot({
        fields: [activity],
        row: makeRow({ values: { activity: 'Surfing' } }),
      });
      expect(screen.getByRole('button', { name: 'Edit slot \u2014 Surfing' })).toBeTruthy();
    });

    it('aria-label includes the placeholder when the anchor is empty (a11y parity with visible label)', () => {
      renderSlot({
        fields: [activity],
        row: makeRow({ values: { activity: '' } }),
      });
      expect(screen.getByRole('button', { name: 'Edit slot \u2014 Set activity' })).toBeTruthy();
    });

    it('aria-label uses "Set a time" placeholder when the anchor is an empty time field', () => {
      renderSlot({
        fields: [time],
        row: makeRow({ values: { time: '' } }),
      });
      expect(screen.getByRole('button', { name: 'Edit slot \u2014 Set a time' })).toBeTruthy();
    });
  });
});

describe('WysiwygSlot — a slot that says TBD', () => {
  it('reads like any other row: no tag, no tint, and nothing added to its name', () => {
    renderSlot({ row: makeRow({ values: { shift: '13:00', notes: 'Job TBD' } }) });
    const button = screen.getByRole('button', { name: 'Edit slot at 1:00\u00a0PM, 0 of 2 taken' });
    expect(button.textContent).toBe('1:00\u00a0PMJob TBD0 of 2 taken');
    expect(screen.queryByText(/still says/i)).toBeNull();
    expect(screen.getByTestId('wysiwyg-slot-r1').className).not.toMatch(/bg-warn/);
  });
});

describe('WysiwygSlot — expanded', () => {
  it("renders a SlotEditor with the row's values", () => {
    renderSlot({ expanded: true });
    expect(screen.getByText('Editing slot')).toBeTruthy();
    expect((screen.getByLabelText('Shift start') as HTMLSelectElement).value).toBe('09:00');
    expect((screen.getByLabelText('Notes value') as HTMLInputElement).value).toBe(
      'Bring sunscreen',
    );
  });

  it('Done in the expanded editor calls onCollapse', () => {
    const { onCollapse } = renderSlot({ expanded: true });
    fireEvent.click(screen.getByRole('button', { name: /Done/ }));
    expect(onCollapse).toHaveBeenCalled();
  });
});
