// @vitest-environment jsdom
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render as renderUi, screen, fireEvent } from '@testing-library/react';
import { WysiwygGroup, type SlotGroup } from './WysiwygGroup';
import type { BuildField, BuildRow } from '../build-shared/useBuildState';
import type { UseReorderableResult } from '../build-shared/useReorderable';
import { FIELD_VALUE_INPUT_CLASS } from '../build-shared/fieldTypes';
import { useState, type ReactElement } from 'react';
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

function makeRow(overrides: Partial<BuildRow> = {}): BuildRow {
  return {
    id: 'r1',
    capacity: 2,
    sortOrder: 0,
    values: {},
    ...overrides,
  };
}

function makeField(overrides: Partial<BuildField> = {}): BuildField {
  return {
    id: 'f1',
    ref: 'date',
    name: 'Date',
    config: { fieldType: 'date' },
    sortOrder: 0,
    ...overrides,
  };
}

function renderGroup(
  overrides: {
    group?: Partial<SlotGroup>;
    groupField?: BuildField | null;
    fields?: BuildField[];
    expandedRowId?: string | null;
    onExpandRow?: Mock<(rowId: string | null) => void>;
    onEditCell?: Mock<(rowId: string, fieldRef: string, value: string) => void>;
    onSetCapacity?: Mock<(rowId: string, capacity: number | null) => void>;
    onAddEnumOption?: Mock<(fieldId: string, value: string) => void | Promise<void>>;
    onMoveRow?: Mock<(rowId: string, neighborId: string) => void>;
    onDuplicateRow?: Mock<(rowId: string) => void>;
    onDeleteRow?: Mock<(rowId: string) => void>;
    onAddSlot?: Mock<(groupKey: string) => void>;
    onRenameGroup?: Mock<(oldKey: string, newKey: string) => void>;
  } = {},
) {
  const onAddSlot = overrides.onAddSlot ?? vi.fn<(groupKey: string) => void>();
  const onRenameGroup =
    overrides.onRenameGroup ?? vi.fn<(oldKey: string, newKey: string) => void>();
  const onExpandRow = overrides.onExpandRow ?? vi.fn<(rowId: string | null) => void>();
  const onEditCell =
    overrides.onEditCell ?? vi.fn<(rowId: string, fieldRef: string, value: string) => void>();
  const onSetCapacity =
    overrides.onSetCapacity ?? vi.fn<(rowId: string, capacity: number | null) => void>();
  const onAddEnumOption =
    overrides.onAddEnumOption ?? vi.fn<(fieldId: string, value: string) => void | Promise<void>>();
  const onMoveRow = overrides.onMoveRow ?? vi.fn<(rowId: string, neighborId: string) => void>();
  const onDuplicateRow = overrides.onDuplicateRow ?? vi.fn<(rowId: string) => void>();
  const onDeleteRow = overrides.onDeleteRow ?? vi.fn<(rowId: string) => void>();
  const group: SlotGroup = {
    key: '2026-05-21',
    rawValue: '2026-05-21',
    rows: [makeRow({ id: 'r1' }), makeRow({ id: 'r2' })],
    ...overrides.group,
  };
  const groupField = 'groupField' in overrides ? (overrides.groupField ?? null) : makeField();
  const utils = render(
    <WysiwygGroup
      group={group}
      groupField={groupField}
      fields={overrides.fields ?? (groupField ? [groupField] : [])}
      takenBySlot={{}}
      heldBySlot={{}}
      remindersOn={false}
      expandedRowId={overrides.expandedRowId ?? null}
      onExpandRow={onExpandRow}
      onEditCell={onEditCell}
      onSetCapacity={onSetCapacity}
      onAddEnumOption={onAddEnumOption}
      onMoveRow={onMoveRow}
      onDuplicateRow={onDuplicateRow}
      onDeleteRow={onDeleteRow}
      onAddSlot={onAddSlot}
      onRenameGroup={onRenameGroup}
      slotMoved={() => false}
      capacityRefusal={() => undefined}
      renameFailed={false}
      reorder={NO_REORDER}
    />,
  );
  return {
    ...utils,
    onMoveRow,
    onAddSlot,
    onRenameGroup,
    onExpandRow,
    onEditCell,
    onSetCapacity,
    onAddEnumOption,
    onDuplicateRow,
    onDeleteRow,
  };
}

