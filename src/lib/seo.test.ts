import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { HELP_ARTICLES } from '@/help/articles';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import {
  buildLandingJsonLd,
  buildRobots,
  buildSitemap,
  helpAlternates,
  helpArticleLinkFor,
  helpLinkFor,
  helpPathIn,
  homeAlternates,
  homePathIn,
  INDEXABLE_ROUTES,
  pageMetadata,
  serializeJsonLd,
  SHARE_IMAGE,
} from './seo';

const ORIGIN = 'https://example.test';

describe('buildSitemap', () => {
  it('emits one absolute entry per indexable route', () => {
    const urls = buildSitemap(ORIGIN).map((e) => e.url);
    expect(urls).toEqual([
      'https://example.test/',
      'https://example.test/privacy',
      'https://example.test/terms',
      'https://example.test/cookies',
      'https://example.test/help',
      'https://example.test/help/create-and-publish-a-signup',
      'https://example.test/help/group-your-slots',
      'https://example.test/help/put-a-signup-on-your-website',
      'https://example.test/help/download-who-signed-up',
      'https://example.test/help/take-someone-off-a-slot',
      'https://example.test/help/close-or-reopen-a-signup',
      'https://example.test/help/run-a-signup-again',
      'https://example.test/help/connect-an-ai-assistant',
    ]);
    expect(urls.length).toBe(INDEXABLE_ROUTES.length);
  });

  it('excludes private and authed routes', () => {
    const urls = buildSitemap(ORIGIN).map((e) => e.url);
    expect(urls.some((u) => u.includes('/s/'))).toBe(false);
    expect(urls.some((u) => u.includes('/app'))).toBe(false);
    expect(urls.some((u) => u.includes('/login'))).toBe(false);
  });

  it('gives the landing page top priority', () => {
    const home = buildSitemap(ORIGIN)[0];
    expect(home?.url).toBe('https://example.test/');
    expect(home?.priority).toBe(1);
  });

  it('lists the home page in each language shipped to site, after English’s, at top priority', () => {
    const entries = buildSitemap(ORIGIN, ['en', 'sv', 'de']);
    expect(entries.slice(0, 4).map((e) => [e.url, e.priority])).toEqual([
      ['https://example.test/', 1],
      ['https://example.test/sv', 1],
      ['https://example.test/de', 1],
      ['https://example.test/privacy', 0.5],
    ]);
  });

  it('lists help in each language shipped to site, after English’s: the index and each translated article', () => {
    const urls = buildSitemap(ORIGIN, ['en', 'sv']).map((e) => e.url);
    const after = (url: string) => urls[urls.indexOf(url) + 1];
    expect(urls.filter((u) => u.startsWith('https://example.test/sv'))).toEqual([
      'https://example.test/sv',
      'https://example.test/sv/help',
      'https://example.test/sv/help/create-and-publish-a-signup',
      'https://example.test/sv/help/group-your-slots',
      'https://example.test/sv/help/download-who-signed-up',
      'https://example.test/sv/help/take-someone-off-a-slot',
      'https://example.test/sv/help/close-or-reopen-a-signup',
      'https://example.test/sv/help/run-a-signup-again',
      'https://example.test/sv/help/connect-an-ai-assistant',
    ]);
    // Built from ORIGIN, so new-article.mjs, which adds each new article's
    // address after the last one written out, adds it to the list above.
    expect(after(`${ORIGIN}/help`)).toBe(`${ORIGIN}/sv/help`);
    const article = `${ORIGIN}/help/take-someone-off-a-slot`;
    expect(after(article)).toBe(`${ORIGIN}/sv/help/take-someone-off-a-slot`);
  });

  it('lists no other home page while only English has shipped to site', () => {
    expect(buildSitemap(ORIGIN, ['en'])).toHaveLength(INDEXABLE_ROUTES.length);
  });
});

describe('homePathIn', () => {
  it('keeps English at / and gives every other language its code', () => {
    expect(homePathIn('en')).toBe('/');
    expect(homePathIn('sv')).toBe('/sv');
    expect(homePathIn('de')).toBe('/de');
  });
});

