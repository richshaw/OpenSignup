/**
 * Walkthrough for the help article "Download a list of who signed up"
 * (src/help/articles/download-who-signed-up.tsx). It follows the article's
 * steps by the same on-screen names, and reads the file it downloads, so a
 * renamed control or column fails here and points at the article. The article
 * is translated, so it runs once in each language with a catalog, as an
 * organizer whose account stores that language (English: none), finding each
 * control by its name in that language (`uiNamesIn`). With
 * HELP_SCREENSHOTS=1 it also refreshes the article's picture, each
 * language's in its own folder.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { FROM_CATALOG, PICTURED, UI } from '@/help/articles/download-who-signed-up.ui';
import { uiNamesIn } from '@/help/ui-names';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { englishName } from '@/i18n/testing/locales';
import { csvSeparator } from '@/lib/responses-csv';
import { loginAsSeededOrganizer } from '../helpers/auth';
import { helpShot } from '../helpers/help-shots';
import { createOrganizerIn, messagesIn, startSignupIn } from '../helpers/organizer-language';
import { createDraft } from '../helpers/signups';

const SLUG = 'download-who-signed-up';

/**
 * Each language's sign-ups come from an IP address (RFC 5737) and a mail
 * domain (RFC 2606) of their own, both kept for documentation, so they don't
 * use up the limits per IP and per email address the other sign-ups share.
 */
const SIGN_UP_FROM: Record<CatalogLocale, { ip: string; domain: string }> = {
  en: { ip: '203.0.113.90', domain: 'example.com' },
  sv: { ip: '203.0.113.91', domain: 'example.org' },
  de: { ip: '203.0.113.92', domain: 'example.net' },
};

for (const locale of CATALOG_LOCALES) {
  const ui = uiNamesIn(locale, UI, FROM_CATALOG, messagesIn);
  const { title, slots } = PICTURED[locale];
  const [FIRST, SECOND] = slots;
  const { ip, domain } = SIGN_UP_FROM[locale];

  test.describe(`help: download a list of who signed up, in ${englishName(locale)}`, () => {
    // Screenshots at 2x so text stays sharp; the article sizes them in CSS pixels.
    test.use({ deviceScaleFactor: 2 });

    test('the steps work as written', async ({ page, context, isMobile }) => {
      test.skip(isMobile, 'the steps are the same on a phone; responses.spec.ts checks it fits');
      const organizer = await createOrganizerIn(
        locale === 'en' ? null : locale,
        `download-${test.info().project.name}`,
      );
      await loginAsSeededOrganizer(context, { sessionToken: organizer.sessionToken });
      const { id, slotId } = await createDraft(page.request, {
        title,
        values: { what: FIRST, date: '2030-04-06' },
      });
      await startSignupIn(id, locale);
      const spots = await page.request.patch(`/api/slots/${slotId}`, { data: { capacity: 4 } });
      expect(spots.ok(), await spots.text()).toBe(true);
      // A slot nobody takes, which the file leaves out.
      const empty = await page.request.post(`/api/signups/${id}/slots`, {
        data: { values: { what: SECOND, date: '2030-04-13' }, capacity: 2 },
      });
      expect(empty.ok(), await empty.text()).toBe(true);
      expect((await page.request.post(`/api/signups/${id}/publish`)).ok()).toBe(true);

      // "It's there once someone has signed up."
      await page.goto(`/app/signups/${id}/responses`);
      await expect(page.getByRole('tab', { name: new RegExp(`^${ui.responses}`) })).toBeVisible();
      const download = page.getByRole('link', { name: ui.downloadCsv, exact: true });
      await expect(download).toHaveCount(0);

      const signUp = async (name: string, quantity: number) => {
        const made = await page.request.post(`/api/slots/${slotId}/commitments`, {
          headers: { 'x-forwarded-for': ip },
          data: { name, email: `${name.split(' ')[0]!.toLowerCase()}@${domain}`, quantity },
        });
        expect(made.ok(), await made.text()).toBe(true);
        return (await made.json()).data as { commitment: { id: string } };
      };
      await signUp('Sam Example', 2);
      await signUp('Pat Example', 1);

      // Download the file
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: ui.yourSignups })).toBeVisible();
      await page.getByRole('link').filter({ hasText: title }).click();
      await page.waitForURL(new RegExp(`/app/signups/${id}`));
      await page.getByRole('tab', { name: new RegExp(`^${ui.responses}`) }).click();
      await page.waitForURL(/\/responses$/);
      await expect(page.getByRole('row').filter({ hasText: 'Sam Example' })).toBeVisible();
      await helpShot(page, SLUG, [download, page.getByRole('table')], 'responses', 16, locale);

      // Pat is taken off, and stays in the file, marked so.
      const pat = page.getByRole('row').filter({ hasText: 'Pat Example' });
      await pat.getByRole('button').click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: messagesIn(locale, 'organizer.responses.remove')('confirm') })
        .click();
      await expect(pat.getByRole('cell', { name: ui.removed, exact: true })).toBeVisible();

      const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
      expect(file.suggestedFilename()).toMatch(/\.csv$/);
      const text = await readFile(await file.path(), 'utf8');
      const separator = csvSeparator(locale);
      const [headings, ...rows] = text
        .replace(/^\ufeff/, '')
        .split('\n')
        .map((line) => line.split(separator));

      // What's in the file: your fields, then the columns in the article's order.
      // A site's own, if it has any, come after them.
      expect(headings?.slice(0, 8)).toEqual([
        ui.what,
        ui.date,
        ui.name,
        ui.email,
        ui.status,
        ui.spots,
        ui.notes,
        ui.signedUp,
      ]);
      expect(rows.map((row) => row.slice(0, 7))).toEqual([
        [FIRST, '2030-04-06', 'Sam Example', `sam@${domain}`, ui.confirmed, '2', ''],
        [FIRST, '2030-04-06', 'Pat Example', `pat@${domain}`, ui.removed, '1', ''],
      ]);
      // "it's in world standard time (UTC)"
      expect(rows[0]?.[7]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    });
  });
}
