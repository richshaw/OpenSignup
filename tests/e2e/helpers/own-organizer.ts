import path from 'node:path';
import { test, type BrowserContext } from '@playwright/test';
import { loginAsSeededOrganizer } from './auth';
import { createSoloOrganizer } from './seed';

/**
 * Signs `context` in as an organizer of the running test's own, with nothing
 * in their account and no language stored, so the app is in English as it is
 * for the seeded organizer. For a test that makes its own signups through the
 * app (`POST /api/signups`, the New signup form, Make a copy): each one counts
 * against the organizer's hourly limit on new signups
 * (`signupCreatePerOrganizer` in src/lib/rate-limit.ts), and the seeded
 * organizer's is shared by every spec that signs in as them, in every
 * project, so the suite would run over it. A test that reads the seed's
 * signups stays on the seeded organizer.
 *
 * The organizer is keyed by the test's id, which is different for every test
 * and every project, so tests running side by side never share one, and a
 * retry replaces the earlier attempt's with a new one, whose limit starts at
 * nothing.
 */
export async function signInAsOwnOrganizer(context: BrowserContext): Promise<void> {
  const info = test.info();
  const spec = path.basename(info.file).replace(/\.spec\.ts$/, '');
  const { sessionToken } = await createSoloOrganizer(`${spec}-${info.testId}`);
  await loginAsSeededOrganizer(context, { sessionToken });
}
