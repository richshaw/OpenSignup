// @vitest-environment jsdom
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render as renderUi, screen, fireEvent, within } from '@testing-library/react';
import { SlotEditor } from './SlotEditor';
import { SignupLanguage } from './signup-language';
import { ValueInput } from './ValueInput';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

function makeField(overrides: Partial<BuildField> = {}): BuildField {
  return {
    id: 'f1',
    ref: 'name',
    name: 'Name',
    config: { fieldType: 'text', maxLength: 200 },
    sortOrder: 0,
    ...overrides,
  };
}

function makeRow(overrides: Partial<BuildRow> = {}): BuildRow {
  return {
    id: 'r1',
    capacity: 2,
    sortOrder: 0,
    values: {},
    ...overrides,
  };
}

function renderEditor(
  overrides: {
    row?: BuildRow;
    fields?: BuildField[];
    taken?: number;
    held?: number;
    remindersOn?: boolean;
    moved?: boolean;
    refusedTaken?: number;
    onCellChange?: Mock<(fieldRef: string, value: string) => void>;
    onCapacity?: Mock<(capacity: number | null) => void>;
    onAddEnumOption?: Mock<(fieldId: string, value: string) => void | Promise<void>>;
    position?: number;
    groupSize?: number;
    onMove?: Mock<(direction: 'up' | 'down') => void>;
    onDuplicate?: Mock<() => void>;
    onDelete?: Mock<() => void>;
    onClose?: Mock<() => void>;
  } = {},
) {
  const onCellChange = overrides.onCellChange ?? vi.fn<(fieldRef: string, value: string) => void>();
  const onCapacity = overrides.onCapacity ?? vi.fn<(capacity: number | null) => void>();
  const onAddEnumOption =
    overrides.onAddEnumOption ?? vi.fn<(fieldId: string, value: string) => void | Promise<void>>();
  const onMove = overrides.onMove ?? vi.fn<(direction: 'up' | 'down') => void>();
  const onDuplicate = overrides.onDuplicate ?? vi.fn<() => void>();
  const onDelete = overrides.onDelete ?? vi.fn<() => void>();
  const onClose = overrides.onClose ?? vi.fn<() => void>();
  const utils = render(
    <SlotEditor
      row={overrides.row ?? makeRow({ values: { name: 'Existing' } })}
      label="Editing slot — Existing"
      fields={overrides.fields ?? [makeField()]}
      taken={overrides.taken ?? 0}
      {...(overrides.held !== undefined ? { held: overrides.held } : {})}
      remindersOn={overrides.remindersOn ?? true}
      moved={overrides.moved ?? false}
      {...(overrides.refusedTaken !== undefined ? { refusedTaken: overrides.refusedTaken } : {})}
      onCellChange={onCellChange}
      onCapacity={onCapacity}
      onAddEnumOption={onAddEnumOption}
      position={overrides.position ?? 1}
      groupSize={overrides.groupSize ?? 1}
      onMove={onMove}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      onClose={onClose}
    />,
  );
  return {
    ...utils,
    onCellChange,
    onCapacity,
    onAddEnumOption,
    onMove,
    onDuplicate,
    onDelete,
    onClose,
  };
}

/**
 * What the editor's status lines say now. It has two: one for a reorder, one
 * for a save that moved the slot's date or time. Each speaks only when its
 * own text changes.
 */
function announced(): string {
  return screen
    .queryAllByRole('status')
    .map((s) => s.textContent)
    .join('');
}

