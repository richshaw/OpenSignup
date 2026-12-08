import type { CatalogLocale } from '@/i18n/config';

/**
 * Every on-screen name "Run a signup again" relies on. The article prints them and its
 * walkthrough (`tests/e2e/help/run-a-signup-again.spec.ts`) finds them by the same
 * strings, so renaming one on screen fails that test until it's changed here.
 * Type imports only: the Playwright runner loads this file too.
 */
export const UI = {
  // The organizer's home page, which lists their signups.
  yourSignups: 'Your signups',
  // A signup's tabs, under its title.
  settings: 'Settings',
  build: 'Build',
  // The Settings tab's card for making a copy, by its heading, above the
  // card to delete the signup.
  runItAgain: 'Run it again',
  deleteThisSignup: 'Delete this signup',
  // The card's boxes: the copy's title, and the day its dates move to, which
  // shows only when a slot has a date.
  title: 'New title',
  firstDate: 'New first date',
  // The card's button.
  makeACopy: 'Make a copy',
  // The copy's status, beside its title.
  draft: 'draft',
  // A finished signup's link to the Run it again card, named as the card is:
  // under its row on Your signups, and at the top of its page, before
  // Preview. On a phone it's behind the three dots, an icon-only button the
  // article describes in words.
  runItAgainLink: 'Run it again',
  preview: 'Preview',
  moreActions: 'More actions',
} as const;

/**
 * The signup the pictures show, in each language, as the walkthrough
 * (`tests/e2e/help/run-a-signup-again.spec.ts`) makes it: its title, its
 * copy's title, its two slots, and the address the picture of its row shows
 * in place of this test server's.
 */
export const PICTURED: Record<
  CatalogLocale,
  { title: string; nextTitle: string; slots: readonly [string, string]; slug: string }
> = {
  en: {
    title: 'Snack duty — Spring season',
    nextTitle: 'Snack duty — Autumn season',
    slots: ['Fruit and water', 'Orange slices'],
    slug: 'snack-duty-spring-season',
  },
  sv: {
    title: 'Fikaansvar – vårsäsongen',
    nextTitle: 'Fikaansvar – höstsäsongen',
    slots: ['Frukt och vatten', 'Apelsinklyftor'],
    slug: 'fikaansvar-varsasongen',
  },
  de: {
    title: 'Snackdienst – Frühjahr',
    nextTitle: 'Snackdienst – Herbst',
    slots: ['Obst und Wasser', 'Orangenschnitze'],
    slug: 'snackdienst-fruhjahr',
  },
};

/** The first slot's date, and the day the picture moves it to. */
export const PICTURED_DATES = { first: '2030-04-06', moved: '2030-09-07' } as const;

/**
 * Where each name above is in the English catalog (src/messages/en.json):
 * the key of the message the control shows, with its placeholders' values
 * where it has any, or a list where one name stands for several controls.
 * src/help/ui-names.test.ts checks each name is that message's English, so
 * a reworded message fails it until the name, and the article, change with
 * it. Null for a name whose text isn't in the catalog.
 */
type FromCatalog = string | { key: string; values: Readonly<Record<string, string>> };
export const FROM_CATALOG: {
  readonly [Name in keyof typeof UI]: FromCatalog | readonly FromCatalog[] | null;
} = {
  yourSignups: 'organizer.dashboard.title',
  settings: 'organizer.signup.tabs.settings',
  build: 'organizer.signup.tabs.build',
  runItAgain: 'organizer.signupSettings.copy.title',
  deleteThisSignup: 'organizer.signupSettings.delete.title',
  title: 'organizer.signupSettings.copy.titleLabel',
  firstDate: 'organizer.signupSettings.copy.firstDate',
  makeACopy: 'organizer.signupSettings.copy.submit',
  draft: 'organizer.status.draft',
  runItAgainLink: 'organizer.signup.runAgain',
  preview: 'organizer.signup.preview',
  moreActions: 'organizer.signup.moreActions',
};
