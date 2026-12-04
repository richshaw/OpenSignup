import { describe, expect, it } from 'vitest';
import { signInEmailSuggestion, suggestEmail } from './email-suggest';

describe('suggestEmail', () => {
  it('suggests gmail.com for gmial.com', () => {
    expect(suggestEmail('test@gmial.com')).toBe('test@gmail.com');
  });

  it('suggests yahoo.com for yaho.com', () => {
    expect(suggestEmail('test@yaho.com')).toBe('test@yahoo.com');
  });

  it('suggests outlook.com for outllok.com', () => {
    expect(suggestEmail('test@outllok.com')).toBe('test@outlook.com');
  });

  it('returns null for known-good addresses', () => {
    expect(suggestEmail('a@gmail.com')).toBeNull();
    expect(suggestEmail('a@icloud.com')).toBeNull();
  });

  it('returns null when domain is too different', () => {
    expect(suggestEmail('a@my-domain.com')).toBeNull();
  });

  it('returns null for malformed input', () => {
    expect(suggestEmail('nope')).toBeNull();
  });
});

describe('suggestEmail with a signup language', () => {
  it('suggests Swedish addresses on a Swedish signup', () => {
    expect(suggestEmail('test@hotmial.se', 'sv')).toBe('test@hotmail.se');
    expect(suggestEmail('test@lve.se', 'sv')).toBe('test@live.se');
    expect(suggestEmail('test@telia.cmo', 'sv')).toBe('test@telia.com');
    expect(suggestEmail('test@comhem.see', 'sv')).toBe('test@comhem.se');
  });

  it('leaves a known Swedish address alone on a Swedish signup', () => {
    for (const domain of ['hotmail.se', 'live.se', 'telia.com', 'bahnhof.se', 'gmail.com']) {
      expect(suggestEmail(`a@${domain}`, 'sv')).toBeNull();
    }
  });

  it('still suggests the international domains on a Swedish signup', () => {
    expect(suggestEmail('test@gmial.com', 'sv')).toBe('test@gmail.com');
  });

  it('knows no Swedish addresses on an English signup', () => {
    expect(suggestEmail('test@hotmial.se', 'en')).toBeNull();
    expect(suggestEmail('test@lve.se', 'en')).toBeNull();
    expect(suggestEmail('test@telia.cmo', 'en')).toBeNull();
    expect(suggestEmail('a@hotmail.se', 'en')).toBeNull();
  });

  it('gives an English signup the same hints as no language', () => {
    for (const email of [
      'test@gmial.com',
      'test@yaho.com',
      'test@outllok.com',
      'a@gmail.com',
      'a@my-domain.com',
      'nope',
    ]) {
      expect(suggestEmail(email, 'en')).toBe(suggestEmail(email));
    }
  });

  it('does not correct another country hotmail on an English signup', () => {
    expect(suggestEmail('a@hotmail.de', 'en')).toBeNull();
    expect(suggestEmail('a@hotmail.fr', 'en')).toBeNull();
  });
});

