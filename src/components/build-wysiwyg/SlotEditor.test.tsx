// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi, type Mock } from 'vitest';
import { act, render as renderUi, screen, fireEvent, within } from '@testing-library/react';
import { SlotEditor } from './SlotEditor';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';
import type { ReactElement, ReactNode } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { ClientMessages } from '@/i18n/ClientMessages';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { getTranslator, messagesFor } from '@/i18n/translator';
import { SLOT_CHANGE_SETTLE_MINUTES } from '@/lib/reminder-eligibility';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

/** The same messages in `locale`, as the page gives an organizer who reads it. */
const inLanguage = (locale: CatalogLocale) =>
  function Messages({ children }: { children: ReactNode }) {
    return (
      <ClientMessages locale={locale} messages={messagesFor(locale, BUILD_TAB_NAMESPACES)}>
        {children}
      </ClientMessages>
    );
  };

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
    focusOnOpen?: boolean;
    onFocused?: Mock<() => void>;
    /** The organizer's language; English unless given. */
    locale?: CatalogLocale;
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
  const ui = (
    <SlotEditor
      signupId="sig_1"
      row={overrides.row ?? makeRow({ values: { name: 'Existing' } })}
      label="Editing slot — Existing"
      fields={overrides.fields ?? [makeField()]}
      {...(overrides.focusOnOpen !== undefined ? { focusOnOpen: overrides.focusOnOpen } : {})}
      {...(overrides.onFocused ? { onFocused: overrides.onFocused } : {})}
      taken={overrides.taken ?? 0}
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
    />
  );
  const utils = overrides.locale
    ? renderUi(ui, { wrapper: inLanguage(overrides.locale) })
    : render(ui);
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

// Until a test answers it, the open slot's request for its people stays
// open, so its note says only how many.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Answers the open slot's request for its people with `people`, a name and
 * an email (or null) each, of `total` in all.
 */
