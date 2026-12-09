/**
 * Every on-screen name "Put a signup on your website" relies on. The article
 * prints them and its walkthrough (`tests/e2e/help/put-a-signup-on-your-website.spec.ts`)
 * finds them by the same strings, so renaming one on screen fails that test
 * until it's changed here. No imports: the Playwright runner loads this file too.
 */
export const UI = {
  yourSignups: 'Your signups',
  // At the top of an open signup on a computer; at the bottom of the screen on a phone.
  share: 'Share',
  // The panel Share opens, by its heading.
  shareTheLink: 'Share the link',
  copyLink: 'Copy link',
  copyMessage: 'Copy message',
  // Only on phones with a share menu, where it takes Copy message's place, so
  // the walkthrough, in a browser with no share menu, never sees it.
  shareOnPhone: 'Share…',
  // The share panel's code for a website: the box's name (its heading) and its button.
  putOnWebsite: 'Put it on your website',
  copyCode: 'Copy code',
  // Each slot's link on a website, which opens the signup's own page.
  signUp: 'Sign up',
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
  shareTheLink: 'organizer.share.heading.later',
  copyLink: 'organizer.share.copyLink',
  copyMessage: 'organizer.share.copyMessage',
  shareOnPhone: 'organizer.share.shareMenu',
  putOnWebsite: 'organizer.share.website.heading',
  copyCode: 'organizer.share.website.copy',
  signUp: 'participant.dialog.signUp',
};
