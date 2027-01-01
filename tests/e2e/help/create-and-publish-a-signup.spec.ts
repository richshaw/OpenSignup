/**
 * Walkthrough for the help article "Create and publish your first signup"
 * (src/help/articles/create-and-publish-a-signup.tsx). It follows the
 * article's steps by the same on-screen names, so a renamed or moved control
 * fails here and points at the article. The article is translated, so it runs
 * once in each language with a catalog, as an organizer whose account stores
 * that language (English: none), finding each control by its name in that
 * language (`uiNamesIn`). With HELP_SCREENSHOTS=1 (`pnpm help:screenshots`)
 * the computer's run also refreshes the article's pictures, each language's
 * in its own folder.
 */
import { expect, test, type APIRequestContext, type BrowserContext } from '@playwright/test';
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { slotFields } from '@/db/schema/slot-fields';
import { FROM_CATALOG, PICTURED, UI } from '@/help/articles/create-and-publish-a-signup.ui';
import { helpImagePath } from '@/help/screenshots';
import { uiNamesIn } from '@/help/ui-names';
import {
  CATALOG_LOCALES,
  isShipped,
  languageName,
  SHIPPED,
  type CatalogLocale,
} from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { toSlug } from '@/lib/slug';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpElementShot } from '../helpers/help-shots';
import {
  createOrganizerIn,
  messagesIn,
  storeSignupLanguage,
  type OrganizerIn,
} from '../helpers/organizer-language';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'create-and-publish-a-signup';
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';

/** Escapes `text` for a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The article's page in `locale`. */
function articlePath(locale: CatalogLocale): string {
  return locale === 'en' ? `/help/${SLUG}` : `/${locale}/help/${SLUG}`;
}

/** What a message reads either side of one of its values, for a pattern around it. */
function around(message: (values: Record<string, string>) => string, name: string) {
  const [before = '', after = ''] = message({ [name]: '\u0000' }).split('\u0000');
  return { before: literal(before), after: literal(after) };
}

