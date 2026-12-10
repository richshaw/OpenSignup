#!/usr/bin/env node
// Scaffold a new help article and register it.
//
//   node .claude/skills/help-pages/scripts/new-article.mjs <slug> "<Title>" "<Summary>"
//
// Creates src/help/articles/<slug>.ui.ts, src/help/articles/<slug>.tsx and
// tests/e2e/help/<slug>.spec.ts, and adds the article to HELP_ARTICLES
// (src/help/articles.ts), its title, summary and description to the English
// catalog (site.help.articles in src/messages/en.json), HELP_BODIES
// (src/help/bodies.tsx) and the sitemap test's list of addresses
// (src/lib/seo.test.ts). The article is `translated` from the start: its
// whole text goes in the catalog too, under the same key, so the translate
// skill puts it into every other language in the same pull request, and its
// body joins `TRANSLATED` in eslint.config.mjs, so English typed into its JSX
// fails the lint.
// The files hold
// TODO markers on purpose: the style checks fail on "TODO" and the walkthrough
// throws, so an unfinished page can't pass CI.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

process.chdir(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());

const [slug, title, summary] = process.argv.slice(2);
const usage = 'usage: new-article.mjs <slug> "<Title>" "<Summary>"';
if (!slug || !title || !summary) throw new Error(usage);
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))
  throw new Error(`slug must be lowercase words joined by dashes: ${slug}`);

const files = {
  ui: `src/help/articles/${slug}.ui.ts`,
  body: `src/help/articles/${slug}.tsx`,
  spec: `tests/e2e/help/${slug}.spec.ts`,
};
for (const f of Object.values(files)) if (existsSync(f)) throw new Error(`${f} already exists`);
if (readFileSync('src/help/articles.ts', 'utf8').includes(`slug: '${slug}'`)) {
  throw new Error(`${slug} is already in HELP_ARTICLES`);
}

const component = slug.replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase());
// The article's section of the catalog, site.help.articles.<key>.
const key = `${component[0].toLowerCase()}${component.slice(1)}`;
const uiAlias = `${component[0].toLowerCase()}${component.slice(1)}Ui`;
const fromCatalogAlias = `${component[0].toLowerCase()}${component.slice(1)}FromCatalog`;
const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// Every edit is worked out and checked first, then all are written together,
// so a registry this script can't find leaves the tree as it was.
const writes = new Map(); // path -> new contents

writes.set(
  files.ui,
  `/**
 * Every on-screen name "${title}" relies on. The article prints them and its
 * walkthrough (\`tests/e2e/help/${slug}.spec.ts\`) finds them by the same
 * strings, so renaming one on screen fails that test until it's changed here.
 * Type imports only: the Playwright runner loads this file too.
 */
export const UI = {
  // TODO: every button, link, box and message the steps name, exactly as on screen.
  yourSignups: 'Your signups',
} as const;

/**
 * Where each name above is in the English catalog (src/messages/en.json):
 * the key of the message the control shows, with its placeholders' values
 * where it has any, or a list where one name stands for several controls.
 * src/help/ui-names.test.ts checks each name is that message's English, so
 * a reworded message fails it until the name, and the article, change with
 * it. Every name needs one: each other language's page prints the name its
 * own screen shows, from that message (\`uiNamesIn\`).
 */
type FromCatalog = string | { key: string; values: Readonly<Record<string, string>> };
export const FROM_CATALOG: {
  readonly [Name in keyof typeof UI]: FromCatalog | readonly FromCatalog[] | null;
} = {
  yourSignups: 'organizer.dashboard.title',
};
`,
);

writes.set(
  files.body,
  `import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { HelpSection, Step, Steps, Ui } from '../components';
import { uiNamesIn } from '../ui-names';
import { FROM_CATALOG, UI } from './${slug}.ui';

export { UI };

/** "${title}", in \`locale\`: its text is \`site.help.articles.${key}\`. */
export function ${component}({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help.articles.${key}');
  const names = uiNamesIn(locale, UI, FROM_CATALOG, getServerTranslator);
  const ui = (chunks: React.ReactNode) => <Ui>{chunks}</Ui>;
  return (
    <>
      <p>{t('intro')}</p>

      <HelpSection title={t('first.heading')}>
        <Steps>
          <Step>
            <p>{t.rich('first.start', { ui, yourSignups: names.yourSignups })}</p>
          </Step>
        </Steps>
      </HelpSection>
    </>
  );
}
`,
);

writes.set(
  files.spec,
  `/**
 * Walkthrough for the help article "${title}"
 * (src/help/articles/${slug}.tsx). It follows the article's steps by the same
 * on-screen names, so a renamed or moved control fails here and points at the
 * article. The article is translated, so it runs once in each language with a
 * catalog, as an organizer whose account stores that language (English:
 * none), finding each control by its name in that language (\`uiNamesIn\`).
 * With HELP_SCREENSHOTS=1 it also refreshes the article's pictures, each
 * language's in its own folder.
 */
import { expect, test } from '@playwright/test';
import { FROM_CATALOG, UI } from '@/help/articles/${slug}.ui';
import { uiNamesIn } from '@/help/ui-names';
import { CATALOG_LOCALES } from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpElementShot } from '../helpers/help-shots';
import { createOrganizerIn, messagesIn } from '../helpers/organizer-language';

const SLUG = '${slug}';

for (const locale of CATALOG_LOCALES) {
  const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);

  test.describe(\`${`help: ${title.toLowerCase()}`.replace(/[`$\\]/g, '\\$&')}, in \${englishName(locale)}\`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({ deviceScaleFactor: 2 });

    test('the steps work as written', async ({ page, context, isMobile }) => {
      test.skip(isMobile, 'give the phone path its own test with a phone viewport');
      const organizer = await createOrganizerIn(
        locale === 'en' ? null : locale,
        \`${slug}-\${test.info().project.name}\`,
      );
      await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: ui.yourSignups })).toBeVisible();
      await helpElementShot(page, SLUG, page.locator('main'), 'start', locale);
      // TODO: follow every step by the names in ui, and assert what the article says happens.
      throw new Error('TODO: write this walkthrough before the article ships');
    });
  });
}
`,
);

