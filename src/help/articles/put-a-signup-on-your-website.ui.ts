/**
 * Every on-screen name "Put a signup on your website" relies on. The article prints them and its
 * walkthrough (tests/e2e/help/put-a-signup-on-your-website.spec.ts) finds them by the same
 * strings, so renaming one of these on screen fails that test until it is changed here, and the
 * article changes with it. No imports: the Playwright runner loads this file too.
 */
export const UI = {
  // The page that lists the organizer's signups.
  yourSignups: 'Your signups',
  // The button that opens the share panel.
  share: 'Share',
  // Copies the signup's link from the share panel.
  copyLink: 'Copy link',
  // The link's label in the page header, and the field in the share panel.
  publicLink: 'Public link',
  // The article says "the copy button"; the test uses this.
  copyPublicLink: 'Copy public link',
  // #1064 adds the share panel's "Put it on your website" part, so until
  // then these two names have no message in the catalog: see FROM_CATALOG.
  copyCode: 'Copy code',
  putItOnYourWebsite: 'Put it on your website',
  // Copies the short message from the share panel.
  copyMessage: 'Copy message',
  // On a phone this takes the place of Copy message and Email it.
  shareOnPhone: 'Share…',
} as const;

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
  share: 'organizer.share.button',
  copyLink: 'organizer.share.copyLink',
  publicLink: ['organizer.share.chip.label', 'organizer.share.linkField'],
  copyPublicLink: 'organizer.share.chip.copy',
  // #1064 adds "Put it on your website" and "Copy code" to the share panel,
  // with their messages in en.json. Until then there is no key to check
  // these against, so the test skips them: replace each null with its key
  // when that lands.
  copyCode: null,
  putItOnYourWebsite: null,
  copyMessage: 'organizer.share.copyMessage',
  shareOnPhone: 'organizer.share.shareMenu',
};