describe('signInEmailSuggestion', () => {
  it('suggests a common domain one letter away', () => {
    expect(signInEmailSuggestion('pat@gmail.con')).toBe('pat@gmail.com');
    expect(signInEmailSuggestion('pat@gmail.co')).toBe('pat@gmail.com');
    expect(signInEmailSuggestion('pat@gmai.com')).toBe('pat@gmail.com');
    expect(signInEmailSuggestion('pat@yahooo.com')).toBe('pat@yahoo.com');
    expect(signInEmailSuggestion('pat@hotmail.con')).toBe('pat@hotmail.com');
    expect(signInEmailSuggestion('pat@me.con')).toBe('pat@me.com');
    expect(signInEmailSuggestion('pat@live.con')).toBe('pat@live.com');
    expect(signInEmailSuggestion('pat@aol.con')).toBe('pat@aol.com');
  });

  it('suggests a common domain with two neighbouring letters swapped', () => {
    expect(signInEmailSuggestion('pat@gmial.com')).toBe('pat@gmail.com');
    expect(signInEmailSuggestion('pat@hotmial.com')).toBe('pat@hotmail.com');
    expect(signInEmailSuggestion('pat@yhaoo.com')).toBe('pat@yahoo.com');
  });

  // /login is in the site's language, not the person's, so every language's
  // domains are checked there.
  it('checks every language’s domains', () => {
    expect(signInEmailSuggestion('pat@hotmial.se')).toBe('pat@hotmail.se');
    expect(signInEmailSuggestion('pat@telia.con')).toBe('pat@telia.com');
  });

  it('keeps the part before the @ exactly as typed', () => {
    expect(signInEmailSuggestion('Pat.Smith+club@gmial.com')).toBe('Pat.Smith+club@gmail.com');
    expect(signInEmailSuggestion('pat@GMIAL.COM')).toBe('pat@gmail.com');
  });

  it('leaves a known domain alone', () => {
    for (const domain of ['gmail.com', 'icloud.com', 'me.com', 'hotmail.se', 'telia.com']) {
      expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
    }
  });

  it('leaves a work domain alone', () => {
    expect(signInEmailSuggestion('pat@example.org')).toBeNull();
    expect(signInEmailSuggestion('pat@my-domain.com')).toBeNull();
  });

  // Each one or two letters from a common domain, and each someone's real address.
  it.each([
    'mail.com',
    'email.com',
    'ymail.com',
    'love.com',
    'mac.com',
    'msn.com',
    'gmx.com',
    'gmx.de',
    'gmx.net',
    'hey.com',
    'qq.com',
    'my.com',
    'aim.com',
    'web.de',
    'cloud.com',
    'melia.com',
    'foxmail.com',
    'live.co.uk',
    'protonmail.ch',
  ])('leaves the real mail domain %s alone', (domain) => {
    expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
  });

  it('does not suggest two letters away under another top-level domain', () => {
    expect(signInEmailSuggestion('pat@gmail.de')).toBeNull();
    expect(signInEmailSuggestion('pat@telia.se')).toBeNull();
  });

  // Two letters changed, rather than swapped, make another name, not a typo.
  it('does not suggest two letters changed in the name', () => {
    for (const domain of ['tesla.com', 'nike.com', 'meta.com', 'att.com', 'ey.com', 'liu.se']) {
      expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
    }
  });

  // One letter of two, three or four makes another word more often than a typo.
  it('changes only the ending of a short name', () => {
    for (const domain of [
      'se.com',
      'ge.com',
      'ae.com',
      'met.com',
      'men.com',
      'aon.com',
      'bol.com',
      'sol.com',
      'hive.com',
      'line.com',
      'life.com',
      'olive.com',
      'life.se',
    ]) {
      expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
    }
  });

  it('does not move a domain from one country ending to another', () => {
    for (const domain of ['spray.de', 'comhem.de', 'bahnhof.de', 'proton.ma']) {
      expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
    }
    // A country ending typed for .com still is.
    expect(signInEmailSuggestion('pat@me.co')).toBe('pat@me.com');
  });

  // Hotmail, Live, Outlook, Yahoo and AOL each have a domain per country.
  it('does not move a per-country provider to another country', () => {
    for (const domain of ['hotmail.de', 'hotmail.fr', 'yahoo.de', 'live.de', 'outlook.de']) {
      expect(signInEmailSuggestion(`pat@${domain}`)).toBeNull();
    }
    // The price: a mistyped .com with two letters left gets no suggestion either.
    expect(signInEmailSuggestion('pat@hotmail.cm')).toBeNull();
  });

  it('returns null for malformed input', () => {
    expect(signInEmailSuggestion('nope')).toBeNull();
    expect(signInEmailSuggestion('pat@')).toBeNull();
  });
});