describe('WysiwygGroup', () => {
  it('renders one row per group row', () => {
    renderGroup();
    expect(screen.getByTestId('wysiwyg-slot-r1')).toBeTruthy();
    expect(screen.getByTestId('wysiwyg-slot-r2')).toBeTruthy();
  });

  it('renders the prettified date as the editable header', () => {
    renderGroup({ group: { rawValue: '2026-05-21', key: '2026-05-21' } });
    expect(screen.getByRole('button', { name: /Group header.*Thu, May 21/ })).toBeTruthy();
  });

  it('omits the header when no group field is supplied (flat mode)', () => {
    renderGroup({ groupField: null, group: { key: '__flat__', rawValue: '' } });
    expect(screen.queryByRole('button', { name: /Group header/ })).toBeNull();
  });

  it('"Add a slot" calls onAddSlot with the group key', () => {
    const { onAddSlot } = renderGroup({ group: { key: '2026-05-21', rawValue: '2026-05-21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a slot' }));
    expect(onAddSlot).toHaveBeenCalledWith('2026-05-21');
  });

  it('"Add a slot" below rows keeps its hover colour and its dashed top border', () => {
    renderGroup({ group: { key: '2026-05-21', rawValue: '2026-05-21', rows: [makeRow()] } });
    const classes = screen.getByRole('button', { name: 'Add a slot' }).className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining(['hover:text-brand', 'border-t', 'border-dashed']),
    );
  });

  it('edits a date header in a date input that starts where the services do', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '2026-05-21', rawValue: '2026-05-21', rows: [makeRow()] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Thu, May 21/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    expect(input.type).toBe('date');
    expect(input.min).toBe('1900-01-01');
    fireEvent.change(input, { target: { value: '2026-05-22' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameGroup).toHaveBeenCalledOnce();
    expect(onRenameGroup).toHaveBeenCalledWith('2026-05-21', '2026-05-22');
  });

  it("boxes a date header's input as the slot editor does, not in the header's small caps", () => {
    renderGroup({ group: { key: '2026-05-21', rawValue: '2026-05-21', rows: [makeRow()] } });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Thu, May 21/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    expect(input.className).toBe(FIELD_VALUE_INPUT_CLASS);
  });

  it('leaves a date header alone when the date is only half typed', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '2026-05-21', rawValue: '2026-05-21', rows: [makeRow()] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Thu, May 21/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    // A date input reports '' until every part of the date is filled in.
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onRenameGroup).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Group header.*Thu, May 21/ })).toBeTruthy();
  });

  it('sets an empty date group from a blank date input', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '__empty__', rawValue: '', rows: [makeRow()] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Set a date/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    expect(input.type).toBe('date');
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: '2026-11-14' } });
    fireEvent.blur(input);
    expect(onRenameGroup).toHaveBeenCalledWith('__empty__', '2026-11-14');
  });

  it("offers only the list's choices for a List header", () => {
    const { onRenameGroup } = renderGroup({
      group: { key: 'Cups', rawValue: 'Cups', rows: [makeRow()] },
      groupField: makeField({
        ref: 'item',
        name: 'Item',
        config: { fieldType: 'enum', choices: ['Cups', 'Plates'] },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Cups/ }));
    expect(screen.queryByRole('textbox')).toBeNull();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Cups', 'Plates']);
    fireEvent.click(screen.getByRole('option', { name: 'Plates' }));
    expect(onRenameGroup).toHaveBeenCalledWith('Cups', 'Plates');
  });

  it('adds a new choice to the list before renaming a List header to it', async () => {
    const onAddEnumOption = vi
      .fn<(fieldId: string, value: string) => Promise<void>>()
      .mockResolvedValue();
    const { onRenameGroup } = renderGroup({
      group: { key: 'Cups', rawValue: 'Cups', rows: [makeRow()] },
      groupField: makeField({
        id: 'f-item',
        ref: 'item',
        name: 'Item',
        config: { fieldType: 'enum', choices: ['Cups'] },
      }),
      onAddEnumOption,
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Cups/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to list' }));
    const input = screen.getByLabelText('New option name');
    fireEvent.change(input, { target: { value: 'Forks' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => expect(onRenameGroup).toHaveBeenCalledWith('Cups', 'Forks'));
    expect(onAddEnumOption).toHaveBeenCalledWith('f-item', 'Forks');
  });

  it('keeps free text for a Short text header', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: 'Snacks', rawValue: 'Snacks', rows: [makeRow()] },
      groupField: makeField({
        ref: 'what',
        name: 'What',
        config: { fieldType: 'text', maxLength: 200 },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Snacks/ }));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Drinks' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameGroup).toHaveBeenCalledWith('Snacks', 'Drinks');
  });

  it('edits a Number header in a number input, as the slot editor does', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '3', rawValue: '3', rows: [makeRow()] },
      groupField: makeField({ ref: 'table', name: 'Table', config: { fieldType: 'number' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*3/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    expect(input.type).toBe('number');
    expect(input.className).toBe(FIELD_VALUE_INPUT_CLASS);
    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameGroup).toHaveBeenCalledWith('3', '4');
  });

  it("edits a Money header beside its currency's sign, as the slot editor does", () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '10', rawValue: '10', rows: [makeRow()] },
      groupField: makeField({
        ref: 'price',
        name: 'Price',
        config: { fieldType: 'money', currency: 'USD' },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*10/ }));
    const input = screen.getByLabelText(/Group header/);
    const sign = input.previousElementSibling!;
    expect(sign.textContent).toBe('$');
    // Pressing the sign leaves focus in the input, so the edit goes on.
    expect(fireEvent.mouseDown(sign)).toBe(false);
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameGroup).toHaveBeenCalledWith('10', '12');
  });

  it('leaves a Number header alone when the input holds no number', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '3', rawValue: '3', rows: [makeRow()] },
      groupField: makeField({ ref: 'table', name: 'Table', config: { fieldType: 'number' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*3/ }));
    const input = screen.getByLabelText(/Group header/) as HTMLInputElement;
    // A number input reports '' for anything that isn't a number.
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onRenameGroup).not.toHaveBeenCalled();
  });

  it('offers the time list for a Time header, not free text', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '09:00', rawValue: '09:00', rows: [makeRow()] },
      groupField: makeField({ ref: 'start', name: 'Start', config: { fieldType: 'time' } }),
    });
    expect(screen.queryByRole('textbox')).toBeNull();
    const select = screen.getByRole('combobox', {
      name: /^Group header — 9:00/,
    }) as HTMLSelectElement;
    expect(select.value).toBe('09:00');
    fireEvent.change(select, { target: { value: '09:30' } });
    expect(onRenameGroup).toHaveBeenCalledWith('09:00', '09:30');
  });

  it('prompts for a time in an empty Time group, and never clears a set one', () => {
    const empty = renderGroup({
      group: { key: '__empty__', rawValue: '', rows: [makeRow()] },
      groupField: makeField({ ref: 'start', name: 'Start', config: { fieldType: 'time' } }),
    });
    const select = screen.getByRole('combobox', { name: /^Group header — Set a time/ });
    expect((select as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('Set a time');
    fireEvent.change(select, { target: { value: '18:00' } });
    expect(empty.onRenameGroup).toHaveBeenCalledWith('__empty__', '18:00');
    empty.unmount();

    const set = renderGroup({
      group: { key: '09:00', rawValue: '09:00', rows: [makeRow()] },
      groupField: makeField({ ref: 'start', name: 'Start', config: { fieldType: 'time' } }),
    });
    fireEvent.change(screen.getByRole('combobox', { name: /^Group header — 9:00/ }), {
      target: { value: '' },
    });
    expect(set.onRenameGroup).not.toHaveBeenCalled();
  });

  it('shows no end list in a Time header whose group has no end', () => {
    renderGroup({
      group: { key: '09:00', rawValue: '09:00', rows: [makeRow()] },
      groupField: makeField({ ref: 'start', name: 'Start', config: { fieldType: 'time' } }),
    });
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: /Group header end time/ })).toBeNull();
    // With no end beside it, it is named as any other header is.
    expect(screen.getByRole('combobox')).toHaveAccessibleName('Group header — 9:00\u00a0AM');
  });

  it('offers a start and an end for a Time header whose group has an end', () => {
    const { onRenameGroup } = renderGroup({
      group: { key: '09:00-12:00', rawValue: '09:00-12:00', rows: [makeRow()] },
      groupField: makeField({ ref: 'shift', name: 'Shift', config: { fieldType: 'time' } }),
    });
    // The heading reads as the slots do, start and end together, and its
    // start list is named as the start.
    const start = screen.getByRole('combobox', {
      name: 'Group header start time — 9:00\u00a0AM\u00a0– 12:00\u00a0PM',
    });
    expect(start).toHaveValue('09:00');
    const end = screen.getByRole('combobox', { name: /Group header end time/ });
    expect(end).toHaveValue('12:00');
    fireEvent.change(end, { target: { value: '13:00' } });
    expect(onRenameGroup).toHaveBeenCalledWith('09:00-12:00', '09:00-13:00');
  });

  it("stops a Short text header at its field's maxLength", () => {
    renderGroup({
      group: { key: 'Snacks', rawValue: 'Snacks', rows: [makeRow()] },
      groupField: makeField({
        ref: 'what',
        name: 'What',
        config: { fieldType: 'text', maxLength: 40 },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: /Group header.*Snacks/ }));
    expect((screen.getByRole('textbox') as HTMLInputElement).maxLength).toBe(40);
  });

  it('says so next to the header when its last change did not save', () => {
    render(
      <WysiwygGroup
        group={{ key: '2026-05-21', rawValue: '2026-05-21', rows: [] }}
        groupField={makeField()}
        fields={[makeField()]}
        takenBySlot={{}}
        heldBySlot={{}}
        remindersOn={false}
        expandedRowId={null}
        onExpandRow={vi.fn()}
        onEditCell={vi.fn()}
        onSetCapacity={vi.fn()}
        onAddEnumOption={vi.fn()}
        onMoveRow={vi.fn()}
        onDuplicateRow={vi.fn()}
        onDeleteRow={vi.fn()}
        onAddSlot={vi.fn()}
        onRenameGroup={vi.fn()}
        slotMoved={() => false}
        capacityRefusal={() => undefined}
        renameFailed
        reorder={NO_REORDER}
      />,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/didn.t save/);
  });

  it('shows "Set a date" placeholder for the empty-bucket header on a date group field', () => {
    renderGroup({
      group: { key: '__empty__', rawValue: '', rows: [makeRow()] },
      groupField: makeField({ config: { fieldType: 'date' } }),
    });
    expect(screen.getByRole('button', { name: /Group header.*Set a date/ })).toBeTruthy();
    // Visible placeholder must match the aria-label — not the ISO format string.
    expect(screen.getByText('Set a date')).toBeTruthy();
  });

  it('derives empty-bucket placeholder from the field label for non-date types', () => {
    renderGroup({
      group: { key: '__empty__', rawValue: '', rows: [makeRow()] },
      groupField: makeField({
        ref: 'what',
        name: 'What',
        config: { fieldType: 'text', maxLength: 200 },
      }),
    });
    expect(screen.getByRole('button', { name: /Group header.*Set what/ })).toBeTruthy();
    expect(screen.getByText('Set what')).toBeTruthy();
  });
});

