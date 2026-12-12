// @vitest-environment jsdom

/**
 * Checks every help article, as a reader sees it, against the rules in
 * `docs/writing-help.md` that a machine can check. Failures say which rule
 * and why, so they read as a review comment rather than a puzzle. The style
 * rules are English: other languages rely on their glossary in
 * docs/translating.md, the catalog check's rules and the review. The checks
 * of what a page is made of (on-screen names, screenshots) run in every
 * language a translated article reads in.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CATALOG_LOCALES } from '@/i18n/config';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator } from '@/i18n/translator';
import { APP_ORIGIN, INSTANCE_NAME, SUPPORT_EMAIL } from '@/lib/site-config';
import { articleReadsIn, HELP_ARTICLES, type HelpArticle } from './articles';
import { HELP_BODIES } from './bodies';
import { uiNamesIn } from './ui-names';

/** An article's title, summary and description in English, from the catalog. */
function englishText(article: HelpArticle) {
  const t = getTestTranslator('site.help.articles');
  return {
    title: t(`${article.key}.title`),
    summary: t(`${article.key}.summary`),
    description: t(`${article.key}.description`),
  };
}

const HELP_INDEX_DESCRIPTION = getTestTranslator('site.help')('description');

const BANNED: ReadonlyArray<readonly [RegExp, string]> = [
  [/\busers?\b/i, 'say "you" or "people who sign up"'],
  [/\bsimply\b/i, 'cut it: if it were simple, they would not be reading help'],
  [/\bjust\b/i, 'cut it'],
  [/\beas(y|ily|ier|iest)\b/i, 'cut it: it is not easy for someone who is stuck'],
  [/\b(click|tap)(s|ed|ing|ped|ping)?\b/i, 'say "choose": it works for a mouse and a finger'],
  [/\bplease note\b|\bnote that\b/i, 'cut it and say the thing'],
  [/\bslugs?\b|\btokens?\b|\bAPI\b|\bdatabase\b/i, 'leave out technical words'],
  [/\binstances?\b/i, 'say "your site"'],
  [/\b(go|goes|going|went|gone) live\b|\blaunch(es|ed|ing)?\b/i, 'say "publish"'],
  [
    /\b(is|are|was|were|be|been|being|stays?|now|it[’']s) live\b|\blive signups?\b/i,
    'say "open": people can sign up on it now',
  ],
  [/\bcoming soon\b/i, 'describe what the product does now'],
  [/!/, 'no exclamation marks'],
  [/\p{Extended_Pictographic}/u, 'no emoji'],
  [/\bTODO\b|\bFIXME\b/, 'finish the page: a new article starts with TODOs on purpose'],
];

const MAX_WORDS_PER_SENTENCE = 25;

// Capitalised words a sentence-case heading may still contain.
const PROPER_NOUNS = new Set(['OpenSignup', 'AI', 'Google', 'Claude', 'ChatGPT', 'I']);

function words(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

function bare(word: string): string {
  return word.replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Words after the first that start with a capital and have no excuse to. An
 * on-screen name keeps its own capitals, so each one is swapped for a
 * lowercase stand-in first; a short all-caps word is taken as an acronym.
 */
function titleCaseWords(
  heading: string,
  uiNames: ReadonlySet<string>,
  allowed: ReadonlySet<string>,
): string[] {
  let text = heading;
  for (const name of [...uiNames].sort((a, b) => b.length - a.length)) {
    text = text.split(name).join('x');
  }
  return words(text)
    .slice(1)
    .map(bare)
    .filter((w) => /^\p{Lu}/u.test(w) && !allowed.has(w) && !/^\p{Lu}{2,5}$/u.test(w));
}

const BLOCK_TAGS = new Set([
  'ARTICLE',
  'SECTION',
  'HEADER',
  'DIV',
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'OL',
  'UL',
  'LI',
  'FIGURE',
  'FIGCAPTION',
  'BLOCKQUOTE',
  'TABLE',
  'TR',
  'TD',
  'TH',
]);

/** Text to copy (`CopyText`): not prose, so the style checks leave it alone. */
function isCopyText(el: Element): boolean {
  return el.closest('[data-help-copy]') !== null;
}

/** A block's own text: its text and inline children, not the blocks inside it. */
function ownText(el: Element): string {
  let text = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? '';
    else if (node instanceof Element && !BLOCK_TAGS.has(node.tagName) && !isCopyText(node)) {
      text += node.textContent ?? '';
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Text of each block on its own. `textContent` would run a heading straight
 * into the next line ("Invite usersSign in"), hiding words at the join.
 */
function blocks(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')]
    .filter((el) => (BLOCK_TAGS.has(el.tagName) || el === root) && !isCopyText(el))
    .map(ownText)
    .filter(Boolean);
}

/** What else a reader meets that isn't body text: alt text. */
function altTexts(root: Element): string[] {
  return [...root.querySelectorAll('img[alt]')].map((img) => img.getAttribute('alt') ?? '');
}

// A sentence ends at . ? or !, perhaps followed by a closing quote or bracket.
function sentences(block: string): string[] {
  return block.split(/(?<=[.?!][\u201D\u2019"')]?)\s+/);
}

/** Words for counting length: a lone dash or symbol isn't one. */
function countedWords(sentence: string): string[] {
  return words(sentence).filter((w) => /[\p{L}\p{N}]/u.test(w));
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Addresses in text to copy that aren't this site's own. Each web address is
 * compared by its origin, so one that only starts the same way
 * (`https://site.example.evil`) is caught; a bare site name is caught too.
 */
function foreignAddresses(text: string, ownOrigin: string): string[] {
  const urls = text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  const rest = urls.reduce((t, url) => t.replace(url, ''), text);
  return [
    ...urls.filter((url) => originOf(url) !== ownOrigin),
    ...(rest.match(/opensignup\.org/gi) ?? []),
  ];
}

describe('foreignAddresses', () => {
  const own = 'https://site.example';
  it("accepts this site's own address, in a command too", () => {
    expect(foreignAddresses(`claude mcp add opensignup ${own}/api/mcp`, own)).toEqual([]);
  });
  it("catches an address that only starts like this site's", () => {
    expect(foreignAddresses(`${own}.evil/api/mcp`, own)).toEqual([`${own}.evil/api/mcp`]);
  });
  it('catches another site, with or without https://', () => {
    expect(foreignAddresses('https://opensignup.org/api/mcp', own)).toHaveLength(1);
    expect(foreignAddresses('opensignup.org/api/mcp', own)).toHaveLength(1);
  });
});

function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe.each(HELP_ARTICLES.map((a) => [a.slug, a] as const))(
  'help article %s',
  (_slug, article) => {
    const { Body, ui } = HELP_BODIES[article.slug];
    const uiNames = new Set(Object.values(ui));
    const allowedCaps = new Set([...PROPER_NOUNS, ...words(INSTANCE_NAME).map(bare)]);
    const text = englishText(article);

    function renderBody(): HTMLElement {
      return render(<Body locale="en" />).container;
    }

    it('avoids the words the style guide rules out', () => {
      const root = renderBody();
      const all = [
        text.title,
        text.summary,
        text.description,
        ...blocks(root),
        ...altTexts(root),
      ].join('\n');
      const hits = BANNED.flatMap(([re, why]) => {
        const m = all.match(re);
        return m ? [`"${m[0]}": ${why}`] : [];
      });
      expect(hits, 'docs/writing-help.md#words').toEqual([]);
    });

    it(`keeps sentences to ${MAX_WORDS_PER_SENTENCE} words or fewer`, () => {
      const long = blocks(renderBody())
        .flatMap(sentences)
        .filter((s) => countedWords(s).length > MAX_WORDS_PER_SENTENCE);
      expect(long, 'split these sentences').toEqual([]);
    });

    it('uses sentence case for the title and headings', () => {
      const headings = [
        text.title,
        ...[...renderBody().querySelectorAll('h2, h3')].map((h) => h.textContent ?? ''),
      ];
      const offenders = headings.filter((h) => titleCaseWords(h, uiNames, allowedCaps).length > 0);
      expect(offenders, 'only the first word and names take a capital').toEqual([]);
    });

    it('gives search results a description of 110 to 160 characters', () => {
      expect(
        text.description.length,
        'see the note in src/app/root-shell.tsx',
      ).toBeGreaterThanOrEqual(110);
      expect(text.description.length).toBeLessThanOrEqual(160);
    });

    it('starts the title with a verb, not a noun', () => {
      // Cheap proxy: a task title never starts with an article or "How".
      expect(text.title).not.toMatch(/^(a|an|the|how|about)\b/i);
    });

    it('writes no site address or email into the text or links', () => {
      const root = renderBody();
      const hrefs = [...root.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? '');
      const text = [...blocks(root), ...altTexts(root)].join('\n');
      expect(text, 'use INSTANCE_NAME from site-config').not.toMatch(
        /opensignup\.org|https?:\/\//i,
      );
      expect(
        hrefs.filter((h) => /^https?:\/\/|opensignup\.org/i.test(h)),
        'link to a path on this site, like /help/...',
      ).toEqual([]);
      // Must end on a letter or digit, so a sentence's full stop isn't taken as part of it.
      const emails = [
        ...(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []),
        ...hrefs.filter((h) => h.startsWith('mailto:')).map((h) => h.slice('mailto:'.length)),
      ];
      expect(
        emails.filter((e) => e !== SUPPORT_EMAIL),
        'use SUPPORT_EMAIL from site-config',
      ).toEqual([]);
    });

    it("puts only this site's own address in text to copy", () => {
      const copied = [...renderBody().querySelectorAll('[data-help-copy]')].map(
        (el) => el.textContent ?? '',
      );
      const foreign = copied.flatMap((text) => foreignAddresses(text, APP_ORIGIN));
      expect(foreign, 'build addresses from APP_ORIGIN in site-config').toEqual([]);
    });

    // English, and each other language once the article is translated.
    const locales = article.translated ? CATALOG_LOCALES : (['en'] as const);

    it.each(locales)(
      'bolds only on-screen names, and only ones the walkthrough knows, in %s',
      (locale) => {
        const { fromCatalog } = HELP_BODIES[article.slug];
        const names = new Set(
          Object.values(
            uiNamesIn(locale, ui, fromCatalog, (l, namespace) =>
              getTranslator(l, namespace, {
                onError: (error) => {
                  throw error;
                },
              }),
            ),
          ),
        );
        const root = render(<Body locale={locale} />).container;
        const bare = [...root.querySelectorAll('strong, b')].filter(
          (el) => !el.hasAttribute('data-help-ui'),
        );
        expect(
          bare.map((el) => el.textContent),
          'wrap on-screen names in <Ui>',
        ).toEqual([]);
        const unknown = [...root.querySelectorAll('[data-help-ui]')]
          .map((el) => el.textContent ?? '')
          .filter((name) => !names.has(name));
        expect(unknown, "add these to the article's UI list and its walkthrough").toEqual([]);
      },
    );

    it.each(locales)(
      'gives every screenshot a file, alt text and its real size, in %s',
      (locale) => {
        const shots = [
          ...render(<Body locale={locale} />).container.querySelectorAll('[data-help-shot]'),
        ];
        for (const fig of shots) {
          const src = fig.getAttribute('data-help-shot') ?? '';
          const img = fig.querySelector('img');
          const alt = img?.getAttribute('alt') ?? '';
          expect(alt.trim(), `${src} needs alt text`).not.toBe('');
          expect(alt, `${src}: say what it shows, not that it is a picture`).not.toMatch(
            /^(screenshot|image|picture)\b/i,
          );

          const file = path.join(process.cwd(), 'public', src);
          expect(existsSync(file), `${src} is missing: run pnpm help:screenshots`).toBe(true);
          // Captured at 2x for sharp text; the component's size is in CSS pixels.
          const { width, height } = pngSize(file);
          expect(
            {
              width: Number(img?.getAttribute('width')),
              height: Number(img?.getAttribute('height')),
            },
            `${src} is ${width}×${height}; set width and height to half that`,
          ).toEqual({ width: width / 2, height: height / 2 });
        }
      },
    );
  },
);

describe('the word rules', () => {
  const flagged = (text: string) => BANNED.some(([re]) => re.test(text));

  it('rule out calling a signup live, but not where someone lives', () => {
    expect(flagged('This signup is live.')).toBe(true);
    expect(flagged('Once it’s live, share the link.')).toBe(true);
    expect(flagged('Your live signup')).toBe(true);
    expect(flagged('It goes live at noon.')).toBe(true);
    expect(flagged('Contact the authority where you live.')).toBe(false);
  });
});

describe('help index', () => {
  it('gives search results a description of 110 to 160 characters', () => {
    expect(
      HELP_INDEX_DESCRIPTION.length,
      'see the note in src/app/root-shell.tsx',
    ).toBeGreaterThanOrEqual(110);
    expect(HELP_INDEX_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });

  it('avoids the words the style guide rules out', () => {
    const hits = BANNED.flatMap(([re, why]) => {
      const m = HELP_INDEX_DESCRIPTION.match(re);
      return m ? [`"${m[0]}": ${why}`] : [];
    });
    expect(hits, 'docs/writing-help.md#words').toEqual([]);
  });
});

describe('articleReadsIn', () => {
  const untranslated = { slug: 'an-article', key: 'anArticle', translated: false };
  const translated = { ...untranslated, translated: true };

  it('reads every article in English', () => {
    expect(articleReadsIn(untranslated, 'en')).toBe(true);
    expect(articleReadsIn(translated, 'en')).toBe(true);
  });

  it('reads only a translated article in another language', () => {
    expect(articleReadsIn(untranslated, OTHER_LOCALE)).toBe(false);
    expect(articleReadsIn(translated, OTHER_LOCALE)).toBe(true);
  });
});
