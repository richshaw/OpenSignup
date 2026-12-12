// @vitest-environment jsdom
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor } from '@testing-library/react';
import { CHOICE_MAX_LENGTH, MAX_CHOICES, countFrom } from '@/schemas/slot-field-basics';

const CHOICE_COUNT_FROM = countFrom(CHOICE_MAX_LENGTH);
import { EnumPicker } from './EnumPicker';
import type { ReactElement } from 'react';
import { englishMessages } from '@/i18n/testing/client-messages';
import { BUILD_TAB_NAMESPACES } from './client-namespaces';

/** Renders `ui` with the Build tab's messages in English, as its page gives them. */
const wrapper = englishMessages(BUILD_TAB_NAMESPACES);
const render = (ui: ReactElement) => renderUi(ui, { wrapper });

function renderPicker(
  overrides: {
    value?: string;
    options?: string[];
    onChange?: Mock<(next: string) => void>;
    onAddOption?: Mock<(value: string) => void | Promise<void>>;
  } = {},
) {
  const onChange = overrides.onChange ?? vi.fn<(next: string) => void>();
  const onAddOption = overrides.onAddOption ?? vi.fn<(value: string) => void | Promise<void>>();
  const utils = render(
    <EnumPicker
      value={overrides.value ?? ''}
      options={overrides.options ?? ['Main', 'Side']}
      ariaLabel="Course value"
      onChange={onChange}
      onAddOption={onAddOption}
    />,
  );
  return { ...utils, onChange, onAddOption };
}

