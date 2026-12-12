import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG_LOCALES } from '@/i18n/config';

// Each language but English has its home page at its own address, from a
// folder of its own here (./localized-home.tsx says why), so a language that
// gets a catalog needs one too, with its help pages beside it.
describe.each(CATALOG_LOCALES.filter((locale) => locale !== 'en'))('the %s home page', (code) => {
  it.each([
    'layout.tsx',
    'page.tsx',
    'not-found.tsx',
    'help/layout.tsx',
    'help/page.tsx',
    'help/[slug]/page.tsx',
  ])('has its %s', (file) => {
    expect(existsSync(path.join(import.meta.dirname, code, file))).toBe(true);
  });
});

describe('the home page folders', () => {
  it('name only languages with a catalog', () => {
    const folders = readdirSync(import.meta.dirname, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders.sort()).toEqual(CATALOG_LOCALES.filter((l) => l !== 'en').sort());
  });
});