// Register: HELP_ARTICLES entry, then the body and its UI list.
const articlesPath = 'src/help/articles.ts';
const articles = readFileSync(articlesPath, 'utf8');
const close = '] as const satisfies readonly HelpArticleMeta[];';
if (!articles.includes(close))
  throw new Error(`can't find the end of HELP_ARTICLES in ${articlesPath}`);
writes.set(
  articlesPath,
  articles.replace(
    close,
    `  { slug: ${quote(slug)}, key: ${quote(key)}, translated: true },\n${close}`,
  ),
);

// Its words, in the English catalog. Other languages get them from the
// translate skill.
const enPath = 'src/messages/en.json';
const en = JSON.parse(readFileSync(enPath, 'utf8'));
const helpArticles = en.site?.help?.articles;
if (!helpArticles) throw new Error(`can't find site.help.articles in ${enPath}`);
if (key in helpArticles) throw new Error(`site.help.articles.${key} is already in ${enPath}`);
// The article's whole text is in the catalog, one message per sentence,
// with on-screen names passed in as values inside <ui> tags.
helpArticles[key] = {
  title,
  summary,
  description: 'TODO: 110 to 160 characters for search results',
  intro: 'TODO: what the reader will have when they finish, in one or two short sentences.',
  first: {
    heading: 'TODO first part of the task',
    start: 'TODO: one action per step. On the <ui>{yourSignups}</ui> page, choose …',
  },
};
writes.set(enPath, `${JSON.stringify(en, null, 2)}\n`);

const bodiesPath = 'src/help/bodies.tsx';
let bodies = readFileSync(bodiesPath, 'utf8');
const iface = 'export interface HelpBody';
const map = 'export const HELP_BODIES: Record<HelpSlug, HelpBody> = {';
if (!bodies.includes(iface) || !bodies.includes(map))
  throw new Error(`can't find where to register in ${bodiesPath}`);
bodies = bodies.replace(
  `\n\n${iface}`,
  `\nimport { ${component}, UI as ${uiAlias} } from './articles/${slug}';\nimport { FROM_CATALOG as ${fromCatalogAlias} } from './articles/${slug}.ui';\n\n${iface}`,
);
const mapStart = bodies.indexOf(map);
const mapEnd = bodies.indexOf('\n};', mapStart);
bodies = `${bodies.slice(0, mapEnd)}\n  ${quote(slug)}: { Body: ${component}, ui: ${uiAlias}, fromCatalog: ${fromCatalogAlias} },${bodies.slice(mapEnd)}`;
writes.set(bodiesPath, bodies);

// The sitemap test lists every indexable address, help articles included.
const seoTestPath = 'src/lib/seo.test.ts';
const seoTest = readFileSync(seoTestPath, 'utf8');
const lastHelp = seoTest.lastIndexOf("'https://example.test/help/");
if (lastHelp === -1) throw new Error(`can't find the help addresses in ${seoTestPath}`);
const lineEnd = seoTest.indexOf('\n', lastHelp);
let withAddress = `${seoTest.slice(0, lineEnd)}\n      'https://example.test/help/${slug}',${seoTest.slice(lineEnd)}`;
// And in each other language's list, since the article is translated.
const lastTranslated = withAddress.lastIndexOf("'https://example.test/sv/help/");
if (lastTranslated === -1)
  throw new Error(`can't find the Swedish help addresses in ${seoTestPath}`);
const translatedEnd = withAddress.indexOf('\n', lastTranslated);
withAddress = `${withAddress.slice(0, translatedEnd)}\n      'https://example.test/sv/help/${slug}',${withAddress.slice(translatedEnd)}`;
writes.set(seoTestPath, withAddress);

// Its body is under the no-English lint, beside the other translated articles.
const eslintPath = 'eslint.config.mjs';
const eslint = readFileSync(eslintPath, 'utf8');
const lastArticle = eslint.lastIndexOf("'src/help/articles/");
if (lastArticle === -1)
  throw new Error(`can't find the help articles in TRANSLATED in ${eslintPath}`);
const articleEnd = eslint.indexOf('\n', lastArticle);
writes.set(
  eslintPath,
  `${eslint.slice(0, articleEnd)}\n  ${quote(files.body)},${eslint.slice(articleEnd)}`,
);

for (const [f, contents] of writes) writeFileSync(f, contents);

execFileSync(
  'pnpm',
  [
    'exec',
    'prettier',
    '--write',
    ...Object.values(files),
    articlesPath,
    enPath,
    bodiesPath,
    seoTestPath,
    eslintPath,
  ],
  {
    stdio: 'ignore',
  },
);

console.log(`Created ${Object.values(files).join(', ')}`);
console.log(
  `Registered in ${articlesPath}, ${enPath} (site.help.articles.${key}), ${bodiesPath} and the sitemap test (${seoTestPath}).`,
);
console.log(
  'Run pnpm dev or pnpm build once to rewrite src/messages/en.d.json.ts, then, once the English is written, the translate skill (--audience site) for every language with a catalog.',
);
console.log(`Page: /help/${slug}. Fill in every TODO; \`pnpm test src/help\` fails until you do.`);
