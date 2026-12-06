// @vitest-environment jsdom
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor } from '@testing-library/react';
import { WysiwygSlot } from './WysiwygSlot';
import type { BuildField, BuildRow, DeleteOutcome } from '../build-shared/useBuildState';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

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
  displayFields?: BuildField[];
  /** Every field, the group's too; the display fields when not given. */
  fields?: BuildField[];
  onExpand?: Mock<(byKeyboard: boolean) => void>;
  onCollapse?: Mock<() => void>;
  onEditCell?: Mock<(fieldRef: string, value: string) => void>;
  onSetCapacity?: Mock<(capacity: number | null) => void>;
  onAddEnumOption?: Mock<(fieldId: string, value: string) => void | Promise<void>>;
  onDuplicate?: Mock<() => void>;
  onDelete?: Mock<(force: boolean) => Promise<DeleteOutcome>>;
};

function renderSlot(overrides: RenderProps = {}) {
  const onExpand = overrides.onExpand ?? vi.fn<(byKeyboard: boolean) => void>();
  const onCollapse = overrides.onCollapse ?? vi.fn<() => void>();
  const onEditCell = overrides.onEditCell ?? vi.fn<(fieldRef: string, value: string) => void>();
  const onSetCapacity = overrides.onSetCapacity ?? vi.fn<(capacity: number | null) => void>();
  const onAddEnumOption =
    overrides.onAddEnumOption ?? vi.fn<(fieldId: string, value: string) => void | Promise<void>>();
  const onDuplicate = overrides.onDuplicate ?? vi.fn<() => void>();
  const onDelete =
    overrides.onDelete ??
    vi.fn<(force: boolean) => Promise<DeleteOutcome>>().mockResolvedValue('deleted');
  const defaultDisplayFields: BuildField[] = [
    makeField({ ref: 'shift', name: 'Shift' }),
    makeField({
      id: 'f2',
      ref: 'notes',
      name: 'Notes',
      config: { fieldType: 'text', maxLength: 200 },
    }),
  ];
  const displayFields = overrides.displayFields ?? defaultDisplayFields;
  const utils = render(
    <WysiwygSlot
      row={overrides.row ?? makeRow()}
      taken={overrides.taken ?? 0}
      remindersOn={false}
      fields={overrides.fields ?? displayFields}
      displayFields={displayFields}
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

  it('toolbar Delete deletes an empty slot at once, and stops propagation', async () => {
    const { onExpand, onDelete } = renderSlot();
    fireEvent.click(screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' }));
    expect(onDelete).toHaveBeenCalledWith(false);
    expect(onExpand).not.toHaveBeenCalled();
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('toolbar Delete on a slot people have signed up for', () => {
    // The page counted nobody; the server's refusal counts the spots held now.
    const refusedThenDeleted = () =>
      vi
        .fn<(force: boolean) => Promise<DeleteOutcome>>()
        .mockImplementation(async (force) => (force ? 'deleted' : { signedUp: 2 }));

    it('asks first, with the server’s count, and Keep it leaves the slot', async () => {
      const onDelete = refusedThenDeleted();
      renderSlot({ taken: 0, onDelete });
      const trigger = screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' });
      fireEvent.click(trigger);
      const dialog = await screen.findByRole('dialog', {
        name: '2 spots are taken on this slot. Deleting the slot removes everyone who signed up for it.',
      });
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      const keep = screen.getByRole('button', { name: 'Keep it' });
      expect(keep).toHaveFocus();
      fireEvent.click(keep);
      expect(dialog.isConnected).toBe(false);
      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(trigger).toHaveFocus();
    });

    it('Delete slot sends it again, forced', async () => {
      const onDelete = refusedThenDeleted();
      renderSlot({ onDelete });
      fireEvent.click(screen.getByRole('button', { name: 'Delete slot at 9:00\u00a0AM' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Delete slot' }));
      await waitFor(() => expect(onDelete).toHaveBeenLastCalledWith(true));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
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
        displayFields: [date, category, time],
        row: makeRow({ values: { date: '2026-05-29', category: 'Mains', time: '17:00' } }),
      });
      expect(screen.getByText('Fri, May 29')).toBeTruthy();
      expect(screen.getByText('Mains \u00b7 5:00 PM')).toBeTruthy();
    });

    it('promotes the first field value and drops it from the summary', () => {
      renderSlot({
        displayFields: [activity, location],
        row: makeRow({ values: { activity: 'Surfing', location: 'Cordoba' } }),
      });
      expect(screen.getByText('Surfing')).toBeTruthy();
      expect(screen.getByText('Cordoba')).toBeTruthy();
      expect(screen.queryByText(/Surfing \u00b7 Cordoba/)).toBeNull();
      expect(screen.queryByText('Slot')).toBeNull();
    });

    it('shows "Set <label>" placeholder (lowercased) when the anchor (non-date/time) is empty', () => {
      renderSlot({
        displayFields: [activity],
        row: makeRow({ values: { activity: '' } }),
      });
      expect(screen.getByText('Set activity')).toBeTruthy();
      expect(screen.queryByText('Slot')).toBeNull();
    });

    it('uses "Set a date" placeholder when the anchor is an empty date field', () => {
      renderSlot({
        displayFields: [date],
        row: makeRow({ values: { date: '' } }),
      });
      expect(screen.getByText('Set a date')).toBeTruthy();
    });

    it('keeps the index-0 placeholder even when later fields have values (no skip-to-next-non-empty)', () => {
      renderSlot({
        displayFields: [activity, location],
        row: makeRow({ values: { activity: '', location: 'Cordoba' } }),
      });
      expect(screen.getByText('Set activity')).toBeTruthy();
      expect(screen.getByText('Cordoba')).toBeTruthy();
    });

    it('falls back to literal "Slot" when there are no fields at all', () => {
      renderSlot({
        displayFields: [],
        row: makeRow({ values: {} }),
      });
      expect(screen.getByText('Slot')).toBeTruthy();
    });

    it('aria-label reflects the promoted non-time value with em-dash separator', () => {
      renderSlot({
        displayFields: [activity],
        row: makeRow({ values: { activity: 'Surfing' } }),
      });
      expect(screen.getByRole('button', { name: 'Edit slot \u2014 Surfing' })).toBeTruthy();
    });

    it('aria-label includes the placeholder when the anchor is empty (a11y parity with visible label)', () => {
      renderSlot({
        displayFields: [activity],
        row: makeRow({ values: { activity: '' } }),
      });
      expect(screen.getByRole('button', { name: 'Edit slot \u2014 Set activity' })).toBeTruthy();
    });

    it('aria-label uses "Set a time" placeholder when the anchor is an empty time field', () => {
      renderSlot({
        displayFields: [time],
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
    expect((screen.getByLabelText('Shift value') as HTMLInputElement).value).toBe('09:00');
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
