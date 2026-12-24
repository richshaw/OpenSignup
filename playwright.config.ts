import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';
import { UNSHIPPED_LOCALES } from './tests/e2e/helpers/unshipped-locales';

const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

/**
 * Chromium on Linux saves a download only under a name the locale's
 * character set can write: in the C locale, a container's default,
 * "Räksmörgås.ics" becomes "download". People's desktops use UTF-8.
 */
const utf8Downloads = {
  launchOptions: { env: { ...process.env, LC_CTYPE: 'C.UTF-8' } as Record<string, string> },
};

/**
 * An address for each worker, as if each were a visitor of its own. The
 * per-IP rate limits (10 sign-ups a minute, say) then count one worker's
 * requests, not every worker's together, which would refuse some of them at
 * random. A spec that needs a limit to itself sets an address of its own.
 * Playwright numbers workers in TEST_PARALLEL_INDEX, from 0.
 */
const WORKER_IP = `10.0.0.${Number(process.env.TEST_PARALLEL_INDEX ?? 0) + 1}`;

/**
 * `pnpm translation:screenshots` sets TRANSLATION_SCREENSHOTS=1, and these
 * specs then save a screenshot of each participant and organizer screen they
 * check, and of the home and help pages, in every language other than English
 * (`translationShot`), for a translation's review (docs/translating.md).
 * With the flag they also run at a phone's width, in Chromium, so the
 * screenshots show where longer words wrap.
 */
const TRANSLATION_SPECS = /(translated-(signup|organizer|home|help)|organizer-language)\.spec\.ts$/;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // One core short of all of them, for the server the tests share, but never
  // fewer than two: a worker spends much of its time waiting on a page.
  workers: process.env.CI ? Math.max(2, availableParallelism() - 1) : undefined,
  reporter: 'html',
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL,
    extraHTTPHeaders: { 'x-forwarded-for': WORKER_IP },
    // Recording every test, to keep the few that fail, costs CI about a fifth
    // of the run. There a failed test runs again, and that run is recorded.
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // Production server: run `pnpm build` first. Locally an already-running
    // `pnpm dev` on :3000 is reused instead.
    command: 'pnpm start',
    // Every language with a catalog that hasn't shipped: a signup or an
    // account that stores one shows in it (`localeOfSignup` and
    // `localeOfOrganizer` in src/i18n/locale.ts), as each seeded test
    // signup does, and nothing else: it can't make a language anybody's
    // choice. A server you start yourself for these specs needs it too: a
    // spec that finds a seeded signup in English says which value to set.
    //
    // And an AI provider that isn't there, so the server shows Magic
    // Compose (`magicComposeEnabled`) and its specs run: each one answers
    // `/api/signups/magic-compose` in the browser (`page.route`), so no
    // request reaches this address. Nothing listens on port 9, so one that
    // did would fail at once rather than hang.
    env: {
      E2E_UNSHIPPED_LOCALES: UNSHIPPED_LOCALES,
      LLM_BASE_URL: 'http://127.0.0.1:9/v1',
      LLM_MODEL: 'e2e-no-model',
    },
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...utf8Downloads,
      },
    },
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 14'] },
      // The OAuth consent smoke is stateful (one seeded organizer, one grant);
      // two projects running it at once would revoke each other's tokens.
      // The response-header checks send requests, not taps, so a second
      // device adds nothing but calls against the shared per-IP token limit.
      // Printing a page to PDF (`page.pdf`) is Chromium's alone.
      testIgnore: /(oauth-consent|response-headers|print-sheet-pages)\.spec\.ts/,
    },
    ...(process.env.TRANSLATION_SCREENSHOTS === '1'
      ? [
          {
            name: 'chromium-phone',
            testMatch: TRANSLATION_SPECS,
            use: {
              ...devices['Pixel 7'],
              viewport: { width: 390, height: 844 },
              deviceScaleFactor: 2,
              ...utf8Downloads,
            },
          },
        ]
      : []),
  ],
});
