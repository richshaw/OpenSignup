import type { CatalogLocale } from '@/i18n/config';

/**
 * Every on-screen name "Group your slots under headings" relies on. The article prints them and its
 * walkthrough (`tests/e2e/help/group-your-slots.spec.ts`) finds them by the same
 * strings, so renaming one on screen fails that test until it's changed here.
 * Type imports only: the Playwright runner loads this file too.
 */
export const UI = {
  // The organizer's home page, which lists their signups.
  yourSignups: 'Your signups',
  // The tab with the slots and Fields, where a signup opens.
  build: 'Build',
  // The button reads "Fields (2)"; the count changes, so the test matches the start.
  fields: 'Fields',
  // In the Fields box: the menu's label, and its choice for no headings,
  // which the menu's button also shows until a field is chosen.
  groupBy: 'Group slots by',
  noGroup: "Don't group",
  // A new signup's two fields, as the menu lists them.
  what: 'What',
  date: 'Date',
  // An icon-only button: the article says "the cross"; the test uses this.
  closeFields: 'Close',
  // Under each heading's slots.
  addSlot: 'Add a slot',
  // Under all the slots, while they're grouped by a date field, and the
  // heading it starts.
  addDate: 'Add date',
  setDate: 'Set a date',
  // At the top on a computer; on a phone, in the three dots' sheet.
  preview: 'Preview',
  // Phones: the three-dot button's accessible name.
  moreActions: 'More actions',
} as const;

/**
 * The signup the pictures show, in each language, as the walkthrough
 * (`tests/e2e/help/group-your-slots.spec.ts`) makes it: its title and what
 * its slots are for, in the order they were added.
 */
export const PICTURED: Record<
  CatalogLocale,
  { title: string; slots: readonly [string, string, string] }
> = {
  en: { title: 'Sports day helpers', slots: ['Snack table', 'Set up', 'Ticket desk'] },
  sv: { title: 'Hjälp på idrottsdagen', slots: ['Fikabord', 'Ställa i ordning', 'Biljettbord'] },
  de: { title: 'Hilfe beim Sportfest', slots: ['Snackstand', 'Aufbau', 'Kartenverkauf'] },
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
  build: 'organizer.signup.tabs.build',
  fields: 'organizer.build.fields.label',
  groupBy: 'organizer.build.fields.groupBy',
  noGroup: 'organizer.build.fields.noGroup',
  what: 'participant.defaults.what',
  date: 'participant.defaults.date',
  closeFields: 'organizer.build.fields.close',
  addSlot: 'organizer.build.group.addSlot',
  addDate: 'organizer.build.sheet.addDate',
  setDate: 'organizer.build.empty.date',
  preview: 'organizer.signup.preview',
  moreActions: 'organizer.signup.moreActions',
};
