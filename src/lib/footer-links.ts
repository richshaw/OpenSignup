/**
 * Links an instance adds to the site footer, shown before Help. Empty here:
 * a deployment that serves pages of its own fills in its own copy of this
 * file, so every page can link to them without that deployment editing the
 * footer. Keep this file to the list and its type, so such a copy merges
 * cleanly with later updates.
 */
import type { CatalogLocale } from '@/i18n/config';

/**
 * `lang` is the language `label` is written in: the link then shows only on
 * pages in that language. Without it, the link shows on every page.
 */
type FooterLink = { href: `/${string}`; label: string; lang?: CatalogLocale };

export const FOOTER_LINKS: readonly FooterLink[] = [];