describe('SlotEditor', () => {
  it('says nothing about sign-ups on a slot nobody holds', () => {
    renderEditor({ taken: 0 });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('warns that a move emails the people holding the slot, and that deleting it deletes their sign-ups for good and tells nobody', () => {
    renderEditor({ taken: 2, remindersOn: true });
    expect(screen.getByRole('note').textContent).toBe(
      "2 people are signed up. If you change the date or time, we'll email them. Deleting the slot permanently deletes their sign-ups, and we won't tell them.",
    );
  });

  it('warns that nobody is told when reminders are off, and that deleting the slot deletes their sign-up for good', () => {
    renderEditor({ taken: 1, remindersOn: false });
    expect(screen.getByRole('note').textContent).toBe(
      "1 person is signed up. Reminders are off, so we won't email them about changes. Deleting the slot permanently deletes their sign-up.",
    );
  });

  it('says who will be emailed, and when, once a save has moved the slot', () => {
    renderEditor({ taken: 2, remindersOn: true, moved: true });
    const moved =
      "You moved this slot. We'll email the 2 people signed up in about 10 minutes, with the new details. Deleting it instead permanently deletes their sign-ups, and we won't tell them.";
    expect(screen.getByRole('note').textContent).toBe(moved);
    // Announced through a status, since a note's new text isn't.
    expect(announced()).toBe(moved);
  });

  it('says "the person" when one person holds the moved slot', () => {
    renderEditor({ taken: 1, remindersOn: true, moved: true });
    expect(screen.getByRole('note').textContent).toBe(
      "You moved this slot. We'll email the person signed up in about 10 minutes, with the new details. Deleting it instead permanently deletes their sign-up, and we won't tell them.",
    );
  });

  // A held sign-up gets no email about a new time until its site confirms it,
  // but deleting the slot deletes it like any other.
  it('says only the people whose spots are final will be emailed, and that deleting takes the held ones too', () => {
    renderEditor({ taken: 3, held: 1, row: makeRow({ capacity: 3 }) });
    expect(screen.getByRole('note').textContent).toBe(
      "3 people are signed up. If you change the date or time, we'll email the 2 people whose spots are final. Deleting the slot permanently deletes every sign-up on it, held or not, and we won't tell anyone.",
    );
  });

  it('says "1 person" when only one of them is final', () => {
    renderEditor({ taken: 2, held: 1 });
    expect(screen.getByRole('note').textContent).toContain(
      "we'll email the 1 person whose spot is final.",
    );
  });

  it('counts only the final ones among who a move emails', () => {
    renderEditor({ taken: 3, held: 1, moved: true, row: makeRow({ capacity: 3 }) });
    const moved =
      "You moved this slot. In about 10 minutes, we'll email the 2 people whose spots are final, with the new details. Deleting it instead permanently deletes every sign-up on it, held or not, and we won't tell anyone.";
    expect(screen.getByRole('note').textContent).toBe(moved);
    expect(announced()).toBe(moved);
  });

  it('promises no email on a slot where every spot is only held, moved or not', () => {
    for (const moved of [false, true]) {
      const { unmount } = renderEditor({ taken: 2, held: 2, moved });
      expect(screen.getByRole('note').textContent).toBe(
        "2 people are signed up. Their spots are only held, so we won't email them about changes. Deleting the slot permanently deletes every sign-up on it, held or not, and we won't tell anyone.",
      );
      expect(announced()).toBe('');
      unmount();
    }
  });

  it('reads as ever with reminders off, held or not', () => {
    renderEditor({ taken: 2, held: 1, remindersOn: false });
    expect(screen.getByRole('note').textContent).toBe(
      "2 people are signed up. Reminders are off, so we won't email them about changes. Deleting the slot permanently deletes their sign-ups.",
    );
  });

  it('counts held spots among those a smaller number would drop', () => {
    renderEditor({ taken: 2, held: 1, row: makeRow({ capacity: 1 }) });
    expect(screen.getByRole('note').textContent).toBe(
      '2 people are signed up, so this slot needs at least 2 spots.',
    );
  });

  it('goes back to the first note, and announces nothing, when the slot is back where it was', () => {
    const { rerender } = renderEditor({ taken: 2, remindersOn: true, moved: true });
    rerender(
      <SlotEditor
        row={makeRow()}
        label="Editing slot"
        fields={[makeField()]}
        taken={2}
        remindersOn
        moved={false}
        onCellChange={vi.fn()}
        onCapacity={vi.fn()}
        onAddEnumOption={vi.fn()}
        position={1}
        groupSize={1}
        onMove={vi.fn()}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('note').textContent).toBe(
      "2 people are signed up. If you change the date or time, we'll email them. Deleting the slot permanently deletes their sign-ups, and we won't tell them.",
    );
    expect(announced()).toBe('');
  });

  it('keeps the reminders-off note after a move, since nobody is emailed', () => {
    renderEditor({ taken: 1, remindersOn: false, moved: true });
    expect(screen.getByRole('note').textContent).toBe(
      "1 person is signed up. Reminders are off, so we won't email them about changes. Deleting the slot permanently deletes their sign-up.",
    );
    expect(announced()).toBe('');
  });

  it('says beside Spots why a number was refused, in place of the usual note, and announces it', () => {
    renderEditor({ taken: 2, refusedTaken: 3, row: makeRow({ capacity: 4 }) });
    const words = '3 people are signed up, so this slot needs at least 3 spots.';
    expect(screen.getByRole('note').textContent).toBe(words);
    expect(announced()).toBe(words);
  });

  it('says the refusal on a slot nobody held when the page loaded', () => {
    renderEditor({ taken: 0, refusedTaken: 1, row: makeRow({ capacity: 2 }) });
    expect(screen.getByRole('note').textContent).toBe(
      '1 person is signed up, so this slot needs at least 1 spot.',
    );
  });

  it('warns before saving when Spots is typed below the spots taken', () => {
    renderEditor({ taken: 2, row: makeRow({ capacity: 1 }) });
    const words = '2 people are signed up, so this slot needs at least 2 spots.';
    expect(screen.getByRole('note').textContent).toBe(words);
    expect(announced()).toBe(words);
  });

  it('keeps the usual note for a number at or above the spots taken, or no limit', () => {
    for (const capacity of [2, null]) {
      const { unmount } = renderEditor({ taken: 2, row: makeRow({ capacity }) });
      expect(screen.getByRole('note').textContent).toMatch(/^2 people are signed up\. If you/);
      expect(announced()).toBe('');
      unmount();
    }
  });

  it("stops a text value at its field's maxLength", () => {
    renderEditor({
      fields: [
        makeField({
          id: 'f1',
          ref: 'name',
          name: 'Name',
          config: { fieldType: 'text', maxLength: 40 },
        }),
        makeField({ id: 'f2', ref: 'date', name: 'Date', config: { fieldType: 'date' } }),
      ],
    });
    expect((screen.getByLabelText('Name value') as HTMLInputElement).maxLength).toBe(40);
    expect(screen.getByLabelText('Date value').hasAttribute('maxlength')).toBe(false);
  });

  it('renders one input per field plus a spots input', () => {
    renderEditor({
      fields: [
        makeField({ id: 'f1', ref: 'name', name: 'Name' }),
        makeField({ id: 'f2', ref: 'date', name: 'Date', config: { fieldType: 'date' } }),
      ],
      row: makeRow({ values: { name: 'Jane', date: '2026-05-21' } }),
    });
    expect((screen.getByLabelText('Name value') as HTMLInputElement).value).toBe('Jane');
    expect((screen.getByLabelText('Date value') as HTMLInputElement).value).toBe('2026-05-21');
    expect(screen.getByLabelText('Spots')).toBeTruthy();
  });

  it('typing into a field calls onCellChange with the field ref + value', () => {
    const { onCellChange } = renderEditor({
      fields: [makeField({ ref: 'name', name: 'Name' })],
      row: makeRow({ values: { name: '' } }),
    });
    fireEvent.change(screen.getByLabelText('Name value'), { target: { value: 'New' } });
    expect(onCellChange).toHaveBeenCalledWith('name', 'New');
  });

  it('capacity input clamps numeric values to >= 1', () => {
    const { onCapacity } = renderEditor({ row: makeRow({ capacity: 3 }) });
    const cap = screen.getByLabelText('Spots') as HTMLInputElement;
    fireEvent.change(cap, { target: { value: '5' } });
    expect(onCapacity).toHaveBeenLastCalledWith(5);
    fireEvent.change(cap, { target: { value: '-2' } });
    expect(onCapacity).toHaveBeenLastCalledWith(1);
    // Non-numeric input on a type=number control surfaces as '' and is
    // treated as unlimited, not clamped to 1.
    fireEvent.change(cap, { target: { value: 'abc' } });
    expect(onCapacity).toHaveBeenLastCalledWith(null);
  });

  it('clearing the capacity input sends null (unlimited)', () => {
    const { onCapacity } = renderEditor({ row: makeRow({ capacity: 3 }) });
    const cap = screen.getByLabelText('Spots') as HTMLInputElement;
    fireEvent.change(cap, { target: { value: '' } });
    expect(onCapacity).toHaveBeenLastCalledWith(null);
  });

  it('renders an empty input with a "No limit" placeholder when capacity is null', () => {
    renderEditor({ row: makeRow({ capacity: null }) });
    const cap = screen.getByLabelText('Spots') as HTMLInputElement;
    expect(cap.value).toBe('');
    expect(cap.placeholder).toBe('No limit');
  });

  it('describes the spots input with its helper line', () => {
    renderEditor();
    const cap = screen.getByLabelText('Spots');
    const helperId = cap.getAttribute('aria-describedby');
    expect(helperId).toBeTruthy();
    expect(document.getElementById(helperId!)?.textContent).toBe(
      'How many spots this slot has. Leave blank for no limit.',
    );
  });

  it('Done button calls onClose', () => {
    const { onClose } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Done/ }));
    expect(onClose).toHaveBeenCalled();
  });

  it('is a group named for its slot, so its buttons are heard with it', () => {
    renderEditor();
    const group = screen.getByRole('group', { name: 'Editing slot — Existing' });
    expect(within(group).getByRole('button', { name: /Done/ })).toBeTruthy();
  });

  it('Escape in any box closes it, as Done does', () => {
    const { onClose, onCellChange } = renderEditor();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name value' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText('Spots'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    // Nothing typed is undone.
    expect(onCellChange).not.toHaveBeenCalled();
  });

  it('other keys leave it open', () => {
    const { onClose } = renderEditor();
    fireEvent.keyDown(screen.getByLabelText('Spots'), { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('Escape in a list', () => {
    const listFields = () => [
      makeField({
        id: 'f2',
        ref: 'kind',
        name: 'Kind',
        config: { fieldType: 'enum', choices: ['Option 1'] },
      }),
    ];

    it('closes only an open menu, and focus goes back to its trigger', () => {
      const { onClose } = renderEditor({ fields: listFields(), row: makeRow({ values: {} }) });
      const trigger = screen.getByRole('button', { name: 'Kind value' });
      fireEvent.click(trigger);
      fireEvent.keyDown(screen.getByRole('option', { name: /Option 1/ }), { key: 'Escape' });
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(trigger).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
      // With the menu closed, the next Escape closes the editor.
      fireEvent.keyDown(trigger, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes only the box for a new item', () => {
      const { onClose } = renderEditor({ fields: listFields(), row: makeRow({ values: {} }) });
      const trigger = screen.getByRole('button', { name: 'Kind value' });
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'New option name' }), {
        key: 'Escape',
      });
      expect(screen.queryByRole('textbox', { name: 'New option name' })).toBeNull();
      expect(trigger).toHaveFocus();
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  it('Delete button calls onDelete', () => {
    const { onDelete } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Delete/ }));
    expect(onDelete).toHaveBeenCalled();
  });

  it('Duplicate button calls onDuplicate', () => {
    const { onDuplicate } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: /Duplicate/ }));
    expect(onDuplicate).toHaveBeenCalled();
  });

  it('renders native input types for date and number fields, and a select for time', () => {
    renderEditor({
      fields: [
        makeField({ id: 'f1', ref: 'date', name: 'Date', config: { fieldType: 'date' } }),
        makeField({ id: 'f2', ref: 'time', name: 'Time', config: { fieldType: 'time' } }),
        makeField({ id: 'f3', ref: 'qty', name: 'Quantity', config: { fieldType: 'number' } }),
      ],
      row: makeRow({ values: {} }),
    });
    const date = screen.getByLabelText('Date value') as HTMLInputElement;
    expect(date.type).toBe('date');
    // The services refuse a date before 1900.
    expect(date.min).toBe('1900-01-01');
    expect(screen.getByLabelText('Time start').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Time end').tagName).toBe('SELECT');
    const qty = screen.getByLabelText('Quantity value') as HTMLInputElement;
    expect(qty.type).toBe('number');
    expect(qty.inputMode).toBe('numeric');
  });

  it("shows a Money field's currency sign in the box, and types the amount alone", () => {
    const { onCellChange } = renderEditor({
      fields: [
        makeField({ ref: 'price', name: 'Price', config: { fieldType: 'money', currency: 'USD' } }),
      ],
      row: makeRow({ values: { price: '10' } }),
    });
    const price = screen.getByLabelText('Price value') as HTMLInputElement;
    expect(price.parentElement?.textContent).toBe('$');
    expect(price.previousElementSibling?.textContent).toBe('$');
    expect(price.value).toBe('10');
    expect(document.getElementById(price.getAttribute('aria-describedby')!)?.textContent).toBe('$');
    fireEvent.change(price, { target: { value: '12.5' } });
    expect(onCellChange).toHaveBeenCalledWith('price', '12.5');
  });

  it("writes the sign after the amount where the signup's language does", () => {
    render(
      <SignupLanguage.Provider value="sv">
        <ValueInput type="number" currency="SEK" aria-label="Pris" defaultValue="10" />
      </SignupLanguage.Provider>,
    );
    const price = screen.getByLabelText('Pris');
    expect(price.previousElementSibling).toBeNull();
    expect(price.nextElementSibling?.textContent).toBe('kr');
  });

  it('saves a time picked from the Time cell', () => {
    const { onCellChange } = renderEditor({
      fields: [makeField({ ref: 'time', name: 'Time', config: { fieldType: 'time' } })],
      row: makeRow({ values: {} }),
    });
    const time = screen.getByLabelText('Time start');
    expect(time).toHaveValue('');
    expect(screen.getByRole('option', { name: 'No time' })).toBeInTheDocument();
    fireEvent.change(time, { target: { value: '18:30' } });
    expect(onCellChange).toHaveBeenCalledWith('time', '18:30');
  });

  describe('the end time a Time field may have', () => {
    const fields = [makeField({ ref: 'shift', name: 'Shift', config: { fieldType: 'time' } })];

    it('shows its start and end, and saves them as one value', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '09:00' } }),
      });
      expect(screen.getByLabelText('Shift start')).toHaveValue('09:00');
      const end = screen.getByLabelText('Shift end');
      expect(end).toHaveValue('');
      fireEvent.change(end, { target: { value: '12:00' } });
      expect(onCellChange).toHaveBeenCalledWith('shift', '09:00-12:00');
    });

    it('lists the end times after the start, on round the clock', () => {
      renderEditor({ fields, row: makeRow({ values: { shift: '22:00-02:00' } }) });
      const end = screen.getByLabelText('Shift end');
      expect(end).toHaveValue('02:00');
      const times = [...end.querySelectorAll('option')].map((o) => o.value);
      expect(times.slice(0, 3)).toEqual(['', '22:15', '22:30']);
      expect(times).toContain('02:00');
      expect(times).not.toContain('22:00');
    });

    it("lists the next morning's end times under their own heading", () => {
      renderEditor({ fields, row: makeRow({ values: { shift: '09:00-12:00' } }) });
      const end = screen.getByLabelText('Shift end');
      const nextDay = end.querySelector('optgroup');
      expect(nextDay).toHaveAttribute('label', 'Next day');
      const morning = [...nextDay!.querySelectorAll('option')].map((o) => o.value);
      expect(morning[0]).toBe('00:00');
      expect(morning.at(-1)).toBe('08:45');
      // The same day's times are outside it, the latest just before midnight.
      expect(end.querySelector(':scope > option:last-of-type')).toHaveValue('23:45');
    });

    it('keeps the end when the start moves, and drops it when the start moves onto it', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '09:00-12:00' } }),
      });
      const start = screen.getByLabelText('Shift start');
      fireEvent.change(start, { target: { value: '10:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '10:00-12:00');
      fireEvent.change(start, { target: { value: '12:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '12:00');
    });

    it('drops a same-day end when the start moves past it, rather than making it overnight', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '09:00-12:00' } }),
      });
      fireEvent.change(screen.getByLabelText('Shift start'), { target: { value: '13:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '13:00');
    });

    it('keeps an end after midnight when the start moves', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '22:00-02:00' } }),
      });
      fireEvent.change(screen.getByLabelText('Shift start'), { target: { value: '23:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '23:00-02:00');
    });

    it('drops an end after midnight when the start moves into the day before it', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '22:00-02:00' } }),
      });
      const start = screen.getByLabelText('Shift start');
      // Keeping 02:00 here would make a 23- or 14-hour shift.
      fireEvent.change(start, { target: { value: '03:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '03:00');
      fireEvent.change(start, { target: { value: '12:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '12:00');
      // Later in the night, the end still comes after the start.
      fireEvent.change(start, { target: { value: '23:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '23:00-02:00');
      fireEvent.change(start, { target: { value: '01:00' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '01:00-02:00');
    });

    it('clears the end with the start, and waits for a start before taking an end', () => {
      const { onCellChange } = renderEditor({
        fields,
        row: makeRow({ values: { shift: '09:00-12:00' } }),
      });
      fireEvent.change(screen.getByLabelText('Shift start'), { target: { value: '' } });
      expect(onCellChange).toHaveBeenLastCalledWith('shift', '');
    });

    it('offers no end before the slot has a start', () => {
      renderEditor({ fields, row: makeRow({ values: {} }) });
      expect(screen.getByLabelText('Shift end')).toBeDisabled();
      expect(screen.getByRole('option', { name: 'No end time' })).toBeInTheDocument();
    });
  });

  it('keeps a time off the 15-minute grid through opening and closing the editor', () => {
    const fields = [makeField({ ref: 'time', name: 'Time', config: { fieldType: 'time' } })];
    const row = makeRow({ values: { time: '09:10' } });
    const { onCellChange, unmount } = renderEditor({ fields, row });
    expect(screen.getByLabelText('Time start')).toHaveValue('09:10');
    expect(screen.getByRole('option', { name: '9:10\u00a0AM' })).toBeInTheDocument();
    unmount();
    renderEditor({ fields, row, onCellChange });
    expect(screen.getByLabelText('Time start')).toHaveValue('09:10');
    expect(onCellChange).not.toHaveBeenCalled();
  });

  // A label around the picker passes each click inside the menu on to the
  // trigger, which reopened the menu after a pick and closed "Add to list".
  // jsdom can't show that (its React updates land after the label has checked
  // the click), so this pins the structure; tests/e2e/enum-picker.spec.ts
  // clicks through it in a browser.
  it('does not wrap a list picker in a label', () => {
    renderEditor({
      fields: [
        makeField({ id: 'f1', ref: 'name', name: 'Name' }),
        makeField({
          id: 'f2',
          ref: 'kind',
          name: 'Kind',
          config: { fieldType: 'enum', choices: ['Option 1'] },
        }),
      ],
      row: makeRow({ values: {} }),
    });
    expect(screen.getByTestId('enum-picker').closest('label')).toBeNull();
    expect(screen.getByRole('button', { name: 'Kind value' })).toBeTruthy();
    // Other cells keep their label.
    expect(screen.getByLabelText('Name value').closest('label')).not.toBeNull();
  });
});

describe('SlotEditor — Move up and Move down', () => {
  it('asks to move the slot, and says where it went once it has', () => {
    const { onMove, rerender } = renderEditor({ position: 3, groupSize: 4 });
    const up = screen.getByRole('button', { name: 'Move up' });
    up.focus();
    fireEvent.click(up);
    expect(onMove).toHaveBeenCalledWith('up');
    rerender(
      <SlotEditor
        row={makeRow({ values: { name: 'Existing' } })}
        label="Editing slot — Existing"
        fields={[makeField()]}
        taken={0}
        remindersOn
        onCellChange={vi.fn()}
        onCapacity={vi.fn()}
        onAddEnumOption={vi.fn()}
        position={2}
        groupSize={4}
        onMove={onMove}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(announced()).toBe('Moved to 2 of 4');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move up' }));
  });

  it('does nothing at the top, says so, and keeps focus on the button', () => {
    const { onMove } = renderEditor({ position: 1, groupSize: 3 });
    const up = screen.getByRole('button', { name: 'Move up' });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect((up as HTMLButtonElement).disabled).toBe(false);
    up.focus();
    fireEvent.click(up);
    expect(onMove).not.toHaveBeenCalled();
    expect(announced()).toBe('Already at the top');
    expect(document.activeElement).toBe(up);
    expect(screen.getByRole('button', { name: 'Move down' }).getAttribute('aria-disabled')).toBe(
      'false',
    );
  });

  it('does nothing at the bottom, and says so', () => {
    const { onMove } = renderEditor({ position: 3, groupSize: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Move down' }));
    expect(onMove).not.toHaveBeenCalled();
    expect(announced()).toBe('Already at the bottom');
  });

  it('says nothing on the status line before a move', () => {
    renderEditor({ position: 2, groupSize: 3 });
    expect(announced()).toBe('');
  });
});
