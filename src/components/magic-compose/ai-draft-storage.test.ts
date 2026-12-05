// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftWarning } from '@/lib/magic-compose/draft-warnings';
import { keepAiDraft, readAiDraftDescription } from './ai-draft-keep';
import {
  AI_DRAFT_DESCRIPTION_KEY_PREFIX,
  AI_DRAFT_WARNINGS_KEY_PREFIX,
  clearAiDraft,
} from './ai-draft-storage';
import { readAiDraftWarnings } from './AiDraftBanner';

const KEY = `${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`;
const DESCRIPTION_KEY = `${AI_DRAFT_DESCRIPTION_KEY_PREFIX}sig_test`;

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('a draft’s warnings in the tab’s storage', () => {
  it('keeps codes with their arguments, not sentences', () => {
    const warnings: DraftWarning[] = [
      { code: 'stray_values', count: 2 },
      { code: 'enum_fields_to_text', fields: ['role'] },
    ];
    keepAiDraft('sig_test', warnings, '');
    expect(JSON.parse(window.sessionStorage.getItem(KEY)!)).toEqual(warnings);
    expect(readAiDraftWarnings('sig_test')).toEqual(warnings);
    clearAiDraft('sig_test');
    expect(readAiDraftWarnings('sig_test')).toEqual([]);
  });

  it('keeps nothing for a draft with no warnings', () => {
    window.sessionStorage.setItem(KEY, '[]');
    keepAiDraft('sig_test', [], '');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('reads back what was kept as a list, for the warnings box to check, and nothing else', () => {
    const kept = ['an old sentence', { code: 'stray_values', count: 1 }];
    window.sessionStorage.setItem(KEY, JSON.stringify(kept));
    expect(readAiDraftWarnings('sig_test')).toEqual(kept);
    for (const raw of ['not json', '{"code":"stray_values","count":1}', '"text"']) {
      window.sessionStorage.setItem(KEY, raw);
      expect(readAiDraftWarnings('sig_test'), raw).toEqual([]);
    }
  });

  it('gets by without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => keepAiDraft('sig_test', [{ code: 'stray_values', count: 1 }], '')).not.toThrow();
    expect(readAiDraftWarnings('sig_test')).toEqual([]);
  });
});

describe('the description a draft was made from, in the tab’s storage', () => {
  const DESCRIPTION = 'Snack duty for our U9 team.\n\nWhat people sign up for: Snacks';

  it('keeps the text as typed, under the draft’s id', () => {
    keepAiDraft('sig_test', [], DESCRIPTION);
    expect(window.sessionStorage.getItem(DESCRIPTION_KEY)).toBe(DESCRIPTION);
    expect(readAiDraftDescription('sig_test')).toBe(DESCRIPTION);
    expect(readAiDraftDescription('sig_other')).toBeNull();
  });

  it('reads nothing kept as an empty box', () => {
    expect(readAiDraftDescription('sig_test')).toBeNull();
  });

  it('forgets it with the warnings, and only that draft’s', () => {
    keepAiDraft('sig_test', [{ code: 'stray_values', count: 1 }], DESCRIPTION);
    keepAiDraft('sig_other', [], 'Bake sale');
    clearAiDraft('sig_test');
    expect(window.sessionStorage.getItem(DESCRIPTION_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(readAiDraftDescription('sig_other')).toBe('Bake sale');
  });

  it('gets by without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => keepAiDraft('sig_test', [], DESCRIPTION)).not.toThrow();
    expect(readAiDraftDescription('sig_test')).toBeNull();
    expect(() => clearAiDraft('sig_test')).not.toThrow();
  });
});
