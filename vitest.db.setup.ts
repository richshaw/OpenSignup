import { vi } from 'vitest';
import { startFresh } from '@/lib/testing/fresh-worker';

// Files share a worker (`isolate: false` in vitest.db.config.ts), so before
// each one loads, put back what the file before it left changed. The app keeps
// its connections and the like on globalThis, which `startFresh` leaves alone:
// each file opens its own, as in a worker of its own.
startFresh();
await globalThis.__signup_pg__?.end({ timeout: 5 });
for (const name of Object.keys(globalThis)) {
  if (name.startsWith('__signup_')) Reflect.deleteProperty(globalThis, name);
}

// The database tests test OpenSignup, so they run with none of a site's own
// answers (src/site/), whatever the copy they run in has filled in: a rule
// about who may sign up would turn away most of the people they sign up. A
// test that wants an answer mocks the file itself, which wins over this, and
// one that wants the site's real one calls vi.unmock with its path. Give each
// file added to src/site/ a line here.
vi.mock('@/site/new-sign-up', () => ({ newSignUp: null }));
vi.mock('@/site/another-sign-up', () => ({ anotherSignUp: null }));
vi.mock('@/site/sign-up-changes', () => ({ signUpChanges: null }));
vi.mock('@/site/publish-rule', () => ({ publishRule: null }));
vi.mock('@/site/publish-answers', () => ({ publishAnswers: null }));
vi.mock('@/site/copied-signup', () => ({ copiedSignup: null }));
vi.mock('@/site/settings-cards', () => ({ settingsCards: null }));
vi.mock('@/site/signup-notice', () => ({ signupNotice: null }));
vi.mock('@/site/assistant-notice', () => ({ assistantNotice: null }));
vi.mock('@/site/account-sections', () => ({ accountSections: null }));
vi.mock('@/site/held-next', () => ({ heldNext: null }));
vi.mock('@/site/responses', () => ({ responses: null }));
vi.mock('@/site/edit-page', () => ({ editPage: null }));
vi.mock('@/site/build-tab', () => ({ buildTab: null }));
vi.mock('@/site/build-lines', () => ({ buildLines: null }));
vi.mock('@/site/signup-page', () => ({ signupPage: null }));
vi.mock('@/site/sheet-extras', () => ({ sheetExtras: null }));
