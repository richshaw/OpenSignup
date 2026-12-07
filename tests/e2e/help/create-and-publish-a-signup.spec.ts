/**
 * Walkthrough for the help article "Create and publish your first signup"
 * (src/help/articles/create-and-publish-a-signup.tsx). It follows the
 * article's steps by the same on-screen names, so a renamed or moved control
 * fails here and points at the article. With HELP_SCREENSHOTS=1
 * (`pnpm help:screenshots`) it also refreshes the article's pictures.
 */
import { expect, test } from '@playwright/test';
import { UI } from '@/help/articles/create-and-publish-a-signup.ui';
import { languageName, SHIPPED } from '@/i18n/config';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { loadSeed } from '../helpers/fixtures';
import { helpElementShot } from '../helpers/help-shots';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'create-and-publish-a-signup';
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';
const SHOT_DIR = `public/help/${SLUG}`;

test.describe('help: create and publish your first signup', () => {
  // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
  test.use({ deviceScaleFactor: 2 });

  test('the steps work as written', async ({ page, context, isMobile }) => {
    test.skip(isMobile, 'the phone path is its own test below');
    await loginAsSeededOrganizer(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    // Create the signup: step 1's Sign in link, which goes straight on to
    // Your signups for someone already signed in.
    await page.goto(`/help/${SLUG}`);
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: UI.yourSignups })).toBeVisible();
    await page.getByRole('link', { name: UI.newSignup, exact: true }).click();
    // Sites with drafting switched on ask first; the article says to skip it.
    // Wait for either screen: isVisible() doesn't wait, and the page is still
    // loading right after the click.
    const compose = page.getByRole('heading', { name: UI.composeHeading });
    await expect(compose.or(page.getByLabel(UI.title))).toBeVisible();
    if (await compose.isVisible()) {
      await expect(page.getByRole('button', { name: UI.draftCompose })).toBeVisible();
      await page.getByRole('link', { name: UI.skipCompose }).click();
    }
    await page.getByLabel(UI.title).fill('Snack duty — Spring season');
    await expect(page.getByLabel(UI.description)).toBeVisible();
    await helpElementShot(
      page,
      SLUG,
      page.locator('form', { has: page.getByLabel(UI.title) }),
      'new-signup',
    );
    await page.getByRole('button', { name: UI.createSignup }).click();
    await page.waitForURL(/\/build$/);
    await expect(page.getByText('draft', { exact: true }).locator('visible=true')).toBeVisible();
    // Under the title, the draft line, and no link to send yet.
    await expect(
      page.getByText(UI.draftOnly, { exact: true }).locator('visible=true'),
    ).toBeVisible();
    await expect(
      page.getByText(UI.draftHowPeopleSignUp, { exact: true }).locator('visible=true'),
    ).toBeVisible();
    await expect(
      page.getByText(UI.publicLink, { exact: true }).locator('visible=true'),
    ).toHaveCount(0);

    // Add slots
    await page.getByText(UI.emptySlot, { exact: true }).click();
    // An open slot; only one is open at a time.
    const slotEditor = page.locator('[data-testid^="slot-editor-"]');
    await expect(slotEditor.getByText(UI.what, { exact: true })).toBeVisible();
    await expect(slotEditor.getByText(UI.date, { exact: true })).toBeVisible();
    await slotEditor.getByRole('textbox', { name: `${UI.what} value` }).fill('Fruit and water');
    await slotEditor.getByLabel(`${UI.date} value`).fill('2030-04-06');
    await slotEditor.getByRole('spinbutton', { name: UI.spots }).fill('2');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await helpElementShot(page, SLUG, slotEditor, 'slot');
    await slotEditor.getByRole('button', { name: UI.done }).click();
    await expect(
      page.getByRole('button', { name: /^Edit slot — Fruit and water, / }),
    ).toBeVisible();

    await page.getByRole('button', { name: UI.addSlot }).click();
    // "The new slot opens, ready for you to fill in": its editor is open, with
    // focus in its first box.
    await expect(page.locator('[data-testid^="wysiwyg-slot-"]')).toHaveCount(2);
    await expect(
      page.getByRole('button', { name: /^Edit slot — Fruit and water, / }),
    ).toBeVisible();
    await expect(slotEditor).toHaveCount(1);
    await expect(slotEditor.getByRole('textbox', { name: `${UI.what} value` })).toBeFocused();
    // The article warns that a slot left empty reaches people as "Untitled slot".
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const [withEmpty] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: UI.preview }).click(),
    ]);
    await expect(withEmpty.getByText(UI.untitledSlot)).toBeVisible();
    await withEmpty.close();

    await page.getByRole('button', { name: /^Edit slot — Fruit and water, / }).click();
    const original = await slotEditor.getAttribute('data-testid');
    await slotEditor.getByRole('button', { name: UI.duplicate }).click();
    // "The copy opens below it": the original closes and the copy's editor
    // opens in its place, directly under the original's row, with focus in it.
    await expect(slotEditor).not.toHaveAttribute('data-testid', original!);
    await expect(slotEditor.getByRole('textbox', { name: `${UI.what} value` })).toBeFocused();
    await expect(page.getByRole('button', { name: /^Edit slot — Fruit and water, / })).toHaveCount(
      1,
    );
    const rows = page.locator('[data-testid^="wysiwyg-slot-"]');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1).locator('[data-testid^="slot-editor-"]')).toBeVisible();
    // "ready for you to change its date"
    // "Saved" may still be showing from the copy, so wait for the date's own save.
    const dateSaved = page.waitForResponse(
      (res) => res.request().method() === 'PATCH' && res.url().includes('/api/slots/') && res.ok(),
    );
    await slotEditor.getByLabel(`${UI.date} value`).fill('2030-04-13');
    await dateSaved;
    await slotEditor.getByRole('button', { name: UI.done }).click();
    await expect(rows.nth(0)).toContainText('Apr 6');
    await expect(rows.nth(1)).toContainText('Apr 13');
    // The server keeps the copy in the same place.
    await page.reload();
    await expect(rows.nth(0)).toContainText('Apr 6');
    await expect(rows.nth(1)).toContainText('Apr 13');
    // "open a slot and choose Move up or Move down"
    await page
      .getByRole('button', { name: /^Edit slot — Fruit and water, / })
      .nth(1)
      .click();
    // The open slot shows its date in a box, so it's found by its editor.
    await slotEditor.getByRole('button', { name: UI.moveUp }).click();
    await expect(rows.nth(0).locator(slotEditor)).toBeVisible();
    await expect(rows.nth(1)).toContainText('Apr 6');
    await slotEditor.getByRole('button', { name: UI.moveDown }).click();
    await expect(rows.nth(0)).toContainText('Apr 6');
    await expect(rows.nth(1).locator(slotEditor)).toBeVisible();
    await slotEditor.getByRole('button', { name: UI.done }).click();
    await expect(rows.nth(1)).toContainText('Apr 13');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByText(UI.emptySlot, { exact: true }).click();
    await slotEditor.getByRole('button', { name: UI.delete }).click();
    await expect(page.getByRole('button', { name: /^Edit slot.*taken$/ })).toHaveCount(2);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    // Reminders: on for a new signup, switched off from the date field.
    await page.getByRole('button', { name: new RegExp(`^${UI.fields}`) }).click();
    // One dialog; its name changes to "Edit field" once a field is chosen.
    const fields = page.getByRole('dialog');
    await fields.getByRole('button', { name: UI.date, exact: true }).click();
    await expect(fields.getByRole('checkbox', { name: UI.reminderToggle })).toBeChecked();
    await expect(fields.getByRole('button', { name: UI.save })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(fields).toBeHidden();

    // Publish and share the link
    const [preview] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: UI.preview }).click(),
    ]);
    await expect(
      preview.getByRole('heading', { name: 'Snack duty — Spring season' }),
    ).toBeVisible();
    await expect(preview.getByText(UI.untitledSlot)).toHaveCount(0);
    await preview.close();

    await page.getByRole('button', { name: UI.publish, exact: true }).click();
    const panel = page.getByRole('dialog', { name: UI.sendTheLink });
    await expect(panel).toBeVisible();
    // Publish stays on this tab, and the panel starts on Copy link.
    await expect(page).toHaveURL(/\/build$/);
    const copyLink = panel.getByRole('button', { name: UI.copyLink });
    await expect(copyLink).toBeFocused();
    // The message names the signup, its dates (two, a week apart, so not
    // a range) and the spots open, and says no account is needed: no count
    // of slots, the organizer's word.
    await expect(panel.getByRole('textbox', { name: 'A message to send with it' })).toHaveValue(
      /^Snack duty — Spring season\nSat, Apr 6 and Sat, Apr 13 · 4 spots open\nSign up here, no account needed: \S+\/s\/snack-duty-spring-season[-\w]*$/,
    );
    if (CAPTURE) {
      // The stand-in address again, in the link and in the message; the QR
      // code still holds the real one. No focus ring in the picture.
      const standIn = 'https://your-site.example/s/snack-duty-spring-season';
      await panel.getByLabel(UI.publicLink).evaluate((el, url) => {
        (el as HTMLInputElement).value = url;
      }, standIn);
      await panel
        .getByRole('textbox', { name: 'A message to send with it' })
        .evaluate((el, url) => {
          const box = el as HTMLTextAreaElement;
          box.value = box.value.replace(/\S+$/, url);
        }, standIn);
      await panel.getByRole('textbox', { name: UI.putOnWebsite }).evaluate((el, url) => {
        const box = el as HTMLTextAreaElement;
        box.value = box.value.replace(/src="[^"]*"/, `src="${url}/embed"`);
      }, standIn);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(
        panel.getByRole('img', {
          name: 'QR code for the sign-up link to Snack duty — Spring season',
        }),
      ).toBeVisible();
      await helpElementShot(page, SLUG, panel, 'share-panel');
    }
    // The clipboard is written after the click returns, so wait for it.
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await copyLink.click();
    await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
    await expect.poll(clipboard).toMatch(/\/s\/snack-duty-spring-season[-\w]*$/);
    await panel.getByRole('button', { name: UI.copyMessage }).click();
    await expect
      .poll(clipboard)
      .toMatch(/^Snack duty — Spring season\n.*\nSign up here, no account needed: /);
    await expect(panel.getByRole('link', { name: UI.emailIt })).toHaveAttribute(
      'href',
      /^mailto:\?subject=Snack%20duty%20%E2%80%94%20Spring%20season&body=/,
    );
    const qr = panel.getByRole('link', { name: UI.downloadQr });
    // Named after the slug, which an earlier run's signup may have suffixed.
    await expect(qr).toHaveAttribute('download', /^snack-duty-spring-season[-\w]*-qr\.png$/);
    const [download] = await Promise.all([page.waitForEvent('download'), qr.click()]);
    expect(download.suggestedFilename()).toMatch(/^snack-duty-spring-season[-\w]*-qr\.png$/);
    // Put it on your website: code that frames the signup's embed, named by
    // its title, and Copy code copies it.
    const websiteCode = panel.getByRole('textbox', { name: UI.putOnWebsite });
    await expect(websiteCode).toHaveValue(
      /^<iframe src="http[^"]*\/s\/snack-duty-spring-season[-\w]*\/embed" title="Snack duty — Spring season" /,
    );
    await panel.getByRole('button', { name: UI.copyCode }).click();
    await expect.poll(clipboard).toMatch(/^<iframe src="[^"]*\/embed" .*><\/iframe>$/);
    // Print sheet opens a page to print in a new tab: the signup's title, its
    // slots with the spots left in each, the code, and Print.
    const [printed] = await Promise.all([
      page.waitForEvent('popup'),
      panel.getByRole('link', { name: UI.printSheet }).click(),
    ]);
    await expect(printed).toHaveURL(/\/s\/snack-duty-spring-season[-\w]*\/print$/);
    await expect(printed.getByRole('heading', { level: 1 })).toHaveText(
      'Snack duty — Spring season',
    );
    // The two slots of two spots each, nobody signed up yet.
    await expect(printed.getByRole('listitem')).toHaveText([
      /Fruit and water.*2 of 2 spots left/,
      /Fruit and water.*2 of 2 spots left/,
    ]);
    await expect(printed.getByRole('figure')).toContainText('Scan to sign up');
    await expect(printed.getByRole('button', { name: UI.print })).toBeVisible();
    // Says which day its counts are from.
    await expect(printed.getByText(/^Spots left on .+\. Made with /)).toBeVisible();
    await printed.close();

    // Escape closes it, back to Share; Share opens it again, as the article says.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    const header = page
      .locator('header', { has: page.getByText(UI.publicLink, { exact: true }) })
      .locator('visible=true');
    const share = header.getByRole('button', { name: UI.share, exact: true });
    await expect(share).toBeFocused();
    await share.click();
    await expect(page.getByRole('dialog', { name: 'Share the link' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await expect(header.getByText(UI.publicLink, { exact: true })).toBeVisible();
    // Marked open at the top of the page, where it said draft.
    const pill = header.getByText(UI.open, { exact: true });
    await expect(pill).toBeVisible();
    // Next to the link, how many spots are taken: none of the two slots' four.
    const count = header.getByText('0 of 4 spots taken', { exact: true });
    await expect(count).toBeVisible();
    await expect(header.getByText(UI.draftOnly, { exact: true })).toHaveCount(0);
    await expect(header.getByText(UI.draftHowPeopleSignUp, { exact: true })).toHaveCount(0);
    if (CAPTURE) {
      // Each site has its own address; show a stand-in, not this test server's.
      // Only the text changes: the copy button still copies the real link.
      await header
        .locator('span.font-mono')
        .evaluate(
          (el) => (el.textContent = 'https://your-site.example/s/snack-duty-spring-season'),
        );
      // Crop to the title, the link and the count beside it: the whole header
      // is too wide to read once it is scaled into the article's column.
      const chip = header.getByRole('button', { name: UI.copyPublicLink }).locator('..');
      const title = header.getByRole('heading', { level: 1 });
      const boxes = await Promise.all([title, pill, chip, count].map((l) => l.boundingBox()));
      if (boxes.some((b) => !b)) throw new Error('title, status, link or count not on screen');
      const [t, st, c, n] = boxes as [
        NonNullable<(typeof boxes)[0]>,
        NonNullable<(typeof boxes)[0]>,
        NonNullable<(typeof boxes)[0]>,
        NonNullable<(typeof boxes)[0]>,
      ];
      const pad = 16;
      const left = Math.min(t.x, c.x) - pad;
      const right = Math.max(st.x + st.width, c.x + c.width, n.x + n.width) + pad;
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${SHOT_DIR}/published.png`,
        clip: {
          x: left,
          y: t.y - pad,
          width: right - left,
          height: c.y + c.height + pad - (t.y - pad),
        },
        animations: 'disabled',
      });
    }
    await header.getByRole('button', { name: UI.copyPublicLink }).click();
    // The panel's Copy message came last until this copy lands.
    await expect.poll(clipboard).toMatch(/^\S+\/s\/snack-duty-spring-season[-\w]*$/);
    const copied = await clipboard();

    // What happens next: the link opens a page people can sign up on.
    await page.goto(copied);
    await expect(page.getByRole('heading', { name: 'Snack duty — Spring season' })).toBeVisible();
    await expect(page.getByText('Fruit and water')).toHaveCount(2);
    await expect(page.getByText('2 left', { exact: true })).toHaveCount(2);
    const signUp = page.getByRole('button', { name: new RegExp(`^${UI.signUp} for`) });
    await expect(signUp).toHaveCount(2);
    await expect(signUp.first()).toHaveText(UI.signUp);
  });

  test('people can sign up without an email', async ({ page, context, browser, isMobile }) => {
    test.skip(isMobile, 'the same steps on a phone; the desktop run takes the picture');
    await loginAsSeededOrganizer(context);
    // A published signup with a slot of two spots.
    const signup = await createPublishedSignup(page.request, {
      title: `No email ${Date.now()}`,
      slot: { values: { what: 'Fruit and water', date: '2030-04-06' }, capacity: 2 },
    });
    const signUp = new RegExp(`^${UI.signUp} for Fruit and water`);

    await page.goto(`/app/signups/${signup.id}/build`);
    await page.getByRole('tab', { name: UI.settings }).click();
    // "To check whether reminders are on, look under Reminders on your
    // signup's Settings tab."
    await expect(page.getByRole('region', { name: UI.reminders })).toBeVisible();
    const ask = page
      .getByRole('region', { name: UI.signupForm })
      .getByRole('group', { name: UI.askForEmail });
    // The tab's settings are one form, with one Save under them all.
    const form = page.locator('form').filter({ has: ask });
    // "A signup asks people for their email unless you make it optional."
    await expect(ask.getByRole('radio', { name: UI.emailRequired })).toBeChecked();
    await ask.getByRole('radio', { name: UI.emailOptional }).check();
    await form.getByRole('button', { name: UI.save }).click();
    await expect(form.getByRole('status')).toHaveText(UI.saved);
    await expect(ask.getByRole('radio', { name: UI.emailOptional })).toBeChecked();
    await helpElementShot(page, SLUG, form, 'email-setting');

    // Someone who leaves it blank sees their link on screen, and no email.
    const blank = await browser.newPage();
    await blank.goto(`/s/${signup.slug}`);
    await blank.getByRole('button', { name: signUp }).click();
    await expect(blank.getByLabel(UI.emailBoxOptional)).toHaveJSProperty('required', false);
    await blank.getByLabel('Your name').fill('Sam Example');
    await blank.getByRole('button', { name: 'Confirm' }).click();
    await expect(blank.getByText(/won.t email/)).toBeVisible();
    await expect(
      blank.getByRole('link', { name: new RegExp(`/s/${signup.slug}/c/`) }),
    ).toBeVisible();
    // The same browser can still change or cancel.
    await blank.getByRole('button', { name: 'Done' }).click();
    await expect(
      blank.getByRole('link', { name: /^Edit your spot for Fruit and water/ }),
    ).toBeVisible();
    await blank.close();

    // Sam's sign-up is on the Responses tab, where a lost link's old sign-up
    // is removed.
    await page.getByRole('tab', { name: UI.responses }).click();
    await expect(page.getByRole('cell', { name: 'Sam Example', exact: true })).toBeVisible();

    // Back to Required: new sign-ups are asked, and Sam keeps the spot.
    await page.goto(`/app/signups/${signup.id}/settings`);
    await ask.getByRole('radio', { name: UI.emailRequired }).check();
    await form.getByRole('button', { name: UI.save }).click();
    await expect(form.getByRole('status')).toHaveText(UI.saved);
    await expect(ask.getByRole('radio', { name: UI.emailRequired })).toBeChecked();
    const next = await browser.newPage();
    await next.goto(`/s/${signup.slug}`);
    await expect(next.getByText('1 left', { exact: true })).toBeVisible();
    await next.getByRole('button', { name: signUp }).click();
    await expect(next.getByLabel('Email', { exact: true })).toHaveJSProperty('required', true);
    await expect(next.getByLabel(UI.emailBoxOptional)).toHaveCount(0);
    await next.close();
  });

  test('a signup’s language can be changed, and its page follows', async ({
    page,
    context,
    browser,
    isMobile,
  }) => {
    test.skip(isMobile, 'the same steps on a phone; the desktop run takes the picture');
    // The article's example: a language besides English signups can be in.
    const other = SHIPPED.participant.find((locale) => locale !== 'en');
    test.skip(!other, 'only English has shipped, so there is no other language to choose');
    await loginAsSeededOrganizer(context);
    const signup = await createPublishedSignup(page.request, {
      title: `Language ${Date.now()}`,
      slot: { values: { what: 'Fruit and water', date: '2030-04-06' }, capacity: 2 },
    });

    // "To see or change it, choose your email address at the top of any page.
    // It's under Language."
    await page.goto(`/app/signups/${signup.id}/build`);
    await page.getByRole('link', { name: loadSeed().organizerEmail, exact: true }).click();
    const mine = page.getByRole('group', { name: UI.language, exact: true });
    // The seeded organizer stores none, and the site sets none: English.
    await expect(mine.getByRole('radio', { name: languageName('en') })).toBeChecked();

    // "A new signup starts in your own language": this one is in English.
    await page.goto(`/app/signups/${signup.id}/settings`);
    const choice = page.getByRole('group', { name: UI.signupLanguage });
    const form = page.locator('form').filter({ has: choice });
    await expect(choice.getByRole('radio', { name: languageName('en') })).toBeChecked();
    // "Each one is written in its own words."
    await choice.getByRole('radio', { name: languageName(other!) }).check();
    await form.getByRole('button', { name: UI.save }).click();
    await expect(form.getByRole('status')).toHaveText(UI.saved);
    await expect(choice.getByRole('radio', { name: languageName(other!) })).toBeChecked();
    await helpElementShot(page, SLUG, form, 'signup-language');

    // The signup page is in it now, and the tab stays in the organizer's.
    expect(await form.evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe(
      'en',
    );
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
      await loginAsSeededOrganizer(context);
      const title = `Phone publish ${Date.now()}`;
      const created = await page.request.post('/api/signups', {
        data: { title, description: '', tags: [], visibility: 'unlisted', settings: {} },
      });
      expect(created.ok()).toBe(true);
      const id = (await created.json()).data.id as string;

      await page.goto(`/app/signups/${id}/build`);
      await expect(
        page.getByText(UI.draftOnly, { exact: true }).locator('visible=true'),
      ).toBeVisible();
      await expect(
        page.getByText(UI.publicLink, { exact: true }).locator('visible=true'),
      ).toHaveCount(0);

      // Preview isn't at the top on a phone: it's under the three dots, and
      // opens in a new tab.
      await expect(page.getByRole('link', { name: UI.preview })).toBeHidden();
      await page.getByRole('button', { name: UI.moreActions }).click();
      const more = page.getByRole('dialog', { name: title });
      await expect(more.getByRole('button', { name: /Publish/ })).toHaveCount(0);
      const [preview] = await Promise.all([
        page.waitForEvent('popup'),
        more.getByRole('link', { name: UI.preview }).click(),
      ]);
      await expect(preview.getByRole('heading', { name: title })).toBeVisible();
      await preview.close();
      await expect(more).toBeHidden();

      // Publish and share fills the bar at the bottom of the screen.
      const publish = page.getByRole('button', { name: UI.publish, exact: true });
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
      const nothingYet = page.getByRole('dialog', { name: UI.nothingYet });
      await expect(nothingYet).toBeVisible();
      await expect(nothingYet.getByRole('button', { name: UI.fillItIn })).toBeFocused();
      expect(await storedStatus()).toBe('draft');
      await nothingYet.getByRole('button', { name: UI.fillItIn }).click();
      await expect(nothingYet).toBeHidden();
      const slotEditor = page.locator('[data-testid^="slot-editor-"]');
      const what = slotEditor.getByRole('textbox', { name: `${UI.what} value` });
      await expect(what).toBeFocused();
      await what.fill('Fruit and water');
      // Done hands the focus back to Publish and share, as the fix opened it,
      // and the header says it can be published.
      await slotEditor.getByRole('button', { name: UI.done }).click();
      await expect(publish).toBeFocused();
      await expect(
        page.getByRole('status').filter({ hasText: "Publish and share when you're ready." }),
      ).toHaveCount(1);

      await publish.click();
      const sheet = page.getByRole('dialog', { name: UI.sendTheLink });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('button', { name: UI.copyLink })).toBeVisible();
      // This browser has no share menu, so the message's own buttons show.
      await expect(sheet.getByRole('button', { name: UI.copyMessage })).toBeVisible();
      await expect(sheet.getByRole('link', { name: UI.emailIt })).toBeVisible();
      // QR code shows the code in the sheet, then Save image saves it: a
      // download here, where the browser can't share a file.
      const qr = sheet.getByRole('button', { name: UI.qrOnPhone, exact: true });
      await expect(qr).toHaveAttribute('aria-expanded', 'false');
      await qr.click();
      // The same button, now Hide QR code, with the focus still on it.
      const hide = sheet.getByRole('button', { name: UI.hideQrCode, exact: true });
      await expect(hide).toHaveAttribute('aria-expanded', 'true');
      await expect(hide).toBeFocused();
      const code = sheet.getByRole('img', {
        name: /^QR code for the sign-up link to Phone publish \d+$/,
      });
      await expect(code).toBeVisible();
      const save = sheet.getByRole('button', { name: UI.saveImage });
      const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
      expect(download.suggestedFilename()).toMatch(/^phone-publish-\d+[-\w]*-qr\.png$/);
      await expect(sheet.getByRole('button', { name: 'Saved' })).toBeVisible();
      // Hide QR code puts it away, and the message's buttons are back.
      await hide.click();
      await expect(code).toBeHidden();
      await expect(qr).toHaveAttribute('aria-expanded', 'false');
      await expect(sheet.getByRole('link', { name: UI.emailIt })).toBeInViewport();
      // The code for a website is there on a phone too.
      await expect(sheet.getByRole('textbox', { name: UI.putOnWebsite })).toHaveValue(
        /^<iframe src="[^"]*\/s\/phone-publish-\d+[-\w]*\/embed" /,
      );
      await expect(sheet.getByRole('button', { name: UI.copyCode })).toBeVisible();
      // Print sheet is there on a phone too, last, opening the page to print.
      const printSheet = sheet.getByRole('link', { name: UI.printSheet });
      await expect(printSheet).toHaveAttribute('href', /\/s\/phone-publish-\d+[-\w]*\/print$/);
      await expect(printSheet).toHaveAttribute('target', '_blank');
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();

      // The signup is marked open and the link is at the top now, and Share,
      // beside the count, is where Publish and share was, with the focus back
      // on it.
      await expect(
        page.getByText(UI.publicLink, { exact: true }).locator('visible=true'),
      ).toBeVisible();
      await expect(page.getByText(UI.open, { exact: true }).locator('visible=true')).toBeVisible();
      await expect(publish).toHaveCount(0);
      const bar = page.locator('[data-phone-bar]');
      await expect(bar.getByText('0 of 1 spot taken', { exact: true })).toBeVisible();
      await expect(bar.getByRole('button', { name: UI.share, exact: true })).toBeFocused();
    });

    // "… or Account on a phone. It's under Language."
    test('your own language is behind Account', async ({ page, context }) => {
      await loginAsSeededOrganizer(context);
      await page.goto('/app');
      await page.getByRole('link', { name: UI.account, exact: true }).click();
      await expect(page.getByRole('group', { name: UI.language, exact: true })).toBeVisible();
    });
  });
});
