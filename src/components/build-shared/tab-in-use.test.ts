// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchUse } from './tab-in-use';

describe('watchUse', () => {
  let gone: AbortController;
  let sheet: HTMLElement;
  let inUse: () => boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <button id="tab-link">Build</button>
      <button id="publish" aria-expanded="true">Publish and share</button>
      <div id="sheet"><button id="fields" aria-expanded="false">Fields</button><p>Slots</p></div>
      <div role="dialog"><input id="name" /></div>`;
    sheet = document.getElementById('sheet')!;
    gone = new AbortController();
    inUse = watchUse({ current: sheet }, gone.signal);
  });
  afterEach(() => {
    gone.abort();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  const pointer = (type: string, on: Element = sheet) =>
    on.dispatchEvent(new Event(type, { bubbles: true }));

  it('is at rest with the focus nowhere, or elsewhere on the page', () => {
    expect(inUse()).toBe(false);
    document.getElementById('tab-link')!.focus();
    expect(inUse()).toBe(false);
  });

  it('is in use while anything in the sheet has the focus, a button too', () => {
    const fields = document.getElementById('fields')!;
    fields.focus();
    expect(inUse()).toBe(true);
    fields.blur();
    expect(inUse()).toBe(false);
  });

  it.each([
    ['a slot is open', '<div data-slot-editor="slot_a"></div>'],
    ['a menu is open', '<button aria-expanded="true">North</button>'],
    ['a slot is being dragged', '<div data-dragging="true"></div>'],
  ])('is in use while %s, with the focus elsewhere', (_what, html) => {
    sheet.insertAdjacentHTML('beforeend', html);
    expect(inUse()).toBe(true);
    sheet.lastElementChild!.remove();
    expect(inUse()).toBe(false);
  });

  it('is in use while Fields is open, whose dialog is outside the sheet', () => {
    document.getElementById('fields')!.setAttribute('aria-expanded', 'true');
    document.getElementById('name')!.focus();
    expect(inUse()).toBe(true);
  });

  it.each(['pointerup', 'pointercancel'])(
    'is in use from a press until a moment after its %s, when its click has come',
    (end) => {
      pointer('pointerdown');
      vi.advanceTimersByTime(60_000);
      expect(inUse()).toBe(true);
      pointer(end, document.body);
      expect(inUse()).toBe(true);
      vi.advanceTimersByTime(300);
      expect(inUse()).toBe(false);
    },
  );

  it('sees a press whose event goes no further than its button', () => {
    const fields = document.getElementById('fields')!;
    fields.addEventListener('pointerdown', (e) => e.stopPropagation());
    pointer('pointerdown', fields);
    expect(inUse()).toBe(true);
  });

  it('counts no press once it has stopped watching', () => {
    gone.abort();
    pointer('pointerdown');
    expect(inUse()).toBe(false);
  });
});