function answerPeople(people: [string, string | null][], total = people.length) {
  const fetchMock = vi.fn(async (_url: string) =>
    Response.json({
      data: {
        people: people.map(([name, email], i) => ({ id: `com_${i}`, name, email })),
        total,
      },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Lets an answered request finish: its body read, and the editor rendered again. */
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** The note's words, and the names listed under them, once the names have come. */
async function namedNote(): Promise<{ text: string; listed: string[] }> {
  const note = screen.getByRole('note');
  const list = await within(note).findByRole('list');
  return {
    text: (note.textContent ?? '').replace(list.textContent ?? '', ''),
    listed: within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? ''),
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

  it('warns that a move emails the people holding the slot, and deleting it tells nobody', () => {
    renderEditor({ taken: 2, remindersOn: true });
    expect(screen.getByRole('note').textContent).toBe(
      "2 people are signed up. If you change the date or time, we'll email them. If you delete the slot, they lose their spot and we won't tell them.",
    );
  });

  it('warns that nobody is told when reminders are off, and that deleting removes them', () => {
    renderEditor({ taken: 1, remindersOn: false });
    expect(screen.getByRole('note').textContent).toBe(
      "1 person is signed up. Reminders are off, so we won't email them about changes. If you delete the slot, they lose their spot.",
    );
  });

  it('says who will be emailed, and when, once a save has moved the slot', () => {
    renderEditor({ taken: 2, remindersOn: true, moved: true });
    const moved =
      "You moved this slot. We'll email the 2 people signed up in about 10 minutes, with the new details. If you delete it instead, they lose their spot and we won't tell them.";
    expect(screen.getByRole('note').textContent).toBe(moved);
    // Announced through a status, since a note's new text isn't.
    expect(announced()).toBe(moved);
  });

  it('says "the person" when one person holds the moved slot', () => {
    renderEditor({ taken: 1, remindersOn: true, moved: true });
    expect(screen.getByRole('note').textContent).toBe(
      "You moved this slot. We'll email the person signed up in about 10 minutes, with the new details. If you delete it instead, they lose their spot and we won't tell them.",
    );
  });

  it('goes back to the first note, and announces nothing, when the slot is back where it was', () => {
    const { rerender } = renderEditor({ taken: 2, remindersOn: true, moved: true });
    rerender(
      <SlotEditor
        signupId="sig_1"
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
      "2 people are signed up. If you change the date or time, we'll email them. If you delete the slot, they lose their spot and we won't tell them.",
    );
    expect(announced()).toBe('');
  });

  it('keeps the reminders-off note after a move, since nobody is emailed', () => {
    renderEditor({ taken: 1, remindersOn: false, moved: true });
    expect(screen.getByRole('note').textContent).toBe(
      "1 person is signed up. Reminders are off, so we won't email them about changes. If you delete the slot, they lose their spot.",
    );
    expect(announced()).toBe('');
  });

  describe('names who deleting the slot takes off it', () => {
    it('asks for no one on a slot nobody holds, and lists no one', () => {
      const fetchMock = answerPeople([]);
      renderEditor({ taken: 0 });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(screen.queryByRole('note')).toBeNull();
      expect(screen.queryByRole('list')).toBeNull();
    });

    it('lists each person, linked to their email, under a sentence that leads into them', async () => {
      const fetchMock = answerPeople([
        ['Pat Example', 'pat@example.com'],
        ['Sam Example', null],
      ]);
      renderEditor({ taken: 2, remindersOn: true });
      expect(await namedNote()).toEqual({
        text: "2 people are signed up. If you change the date or time, we'll email them. If you delete the slot, these people lose their spot and we won't tell them:",
        listed: ['Pat Example', 'Sam Example'],
      });
      expect(fetchMock).toHaveBeenCalledWith('/api/slots/r1/commitments?limit=5');
      expect(screen.getByRole('link', { name: 'Pat Example' })).toHaveAttribute(
        'href',
        'mailto:pat@example.com',
      );
      // Someone who gave no email is named, with nothing to link to.
      expect(screen.queryByRole('link', { name: 'Sam Example' })).toBeNull();
      expect(screen.queryByRole('link', { name: /more/ })).toBeNull();
    });

    it('names one person as one, with reminders off', async () => {
      answerPeople([['Pat Example', 'pat@example.com']]);
      renderEditor({ taken: 1, remindersOn: false });
      expect((await namedNote()).text).toBe(
        "1 person is signed up. Reminders are off, so we won't email them about changes. If you delete the slot, this person loses their spot:",
      );
    });

    it('lists five, and links the rest to the Responses tab', async () => {
      const five = ['Ana', 'Ben', 'Cal', 'Dee', 'Eli'].map((name): [string, string] => [
        name,
        `${name.toLowerCase()}@example.com`,
      ]);
      answerPeople(five, 8);
      renderEditor({ taken: 8, remindersOn: true, row: makeRow({ capacity: 10 }) });
      expect((await namedNote()).listed).toEqual([...five.map(([name]) => name), 'and 3 more']);
      expect(screen.getByRole('link', { name: 'and 3 more' })).toHaveAttribute(
        'href',
        '/app/signups/sig_1/responses',
      );
    });

    it('names them after a move too, and still announces the move as before', async () => {
      answerPeople([
        ['Pat Example', 'pat@example.com'],
        ['Sam Example', 'sam@example.com'],
      ]);
      renderEditor({ taken: 2, remindersOn: true, moved: true });
      expect((await namedNote()).text).toBe(
        "You moved this slot. We'll email the 2 people signed up in about 10 minutes, with the new details. If you delete it instead, these people lose their spot and we won't tell them:",
      );
      expect(announced()).toBe(
        "You moved this slot. We'll email the 2 people signed up in about 10 minutes, with the new details. If you delete it instead, they lose their spot and we won't tell them.",
      );
    });

    it.each(CATALOG_LOCALES)('names them after a move in %s', async (locale) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      answerPeople([
        ['Pat Example', 'pat@example.com'],
        ['Sam Example', 'sam@example.com'],
      ]);
      renderEditor({ taken: 2, remindersOn: true, moved: true, locale });
      const t = getTranslator(locale, 'organizer.build', {
        onError: (error) => {
          throw error;
        },
      });
      expect(await namedNote()).toEqual({
        text: t('editor.movedNamed', {
          taken: 2,
          minutes: SLOT_CHANGE_SETTLE_MINUTES,
          people: 2,
        }),
        listed: ['Pat Example', 'Sam Example'],
      });
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it('gives way to the Spots warning, and lists them again once Spots is back up', async () => {
      const fetchMock = answerPeople([
        ['Pat Example', 'pat@example.com'],
        ['Sam Example', 'sam@example.com'],
      ]);
      const { rerender } = renderEditor({ taken: 2, row: makeRow({ capacity: 1 }) });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await settled();
      expect(screen.getByRole('note').textContent).toBe(
        '2 people are signed up, so this slot needs at least 2 spots.',
      );
      expect(screen.queryByRole('list')).toBeNull();

      rerender(
        <SlotEditor
          signupId="sig_1"
          row={makeRow({ capacity: 2 })}
          label="Editing slot — Existing"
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
      expect((await namedNote()).listed).toEqual(['Pat Example', 'Sam Example']);
    });

    it('says only how many when nobody holds it any more, or the names cannot be read', async () => {
      const countOnly =
        "2 people are signed up. If you change the date or time, we'll email them. If you delete the slot, they lose their spot and we won't tell them.";
      const fetchMock = answerPeople([]);
      const { unmount } = renderEditor({ taken: 2, remindersOn: true });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await settled();
      expect(screen.getByRole('note').textContent).toBe(countOnly);
      unmount();

      const failing = vi.fn(async () => new Response(null, { status: 500 }));
      vi.stubGlobal('fetch', failing);
      renderEditor({ taken: 2, remindersOn: true });
      await vi.waitFor(() => expect(failing).toHaveBeenCalled());
      await settled();
      expect(screen.getByRole('note').textContent).toBe(countOnly);
      expect(screen.queryByRole('list')).toBeNull();
    });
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

  it('moves focus to the first field when focusOnOpen is set', () => {
    renderEditor({ focusOnOpen: true });
    expect(screen.getByRole('textbox', { name: 'Name value' })).toHaveFocus();
  });

  it('leaves focus alone when focusOnOpen is not set', () => {
    const onFocused = vi.fn<() => void>();
    renderEditor({ onFocused });
    expect(screen.getByRole('textbox', { name: 'Name value' })).not.toHaveFocus();
    expect(onFocused).not.toHaveBeenCalled();
  });

  it('calls onFocused once it has taken focus', () => {
    const onFocused = vi.fn<() => void>();
    renderEditor({ focusOnOpen: true, onFocused });
    expect(onFocused).toHaveBeenCalledTimes(1);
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
    expect(screen.getByLabelText('Time value').tagName).toBe('SELECT');
    const qty = screen.getByLabelText('Quantity value') as HTMLInputElement;
    expect(qty.type).toBe('number');
    expect(qty.inputMode).toBe('numeric');
  });

  it('saves a time picked from the Time cell', () => {
    const { onCellChange } = renderEditor({
      fields: [makeField({ ref: 'time', name: 'Time', config: { fieldType: 'time' } })],
      row: makeRow({ values: {} }),
    });
    const time = screen.getByLabelText('Time value');
    expect(time).toHaveValue('');
    expect(screen.getByRole('option', { name: 'No time' })).toBeInTheDocument();
    fireEvent.change(time, { target: { value: '18:30' } });
    expect(onCellChange).toHaveBeenCalledWith('time', '18:30');
  });

  it('keeps a time off the 15-minute grid through opening and closing the editor', () => {
    const fields = [makeField({ ref: 'time', name: 'Time', config: { fieldType: 'time' } })];
    const row = makeRow({ values: { time: '09:10' } });
    const { onCellChange, unmount } = renderEditor({ fields, row });
    expect(screen.getByLabelText('Time value')).toHaveValue('09:10');
    expect(screen.getByRole('option', { name: '9:10\u00a0AM' })).toBeInTheDocument();
    unmount();
    renderEditor({ fields, row, onCellChange });
    expect(screen.getByLabelText('Time value')).toHaveValue('09:10');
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
        signupId="sig_1"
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
