// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { startFresh } from './fresh-worker';

// vitest.setup.ts called it once for this file, so each call here stands for
// the start of the next file in the same worker.
afterEach(startFresh);

describe('startFresh', () => {
  it('loads our modules again', async () => {
    const before = await import('../error-codes');
    expect(await import('../error-codes')).toBe(before);
    startFresh();
    expect(await import('../error-codes')).not.toBe(before);
  });

  it('puts back variables a test set, changed or deleted', () => {
    const { NEXT_PUBLIC_INSTANCE_NAME } = process.env;
    process.env.NEXT_PUBLIC_INSTANCE_NAME = 'Another site';
    delete process.env.NEXT_PUBLIC_SUPPORT_EMAIL;
    process.env.LEFT_BEHIND = 'yes';
    vi.stubEnv('ALSO_LEFT_BEHIND', 'yes');
    startFresh();
    expect(NEXT_PUBLIC_INSTANCE_NAME).toBeTruthy();
    expect(process.env.NEXT_PUBLIC_INSTANCE_NAME).toBe(NEXT_PUBLIC_INSTANCE_NAME);
    expect(process.env.NEXT_PUBLIC_SUPPORT_EMAIL).toBe('test@signup.local');
    expect(process.env.LEFT_BEHIND).toBeUndefined();
    expect(process.env.ALSO_LEFT_BEHIND).toBeUndefined();
  });

  it('lets a test change the time zone after another replaced process.env', () => {
    process.env = { ...process.env };
    startFresh();
    process.env.TZ = 'Asia/Tokyo';
    expect(new Date(0).getHours()).toBe(9);
    process.env.TZ = 'America/New_York';
    expect(new Date(0).getHours()).toBe(19);
  });

  it('undoes stubbed globals and fake timers', () => {
    const { fetch } = globalThis;
    vi.stubGlobal('fetch', vi.fn());
    vi.useFakeTimers();
    startFresh();
    expect(globalThis.fetch).toBe(fetch);
    expect(vi.isFakeTimers()).toBe(false);
  });

  it('takes back what a test added to the browser', () => {
    const { focus } = HTMLElement.prototype;
    Object.defineProperty(navigator, 'share', { value: vi.fn(), configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    Element.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.focus = vi.fn();
    startFresh();
    expect('share' in navigator).toBe(false);
    expect(document.visibilityState).not.toBe('hidden');
    expect('scrollIntoView' in Element.prototype).toBe(false);
    expect(HTMLElement.prototype.focus).toBe(focus);
  });

  it('empties the page, its storage and its cookies, and goes back to its address', () => {
    const address = window.location.href;
    window.history.pushState(null, '', '/s/bake-sale?from=email');
    window.localStorage.setItem('draft', '1');
    window.sessionStorage.setItem('draft', '1');
    document.cookie = 'seen=1; path=/';
    document.title = 'Bake sale';
    document.documentElement.lang = 'sv';
    document.body.dataset.locked = '1';
    document.body.innerHTML = '<p>Left behind</p>';
    startFresh();
    expect(window.location.href).toBe(address);
    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe('');
    expect(document.title).toBe('');
    expect(document.documentElement.outerHTML).toBe('<html><head></head><body></body></html>');
  });

  it('keeps the body Testing Library looks in, even when a test replaced it', () => {
    document.documentElement.innerHTML = '<body><p>Another body</p></body>';
    startFresh();
    document.body.innerHTML = '<p>The next test</p>';
    expect(screen.getByText('The next test')).toBeInTheDocument();
  });
});
