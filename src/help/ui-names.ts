import { labelInSentence, type CatalogLocale } from '@/i18n/config';
import type { Namespace } from '@/i18n/translator';

/**
 * A placeholder's value in a name: the same in every language, or another
 * message's text in the name's language, as it reads inside a sentence
 * (`labelInSentence`), as the Build tab's "Set what" names a signup's first
 * field.
 */
type CatalogValue = string | { key: string; inSentence: true };

/**
 * Where an on-screen name is in the catalog: the key of the message the
 * control shows, with its placeholders' values where it has any. See
 * `FROM_CATALOG` in an article's `.ui.ts`.
 */
export type FromCatalog = string | { key: string; values: Readonly<Record<string, CatalogValue>> };

/** Each name's source: one message, a list where one name stands for several controls, or none. */
export type UiSources<Name extends string> = {
  readonly [N in Name]: FromCatalog | readonly FromCatalog[] | null;
};

/** Makes a translator for a namespace, as `getServerTranslator` (or a test's) does. */
type TranslatorFor = (locale: CatalogLocale, namespace: Namespace) => unknown;

/** `source`'s message in `locale`, formatted with its values, and its full key. */
export function catalogText(
  locale: CatalogLocale,
  source: FromCatalog,
  translatorFor: TranslatorFor,
): { key: string; text: string } {
  const { key, values } = typeof source === 'string' ? { key: source, values: {} } : source;
  const resolved = Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      typeof value === 'string'
        ? value
        : labelInSentence(catalogText(locale, value.key, translatorFor).text, locale),
    ]),
  );
  const cut = key.lastIndexOf('.');
  // The key is data from FROM_CATALOG, so the translator is called untyped.
  const t = translatorFor(locale, key.slice(0, cut) as Namespace) as (
    key: string,
    values: Readonly<Record<string, string>>,
  ) => string;
  return { key, text: t(key.slice(cut + 1), resolved) };
}

/**
 * An article's on-screen names (`UI` in its `.ui.ts`) as a screen in
 * `locale` shows them: English's are `ui` itself, and every other language's
 * come from the message each name's `FROM_CATALOG` entry points at (the first,
 * where it lists several), so a translated article prints exactly what the
 * screen in that language says, and its walkthrough finds the same words. A
 * name with no message (`null`) has no text in another language yet: give it
 * a key in the catalog before marking the article `translated`.
 */
export function uiNamesIn<Name extends string>(
  locale: CatalogLocale,
  ui: Readonly<Record<Name, string>>,
  fromCatalog: UiSources<Name>,
  translatorFor: TranslatorFor,
): Record<Name, string> {
  if (locale === 'en') return { ...ui };
  const names = {} as Record<Name, string>;
  for (const name of Object.keys(ui) as Name[]) {
    const sources = fromCatalog[name];
    const first = Array.isArray(sources) ? sources[0] : sources;
    if (first === null || first === undefined) {
      throw new Error(`help: UI.${name} has no catalog key, so it has no ${locale} text`);
    }
    names[name] = catalogText(locale, first as FromCatalog, translatorFor).text;
  }
  return names;
}
