// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { Editable } from './Editable';

function renderEditable(props: Partial<React.ComponentProps<typeof Editable>> = {}) {
  const onChange = vi.fn();
  const finalProps: React.ComponentProps<typeof Editable> = {
    value: 'hello',
    onChange,
    placeholder: 'placeholder',
    multiline: false,
    ariaLabel: 'Editable',
    ...props,
  };
  const utils = render(<Editable {...finalProps} />);
  return { ...utils, onChange: finalProps.onChange };
}

describe('Editable', () => {
  it('renders the value with role="button" when not editing', () => {
    renderEditable({ value: 'hello' });
    const btn = screen.getByRole('button', { name: 'Editable' });
    expect(btn).toBeTruthy();
    expect(btn.textContent).toBe('hello');
  });

  it('renders placeholder when value is empty', () => {
    renderEditable({ value: '', placeholder: 'Type something' });
    expect(screen.getByText('Type something')).toBeTruthy();
  });

  it('enters edit mode on click', () => {
    renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('enters edit mode on Enter', () => {
    renderEditable({ value: 'hello' });
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' });
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('enters edit mode on Space', () => {
    renderEditable({ value: 'hello' });
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' });
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('commits on Enter (single line)', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'world' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('world');
  });

  it('writes nothing over a value that changed while it was open and nothing was typed', () => {
    const { onChange, rerender } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    rerender(
      <Editable
        value="new"
        onChange={onChange}
        placeholder="placeholder"
        multiline={false}
        ariaLabel="Editable"
      />,
    );
    fireEvent.blur(screen.getByRole('textbox'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Editable' }).textContent).toBe('new');
  });

  it('commits on blur', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'world' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith('world');
  });

  it('does not call onChange on blur if value is unchanged', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    fireEvent.blur(screen.getByRole('textbox'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('discards edit on Escape', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'world' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    // Re-rendered as the static span
    expect(screen.getByRole('button').textContent).toBe('hello');
  });

  it('renders display string when supplied', () => {
    renderEditable({ value: '05/21/2026', display: 'THU, MAY 21' });
    const btn = screen.getByRole('button');
    expect(btn.textContent).toBe('THU, MAY 21');
  });

  it("wraps a word too long for the card, and keeps a description's line breaks", () => {
    renderEditable({ value: 'first\nsecond', multiline: true });
    const btn = screen.getByRole('button', { name: 'Editable' });
    expect(btn.className).toContain('[overflow-wrap:anywhere]');
    expect(btn.className).toContain('whitespace-pre-line');
  });

  it('wraps a long single-line value without keeping line breaks', () => {
    renderEditable({ value: 'a'.repeat(400) });
    const btn = screen.getByRole('button', { name: 'Editable' });
    expect(btn.className).toContain('[overflow-wrap:anywhere]');
    expect(btn.className).not.toContain('whitespace-pre-line');
  });

  it('multiline renders a textarea on edit', () => {
    renderEditable({ value: 'line1', multiline: true });
    fireEvent.click(screen.getByRole('button'));
    const ta = screen.getByRole('textbox');
    expect(ta.tagName).toBe('TEXTAREA');
  });

  it('does not double-commit when Enter is followed by an unmount blur', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'world' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    // Simulates the blur React fires when the focused input unmounts.
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('world');
  });

  it('does not commit when Escape is followed by an unmount blur', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'world' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('puts focus back on the value after Enter or Escape ends the edit', () => {
    renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Editable' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Editable' })).toHaveFocus();
  });

  it('puts focus back after Escape in a description', () => {
    renderEditable({ value: 'hello', multiline: true });
    fireEvent.click(screen.getByRole('button'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Editable' })).toHaveFocus();
  });

  it('leaves focus where a click put it when the edit ends by blur', () => {
    render(
      <>
        <Editable value="hello" onChange={vi.fn()} ariaLabel="Editable" />
        <button type="button">Elsewhere</button>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Editable' }));
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => elsewhere.focus());
    expect(elsewhere).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Editable' })).not.toHaveFocus();
  });

  // A reload or a closed tab doesn't blur the field (#699).
  it('commits on pagehide while editing', () => {
    const { onChange } = renderEditable({ value: 'hello', multiline: true });
    fireEvent.click(screen.getByRole('button'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'world' } });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('world');
  });

  it('commits when the page is hidden while editing', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    fireEvent.click(screen.getByRole('button'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'world' } });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } finally {
      visibility.mockRestore();
    }
    expect(onChange).toHaveBeenCalledWith('world');
  });

  it('commits on pagehide before a bubbling-phase listener on window runs', () => {
    const order: string[] = [];
    const later = () => order.push('flush');
    window.addEventListener('pagehide', later);
    try {
      renderEditable({ value: 'hello', onChange: () => order.push('commit') });
      fireEvent.click(screen.getByRole('button'));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'world' } });
      act(() => {
        window.dispatchEvent(new Event('pagehide'));
      });
    } finally {
      window.removeEventListener('pagehide', later);
    }
    expect(order).toEqual(['commit', 'flush']);
  });

  it('does nothing on pagehide when not editing', () => {
    const { onChange } = renderEditable({ value: 'hello' });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(onChange).not.toHaveBeenCalled();
  });
});
