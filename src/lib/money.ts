import type { CatalogLocale } from '@/i18n/config';
import type { Currency } from '@/lib/currencies';

/**
 * Amounts of money, for a Money field. The amount is a plain number in the
 * currency's main unit (12.5 is $12.50) and the currency is the field's own,
 * so every slot in a column is in the same one.
 *
 * No zod here: the Build tab and the signup's page run this in the browser.
 */

/** The most an amount can be, so it always fits its row. */
export const MAX_AMOUNT = 1_000_000_000;

/**
 * The currencies in `CURRENCIES` whose prices are written without decimals;
 * every other has 2. Kept here rather than read from `Intl`, whose answer for
 * forints, rupiah and Colombian pesos depends on the runtime's ICU: an amount
 * already stored could then show as another after a Node upgrade, or read
 * differently on the server and in the browser.
 */
const WITHOUT_DECIMALS: ReadonlySet<Currency> = new Set<Currency>([
  'CLP',
  'COP',
  'HUF',
  'IDR',
  'ISK',
  'JPY',
  'KRW',
  'VND',
]);

/** How many decimals `currency` is written with: 2 for dollars, 0 for yen. */
export function currencyDecimals(currency: Currency): number {
  return WITHOUT_DECIMALS.has(currency) ? 0 : 2;
}

// Kept for the life of the process, as the date and time formats in
// slot-label.ts are: building one costs far more than formatting with it.
const formats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: Currency, locale: CatalogLocale): Intl.NumberFormat {
  const key = `${locale} ${currency}`;
  let format = formats.get(key);
  if (!format) {
    const decimals = currencyDecimals(currency);
    format = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    formats.set(key, format);
  }
  return format;
}

/**
 * `amount` as people read it in `locale`: "$12.50" in English, "12,50 kr" for
 * kronor in Swedish. A currency foreign to the language carries its code or
 * country ("CA$12.50"), so one dollar isn't taken for another.
 */
export function formatMoney(amount: number, currency: Currency, locale: CatalogLocale): string {
  return moneyFormat(currency, locale).format(amount);
}

/**
 * The sign `formatMoney` writes `currency` with in `locale`, and whether it
 * goes after the amount: "$" before it in English, "kr" after it in Swedish.
 */
export function currencySign(
  currency: Currency,
  locale: CatalogLocale,
): { text: string; after: boolean } {
  const parts = moneyFormat(currency, locale).formatToParts(0);
  const at = parts.findIndex((part) => part.type === 'currency');
  return {
    text: parts[at]?.value ?? currency,
    after: at > parts.findIndex((part) => part.type === 'integer'),
  };
}

/**
 * Whether `value` is an amount `currency` can be written with: a number from 0
 * to `MAX_AMOUNT`, with no more decimals than the currency has. One with more
 * would show as a different amount from the one stored.
 */
export function isAmount(value: unknown, currency: Currency): value is number {
  if (typeof value !== 'number' || !(value >= 0 && value <= MAX_AMOUNT)) return false;
  return Number(value.toFixed(currencyDecimals(currency))) === value;
}
