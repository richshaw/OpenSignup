/**
 * Walkthrough for the help article "Close or reopen a signup"
 * (src/help/articles/close-or-reopen-a-signup.tsx). It follows the article's
 * steps by the same on-screen names, on a computer and on a phone, so a
 * renamed or moved control fails here and points at the article. The article
 * is translated, so it runs once in each language with a catalog, as an
 * organizer whose account stores that language, finding each control by its
 * name in that language (`uiNamesIn`). With HELP_SCREENSHOTS=1
 * (`pnpm help:screenshots`) the computer's run also refreshes the article's
 * pictures, each language's in its own folder.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { FROM_CATALOG, PICTURED_SLOTS, UI } from '@/help/articles/close-or-reopen-a-signup.ui';
import { uiNamesIn } from '@/help/ui-names';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpShot } from '../helpers/help-shots';
import { createOrganizerIn, messagesIn, storeSignupLanguage } from '../helpers/organizer-language';
import { createPublishedSignup } from '../helpers/signups';

const SLUG = 'close-or-reopen-a-signup';
const CAPTURE = process.env.HELP_SCREENSHOTS === '1';

/** The signup's title in each language, so its pages read in that language throughout. */
const TITLE: Record<CatalogLocale, string> = {
  en: 'Snack duty — Spring season',
  sv: 'Fikaansvar – vårsäsongen',
  de: 'Snackdienst – Frühjahr',
  fr: 'Goûters des matchs – printemps',
};

/** Escapes `text` for a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Signs in as an organizer whose account stores `locale` (English: the seeded one). */
async function signInIn(context: BrowserContext, locale: CatalogLocale, tag: string) {
  if (locale === 'en') {
    await loginAsSeededOrganizer(context);
    return;
  }
  const organizer = await createOrganizerIn(locale, tag);
  await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
}

/**
 * The signup the pictures show, published, in `locale`: two slots of two
 * spots each. A new signup starts with an empty slot, which goes, so people's
 * page shows only these two.
 */
async function snackDuty(request: APIRequestContext, locale: CatalogLocale) {
  const [first, second] = PICTURED_SLOTS[locale];
  const signup = await createPublishedSignup(request, {
    title: TITLE[locale],
    slot: { values: { what: first, date: '2030-04-06' }, capacity: 2 },
  });
  if (locale !== 'en') await storeSignupLanguage(signup.id, locale);
  const listed = await request.get(`/api/signups/${signup.id}/slots`);
  expect(listed.ok()).toBe(true);
  const slots = (await listed.json()).data as { id: string; values: { what?: string } }[];
  for (const empty of slots.filter((slot) => !slot.values.what)) {
    expect((await request.delete(`/api/slots/${empty.id}`)).ok()).toBe(true);
  }
  const added = await request.post(`/api/signups/${signup.id}/slots`, {
    data: { values: { what: second, date: '2030-04-13' }, capacity: 2 },
  });
  expect(added.ok()).toBe(true);
  const fruit = slots.find((slot) => slot.values.what === first);
  if (!fruit) throw new Error(`the signup should have its ${first} slot`);
  return { ...signup, fruitId: fruit.id };
}

/** "On the Your signups page, choose your signup." */
async function chooseFromYourSignups(page: Page, id: string, yourSignups: string): Promise<void> {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: yourSignups })).toBeVisible();
  // Every run makes a signup with this title, so this one is found by where it goes.
  await page.locator(`a[href="/app/signups/${id}/build"]`).click();
  await page.waitForURL(new RegExp(`/app/signups/${id}/build$`));
}