describe('helpPathIn', () => {
  it('keeps English help at /help and puts every other language’s under its code', () => {
    expect(helpPathIn('en')).toBe('/help');
    expect(helpPathIn('en', 'take-someone-off-a-slot')).toBe('/help/take-someone-off-a-slot');
    expect(helpPathIn('sv')).toBe('/sv/help');
    expect(helpPathIn('de', 'take-someone-off-a-slot')).toBe('/de/help/take-someone-off-a-slot');
  });
});

describe('helpLinkFor', () => {
  beforeEach(shipOnlyEnglish);

  it('sends a Swedish reader to English help until Swedish ships to site', () => {
    ship('organizer', ['en', 'sv']);
    expect(helpLinkFor('sv')).toBe('/help');
  });

  it('sends a Swedish reader to Swedish help once it has', () => {
    ship('site', ['en', 'sv']);
    expect(helpLinkFor('sv')).toBe('/sv/help');
    expect(helpLinkFor('en')).toBe('/help');
  });
});

describe('helpArticleLinkFor', () => {
  beforeEach(shipOnlyEnglish);

  it('sends an English reader to the English article', () => {
    expect(helpArticleLinkFor('en', 'close-or-reopen-a-signup')).toBe(
      '/help/close-or-reopen-a-signup',
    );
  });

  it('sends a reader to the English article until their language ships to site', () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    expect(helpArticleLinkFor(OTHER_LOCALE, 'close-or-reopen-a-signup')).toBe(
      '/help/close-or-reopen-a-signup',
    );
  });

  it.each(HELP_ARTICLES.map((a) => [a.slug, a.translated] as const))(
    'once the language ships to site, sends a reader to %s in it only if it is translated (%s)',
    (slug, translated) => {
      ship('site', ['en', OTHER_LOCALE]);
      expect(helpArticleLinkFor(OTHER_LOCALE, slug)).toBe(
        translated ? `/${OTHER_LOCALE}/help/${slug}` : `/help/${slug}`,
      );
      expect(helpArticleLinkFor('en', slug)).toBe(`/help/${slug}`);
    },
  );
});

describe('helpAlternates', () => {
  it('names a help page in each language, with English’s for any other', () => {
    expect(helpAlternates(['en', 'sv'], 'take-someone-off-a-slot')).toEqual({
      en: '/help/take-someone-off-a-slot',
      sv: '/sv/help/take-someone-off-a-slot',
      'x-default': '/help/take-someone-off-a-slot',
    });
    expect(helpAlternates(['en', 'sv'])).toEqual({
      en: '/help',
      sv: '/sv/help',
      'x-default': '/help',
    });
  });

  it('names none for one language', () => {
    expect(helpAlternates(['en'])).toBeUndefined();
  });
});

describe('homeAlternates', () => {
  it('names the home page in each language, with / for any other', () => {
    expect(homeAlternates(['en', 'sv'])).toEqual({ en: '/', sv: '/sv', 'x-default': '/' });
  });

  it('names none for one language', () => {
    expect(homeAlternates(['en'])).toBeUndefined();
  });
});

describe('buildRobots', () => {
  it('points at the sitemap on the same origin', () => {
    expect(buildRobots(ORIGIN).sitemap).toBe('https://example.test/sitemap.xml');
  });

  it('disallows the /app prefix (covers exact + subtree) and the API', () => {
    const { rules } = buildRobots(ORIGIN);
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule?.disallow).toEqual(['/app', '/api/']);
  });

  it('does not disallow /s/ and carves /apple-icon.png out of the /app prefix via Allow', () => {
    const { rules } = buildRobots(ORIGIN);
    const rule = Array.isArray(rules) ? rules[0] : rules;
    const disallow = (rule?.disallow ?? []) as string[];
    const allow = (rule?.allow ?? []) as string | string[];
    const allowList = Array.isArray(allow) ? allow : [allow];

    expect(disallow.some((r) => r.startsWith('/s'))).toBe(false);
    // `/apple-icon.png` is `/app`-prefixed and would be blocked without an
    // explicit longest-match Allow override.
    expect(disallow).toContain('/app');
    expect(allowList).toContain('/apple-icon.png');
  });
});

