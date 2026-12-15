import { describe, expect, it } from 'vitest';
import { isExtensionKey, withExtensions } from './extensions';

describe('isExtensionKey', () => {
  it("is true for a key in a namespace's extensions section, and only there", () => {
    expect(isExtensionKey('organizer.extensions.digest.subject')).toBe(true);
    expect(isExtensionKey('organizer.extensions')).toBe(true);
    expect(isExtensionKey('organizer.chrome.extensions')).toBe(false);
    expect(isExtensionKey('extensions.organizer.subject')).toBe(false);
    expect(isExtensionKey('organizer')).toBe(false);
  });
});

describe('withExtensions', () => {
  const core = {
    organizer: { chrome: { home: 'Your signups' } },
    email: { subject: 'You signed up' },
  };

  it("lays a site's messages into the namespaces they name, beside OpenSignup's", () => {
    expect(
      withExtensions(core, {
        organizer: { extensions: { digest: { subject: 'This week' } } },
        participant: { extensions: { thanks: 'Thanks' } },
      }),
    ).toEqual({
      organizer: {
        chrome: { home: 'Your signups' },
        extensions: { digest: { subject: 'This week' } },
      },
      email: { subject: 'You signed up' },
      participant: { extensions: { thanks: 'Thanks' } },
    });
  });

  it("keeps OpenSignup's message where both have one, and never throws", () => {
    expect(
      withExtensions(core, {
        organizer: { chrome: { home: 'Mine', more: 'More' } },
        email: { subject: { nested: 'x' } },
      }),
    ).toEqual({
      organizer: { chrome: { home: 'Your signups', more: 'More' } },
      email: { subject: 'You signed up' },
    });
  });

  it('takes a compiled message, an array, as a message, not a section', () => {
    const compiled = { organizer: { extensions: { hi: ['Hi ', ['name']] } } };
    expect(withExtensions({ organizer: {} }, compiled)).toEqual(compiled);
  });

  it('leaves the catalog as it was for an empty one, and changes neither', () => {
    const extensions = { organizer: { extensions: { a: 'A' } } };
    expect(withExtensions(core, {})).toEqual(core);
    withExtensions(core, extensions);
    expect(core.organizer).toEqual({ chrome: { home: 'Your signups' } });
    expect(extensions).toEqual({ organizer: { extensions: { a: 'A' } } });
  });
});
