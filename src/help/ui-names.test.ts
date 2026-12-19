import { describe, expect, it } from 'vitest';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { getTestTranslator } from '@/i18n/testing/translator';
import type { Namespace } from '@/i18n/translator';
import de from '@/messages/de.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import sv from '@/messages/sv.json';
import { HELP_ARTICLES } from './articles';
import { HELP_BODIES } from './bodies';
import { catalogText, type FromCatalog } from './ui-names';

const CATALOGS: Record<CatalogLocale, unknown> = { en, sv, de, fr };

/** Every source a name lists, one per message. */
function sourcesOf(sources: FromCatalog | readonly FromCatalog[] | null): readonly FromCatalog[] {
  if (sources === null) return [];
  return Array.isArray(sources) ? sources : [sources as FromCatalog];
}

/** Whether `locale`'s own catalog has the message at `key`, rather than falling back to English. */
function hasOwn(locale: CatalogLocale, key: string): boolean {
  let at: unknown = CATALOGS[locale];
  for (const part of key.split('.')) {
    at = typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[part] : undefined;
  }
  return typeof at === 'string';
}

/**
 * Each help article prints the names of the controls it tells an organizer to
 * use (`UI` in its `.ui.ts`), and its walkthrough finds them by those names,
 * in English. The controls' text comes from the catalog, so each name says
 * where (`FROM_CATALOG`, beside it), and this checks the name is still what
 * the catalog's English says: rewording a message fails here, naming the
 * article whose name to change, before the walkthrough has to.
 */
describe.each(HELP_ARTICLES.map(({ slug }) => slug))('the help article %s', (slug) => {
  it('names each control as the catalog’s English does', () => {
    const { ui, fromCatalog } = HELP_BODIES[slug];
    expect(Object.keys(fromCatalog).sort(), 'FROM_CATALOG has an entry for each name').toEqual(
      Object.keys(ui).sort(),
    );

    const differ: string[] = [];
    for (const [name, sources] of Object.entries(fromCatalog)) {
      for (const source of sourcesOf(sources)) {
        const { key, text } = catalogText('en', source, (_locale, namespace: Namespace) =>
          getTestTranslator(namespace),
        );
        if (text !== ui[name]) differ.push(`UI.${name} is "${ui[name]}", but ${key} is "${text}"`);
      }
    }
    expect(
      differ,
      `change these in src/help/articles/${slug}.ui.ts, and reread the article`,
    ).toEqual([]);
  });
});

/**
 * A translated article prints each name as the screen in its language shows
 * it, from the same messages (`uiNamesIn`), and its walkthrough in that
 * language finds the controls by them. So every name needs a message, in each
 * language's own catalog: one left to English would put English in the
 * article, and the walkthrough would look for a button that isn't there.
 */
describe.each(
  HELP_ARTICLES.filter((a) => a.translated).flatMap(({ slug }) =>
    CATALOG_LOCALES.filter((l) => l !== 'en').map((locale) => [slug, locale] as const),
  ),
)('the translated help article %s in %s', (slug, locale) => {
  it('has each control’s name in the language’s own catalog', () => {
    const { fromCatalog } = HELP_BODIES[slug];
    const lacking = Object.entries(fromCatalog).flatMap(([name, sources]) => {
      if (sources === null) return [`UI.${name} has no message: give it one`];
      return sourcesOf(sources)
        .map((source) => (typeof source === 'string' ? source : source.key))
        .filter((key) => !hasOwn(locale, key))
        .map((key) => `UI.${name}: ${key} isn't in src/messages/${locale}.json`);
    });
    expect(lacking).toEqual([]);
  });
});