for (const locale of CATALOG_LOCALES) {
  test.describe(`help: close or reopen a signup, in ${englishName(locale)}`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({ deviceScaleFactor: 2 });

    const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);
    const close = messagesIn(locale, 'organizer.signup.close');
    const tabs = messagesIn(locale, 'organizer.signup.tabs');
    const signupView = messagesIn(locale, 'participant.signupView');
    const editPage = messagesIn(locale, 'participant.editPage');
    const dialog = messagesIn(locale, 'participant.dialog');
    const title = TITLE[locale];
    const [first, second] = PICTURED_SLOTS[locale];
    // A slot's Sign up button, named "Sign up for <slot>" in each language's order.
    const [before, after] = dialog('signUpFor', { slot: '\u0000' }).split('\u0000');
    const signUpFor = new RegExp(`^${literal(before ?? '')}.+${literal(after ?? '')}$`);

    test('the steps work as written', async ({ page, context, browser, isMobile }) => {
      test.skip(isMobile, 'the phone path is its own test below');
      await signInIn(context, locale, 'help-close');
      const signup = await snackDuty(page.request, locale);
      const stored = async () =>
        (await (await page.request.get(`/api/signups/${signup.id}`)).json()).data as {
          status: string;
          closesAt: string | null;
        };

      // Sam signs up from a browser of their own, so the question says they keep their spot.
      const participant = await browser.newContext();
      try {
        const sam = await participant.newPage();
        const committed = await sam.request.post(`/api/slots/${signup.fruitId}/commitments`, {
          // An address of its own, from the range kept for documentation (RFC
          // 5737), so this sign-up doesn't count against the per-IP limit the
          // other specs' sign-ups share.
          headers: { 'x-forwarded-for': '203.0.113.80' },
          data: { name: 'Sam Example', email: `sam+${Date.now()}@example.test`, quantity: 1 },
        });
        expect(committed.ok()).toBe(true);
        const editUrl = (await committed.json()).data.editUrl as string;

        // Close your signup
        await chooseFromYourSignups(page, signup.id, ui.yourSignups);
        const pill = (status: string) =>
          page.getByText(status, { exact: true }).locator('visible=true');
        const link = page
          .locator('span.font-mono')
          .filter({ hasText: `/s/${signup.slug}` })
          .locator('visible=true');
        await expect(link).toHaveText(new RegExp(`/s/${signup.slug}$`));
        const linkBefore = await link.textContent();
        await expect(pill(ui.open)).toBeVisible();

        // "the three dots next to Share"
        const more = page.getByRole('button', { name: ui.moreActions });
        const share = page.getByRole('button', { name: ui.share, exact: true });
        await expect(more).toBeVisible();
        await expect(share).toBeVisible();
        const [moreBox, shareBox] = await Promise.all([more.boundingBox(), share.boundingBox()]);
        if (!moreBox || !shareBox) throw new Error('Share and the three dots should be on screen');
        const gap = moreBox.x - (shareBox.x + shareBox.width);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThan(16);

        await more.click();
        const panel = page.getByRole('dialog', { name: ui.moreActions });
        await panel.getByRole('button', { name: ui.closeSignup }).click();
        // How many spots are taken or still open, that nobody can sign up
        // until it's reopened, and that Sam keeps their spot. Sam has one of
        // the first slot's two spots.
        const message = panel.getByRole('group');
        await expect(message).toContainText(
          close('question', {
            standing: close('standing.openOf', { open: 3, total: 4 }),
            kept: 'yes',
          }),
        );
        // Not yet leaves it open.
        await panel.getByRole('button', { name: ui.notYet }).click();
        await expect(panel).toBeHidden();
        await expect(pill(ui.open)).toBeVisible();
        expect((await stored()).status).toBe('open');

        await more.click();
        await panel.getByRole('button', { name: ui.closeSignup }).click();
        const closeNow = message.getByRole('button', { name: ui.closeSignup });
        await expect(closeNow).toBeVisible();
        if (CAPTURE) {
          // No focus ring on Not yet in the picture.
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          // Flush with the panel's left and bottom edges: the page under it
          // shows there otherwise.
          await helpShot(
            page,
            SLUG,
            [more, panel],
            'close-question',
            { top: 16, right: 16, bottom: 0, left: 0 },
            locale,
          );
        }
        await closeNow.click();

        // While it's closed: "Right after you close it, a grey box under its
        // title says Signup closed."
        const banner = page.getByText(ui.signupClosed, { exact: true });
        await expect(pill(ui.closed)).toBeVisible();
        await expect(banner).toBeVisible();
        await expect(more).toHaveCount(0);
        expect((await stored()).status).toBe('closed');
        // "marked closed at the top of the page", on every tab
        for (const tab of ['responses', 'settings', 'build'] as const) {
          await page.getByRole('tab', { name: new RegExp(`^${literal(tabs(tab))}`) }).click();
          await page.waitForURL(new RegExp(`/${tab}$`));
          await expect(pill(ui.closed)).toBeVisible();
        }
        // "the link stays the same"
        await expect(link).toHaveText(linkBefore ?? '');

        // People who open the link see Closed at the top and on each slot that
        // isn't full (neither is), and can't sign up. A browser of its own,
        // which has signed up for nothing, at phone size: most people read this
        // article on a phone, where a computer-wide picture shrinks too small
        // to read.
        const visitor = await browser.newPage({
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
        });
        try {
          await visitor.goto(`/s/${signup.slug}`);
          await expect(visitor.getByRole('heading', { name: title })).toBeVisible();
          const closedBox = visitor
            .getByRole('status')
            .filter({ hasText: signupView('closedBanner.body') });
          await expect(closedBox.getByText(ui.closedForPeople, { exact: true })).toBeVisible();
          const rows = visitor
            .locator('li')
            .filter({ hasText: new RegExp(`${literal(first)}|${literal(second)}`) });
          await expect(rows).toHaveCount(2);
          for (const row of await rows.all()) {
            await expect(row.getByText(ui.closedOnSlot, { exact: true })).toBeVisible();
          }
          await expect(visitor.getByRole('button', { name: signUpFor })).toHaveCount(0);
          await helpShot(visitor, SLUG, [closedBox, rows.last()], 'what-people-see', 16, locale);
        } finally {
          await visitor.close();
        }

        // Sam keeps their spot, and their link still changes or cancels it,
        // but takes no more spots.
        await sam.goto(editUrl);
        await expect(sam.getByRole('heading', { name: editPage('title') })).toBeVisible();
        await expect(sam.getByText(editPage('closedBanner.body'))).toBeVisible();

        // Reopen your signup. An AI assistant gave it a closing time, which has
        // passed: reopening removes it.
        const passed = await page.request.patch(`/api/signups/${signup.id}`, {
          data: { closesAt: '2020-01-01T00:00:00.000Z' },
        });
        expect(passed.ok(), await passed.text()).toBe(true);
        await chooseFromYourSignups(page, signup.id, ui.yourSignups);
        const reopen = page.getByRole('button', { name: ui.reopenSignup });
        const preview = page.getByRole('link', { name: ui.preview }).locator('visible=true');
        // Coming back to it later, the box has gone, and the top of the page
        // says it's closed.
        await expect(pill(ui.closed)).toBeVisible();
        await expect(banner).toHaveCount(0);
        await expect(reopen).toBeVisible();
        // "At the top of the page, choose Reopen signup, next to Preview."
        const [previewBox, reopenBox] = await Promise.all([
          preview.boundingBox(),
          reopen.boundingBox(),
        ]);
        if (!previewBox || !reopenBox)
          throw new Error('Preview and Reopen signup should be on screen');
        const reopenGap = reopenBox.x - (previewBox.x + previewBox.width);
        expect(reopenGap).toBeGreaterThanOrEqual(0);
        expect(reopenGap).toBeLessThan(16);
        expect(reopenBox.y).toBeLessThan(150);
        // Less of the page at the sides than above and below: a finished
        // signup has Run it again just before Preview, which isn't this step's.
        await helpShot(
          page,
          SLUG,
          [preview, reopen],
          'reopen-button',
          { top: 16, right: 6, bottom: 16, left: 6 },
          locale,
        );
        await reopen.click();

        await expect(banner).toHaveCount(0);
        await expect(pill(ui.open)).toBeVisible();
        await expect(more).toBeVisible();
        await expect(link).toHaveText(linkBefore ?? '');
        const afterReopen = await stored();
        expect(afterReopen.status).toBe('open');
        expect(afterReopen.closesAt).toBeNull();

        // People can sign up again, at the same link.
        const again = await browser.newPage();
        try {
          await again.goto(`/s/${signup.slug}`);
          await expect(again.getByText(ui.closedOnSlot, { exact: true })).toHaveCount(0);
          await expect(again.getByRole('button', { name: signUpFor })).toHaveCount(2);
        } finally {
          await again.close();
        }
      } finally {
        await participant.close();
      }
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 } });

      test('the three dots are next to the title, and Reopen signup is behind them', async ({
        page,
        context,
      }) => {
        await signInIn(context, locale, `help-close-phone-${test.info().project.name}`);
        const signup = await snackDuty(page.request, locale);

        // Close your signup
        await chooseFromYourSignups(page, signup.id, ui.yourSignups);
        const heading = page.getByRole('heading', { level: 1, name: title });
        const more = page.getByRole('button', { name: ui.moreActions });
        await expect(heading).toBeVisible();
        await expect(more).toBeVisible();
        const [titleBox, moreBox] = await Promise.all([heading.boundingBox(), more.boundingBox()]);
        if (!titleBox || !moreBox)
          throw new Error('the title and the three dots should be on screen');
        // Beside the title, at the top, rather than next to Share at the bottom.
        expect(moreBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
        expect(moreBox.y).toBeLessThan(titleBox.y + titleBox.height);
        const share = page.getByRole('button', { name: ui.share, exact: true });
        await expect(share).toBeVisible();
        const shareBox = await share.boundingBox();
        expect(shareBox?.y ?? 0).toBeGreaterThan((page.viewportSize()?.height ?? 0) / 2);

        await more.click();
        // On a phone the three dots open a sheet, named after the signup.
        const sheet = page.getByRole('dialog', { name: title });
        await sheet.getByRole('button', { name: ui.closeSignup }).click();
        await expect(
          sheet.getByRole('group', {
            name: close('question', { standing: close('standing.nobody'), kept: 'no' }),
          }),
        ).toBeVisible();
        await expect(sheet.getByRole('button', { name: ui.notYet })).toBeVisible();
        await sheet.getByRole('button', { name: ui.closeSignup }).click();

        // While it's closed
        await expect(sheet).toBeHidden();
        await expect(
          page.getByText(ui.closed, { exact: true }).locator('visible=true'),
        ).toBeVisible();
        const banner = page.getByText(ui.signupClosed, { exact: true });
        await expect(banner).toBeVisible();

        // Reopen your signup: "On a phone, choose the three dots next to your
        // signup's title first." They stay once it's closed.
        await expect(more).toBeVisible();
        await more.click();
        await expect(sheet.getByRole('link', { name: ui.preview })).toBeVisible();
        await expect(sheet.getByRole('button', { name: ui.closeSignup })).toHaveCount(0);
        await sheet.getByRole('button', { name: ui.reopenSignup }).click();
        await expect(sheet).toBeHidden();
        await expect(banner).toHaveCount(0);
        await expect(
          page.getByText(ui.open, { exact: true }).locator('visible=true'),
        ).toBeVisible();
        await expect(more).toBeVisible();
      });
    });
  });
}