describe('EnumPicker', () => {
  it('renders a "Choose…" placeholder when value is empty', () => {
    renderPicker();
    expect(screen.getByRole('button', { name: 'Course value' }).textContent).toContain('Choose');
  });

  it('shows a focus border on the default trigger so keyboard focus is visible', () => {
    renderPicker();
    const trigger = screen.getByRole('button', { name: 'Course value' });
    expect(trigger.className).toContain('focus:border-brand');
  });

  it('renders the value when set', () => {
    renderPicker({ value: 'Main' });
    expect(screen.getByRole('button', { name: 'Course value' }).textContent).toContain('Main');
  });

  it('opening the menu lists every option', () => {
    renderPicker({ options: ['A', 'B', 'C'] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    const listbox = screen.getByRole('listbox', { name: 'Course value' });
    const opts = listbox.querySelectorAll('[role="option"]');
    expect(opts).toHaveLength(3);
    expect(Array.from(opts).map((o) => o.textContent?.trim())).toEqual(['A', 'B', 'C']);
  });

  it('selecting an option calls onChange and closes the menu', () => {
    const { onChange } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('option', { name: 'Main' }));
    expect(onChange).toHaveBeenCalledWith('Main');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('"+ Add to list" footer reveals an input that commits via Enter', async () => {
    const { onChange, onAddOption } = renderPicker({ options: ['Main'] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Dessert' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAddOption).toHaveBeenCalledWith('Dessert');
    // onChange fires after awaiting onAddOption — wait one microtask turn.
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('Dessert'));
  });

  it('Escape inside the add-input cancels without saving', () => {
    const { onChange, onAddOption } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name');
    fireEvent.change(input, { target: { value: 'Dessert' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onAddOption).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('empty options list shows the "No items yet" hint', () => {
    renderPicker({ options: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    expect(screen.getByText('No items yet.')).toBeTruthy();
  });

  it('blank add-input commits as a no-op (does not add empty option)', () => {
    const { onChange, onAddOption } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    fireEvent.keyDown(screen.getByLabelText('New option name'), { key: 'Enter' });
    expect(onAddOption).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not double-add when Enter is followed by an unmount blur', async () => {
    const { onChange, onAddOption } = renderPicker({ options: ['Main'] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Dessert' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    // Simulates the blur React fires when the focused input unmounts on close.
    fireEvent.blur(input);
    expect(onAddOption).toHaveBeenCalledTimes(1);
    // onChange fires after awaiting onAddOption — wait one microtask turn.
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  });

  it('does not add when Escape is followed by an unmount blur', () => {
    const { onChange, onAddOption } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Dessert' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(onAddOption).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a click outside adds the typed choice once, and sets it straight away', () => {
    const { onChange, onAddOption } = renderPicker({ options: ['Main'] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: ' Dessert ' } });
    fireEvent.mouseDown(document.body);
    // Simulates the blur React fires when the focused input unmounts on close.
    fireEvent.blur(input);
    expect(onAddOption).toHaveBeenCalledTimes(1);
    expect(onAddOption).toHaveBeenCalledWith('Dessert');
    // Not after the field saves: a click on Duplicate must copy the new value.
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Dessert');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a click outside with nothing typed closes without adding', () => {
    const { onChange, onAddOption } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    fireEvent.change(screen.getByLabelText('New option name'), { target: { value: '   ' } });
    fireEvent.mouseDown(document.body);
    expect(onAddOption).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('the Add button adds the typed choice once', () => {
    const { onChange, onAddOption } = renderPicker({ options: ['Main'] });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Dessert' } });
    const add = screen.getByRole('button', { name: 'Add' });
    // The button keeps focus in the box, so its mousedown is not a blur.
    expect(fireEvent.mouseDown(add)).toBe(false);
    fireEvent.click(add);
    fireEvent.blur(input);
    expect(onAddOption).toHaveBeenCalledTimes(1);
    expect(onAddOption).toHaveBeenCalledWith('Dessert');
    expect(onChange).toHaveBeenCalledWith('Dessert');
  });

  it('a click outside with the menu open but not adding just closes it', () => {
    const { onChange, onAddOption } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onAddOption).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a full list offers no "Add to list" and says how many items a list holds', () => {
    const full = Array.from({ length: MAX_CHOICES }, (_, i) => `Dish ${i + 1}`);
    renderPicker({ options: full });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    expect(screen.queryByRole('button', { name: /Add to list/ })).toBeNull();
    expect(screen.getByText(`A list holds up to ${MAX_CHOICES} items.`)).toBeTruthy();
  });

  it('a list one short of full still offers "Add to list"', () => {
    const almost = Array.from({ length: MAX_CHOICES - 1 }, (_, i) => `Dish ${i + 1}`);
    renderPicker({ options: almost });
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    expect(screen.getByRole('button', { name: /Add to list/ })).toBeTruthy();
    expect(screen.queryByText(`A list holds up to ${MAX_CHOICES} items.`)).toBeNull();
  });

  it('the new-item box takes no more characters than a list item can hold', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name') as HTMLInputElement;
    expect(input.maxLength).toBe(CHOICE_MAX_LENGTH);
  });

  it('keeps a row for the count from the moment the box opens, and counts only near the limit', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name');

    // The row is there, holding a blank, before anything is typed.
    const count = screen.getByTestId('new-item-count');
    expect(count.getAttribute('aria-hidden')).toBe('true');
    expect(count.textContent).toBe('\u00a0');

    fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_COUNT_FROM - 1) } });
    expect(screen.getByTestId('new-item-count')).toBe(count);
    expect(count.textContent).toBe('\u00a0');

    fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_COUNT_FROM) } });
    expect(count.textContent).toBe(`${CHOICE_COUNT_FROM}/${CHOICE_MAX_LENGTH}`);
    expect(count.className).toContain('text-ink-soft');

    fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_MAX_LENGTH - 1) } });
    expect(count.textContent).toBe(`${CHOICE_MAX_LENGTH - 1}/${CHOICE_MAX_LENGTH}`);
    expect(count.className).toContain('text-ink-soft');
  });

  it('marks the limit with the warning colour and a word, keeping size and place', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name');
    const count = screen.getByTestId('new-item-count');
    const layout = count.className.replace('text-ink-soft', '');

    fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_MAX_LENGTH) } });
    expect(screen.getByTestId('new-item-count')).toBe(count);
    expect(count.textContent).toBe(`${CHOICE_MAX_LENGTH}/${CHOICE_MAX_LENGTH} \u00b7 max`);
    expect(count.className).toContain('text-warn');
    expect(count.className).not.toContain('text-ink-soft');
    expect(count.className.replace('text-warn', '')).toBe(layout);
  });

  it('lines the count up with the box, in its own column beside Add', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name');
    const count = screen.getByTestId('new-item-count');
    const add = screen.getByRole('button', { name: 'Add' });

    const column = input.parentElement!;
    expect(count.parentElement).toBe(column);
    expect(column.className).toContain('flex-1');
    expect(column.className).toContain('min-w-0');
    expect(column.contains(add)).toBe(false);
    expect(add.parentElement).toBe(column.parentElement);
    expect(count.className).toContain('text-right');
  });

  it('describes the new-item box by its limit, not by the live count', () => {
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
    fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
    const input = screen.getByLabelText('New option name');

    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const description = document.getElementById(describedBy!);
    expect(description?.textContent).toBe(`Up to ${CHOICE_MAX_LENGTH} characters`);
    expect(description?.getAttribute('aria-live')).toBeNull();

    fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_MAX_LENGTH) } });
    expect(input.getAttribute('aria-describedby')).toBe(describedBy);
  });

  it('scrolls the row for the count into view once, when the box opens, and not while typing', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Course value' }));
      fireEvent.click(screen.getByRole('button', { name: /Add to list/ }));
      const input = screen.getByLabelText('New option name');

      const count = screen.getByTestId('new-item-count');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(count);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

      fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_COUNT_FROM - 1) } });
      fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_COUNT_FROM) } });
      fireEvent.change(input, { target: { value: 'x'.repeat(CHOICE_MAX_LENGTH) } });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});
