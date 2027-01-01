import { describe, expect, it } from 'vitest';
import { CATALOG_LOCALES } from '@/i18n/config';
import { CURRENCIES, STARTING_CURRENCY } from './currencies';
import { MAX_AMOUNT, currencyDecimals, currencySign, formatMoney, isAmount } from './money';

describe('CURRENCIES', () => {
  it('holds real currency codes, in order and each once', () => {
    const known = new Set(Intl.supportedValuesOf('currency'));
    expect(CURRENCIES.filter((code) => !known.has(code))).toEqual([]);
    expect([...CURRENCIES]).toEqual([...new Set(CURRENCIES)].sort());
  });
});

describe('formatMoney', () => {
  it('always shows the cents, so a column of amounts reads alike', () => {
    expect(formatMoney(22, 'USD', 'en')).toBe('$22.00');
    expect(formatMoney(22.5, 'USD', 'en')).toBe('$22.50');
    expect(formatMoney(0, 'USD', 'en')).toBe('$0.00');
    expect(formatMoney(1234.5, 'USD', 'en')).toBe('$1,234.50');
  });

  it("writes an amount the reader's language's way", () => {
    expect(formatMoney(22.5, 'SEK', 'sv')).toBe('22,50\u00a0kr');
    expect(formatMoney(1234.5, 'EUR', 'de')).toBe('1.234,50\u00a0€');
  });

  it('says which dollar it is when it is not the one the language takes for granted', () => {
    expect(formatMoney(22, 'CAD', 'en')).toBe('CA$22.00');
  });

  it('shows no decimals for a currency that has none', () => {
    expect(formatMoney(1500, 'JPY', 'en')).toBe('¥1,500');
  });
});

describe('currencySign', () => {
  it("gives the sign on the side of the amount the reader's language writes it", () => {
    expect(currencySign('USD', 'en')).toEqual({ text: '$', after: false });
    expect(currencySign('CAD', 'en')).toEqual({ text: 'CA$', after: false });
    expect(currencySign('SEK', 'sv')).toEqual({ text: 'kr', after: true });
    expect(currencySign('EUR', 'de')).toEqual({ text: '€', after: true });
  });

  it.each(CATALOG_LOCALES)('agrees with every amount shown in %s', (locale) => {
    for (const code of CURRENCIES) {
      const { text, after } = currencySign(code, locale);
      const shown = formatMoney(5, code, locale);
      expect(after ? shown.endsWith(text) : shown.startsWith(text), `${code}: ${shown}`).toBe(true);
    }
  });
});

describe('isAmount', () => {
  it('takes an amount the currency can be written with', () => {
    for (const amount of [0, 2, 22.5, 0.07, 19.99, 1.1, MAX_AMOUNT]) {
      expect(isAmount(amount, 'USD'), String(amount)).toBe(true);
    }
    expect(isAmount(1500, 'JPY')).toBe(true);
  });

  it('refuses one with more decimals than the currency has', () => {
    expect(isAmount(22.505, 'USD')).toBe(false);
    expect(isAmount(1500.5, 'JPY')).toBe(false);
  });

  it('refuses less than nothing, too much, and what is not a number', () => {
    for (const value of [-1, MAX_AMOUNT + 1, Infinity, NaN, '22', '$22', null, undefined]) {
      expect(isAmount(value, 'USD'), String(value)).toBe(false);
    }
  });
});

describe('STARTING_CURRENCY', () => {
  it.each(CATALOG_LOCALES)('writes the currency it starts %s in without a country', (locale) => {
    // "US$" or "SEK" would mean the language thinks of it as someone else's.
    expect(formatMoney(1, STARTING_CURRENCY[locale], locale)).not.toMatch(/[A-Z]/);
  });
});

describe('currencyDecimals', () => {
  // Which these are must not change under amounts already stored: one could
  // then show as a different amount, and its slot's saves would be refused.
  const WHOLE = ['CLP', 'COP', 'HUF', 'IDR', 'ISK', 'JPY', 'KRW', 'VND'];

  it.each(CURRENCIES)('gives %s the same decimals on every runtime, shown and accepted', (code) => {
    const whole = WHOLE.includes(code);
    expect(currencyDecimals(code)).toBe(whole ? 0 : 2);
    expect(isAmount(12.5, code)).toBe(!whole);
    // In the Intl data of some runtimes, forints have cents.
    expect(formatMoney(12, code, 'en')).toMatch(whole ? /\D12$/ : /\D12\.00$/);
  });
});
