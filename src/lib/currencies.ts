import type { CatalogLocale } from '@/i18n/config';

// Apart from money.ts, which every signup's page loads to show an amount: only
// the Build tab and the server need the whole list.

/**
 * The currencies a Money field can be in, by ISO 4217 code, in the order
 * they're offered. One whose prices have no decimals also goes in
 * `WITHOUT_DECIMALS` in money.ts.
 */
export const CURRENCIES = [
  'AED',
  'ARS',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CLP',
  'CNY',
  'COP',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'ISK',
  'JPY',
  'KES',
  'KRW',
  'MXN',
  'MYR',
  'NGN',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SAR',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'TWD',
  'UAH',
  'USD',
  'VND',
  'ZAR',
] as const;
export type Currency = (typeof CURRENCIES)[number];

/**
 * The currency a new Money field starts in on a signup in each language: a
 * guess at where its people are, which the organizer changes when it's wrong.
 */
export const STARTING_CURRENCY: Record<CatalogLocale, Currency> = {
  en: 'USD',
  sv: 'SEK',
  de: 'EUR',
};