describe('WysiwygGroup — moving a slot from its editor', () => {
  /** A group that puts a slot in its neighbor's place, as the Build tab does. */
  function MovingGroup({ onMoveRow }: { onMoveRow: (rowId: string, neighborId: string) => void }) {
    const [rows, setRows] = useState<BuildRow[]>([
      makeRow({ id: 'r1' }),
      makeRow({ id: 'r2' }),
      makeRow({ id: 'r3' }),
    ]);
    return (
      <WysiwygGroup
        group={{ key: '__flat__', rawValue: '', rows }}
        groupField={null}
        fields={[]}
        takenBySlot={{}}
        heldBySlot={{}}
        remindersOn={false}
        expandedRowId="r2"
        onExpandRow={vi.fn()}
        onEditCell={vi.fn()}
        onSetCapacity={vi.fn()}
        onAddEnumOption={vi.fn()}
        onMoveRow={(rowId, neighborId) => {
          onMoveRow(rowId, neighborId);
          setRows((current) => {
            const next = current.slice();
            const from = next.findIndex((r) => r.id === rowId);
            const to = next.findIndex((r) => r.id === neighborId);
            const [moved] = next.splice(from, 1);
            if (moved) next.splice(to, 0, moved);
            return next;
          });
        }}
        onDuplicateRow={vi.fn()}
        onDeleteRow={vi.fn()}
        onAddSlot={vi.fn()}
        onRenameGroup={vi.fn()}
        slotMoved={() => false}
        capacityRefusal={() => undefined}
        renameFailed={false}
        reorder={NO_REORDER}
      />
    );
  }

  const order = () =>
    screen.getAllByTestId(/^wysiwyg-slot-/).map((el) => el.dataset.testid?.replace(/^.*-/, ''));

  it('moves the slot down past its neighbor and keeps focus on Move down', () => {
    const onMoveRow = vi.fn<(rowId: string, neighborId: string) => void>();
    render(<MovingGroup onMoveRow={onMoveRow} />);
    const down = screen.getByRole('button', { name: 'Move down' });
    down.focus();
    fireEvent.click(down);
    expect(onMoveRow).toHaveBeenCalledWith('r2', 'r3');
    expect(order()).toEqual(['r1', 'r3', 'r2']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move down' }));
    expect(screen.getByText('Moved to 3 of 3')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Move down' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('moves the slot up before its neighbor and keeps focus on Move up', () => {
    const onMoveRow = vi.fn<(rowId: string, neighborId: string) => void>();
    render(<MovingGroup onMoveRow={onMoveRow} />);
    const up = screen.getByRole('button', { name: 'Move up' });
    up.focus();
    fireEvent.click(up);
    expect(onMoveRow).toHaveBeenCalledWith('r2', 'r1');
    expect(order()).toEqual(['r2', 'r1', 'r3']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move up' }));
    expect(screen.getByText('Moved to 1 of 3')).toHaveAttribute('role', 'status');
  });
});
