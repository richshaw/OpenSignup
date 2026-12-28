import { describe, expect, it, vi } from 'vitest';
import { siteRefusal } from '@/lib/site-refusal';
import { SITE_REFUSAL } from '@/lib/testing/site-words';
import { OTHER_LOCALE } from './testing/locales';

// A site whose catalog words one refusal for participants, and one of a
// publish for organizers, in English only.
vi.mock('@/messages/extensions/en.json', () => ({
  default: {
    participant: {
      extensions: { errors: { members_only: 'Only {club} members can sign up here.' } },
    },
    organizer: {
      extensions: { publish: { not_today: { title: 'Not today', body: 'Come back tomorrow.' } } },
    },
  },
}));

// Nothing in the other language, whatever this copy's own file has there.
vi.doMock(`@/messages/extensions/${OTHER_LOCALE}.json`, () => ({ default: {} }));

const { siteErrorNamespaces, sitePublishWords, siteWords } = await import('./site-words');
const { messagesFor } = await import('./translator');

describe('a site with words for its refusals', () => {
  it('gives its pages the words, in English where a language has none', () => {
    for (const locale of ['en', OTHER_LOCALE] as const) {
      expect(siteRefusal(siteWords(locale, 'participant'), SITE_REFUSAL.details)).toEqual({
        line: 'Only Chess club members can sign up here.',
      });
    }
  });

  it('adds them to what a page gives its client forms', () => {
    const namespaces = siteErrorNamespaces('participant');
    expect(namespaces).toEqual(['participant.extensions.errors']);
    expect(messagesFor('en', namespaces)).toEqual({
      participant: {
        extensions: { errors: { members_only: 'Only {club} members can sign up here.' } },
      },
    });
  });

  it('gives the web app its words for a refused publish, in English where a language has none', () => {
    for (const locale of ['en', OTHER_LOCALE] as const) {
      expect(sitePublishWords(locale)?.('not_today.title')).toBe('Not today');
    }
  });

  it('gives an audience it has no words for none, so its pages carry nothing more', () => {
    expect(siteWords('en', 'organizer')).toBeUndefined();
    expect(siteErrorNamespaces('organizer')).toEqual([]);
  });
});
