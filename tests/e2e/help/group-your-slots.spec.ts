/**
 * Walkthrough for the help article "Group your slots under headings"
 * (src/help/articles/group-your-slots.tsx). It follows the article's steps by
 * the same on-screen names, on a computer and on a phone, so a renamed or
 * moved control fails here and points at the article. The article is
 * translated, so it runs once in each language with a catalog, as an
 * organizer whose account stores that language (English: none), finding each
 * control by its name in that language (`uiNamesIn`). With
 * HELP_SCREENSHOTS=1 it also refreshes the article's pictures, each
 * language's in its own folder.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { FROM_CATALOG, PICTURED, UI } from '@/help/articles/group-your-slots.ui';
import { uiNamesIn } from '@/help/ui-names';
import { CATALOG_LOCALES } from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { formatSlotDate } from '@/lib/slot-label';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpShot } from '../helpers/help-shots';
import { createOrganizerIn, messagesIn, startSignupIn } from '../helpers/organizer-language';
import { createDraft } from '../helpers/signups';

const SLUG = 'group-your-slots';
/** Two Saturdays. The first slot is on the later one. */
const EARLIER = '2030-05-04';
const LATER = '2030-05-11';

for (const locale of CATALOG_LOCALES) {
  const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);
  const build = messagesIn(locale, 'organizer.build');
  const { title, slots } = PICTURED[locale];
  const [FIRST, SECOND, THIRD] = slots;
  const day = (date: string) => {
    const shown = formatSlotDate(date, locale);
    if (!shown) throw new Error(`no ${locale} heading for ${date}`);
    return shown;
  };
  const valueOf = (field: string) => build('editor.value', { field });

  /** A draft with a slot on the later day, then two on the earlier one. */
  async function draftWithThreeSlots(page: Page, context: BrowserContext, key: string) {
    const organizer = await createOrganizerIn(
      locale === 'en' ? null : locale,
      `group-${key}-${test.info().project.name}`,
    );
    await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
    const draft = await createDraft(page.request, { title, values: { what: FIRST, date: LATER } });
    for (const what of [SECOND, THIRD]) {
      const added = await page.request.post(`/api/signups/${draft.id}/slots`, {
        data: { values: { what, date: EARLIER }, capacity: 2 },
      });
      expect(added.ok(), await added.text()).toBe(true);
    }
    await startSignupIn(draft.id, locale);
    return draft;
  }

  /** Each slot's what and date, in the order people see them. */
  async function stored(page: Page, id: string) {
    const listed = await page.request.get(`/api/signups/${id}/slots`);
    expect(listed.ok()).toBe(true);
    const all = (await listed.json()).data as { values: { what?: string; date?: string } }[];
    return all.map(({ values }) => [values.what, values.date]);
  }

  /**
   * Opens the Fields box and its menu, whose button shows `now`. The `pick` it
   * returns chooses `choice` and closes the box.
   */
  async function groupBy(page: Page, now: string, choice: string) {
    await page.getByRole('button', { name: new RegExp(`^${ui.fields}`) }).click();
    const box = page.getByRole('dialog', { name: ui.fields });
    await expect(box.getByText(ui.groupBy, { exact: true })).toBeVisible();
    await box.getByRole('button', { name: now, exact: true }).first().click();
    const menu = box.getByRole('listbox', { name: ui.groupBy });
    await expect(menu).toBeVisible();
    return {
      box,
      menu,
      pick: async () => {
        const saved = page.waitForResponse(
          (res) => res.request().method() === 'PATCH' && res.url().includes('/api/signups/'),
        );
        await menu.getByRole('option', { name: choice, exact: true }).click();
        expect((await saved).ok()).toBe(true);
        await box.getByRole('button', { name: ui.closeFields, exact: true }).click();
        await expect(box).toHaveCount(0);
      },
    };
  }

  /** The headings on the Build tab, top to bottom: each is a control that names itself. */
  const headingOnBuild = (page: Page, text: string) =>
    page.getByLabel(build('group.header', { heading: text }), { exact: true });

  test.describe(`help: group your slots under headings, in ${englishName(locale)}`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({ deviceScaleFactor: 2 });

    test('the steps work as written', async ({ page, context, isMobile }) => {
      test.skip(isMobile, 'the phone path is its own test below');
      const { id } = await draftWithThreeSlots(page, context, 'steps');

      // Choose what to group by
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: ui.yourSignups })).toBeVisible();
      await page.getByRole('link').filter({ hasText: title }).click();
      await page.waitForURL(/\/build$/);
      await expect(page.getByRole('tab', { name: new RegExp(`^${ui.build}`) })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByRole('button', { name: ui.addSlot, exact: true })).toHaveCount(1);
      const { box, menu, pick } = await groupBy(page, ui.noGroup, ui.date);
      await expect(menu.getByRole('option')).toHaveText([ui.noGroup, ui.what, ui.date]);
      await helpShot(page, SLUG, [box], 'menu', 0, locale);
      await pick();

      // Each day is a heading, earliest first, with Add a slot under each.
      const early = headingOnBuild(page, day(EARLIER));
      const late = headingOnBuild(page, day(LATER));
      await expect(early).toBeVisible();
      await expect(late).toBeVisible();
      expect((await early.boundingBox())!.y).toBeLessThan((await late.boundingBox())!.y);
      const addSlot = page.getByRole('button', { name: ui.addSlot, exact: true });
      await expect(addSlot).toHaveCount(2);
      const addDate = page.getByRole('button', { name: ui.addDate, exact: true });
      await helpShot(page, SLUG, [early, addSlot.last(), addDate], 'headings', 16, locale);

      // "People see the days from first to last, as you do", though the later
      // day's slot is the first one.
      const headingsPeopleSee = async () => {
        const [preview] = await Promise.all([
          page.waitForEvent('popup'),
          page.getByRole('link', { name: ui.preview }).click(),
        ]);
        await expect(preview.getByRole('heading', { name: title })).toBeVisible();
        const shown = await preview.getByRole('heading', { level: 2 }).allTextContents();
        await preview.close();
        return shown;
      };
      expect(await headingsPeopleSee()).toEqual([day(EARLIER), day(LATER)]);

      // Add and change headings: a slot added under one has its day already.
      await addSlot.first().click();
      const editor = page.locator('[data-testid^="slot-editor-"]');
      await expect(editor.getByLabel(valueOf(ui.date))).toHaveValue(EARLIER);
      await editor.getByRole('button', { name: build('editor.delete'), exact: true }).click();
      await expect(editor).toHaveCount(0);

      // Add date starts a heading to pick the day on, for its slot.
      await addDate.click();
      await headingOnBuild(page, ui.setDate).click();
      const dayBox = page.locator('input[type="date"]');
      await dayBox.fill('2030-05-18');
      await dayBox.press('Enter');
      await expect(headingOnBuild(page, day('2030-05-18'))).toBeVisible();
      await expect.poll(async () => (await stored(page, id)).at(-1)?.[1]).toBe('2030-05-18');

      // Changing a heading changes every slot under it.
      await early.click();
      await dayBox.fill('2030-05-25');
      await dayBox.press('Enter');
      await expect(headingOnBuild(page, day('2030-05-25'))).toBeVisible();
      await expect
        .poll(async () => (await stored(page, id)).slice(0, 3))
        .toEqual([
          [FIRST, LATER],
          [SECOND, '2030-05-25'],
          [THIRD, '2030-05-25'],
        ]);

      // Dragging a slot onto one under another heading moves it there.
      const row = (text: string) =>
        page.locator('[data-testid^="wysiwyg-slot-"]').filter({ hasText: text });
      // The one Add date made, under the middle heading of the three.
      const newest = page.locator('[data-testid^="wysiwyg-slot-"]').nth(1);
      await expect(newest).not.toContainText(THIRD);
      await newest.hover();
      // Its date is saved first, then the list's order.
      const reordered = page.waitForResponse((res) => res.url().endsWith('/slots/order'));
      await newest.locator('[draggable="true"]').dragTo(row(THIRD));
      expect((await reordered).ok()).toBe(true);
      await expect(headingOnBuild(page, day('2030-05-18'))).toHaveCount(0);
      await expect
        .poll(async () => (await stored(page, id)).map(([, date]) => date).sort())
        .toEqual([LATER, '2030-05-25', '2030-05-25', '2030-05-25']);

      // To remove the headings: the same menu, and the slots keep their details.
      const before = await stored(page, id);
      await (await groupBy(page, ui.date, ui.noGroup)).pick();
      await expect(addSlot).toHaveCount(1);
      await expect(addDate).toHaveCount(0);
      expect(await stored(page, id)).toEqual(before);

      // "Move your slots into the order you want the headings", then "Group them again"
      await page.getByRole('button').filter({ hasText: FIRST }).first().click();
      await editor.getByRole('button', { name: build('editor.moveDown'), exact: true }).click();
      await expect.poll(async () => (await stored(page, id))[0]?.[0]).toBe(SECOND);
      // by something that isn't a date.
      await (await groupBy(page, ui.noGroup, ui.what)).pick();
      expect((await headingsPeopleSee()).slice(0, 2)).toEqual([SECOND, FIRST]);
    });

    test.describe('on a phone', () => {
      test.use({ viewport: { width: 390, height: 844 } });

      test('the steps are where the article says', async ({ page, context }) => {
        const { id } = await draftWithThreeSlots(page, context, 'phone');
        await page.goto(`/app/signups/${id}/build`);
        await (await groupBy(page, ui.noGroup, ui.date)).pick();
        await expect(headingOnBuild(page, day(EARLIER))).toBeVisible();
        // Preview is behind the three dots.
        await expect(page.getByRole('link', { name: ui.preview })).toBeHidden();
        await page.getByRole('button', { name: ui.moreActions }).click();
        await expect(
          page.getByRole('dialog').getByRole('link', { name: ui.preview }),
        ).toBeVisible();
      });
    });
  });
}
