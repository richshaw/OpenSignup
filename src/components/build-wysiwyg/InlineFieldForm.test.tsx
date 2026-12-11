// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render as renderUi, screen, fireEvent } from '@testing-library/react';
import { InlineFieldForm } from './InlineFieldForm';
import type { BuildField } from '../build-shared/useBuildState';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';
import { LABEL_MAX_LENGTH, countFrom } from '@/schemas/slot-field-basics';

const LABEL_COUNT_FROM = countFrom(LABEL_MAX_LENGTH);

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

/** A new field's defaults, as the Build tab page gives them for an English signup. */
const DEFAULTS = { name: 'Untitled', firstChoice: 'Option 1' };

describe('InlineFieldForm — create mode', () => {
  it('focuses the name input on mount', () => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Field name') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
  });

  it('renders a Back button (parent modal title provides the heading)', () => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Back to fields list' })).toBeTruthy();
  });

  it('does not render a delete affordance', () => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByText('Remove field')).toBeNull();
  });

  it('toggles type via the type buttons', () => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const enumBtn = screen.getByRole('button', { name: 'List' });
    fireEvent.click(enumBtn);
    expect(enumBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('adds a Time field with an end time when it is ticked', () => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Field name'), { target: { value: 'Shift' } });
    fireEvent.click(screen.getByRole('button', { name: 'Time' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Has an end time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Shift',
      config: { fieldType: 'time', hasEnd: true },
    });
  });

  it('saves with trimmed name and the selected type config', () => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Field name');
    fireEvent.change(input, { target: { value: '  Teacher  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Teacher',
      config: { fieldType: 'enum', choices: ['Option 1'] },
    });
  });

  it('falls back to "Untitled" when the name is empty', () => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(onSave.mock.calls[0]![0].name).toBe('Untitled');
  });

  it('names a field saved without a name, and a new list’s option, with its defaults', () => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={{ name: 'Namnlös', firstChoice: 'Alternativ 1' }}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Field name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Namnlös',
      config: { fieldType: 'enum', choices: ['Alternativ 1'] },
    });
  });

  it('Enter commits the form', () => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Field name');
    fireEvent.change(input, { target: { value: 'Subject' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalled();
  });

  it('Escape cancels without saving', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText('Field name'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Cancel button calls onCancel', () => {
    const onCancel = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('InlineFieldForm — edit mode', () => {
  it('seeds name and type from the existing field', () => {
    const field = makeField({ name: 'Subject', config: { fieldType: 'date' } });
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Field name') as HTMLInputElement;
    expect(input.value).toBe('Subject');
    expect(screen.getByRole('button', { name: 'Date' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('renders a delete affordance', () => {
    const field = makeField();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove field' })).toBeTruthy();
  });

  it('preserves enum choices when saving an edit that does not change the type', () => {
    const field = makeField({
      name: 'Course',
      config: { fieldType: 'enum', choices: ['Main', 'Side', 'Drink'] },
    });
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Course',
      config: { fieldType: 'enum', choices: ['Main', 'Side', 'Drink'] },
    });
  });

  it('saves a Time field with its end time turned on, and off again', () => {
    const field = makeField({ name: 'Shift', config: { fieldType: 'time' } });
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    const hasEnd = screen.getByRole('checkbox', { name: 'Has an end time' });
    expect(hasEnd).not.toBeChecked();
    fireEvent.click(hasEnd);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenLastCalledWith({
      name: 'Shift',
      config: { fieldType: 'time', hasEnd: true },
    });
    fireEvent.click(hasEnd);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenLastCalledWith({ name: 'Shift', config: { fieldType: 'time' } });
  });

  it('starts with the end time ticked for a field that has one, and offers it only for Time', () => {
    const field = makeField({ name: 'Shift', config: { fieldType: 'time', hasEnd: true } });
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'Has an end time' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Short text' }));
    expect(screen.queryByRole('checkbox', { name: 'Has an end time' })).not.toBeInTheDocument();
  });

  it('Remove field button calls onDelete', () => {
    const onDelete = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field: makeField() }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove field' }));
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('InlineFieldForm — reminder checkbox', () => {
  const CHECKBOX = 'Send a reminder email before this date';
  const dateField = makeField({
    id: 'f-date',
    ref: 'date',
    name: 'Date',
    config: { fieldType: 'date' },
  });

  function renderEdit(
    field: BuildField,
    reminder: { ref: string | null; label: string | null },
    onSave = vi.fn(),
  ) {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'edit', field }}
        reminderFieldRef={reminder.ref}
        reminderFieldLabel={reminder.label}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    return onSave;
  }

  it('is checked and enabled when editing the reminder field', () => {
    renderEdit(dateField, { ref: 'date', label: 'Date' });
    const box = screen.getByRole('checkbox', { name: CHECKBOX }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(false);
    expect(screen.getByText(/Sent the day before\./)).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is unchecked and enabled for a date field when no field holds the reminder', () => {
    renderEdit(dateField, { ref: null, label: null });
    const box = screen.getByRole('checkbox', { name: CHECKBOX }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is disabled, drops the helper and names the other field when one already holds the reminder', () => {
    const setupDay = makeField({
      id: 'f-setup',
      ref: 'setup-day',
      name: 'Setup day',
      config: { fieldType: 'date' },
    });
    renderEdit(setupDay, { ref: 'date', label: 'Date' });
    const box = screen.getByRole('checkbox', { name: CHECKBOX }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(screen.queryByText(/Sent the day before\./)).toBeNull();
    const note = screen.getByRole('note');
    expect(note.textContent).toBe(
      'Date is already the reminder field for this signup. Turn it off there to use this one instead.',
    );
    expect(note.querySelector('strong')?.textContent).toBe('Date');
  });

  it('is not rendered for a non-date field', () => {
    renderEdit(makeField({ config: { fieldType: 'text', maxLength: 200 } }), {
      ref: 'date',
      label: 'Date',
    });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is not rendered in create mode', () => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={{ mode: 'create' }}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('appears once an existing field is switched to Date', () => {
    renderEdit(makeField({ config: { fieldType: 'text', maxLength: 200 } }), {
      ref: null,
      label: null,
    });
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    expect(screen.getByRole('checkbox', { name: CHECKBOX })).toBeTruthy();
  });

  it('saves reminder: true after ticking', () => {
    const onSave = renderEdit(dateField, { ref: null, label: null });
    fireEvent.click(screen.getByRole('checkbox', { name: CHECKBOX }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Date',
      config: { fieldType: 'date' },
      reminder: true,
    });
  });

  it('saves reminder: false after unticking the reminder field', () => {
    const onSave = renderEdit(dateField, { ref: 'date', label: 'Date' });
    fireEvent.click(screen.getByRole('checkbox', { name: CHECKBOX }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Date',
      config: { fieldType: 'date' },
      reminder: false,
    });
  });

  it('saves without a reminder key for a non-date field', () => {
    const onSave = renderEdit(makeField(), { ref: 'date', label: 'Date' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      name: 'Name',
      config: { fieldType: 'text', maxLength: 200 },
    });
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty('reminder');
  });
});

describe('InlineFieldForm — name length', () => {
  const modes = [
    ['create', { mode: 'create' }],
    ['edit', { mode: 'edit', field: makeField() }],
  ] as const;

  it.each(modes)('limits the name box to the schema limit in %s mode', (_mode, formMode) => {
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={formMode}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Field name') as HTMLInputElement;
    expect(input.maxLength).toBe(LABEL_MAX_LENGTH);
  });

  it.each(modes)('cuts a longer name to the limit when saving in %s mode', (_mode, formMode) => {
    const onSave = vi.fn();
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={formMode}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    // A change event sets the value directly, past maxLength, as a script could.
    fireEvent.change(screen.getByLabelText('Field name'), {
      target: { value: 'x'.repeat(LABEL_MAX_LENGTH + 5) },
    });
    fireEvent.click(
      screen.getByRole('button', { name: formMode.mode === 'edit' ? 'Save' : 'Add field' }),
    );
    const saved: string = onSave.mock.calls[0]![0].name;
    expect(saved).toBe('x'.repeat(LABEL_MAX_LENGTH));
  });

  const renderForm = (formMode: (typeof modes)[number][1]) =>
    render(
      <InlineFieldForm
        defaults={DEFAULTS}
        formMode={formMode}
        reminderFieldRef={null}
        reminderFieldLabel={null}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

  it.each(modes)('counts only near the limit, in the same place, in %s mode', (_mode, formMode) => {
    renderForm(formMode);
    const input = screen.getByLabelText('Field name');
    const count = screen.getByTestId('name-count');
    expect(count.getAttribute('aria-hidden')).toBe('true');

    expect(count.textContent).toBe('\u00a0');

    fireEvent.change(input, { target: { value: 'x'.repeat(LABEL_COUNT_FROM - 1) } });
    expect(screen.getByTestId('name-count')).toBe(count);
    expect(count.textContent).toBe('\u00a0');

    fireEvent.change(input, { target: { value: 'x'.repeat(LABEL_COUNT_FROM) } });
    expect(screen.getByTestId('name-count')).toBe(count);
    expect(count.textContent).toBe(`${LABEL_COUNT_FROM}/${LABEL_MAX_LENGTH}`);
    expect(count.className).toContain('text-ink-soft');

    fireEvent.change(input, { target: { value: 'x'.repeat(LABEL_MAX_LENGTH - 1) } });
    expect(count.textContent).toBe(`${LABEL_MAX_LENGTH - 1}/${LABEL_MAX_LENGTH}`);
    expect(count.className).toContain('text-ink-soft');
  });

  it.each(modes)(
    'marks the limit with the warning colour and a word, keeping size and place, in %s mode',
    (_mode, formMode) => {
      renderForm(formMode);
      const input = screen.getByLabelText('Field name');
      const count = screen.getByTestId('name-count');
      const layout = count.className.replace('text-ink-soft', '');

      fireEvent.change(input, { target: { value: 'x'.repeat(LABEL_MAX_LENGTH) } });
      expect(screen.getByTestId('name-count')).toBe(count);
      expect(count.textContent).toBe(`${LABEL_MAX_LENGTH}/${LABEL_MAX_LENGTH} \u00b7 max`);
      expect(count.className).toContain('text-warn');
      expect(count.className).not.toContain('text-ink-soft');
      expect(count.className.replace('text-warn', '')).toBe(layout);
    },
  );

  it('shows the count from the start when editing a name already near the limit', () => {
    renderForm({ mode: 'edit', field: makeField({ name: 'x'.repeat(LABEL_MAX_LENGTH) }) });
    expect(screen.getByTestId('name-count').textContent).toBe(
      `${LABEL_MAX_LENGTH}/${LABEL_MAX_LENGTH} \u00b7 max`,
    );
  });

  it('puts the count under the box at its right edge, as the list picker does', () => {
    renderForm({ mode: 'create' });
    const input = screen.getByLabelText('Field name');
    const count = screen.getByTestId('name-count');
    const caption = screen.getByText('Name', { selector: 'span' });
    expect(count.parentElement).toBe(input.parentElement);
    expect(caption.parentElement).toBe(input.parentElement);
    expect(input.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(count.className).toContain('text-right');
    expect(count.className).toContain('block');
  });

  it.each(modes)(
    'describes the name box by its limit, not by the live count, in %s mode',
    (_mode, formMode) => {
      renderForm(formMode);
      const input = screen.getByLabelText('Field name');
      const describedBy = input.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      const description = document.getElementById(describedBy!);
      expect(description?.textContent).toBe(`Up to ${LABEL_MAX_LENGTH} characters`);
      expect(description?.getAttribute('aria-live')).toBeNull();

      fireEvent.change(input, { target: { value: 'x'.repeat(LABEL_MAX_LENGTH) } });
      expect(input.getAttribute('aria-describedby')).toBe(describedBy);
      // The accessible name stays the box's own label.
      expect(screen.getByLabelText('Field name')).toBe(input);
    },
  );
});
