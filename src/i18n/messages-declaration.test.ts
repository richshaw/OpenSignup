import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import enExtensions from '@/messages/extensions/en.json';

/**
 * The translators' types come from src/messages/en.d.json.ts, and a site's
 * own messages' from src/messages/extensions/en.d.json.ts, which next-intl's
 * plugin rewrites from the JSON beside each on every `pnpm dev` and `pnpm
 * build`. CI runs typecheck before it builds, so a stale copy would check
 * every message against the old English without anyone noticing.
 */
describe.each([
  ['src/messages/en.d.json.ts', '../messages/en.d.json.ts', en],
  ['src/messages/extensions/en.d.json.ts', '../messages/extensions/en.d.json.ts', enExtensions],
])('%s', (_name, file, catalog) => {
  it('declares exactly what its en.json holds', () => {
    const declaration = readFileSync(resolve(import.meta.dirname, file), 'utf8');
    const declared = /declare const messages: ([\s\S]*);\s*export default messages;/.exec(
      declaration,
    )?.[1];
    expect(declared, 'no `declare const messages` in it').toBeDefined();
    expect(
      JSON.parse(declared ?? ''),
      'out of date with its en.json: run pnpm dev or pnpm build to rewrite it, and commit it',
    ).toEqual(catalog);
  });
});
