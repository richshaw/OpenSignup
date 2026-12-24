import { vi } from 'vitest';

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
vi.mock('@/site/copied-signup', () => ({ copiedSignup: null }));
vi.mock('@/site/settings-cards', () => ({ settingsCards: null }));
vi.mock('@/site/held-next', () => ({ heldNext: null }));
vi.mock('@/site/responses', () => ({ responses: null }));
vi.mock('@/site/edit-page', () => ({ editPage: null }));
vi.mock('@/site/build-tab', () => ({ buildTab: null }));
vi.mock('@/site/build-lines', () => ({ buildLines: null }));
vi.mock('@/site/signup-page', () => ({ signupPage: null }));
vi.mock('@/site/sheet-extras', () => ({ sheetExtras: null }));
