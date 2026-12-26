import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldNext } from '@/services/site-rules';
import { heldNextPath } from './held-next';

// The site's own page for a held sign-up, null but where a test sets one.
const site = vi.hoisted(() => ({ next: null as HeldNext | null }));
vi.mock('@/site/held-next', () => ({
  get heldNext() {
    return site.next;
  },
}));

const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('./log', () => ({ log }));

const HELD = { slug: 'snack-duty', commitmentId: 'com_1', editToken: 'tok-1' };

beforeEach(() => {
  log.error.mockReset();
});

afterEach(() => {
  site.next = null;
});

describe('heldNextPath', () => {
  it('is null, and logs nothing, on a site with no page of its own', () => {
    expect(heldNextPath(HELD)).toBeNull();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('is the path the site makes from the slug, the id and the token', () => {
    site.next = ({ slug, commitmentId, editToken }) =>
      `/s/${slug}/waiver/${commitmentId}?token=${editToken}`;
    expect(heldNextPath(HELD)).toBe('/s/snack-duty/waiver/com_1?token=tok-1');
    expect(log.error).not.toHaveBeenCalled();
  });

  it.each([
    'https://example.com/waiver',
    '//example.com/waiver',
    '/\\example.com/waiver',
    // A browser drops tabs and line breaks before it reads an address.
    '/\t/example.com/waiver',
    '/\n\\example.com/waiver',
    'waiver',
    ' /waiver',
    'javascript:alert(1)',
    '',
  ])('ignores %j, and logs that without the address, which has the token in it', (address) => {
    site.next = ({ editToken }) => (address ? `${address}?token=${editToken}` : address);
    expect(heldNextPath(HELD)).toBeNull();
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      { commitmentId: 'com_1' },
      expect.stringContaining('src/site/held-next.ts'),
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('tok-1');
  });

  // The sign-up is made by then, so an error can't be allowed to say it wasn't,
  // nor take down the signup's page.
  it('ignores a function that throws, and logs that without its message', () => {
    site.next = ({ editToken }) => {
      throw new Error(`no page for ${editToken}`);
    };
    expect(heldNextPath(HELD)).toBeNull();
    expect(log.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('tok-1');
  });

  it('ignores an answer that is no text at all', () => {
    site.next = (() => undefined) as unknown as HeldNext;
    expect(heldNextPath(HELD)).toBeNull();
    expect(log.error).toHaveBeenCalledOnce();
  });
});