describe('buildLandingJsonLd', () => {
  const graphOf = (): Array<Record<string, unknown>> =>
    buildLandingJsonLd(ORIGIN, 'Acme Signups', 'Coordinate anything.')['@graph'] as Array<
      Record<string, unknown>
    >;

  it('describes the WebSite and the Organization that publishes it', () => {
    const graph = graphOf();
    expect(graph.map((node) => node['@type'])).toEqual(['WebSite', 'Organization']);

    const site = graph.find((node) => node['@type'] === 'WebSite');
    const org = graph.find((node) => node['@type'] === 'Organization');
    expect(site?.name).toBe('Acme Signups');
    // The publisher reference must resolve to the Organization node in-graph.
    expect(site?.publisher).toEqual({ '@id': org?.['@id'] });
    expect(org?.['@id']).toBe(`${ORIGIN}/#organization`);
  });

  it('emits no SoftwareApplication, which Google would reject without a rating', () => {
    // Google's software-app rich result requires aggregateRating or review; we
    // have neither, so the type must stay out of the graph entirely.
    expect(graphOf().map((node) => node['@type'])).not.toContain('SoftwareApplication');
  });
});

describe('serializeJsonLd', () => {
  it('escapes < so a </script> payload cannot break out of the tag', () => {
    const out = serializeJsonLd({ name: '</script><script>alert(1)' });
    expect(out).not.toContain('</script>');
    expect(out).toContain('\\u003c/script');
  });
});

describe('pageMetadata', () => {
  const meta = pageMetadata({
    path: '/help',
    title: 'Help',
    description: 'Short guides.',
    siteName: 'Acme Signups',
  });

  it('gives the page its own URL, title and description in every preview', () => {
    expect(meta.alternates?.canonical).toBe('/help');
    expect(meta.openGraph).toMatchObject({
      url: '/help',
      title: 'Help · Acme Signups',
      description: 'Short guides.',
      siteName: 'Acme Signups',
    });
    expect(meta.twitter).toMatchObject({
      title: 'Help · Acme Signups',
      description: 'Short guides.',
    });
  });

  it('leaves an absolute title as written, in the tab and in previews', () => {
    const title = 'Acme Signups: rotas without the reply-all';
    const home = pageMetadata({
      path: '/',
      title,
      description: 'Share a list, see who is coming.',
      siteName: 'Acme Signups',
      absoluteTitle: true,
    });
    expect(home.title).toEqual({ absolute: title });
    expect(home.openGraph?.title).toBe(title);
    expect(home.twitter?.title).toBe(title);
  });

  it('is English with no alternates unless told otherwise', () => {
    expect(meta.openGraph).toMatchObject({ locale: 'en_US' });
    expect(meta.alternates).toEqual({ canonical: '/help' });
  });

  it('tells previews the page’s language, and names its alternates', () => {
    const swedish = pageMetadata({
      path: '/sv',
      title: 'Acme',
      description: 'Kort.',
      siteName: 'Acme',
      locale: 'sv',
      languages: { en: '/', sv: '/sv', 'x-default': '/' },
    });
    expect(swedish.openGraph).toMatchObject({ locale: 'sv_SE', url: '/sv' });
    expect(swedish.alternates).toEqual({
      canonical: '/sv',
      languages: { en: '/', sv: '/sv', 'x-default': '/' },
    });
  });

  it('keeps the share image, which a page-level openGraph would drop', () => {
    expect(meta.openGraph?.images).toEqual([{ url: '/opengraph-image.png', ...SHARE_IMAGE }]);
    expect(meta.twitter?.images).toEqual([{ url: '/twitter-image.png', ...SHARE_IMAGE }]);
  });

  it.each(['opengraph-image', 'twitter-image'])('describes %s.png as it is on disk', (name) => {
    const dir = path.resolve(__dirname, '../../public');
    const png = readFileSync(path.join(dir, `${name}.png`));
    // A PNG's IHDR chunk holds its width and height at bytes 16 and 20.
    expect(png.readUInt32BE(16)).toBe(SHARE_IMAGE.width);
    expect(png.readUInt32BE(20)).toBe(SHARE_IMAGE.height);
  });
});