for (const locale of CATALOG_LOCALES) {
  const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);
  const { title: TITLE, what: WHAT } = PICTURED[locale];
  const article = messagesIn(locale, 'site.help.articles.createAndPublishASignup');
  const build = messagesIn(locale, 'organizer.build');
  const status = messagesIn(locale, 'organizer.status');
  const share = messagesIn(locale, 'organizer.share');
  const publishText = messagesIn(locale, 'organizer.signup.publish');
  const participantShare = messagesIn(locale, 'participant.share');
  const slotText = messagesIn(locale, 'participant.slot');
  const print = messagesIn(locale, 'participant.print');
  const dialog = messagesIn(locale, 'participant.dialog');
  // The link in step 1: the words inside its tag, which may hold the site's
  // name, so it's matched as a pattern around that.
  const signInWords = /<signIn>(.*)<\/signIn>/.exec(article.raw('create.signIn') as string)?.[1];
  const signInLink = new RegExp(
    `^${(signInWords ?? '').split('{instance}').map(literal).join('.+')}$`,
  );
  // A slot's value box: "<field> value".
  const valueOf = (field: string) => build('editor.value', { field });
  // A slot's row, by what it's for: "Edit slot — Fruit and water, …".
  const row = around(
    (v) => build('slot.row', { kind: 'named', name: v.name ?? '', count: '' }),
    'name',
  );
  const rowFor = (what: string) => new RegExp(`^${row.before}${literal(what)}${row.after}`);
  const signUpFor = around((v) => dialog('signUpFor', { slot: v.slot ?? '' }), 'slot');
  // The language the article names as its example, besides its own.
  const other = SHIPPED.participant.find((language) => language !== locale);

  /**
   * Signs in as an organizer of this test's own, who stores the article's
   * language (English: none). Making a signup counts against the organizer's
   * hourly limit on new signups, and the seeded organizer's is shared by the
   * rest of the suite. Each test passes a `key` of its own, and the
   * project's name is added because Playwright's projects run side by side.
   */
  async function signInAsOwnOrganizer(context: BrowserContext, key: string) {
    const organizer = await createOrganizerIn(
      locale === 'en' ? null : locale,
      `create-${key}-${test.info().project.name}`,
    );
    await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
    return organizer;
  }

  /**
   * A new signup starts in its organizer's language, its first two fields
   * named in it, once that language has shipped (`newSignupLocale`). Before
   * then, the signup is put into it here, and its fields named as they will
   * be, so the steps read what the article says.
   */
  async function inArticleLanguage(signupId: string) {
    if (locale === 'en' || isShipped('participant', locale)) return;
    await storeSignupLanguage(signupId, locale);
    const defaults = messagesIn(locale, 'participant.defaults');
    for (const ref of ['what', 'date'] as const) {
      await getDb()
        .update(slotFields)
        .set({ label: defaults(ref) })
        .where(and(eq(slotFields.signupId, signupId), inArray(slotFields.ref, [ref])));
    }
  }

  /** A signup's slots' dates, in the order people see them. */
  async function datesInOrder(request: APIRequestContext, id: string) {
    const listed = await request.get(`/api/signups/${id}/slots`);
    expect(listed.ok()).toBe(true);
    const slots = (await listed.json()).data as { values: { date?: string } }[];
    return slots.map((slot) => slot.values.date);
  }

  test.describe(`help: create and publish your first signup, in ${englishName(locale)}`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({ deviceScaleFactor: 2 });

    test('the steps work as written', async ({ page, context, isMobile }) => {
      test.skip(isMobile, 'the phone path is its own test below');
      await signInAsOwnOrganizer(context, 'steps');
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);

      // Create the signup: step 1's Sign in link, which goes straight on to
      // Your signups for someone already signed in.
      await page.goto(articlePath(locale));
      await page.getByRole('main').getByRole('link', { name: signInLink }).click();
      await expect(page.getByRole('heading', { name: ui.yourSignups })).toBeVisible();
      await page.getByRole('link', { name: ui.newSignup, exact: true }).click();
      // Sites with drafting switched on ask first; the article says to skip it.
      // Wait for either screen: isVisible() doesn't wait, and the page is still
      // loading right after the click.
      const compose = page.getByRole('heading', { name: ui.composeHeading });
      await expect(compose.or(page.getByLabel(ui.title))).toBeVisible();
      if (await compose.isVisible()) {
        await expect(page.getByRole('button', { name: ui.draftCompose })).toBeVisible();
        await page.getByRole('link', { name: ui.skipCompose }).click();
      }
      await page.getByLabel(ui.title).fill(TITLE);
      await expect(page.getByLabel(ui.description)).toBeVisible();
      await helpElementShot(
        page,
        SLUG,
        page.locator('form', { has: page.getByLabel(ui.title) }),
        'new-signup',
        locale,
      );
      await page.getByRole('button', { name: ui.createSignup }).click();
      await page.waitForURL(/\/build$/);
      const signupId = /\/app\/signups\/(sig_\w+)\/build$/.exec(page.url())?.[1] ?? '';
      await inArticleLanguage(signupId);
      await page.reload();
      const made = await page.request.get(`/api/signups/${signupId}`);
      const slug = (await made.json()).data.slug as string;
      await expect(
        page.getByText(status('draft'), { exact: true }).locator('visible=true'),
      ).toBeVisible();
      // Under the title, the draft line, and no link to send yet.
      await expect(
        page.getByText(ui.draftOnly, { exact: true }).locator('visible=true'),
      ).toBeVisible();
      await expect(
        page.getByText(ui.draftHowPeopleSignUp, { exact: true }).locator('visible=true'),
      ).toBeVisible();
      await expect(
        page.getByText(ui.publicLink, { exact: true }).locator('visible=true'),
      ).toHaveCount(0);

      // Add slots
      await page.getByText(ui.emptySlot, { exact: true }).click();
      // An open slot; only one is open at a time.
      const slotEditor = page.locator('[data-testid^="slot-editor-"]');
      await expect(slotEditor.getByText(ui.what, { exact: true })).toBeVisible();
      await expect(slotEditor.getByText(ui.date, { exact: true })).toBeVisible();
      await slotEditor.getByRole('textbox', { name: valueOf(ui.what) }).fill(WHAT);
      await slotEditor.getByLabel(valueOf(ui.date)).fill('2030-04-06');
      await slotEditor.getByRole('spinbutton', { name: ui.spots }).fill('2');
      await expect(page.getByText(ui.saved, { exact: true })).toBeVisible();
      await helpElementShot(page, SLUG, slotEditor, 'slot', locale);
      await slotEditor.getByRole('button', { name: ui.done }).click();
      await expect(page.getByRole('button', { name: rowFor(WHAT) })).toBeVisible();

      await page.getByRole('button', { name: ui.addSlot }).click();
      // "The new slot opens, ready for you to fill in": its editor is open, with
      // focus in its first box.
      await expect(page.locator('[data-testid^="wysiwyg-slot-"]')).toHaveCount(2);
      await expect(page.getByRole('button', { name: rowFor(WHAT) })).toBeVisible();
      await expect(slotEditor).toHaveCount(1);
      await expect(slotEditor.getByRole('textbox', { name: valueOf(ui.what) })).toBeFocused();
      // The article warns that a slot left empty reaches people as "Untitled slot".
      await expect(page.getByText(ui.saved, { exact: true })).toBeVisible();
      const [withEmpty] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: ui.preview }).click(),
      ]);
      await expect(withEmpty.getByText(ui.untitledSlot)).toBeVisible();
      await withEmpty.close();

      await page.getByRole('button', { name: rowFor(WHAT) }).click();
      const original = await slotEditor.getAttribute('data-testid');
      await slotEditor.getByRole('button', { name: ui.duplicate }).click();
      // "The copy opens below it": the original closes and the copy's editor
      // opens in its place, directly under the original's row, with focus in it.
      await expect(slotEditor).not.toHaveAttribute('data-testid', original!);
      await expect(slotEditor.getByRole('textbox', { name: valueOf(ui.what) })).toBeFocused();
      await expect(page.getByRole('button', { name: rowFor(WHAT) })).toHaveCount(1);
      const rows = page.locator('[data-testid^="wysiwyg-slot-"]');
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(1).locator('[data-testid^="slot-editor-"]')).toBeVisible();
      // "ready for you to change its date"
      // "Saved" may still be showing from the copy, so wait for the date's own save.
      const dateSaved = page.waitForResponse(
        (res) =>
          res.request().method() === 'PATCH' && res.url().includes('/api/slots/') && res.ok(),
      );
      await slotEditor.getByLabel(valueOf(ui.date)).fill('2030-04-13');
      await dateSaved;
      await slotEditor.getByRole('button', { name: ui.done }).click();
      // The copy stays under the original, on the server too.
      await expect
        .poll(() => datesInOrder(page.request, signupId))
        .toEqual(['2030-04-06', '2030-04-13', undefined]);
      await page.reload();
      await expect(rows).toHaveCount(3);
      // "open a slot and choose Move up or Move down"
      await page
        .getByRole('button', { name: rowFor(WHAT) })
        .nth(1)
        .click();
      await expect(rows.nth(1).locator(slotEditor)).toBeVisible();
      await slotEditor.getByRole('button', { name: ui.moveUp }).click();
      await expect(rows.nth(0).locator(slotEditor)).toBeVisible();
      await expect
        .poll(() => datesInOrder(page.request, signupId))
        .toEqual(['2030-04-13', '2030-04-06', undefined]);
      await slotEditor.getByRole('button', { name: ui.moveDown }).click();
      await expect(rows.nth(1).locator(slotEditor)).toBeVisible();
      await expect
        .poll(() => datesInOrder(page.request, signupId))
        .toEqual(['2030-04-06', '2030-04-13', undefined]);
      await slotEditor.getByRole('button', { name: ui.done }).click();
      await expect(page.getByText(ui.saved, { exact: true })).toBeVisible();
      await page.getByText(ui.emptySlot, { exact: true }).click();
      await slotEditor.getByRole('button', { name: ui.delete }).click();
      await expect(page.getByRole('button', { name: rowFor(WHAT) })).toHaveCount(2);
      await expect(rows).toHaveCount(2);
      await expect(page.getByText(ui.saved, { exact: true })).toBeVisible();

      // Add a time or a place
      await page.getByRole('button', { name: new RegExp(`^${literal(ui.fields)}`) }).click();
      // One dialog; its name changes to "New field" and "Edit field".
      const fields = page.getByRole('dialog');
      await fields.getByRole('button', { name: ui.addField }).click();
      await fields.getByRole('textbox', { name: build('fieldForm.nameLabel') }).fill(ui.time);
      await fields.getByRole('button', { name: ui.time, exact: true }).click();
      await fields.getByRole('button', { name: ui.addField }).click();
      const removeTime = fields.getByRole('button', {
        name: build('fields.delete', { field: ui.time }),
      });
      await expect(removeTime).toBeVisible();
      // "close the box with the cross at its top"
      await fields.getByRole('button', { name: ui.closeFields, exact: true }).click();
      await expect(fields).toBeHidden();
      // "Open each slot and fill in the new field"
      await page
        .getByRole('button', { name: rowFor(WHAT) })
        .first()
        .click();
      await expect(
        slotEditor.getByLabel(build('editor.startTime', { field: ui.time })),
      ).toBeVisible();
      await slotEditor.getByRole('button', { name: ui.done }).click();

      // Without it again, the pictures show the fields a new signup has.
      await page.getByRole('button', { name: new RegExp(`^${literal(ui.fields)}`) }).click();
      await removeTime.click();
      await expect(removeTime).toHaveCount(0);

      // Reminders: on for a new signup, switched off from the date field.
      await fields.getByRole('button', { name: ui.date, exact: true }).click();
      await expect(fields.getByRole('checkbox', { name: ui.reminderToggle })).toBeChecked();
      await expect(fields.getByRole('button', { name: ui.save })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(fields).toBeHidden();

      // Publish and share the link
      const [preview] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: ui.preview }).click(),
      ]);
      await expect(preview.getByRole('heading', { name: TITLE })).toBeVisible();
      await expect(preview.getByText(ui.untitledSlot)).toHaveCount(0);
      await preview.close();

      await page.getByRole('button', { name: ui.publish, exact: true }).click();
      const panel = page.getByRole('dialog', { name: ui.sendTheLink });
      await expect(panel).toBeVisible();
      // Publish stays on this tab, and the panel starts on Copy link.
      await expect(page).toHaveURL(/\/build$/);
      const copyLink = panel.getByRole('button', { name: ui.copyLink });
      await expect(copyLink).toBeFocused();
      // The message names the signup, its dates and the spots open, and says
      // no account is needed, with the link.
      const signUpLine = around((v) => participantShare('signUp', { url: v.url ?? '' }), 'url');
      const message = panel.getByRole('textbox', { name: share('messageLabel') });
      await expect(message).toHaveValue(
        new RegExp(
          `^${literal(TITLE)}\\n.+${literal(participantShare('spotsOpen', { count: 4 }))}\\n${signUpLine.before}\\S+/s/${slug}$`,
        ),
      );
      if (CAPTURE) {
        // A stand-in address, in the link and in the message; the QR code
        // still holds the real one. No focus ring in the picture.
        const standIn = `https://your-site.example/s/${toSlug(TITLE)}`;
        await panel.getByLabel(ui.publicLink).evaluate((el, url) => {
          (el as HTMLInputElement).value = url;
        }, standIn);
        await message.evaluate((el, url) => {
          const box = el as HTMLTextAreaElement;
          box.value = box.value.replace(/\S+$/, url);
        }, standIn);
        await panel.getByRole('textbox', { name: ui.putOnWebsite }).evaluate((el, url) => {
          const box = el as HTMLTextAreaElement;
          box.value = box.value.replace(/src="[^"]*"/, `src="${url}/embed"`);
        }, standIn);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await expect(
          panel.getByRole('img', { name: share('qr.alt', { title: TITLE }) }),
        ).toBeVisible();
        await helpElementShot(page, SLUG, panel, 'share-panel', locale);
      }
      // The clipboard is written after the click returns, so wait for it.
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
      await copyLink.click();
      await expect(panel.getByRole('button', { name: share('copied') })).toBeVisible();
      await expect.poll(clipboard).toMatch(new RegExp(`/s/${slug}$`));
      await panel.getByRole('button', { name: ui.copyMessage }).click();
      await expect
        .poll(clipboard)
        .toMatch(new RegExp(`^${literal(TITLE)}\\n.*\\n${signUpLine.before}`));
      await expect(panel.getByRole('link', { name: ui.emailIt })).toHaveAttribute(
        'href',
        new RegExp(`^mailto:\\?subject=${literal(encodeURIComponent(TITLE))}&body=`),
      );
      const qr = panel.getByRole('link', { name: ui.downloadQr });
      await expect(qr).toHaveAttribute('download', `${slug}-qr.png`);
      const [download] = await Promise.all([page.waitForEvent('download'), qr.click()]);
      expect(download.suggestedFilename()).toBe(`${slug}-qr.png`);
      // Put it on your website: code that frames the signup's embed, named by
      // its title, and Copy code copies it.
      const websiteCode = panel.getByRole('textbox', { name: ui.putOnWebsite });
      await expect(websiteCode).toHaveValue(
        new RegExp(`^<iframe src="http[^"]*/s/${slug}/embed" title="${literal(TITLE)}" `),
      );
      await panel.getByRole('button', { name: ui.copyCode }).click();
      await expect.poll(clipboard).toMatch(/^<iframe src="[^"]*\/embed" .*><\/iframe>$/);
      // Print sheet opens a page to print in a new tab: the signup's title, its
      // slots with the spots left in each, the code, and Print.
      const [printed] = await Promise.all([
        page.waitForEvent('popup'),
        panel.getByRole('link', { name: ui.printSheet }).click(),
      ]);
      await expect(printed).toHaveURL(new RegExp(`/s/${slug}/print$`));
      await expect(printed.getByRole('heading', { level: 1 })).toHaveText(TITLE);
      // The two slots of two spots each, nobody signed up yet.
      const twoOfTwo = literal(slotText('leftOf', { left: 2, capacity: 2 }));
      await expect(printed.getByRole('listitem')).toHaveText([
        new RegExp(`${literal(WHAT)}.*${twoOfTwo}`),
        new RegExp(`${literal(WHAT)}.*${twoOfTwo}`),
      ]);
      await expect(printed.getByRole('figure')).toContainText(print('scan'));
      await expect(printed.getByRole('button', { name: ui.print })).toBeVisible();
      // Says which day its counts are from.
      const asOf = around(
        (v) => print.rich('asOf', { date: v.date ?? '', instance: '.+', day: (c) => c }) as string,
        'date',
      );
      await expect(printed.getByText(new RegExp(`^${asOf.before}.+`))).toBeVisible();
      await printed.close();

      // Escape closes it, back to Share; Share opens it again, as the article says.
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      const header = page
        .locator('header', { has: page.getByText(ui.publicLink, { exact: true }) })
        .locator('visible=true');
      const shareButton = header.getByRole('button', { name: ui.share, exact: true });
      await expect(shareButton).toBeFocused();
      await shareButton.click();
      await expect(page.getByRole('dialog', { name: share('heading.later') })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();

      await expect(header.getByText(ui.publicLink, { exact: true })).toBeVisible();
      // Marked open at the top of the page, where it said draft.
      const pill = header.getByText(ui.open, { exact: true });
      await expect(pill).toBeVisible();
      // Each slot says how many of its spots are taken: none of either's two.
      const noneOfTwo = literal(build('slot.takenOf', { taken: 0, capacity: 2 }));
      await expect(
        page.getByRole('button', { name: new RegExp(`${noneOfTwo}$`) }).locator('visible=true'),
      ).toHaveCount(2);
      await expect(header.getByText(ui.draftOnly, { exact: true })).toHaveCount(0);
      await expect(header.getByText(ui.draftHowPeopleSignUp, { exact: true })).toHaveCount(0);
      if (CAPTURE) {
        // Each site has its own address; show a stand-in, not this test server's.
        // Only the text changes: the copy button still copies the real link.
        await header
          .locator('span.font-mono')
          .evaluate(
            (el, url) => (el.textContent = url),
            `https://your-site.example/s/${toSlug(TITLE)}`,
          );
        // Crop to the title and the link: the whole header is too wide to read
        // once it is scaled into the article's column.
        const chip = header.getByRole('button', { name: ui.copyPublicLink }).locator('..');
        const title = header.getByRole('heading', { level: 1 });
        const boxes = await Promise.all([title, pill, chip].map((l) => l.boundingBox()));
        if (boxes.some((b) => !b)) throw new Error('title, status or link not on screen');
        const [t, st, c] = boxes as [
          NonNullable<(typeof boxes)[0]>,
          NonNullable<(typeof boxes)[0]>,
          NonNullable<(typeof boxes)[0]>,
        ];
        const pad = 16;
        const left = Math.min(t.x, c.x) - pad;
        const right = Math.max(st.x + st.width, c.x + c.width) + pad;
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `public${helpImagePath(locale, SLUG, 'published')}`,
          clip: {
            x: left,
            y: t.y - pad,
            width: right - left,
            height: c.y + c.height + pad - (t.y - pad),
          },
          animations: 'disabled',
        });
      }
      await header.getByRole('button', { name: ui.copyPublicLink }).click();
      // The panel's Copy message came last until this copy lands.
      await expect.poll(clipboard).toMatch(new RegExp(`^\\S+/s/${slug}$`));
      const copied = await clipboard();

      // What happens next: the link opens a page people can sign up on.
      await page.goto(copied);
      await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
      await expect(page.getByText(WHAT)).toHaveCount(2);
      await expect(page.getByText(slotText('left', { left: 2 }), { exact: true })).toHaveCount(2);
      const signUp = page.getByRole('button', {
        name: new RegExp(`^${signUpFor.before}.+${signUpFor.after}$`),
      });
      await expect(signUp).toHaveCount(2);
      await expect(signUp.first()).toHaveText(ui.signUp);
    });

    test('people can sign up without an email', async ({ page, context, browser, isMobile }) => {
      test.skip(isMobile, 'the same steps on a phone; the desktop run takes the picture');
      await signInAsOwnOrganizer(context, 'no-email');
      // A published signup with a slot of two spots.
      const signup = await createPublishedSignup(page.request, {
        title: `${TITLE} ${Date.now()}`,
        slot: { values: { what: WHAT, date: '2030-04-06' }, capacity: 2 },
      });
      // A signup's settings can't be saved while it's in a language that
      // hasn't shipped, so this one stays in the language a new signup gets,
      // and its page is read in that. The organizer's screens are in theirs.
      const shown = locale === 'en' || isShipped('participant', locale) ? locale : 'en';
      const inPage = <N extends Parameters<typeof messagesIn>[1]>(namespace: N) =>
        messagesIn(shown, namespace);
      const pageDialog = inPage('participant.dialog');
      const pageFields = inPage('participant.fields');
      const emailOptional = pageFields('emailOptional');
      const signUpOnPage = around((v) => pageDialog('signUpFor', { slot: v.slot ?? '' }), 'slot');
      const signUp = new RegExp(`^${signUpOnPage.before}${literal(WHAT)}`);

      await page.goto(`/app/signups/${signup.id}/build`);
      await page.getByRole('tab', { name: ui.settings }).click();
      // "To check whether reminders are on, look under Reminders on your
      // signup's Settings tab."
      await expect(page.getByRole('region', { name: ui.reminders })).toBeVisible();
      const ask = page
        .getByRole('region', { name: ui.signupForm })
        .getByRole('group', { name: ui.askForEmail });
      // The tab's settings are one form, with one Save under them all.
      const form = page.locator('form').filter({ has: ask });
      // "A signup asks people for their email unless you make it optional."
      await expect(ask.getByRole('radio', { name: ui.emailRequired })).toBeChecked();
      await ask.getByRole('radio', { name: ui.emailOptional }).check();
      await form.getByRole('button', { name: ui.save }).click();
      await expect(form.getByRole('status')).toHaveText(ui.saved);
      await expect(ask.getByRole('radio', { name: ui.emailOptional })).toBeChecked();
      await helpElementShot(page, SLUG, form, 'email-setting', locale);

      // Someone who leaves it blank sees their link on screen, and no email.
      const blank = await browser.newPage();
      await blank.goto(`/s/${signup.slug}`);
      await blank.getByRole('button', { name: signUp }).click();
      await expect(blank.getByLabel(emailOptional)).toHaveJSProperty('required', false);
      await blank.getByLabel(pageFields('name')).fill('Sam Example');
      await blank.getByRole('button', { name: pageDialog('confirm') }).click();
      await expect(
        blank.getByRole('link', { name: new RegExp(`/s/${signup.slug}/c/`) }),
      ).toBeVisible();
      // The same browser can still change or cancel.
      await blank.getByRole('button', { name: pageDialog('done') }).click();
      const editFor = around(
        (v) => inPage('participant.signupView')('editFor', { slot: v.slot ?? '' }),
        'slot',
      );
      await expect(
        blank.getByRole('link', { name: new RegExp(`^${editFor.before}${literal(WHAT)}`) }),
      ).toBeVisible();
      await blank.close();

      // Sam's sign-up is on the Responses tab, where a lost link's old sign-up
      // is removed.
      await page.getByRole('tab', { name: ui.responses }).click();
      await expect(page.getByRole('cell', { name: 'Sam Example', exact: true })).toBeVisible();

      // Back to Required: new sign-ups are asked, and Sam keeps the spot.
      await page.goto(`/app/signups/${signup.id}/settings`);
      await ask.getByRole('radio', { name: ui.emailRequired }).check();
      await form.getByRole('button', { name: ui.save }).click();
      await expect(form.getByRole('status')).toHaveText(ui.saved);
      await expect(ask.getByRole('radio', { name: ui.emailRequired })).toBeChecked();
      const next = await browser.newPage();
      await next.goto(`/s/${signup.slug}`);
      await expect(
        next.getByText(inPage('participant.slot')('left', { left: 1 }), { exact: true }),
      ).toBeVisible();
      await next.getByRole('button', { name: signUp }).click();
      await expect(next.getByLabel(pageFields('email'), { exact: true })).toHaveJSProperty(
        'required',
        true,
      );
      await expect(next.getByLabel(emailOptional)).toHaveCount(0);
      await next.close();
    });

    test('a signup’s language can be changed, and its page follows', async ({
      page,
      context,
      browser,
      isMobile,
    }) => {
      test.skip(isMobile, 'the same steps on a phone; the desktop run takes the picture');
      // The article's example: a language besides its own signups can be in.
      test.skip(!other, 'only English has shipped, so there is no other language to choose');
      const organizer: OrganizerIn = await signInAsOwnOrganizer(context, 'language');
      const signup = await createPublishedSignup(page.request, {
        title: `${TITLE} ${Date.now()}`,
        slot: { values: { what: WHAT, date: '2030-04-06' }, capacity: 2 },
      });
      await inArticleLanguage(signup.id);
      const shipped = locale === 'en' || isShipped('organizer', locale);

      // "To see or change it, choose your email address at the top of any page.
      // It's under Language."
      await page.goto(`/app/signups/${signup.id}/build`);
      await page.getByRole('link', { name: organizer.email, exact: true }).click();
      const mine = page.getByRole('group', { name: ui.language, exact: true });
      await expect(mine).toBeVisible();
      // Their own, which a language offers once it has shipped.
      if (shipped) {
        await expect(mine.getByRole('radio', { name: languageName(locale) })).toBeChecked();
      }

      // "A new signup starts in your own language": this one is in theirs.
      await page.goto(`/app/signups/${signup.id}/settings`);
      const choice = page.getByRole('group', { name: ui.signupLanguage });
      const form = page.locator('form').filter({ has: choice });
      if (shipped) {
        await expect(choice.getByRole('radio', { name: languageName(locale) })).toBeChecked();
      }
      // "Each one is written in its own words."
      await choice.getByRole('radio', { name: languageName(other!) }).check();
      await form.getByRole('button', { name: ui.save }).click();
      await expect(form.getByRole('status')).toHaveText(ui.saved);
      await expect(choice.getByRole('radio', { name: languageName(other!) })).toBeChecked();
      await helpElementShot(page, SLUG, form, 'signup-language', locale);

      // The signup page is in it now, and the tab stays in the organizer's.
      expect(
        await form.evaluate((element) => element.closest('[lang]')?.getAttribute('lang')),
      ).toBe(locale);
      const visitor = await browser.newPage();
      await visitor.goto(`/s/${signup.slug}`);
      await expect(visitor.locator('main')).toHaveAttribute('lang', other!);
      await visitor.close();
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 } });

      test('Publish and share is at the bottom, asks for an empty slot to be filled in, and Preview is under the three dots', async ({
        page,
        context,
      }) => {
        await signInAsOwnOrganizer(context, 'phone');
        const title = `Phone publish ${Date.now()}`;
        const created = await page.request.post('/api/signups', {
          data: { title, description: '', tags: [], visibility: 'unlisted', settings: {} },
        });
        expect(created.ok()).toBe(true);
        const id = (await created.json()).data.id as string;
        await inArticleLanguage(id);

        await page.goto(`/app/signups/${id}/build`);
        await expect(
          page.getByText(ui.draftOnly, { exact: true }).locator('visible=true'),
        ).toBeVisible();
        await expect(
          page.getByText(ui.publicLink, { exact: true }).locator('visible=true'),
        ).toHaveCount(0);

        // Preview isn't at the top on a phone: it's under the three dots, and
        // opens in a new tab.
        await expect(page.getByRole('link', { name: ui.preview })).toBeHidden();
        await page.getByRole('button', { name: ui.moreActions }).click();
        const more = page.getByRole('dialog', { name: title });
        await expect(more.getByRole('button', { name: ui.publish })).toHaveCount(0);
        const [preview] = await Promise.all([
          page.waitForEvent('popup'),
          more.getByRole('link', { name: ui.preview }).click(),
        ]);
        await expect(preview.getByRole('heading', { name: title })).toBeVisible();
        await preview.close();
        await expect(more).toBeHidden();

        // Publish and share fills the bar at the bottom of the screen.
        const publish = page.getByRole('button', { name: ui.publish, exact: true });
        const box = await publish.boundingBox();
        if (!box) throw new Error('Publish and share not on screen');
        expect(box.height).toBeGreaterThanOrEqual(48);
        expect(box.width).toBeGreaterThan(390 - 2 * 16 - 1);
        expect(box.y + box.height).toBeGreaterThan(844 - 24);

        // The new signup's one slot is empty, so there's nothing to sign up for
        // yet: Publish says so and publishes nothing. Fill it in opens the slot,
        // focus in What.
        const storedStatus = async () =>
          (await (await page.request.get(`/api/signups/${id}`)).json()).data.status;
        await publish.click();
        const nothingYet = page.getByRole('dialog', { name: ui.nothingYet });
        await expect(nothingYet).toBeVisible();
        await expect(nothingYet.getByRole('button', { name: ui.fillItIn })).toBeFocused();
        expect(await storedStatus()).toBe('draft');
        await nothingYet.getByRole('button', { name: ui.fillItIn }).click();
        await expect(nothingYet).toBeHidden();
        const slotEditor = page.locator('[data-testid^="slot-editor-"]');
        const what = slotEditor.getByRole('textbox', { name: valueOf(ui.what) });
        await expect(what).toBeFocused();
        await what.fill(WHAT);
        // Done hands the focus back to Publish and share, as the fix opened it,
        // and the header says it can be published.
        await slotEditor.getByRole('button', { name: ui.done }).click();
        await expect(publish).toBeFocused();
        await expect(
          page.getByRole('status').filter({ hasText: publishText('ready') }),
        ).toHaveCount(1);

        await publish.click();
        const sheet = page.getByRole('dialog', { name: ui.sendTheLink });
        await expect(sheet).toBeVisible();
        await expect(sheet.getByRole('button', { name: ui.copyLink })).toBeVisible();
        // This browser has no share menu, so the message's own buttons show.
        await expect(sheet.getByRole('button', { name: ui.copyMessage })).toBeVisible();
        await expect(sheet.getByRole('link', { name: ui.emailIt })).toBeVisible();
        // QR code shows the code in the sheet, then Save image saves it: a
        // download here, where the browser can't share a file.
        const qr = sheet.getByRole('button', { name: ui.qrOnPhone, exact: true });
        await expect(qr).toHaveAttribute('aria-expanded', 'false');
        await qr.click();
        // The same button, now Hide QR code, with the focus still on it.
        const hide = sheet.getByRole('button', { name: ui.hideQrCode, exact: true });
        await expect(hide).toHaveAttribute('aria-expanded', 'true');
        await expect(hide).toBeFocused();
        const code = sheet.getByRole('img', { name: share('qr.alt', { title }) });
        await expect(code).toBeVisible();
        const save = sheet.getByRole('button', { name: ui.saveImage });
        const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
        expect(download.suggestedFilename()).toMatch(/^phone-publish-\d+[-\w]*-qr\.png$/);
        await expect(sheet.getByRole('button', { name: share('qr.saved') })).toBeVisible();
        // Hide QR code puts it away, and the message's buttons are back.
        await hide.click();
        await expect(code).toBeHidden();
        await expect(qr).toHaveAttribute('aria-expanded', 'false');
        await expect(sheet.getByRole('link', { name: ui.emailIt })).toBeInViewport();
        // The code for a website is there on a phone too.
        await expect(sheet.getByRole('textbox', { name: ui.putOnWebsite })).toHaveValue(
          /^<iframe src="[^"]*\/s\/phone-publish-\d+[-\w]*\/embed" /,
        );
        await expect(sheet.getByRole('button', { name: ui.copyCode })).toBeVisible();
        // Print sheet is there on a phone too, last, opening the page to print.
        const printSheet = sheet.getByRole('link', { name: ui.printSheet });
        await expect(printSheet).toHaveAttribute('href', /\/s\/phone-publish-\d+[-\w]*\/print$/);
        await expect(printSheet).toHaveAttribute('target', '_blank');
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();

        // The signup is marked open and the link is at the top now, and Share
        // fills the bar where Publish and share was, with the focus back on it.
        await expect(
          page.getByText(ui.publicLink, { exact: true }).locator('visible=true'),
        ).toBeVisible();
        await expect(
          page.getByText(ui.open, { exact: true }).locator('visible=true'),
        ).toBeVisible();
        await expect(publish).toHaveCount(0);
        const bar = page.locator('[data-phone-bar]');
        await expect(bar).toHaveText(ui.share);
        await expect(bar.getByRole('button', { name: ui.share, exact: true })).toBeFocused();
      });

      // "… or Account on a phone. It's under Language."
      test('your own language is behind Account', async ({ page, context }) => {
        await signInAsOwnOrganizer(context, 'account');
        await page.goto('/app');
        await page.getByRole('link', { name: ui.account, exact: true }).click();
        await expect(page.getByRole('group', { name: ui.language, exact: true })).toBeVisible();
      });
    });
  });
}
