import { expect, test } from '@playwright/test';
import { BASE_URL } from './helpers/fixtures';

/**
 * React resets an uncontrolled field once a form action runs, so a refused
 * address used to vanish and had to be typed again to fix one character.
 * The rate-limit and send-failure cases are in login-form.test.tsx, which
 * doesn't spend the real per-IP allowance.
 */
test('a refused email address stays in the box so it can be corrected', async ({ page }) => {
  // Typing before the form hydrates would race React, not test it.
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const email = page.getByLabel('Email');
  await email.fill('pat@example');
  await page.getByRole('button', { name: 'Send magic link' }).click();
  const error = page.getByText("doesn't look like a valid email address");
  await expect(error).toBeVisible();
  await expect(email).toHaveValue('pat@example');

  await email.fill('pat@example.com');
  await expect(error).toBeHidden();
});

/**
 * Each address is new, as in login-code.spec.ts, so runs don't add up to the
 * per-address hourly limit, and its local part names no one's real mailbox.
 */
function mistyped(domain: string) {
  return `e2e-typo-${Date.now()}@${domain}`;
}

test('a mistyped domain is asked about, and the suggestion sends the link there', async ({
  page,
}) => {
  const typed = mistyped('gmial.com');
  const meant = typed.replace('gmial.com', 'gmail.com');
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(typed);
  await page.getByRole('button', { name: 'Send magic link' }).click();
  await expect(page.getByText('Did you mean')).toHaveText(
    `Did you mean ${meant}?No, send it to ${typed}`,
  );
  await page.getByRole('button', { name: meant }).click();
  await expect(page.getByRole('button', { name: 'Sent — check your email' })).toBeVisible();
  await expect(page.getByText(/^Link sent to /).locator('strong')).toHaveText(meant);
});

test('"No, send it to" sends the link to the address as typed', async ({ page }) => {
  // A top-level domain that doesn't exist, so even a real transport sends nothing anywhere.
  const typed = mistyped('gmail.con');
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(typed);
  await page.getByRole('button', { name: 'Send magic link' }).click();
  await page.getByRole('button', { name: `No, send it to ${typed}` }).click();
  await expect(page.getByRole('button', { name: 'Sent — check your email' })).toBeVisible();
  await expect(page.getByText(/^Link sent to /).locator('strong')).toHaveText(typed);
});

// Asking sends nothing, so this spends none of the sign-in allowance.
test('the question keeps the focus in the box and fits a phone’s screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  // Long, with nowhere a line could break but in the address itself.
  const typed = `e2etypo${Date.now()}.club.secretary.of.the.allotments@gmial.com`;
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  const email = page.getByLabel('Email');
  await email.fill(typed);
  await email.press('Enter');
  await expect(page.getByText('Did you mean')).toBeVisible();
  await expect(email).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
