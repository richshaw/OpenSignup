import type { CatalogLocale } from '@/i18n/config';

/**
 * Every on-screen name "Download a list of who signed up" relies on. The article prints them and its
 * walkthrough (`tests/e2e/help/download-who-signed-up.spec.ts`) finds them by the same
 * strings, so renaming one on screen fails that test until it's changed here.
 * Type imports only: the Playwright runner loads this file too.
 */
export const UI = {
  // The organizer's home page, which lists their signups.
  yourSignups: 'Your signups',
  // The tab reads "Responses 2"; the count changes, so the test matches the start.
  responses: 'Responses',
  // The link above the table, once someone has signed up.
  downloadCsv: 'Download CSV',
  // The file's columns: a new signup's two fields, then the ones every file has.
  what: 'What',
  date: 'Date',
  name: 'Name',
  email: 'Email',
  status: 'Status',
  spots: 'Spots',
  notes: 'Notes',
  signedUp: 'Signed up',
  // What the Status column says.
  confirmed: 'confirmed',
  cancelled: 'cancelled',
  removed: 'removed',
  // Only on a site that holds spots, so the walkthrough can't reach it.
  held: 'held',
} as const;

/**
 * The signup the picture shows, in each language, as the walkthrough
 * (`tests/e2e/help/download-who-signed-up.spec.ts`) makes it: its title and
 * what its two slots are for.
 */
export const PICTURED: Record<CatalogLocale, { title: string; slots: readonly [string, string] }> =
  {
    en: { title: 'Snack duty — Spring season', slots: ['Fruit and water', 'Orange slices'] },
    sv: { title: 'Fikaansvar – vårsäsongen', slots: ['Frukt och vatten', 'Apelsinklyftor'] },
    de: { title: 'Snackdienst – Frühjahr', slots: ['Obst und Wasser', 'Orangenschnitze'] },
  };

/**
 * Where each name above is in the English catalog (src/messages/en.json):
 * the key of the message the control shows, with its placeholders' values
 * where it has any, or a list where one name stands for several controls.
 * src/help/ui-names.test.ts checks each name is that message's English, so
 * a reworded message fails it until the name, and the article, change with
 * it. Every name needs one: each other language's page prints the name its
 * own screen shows, from that message (`uiNamesIn`).
 */
type FromCatalog = string | { key: string; values: Readonly<Record<string, string>> };
export const FROM_CATALOG: {
  readonly [Name in keyof typeof UI]: FromCatalog | readonly FromCatalog[] | null;
} = {
  yourSignups: 'organizer.dashboard.title',
  responses: 'organizer.signup.tabs.responses',
  downloadCsv: 'organizer.responses.downloadCsv',
  what: 'participant.defaults.what',
  date: 'participant.defaults.date',
  name: 'organizer.responses.table.name',
  email: 'organizer.responses.table.email',
  status: 'organizer.responses.table.status',
  spots: 'organizer.responses.table.spots',
  notes: 'organizer.responses.table.notes',
  signedUp: 'organizer.responses.csv.signedUp',
  confirmed: 'organizer.responses.status.confirmed',
  cancelled: 'organizer.responses.status.cancelled',
  removed: 'organizer.responses.status.removed',
  held: 'organizer.responses.status.tentative',
};
