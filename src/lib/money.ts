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

// Kept for the life of the process, as the date and time formats in
// slot-label.ts are: building one costs far more than formatting with it.
const formats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: Currency, locale: CatalogLocale): Intl.NumberFormat {
  const key = `${locale} ${currency}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, { style: 'currency', currency });
    formats.set(key, format);
  }
  return format;
}

/** How many decimals `currency` is written with: 2 for dollars, 0 for yen. */
export function currencyDecimals(currency: Currency): number {
  return moneyFormat(currency, 'en').resolvedOptions().maximumFractionDigits ?? 2;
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
 * Whether `value` is an amount `currency` can be written with: a number from 0
 * to `MAX_AMOUNT`, with no more decimals than the currency has. One with more
 * would show as a different amount from the one stored.
 */
export function isAmount(value: unknown, currency: Currency): value is number {
  if (typeof value !== 'number' || !(value >= 0 && value <= MAX_AMOUNT)) return false;
  return Number(value.toFixed(currencyDecimals(currency))) === value;
}
