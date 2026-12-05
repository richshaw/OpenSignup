/**
 * What the tab keeps for a draft Magic Compose made, until the tab is closed:
 * its warnings, for the banner, and the description it was drafted from, for
 * a second try from the banner's link. Each under its prefix plus the
 * signup's id; exported so the e2e specs can seed them.
 *
 * The banner and Magic Compose's screens are on different pages, so what
 * only one of them uses is kept out of this module, which both load: the
 * banner's read is in `AiDraftBanner.tsx`, and Magic Compose's writes and
 * reads are in `ai-draft-keep.ts`.
 */
export const AI_DRAFT_WARNINGS_KEY_PREFIX = 'opensignup:ai-draft-warnings:';
export const AI_DRAFT_DESCRIPTION_KEY_PREFIX = 'opensignup:ai-draft-description:';

/**
 * Run `fn` against sessionStorage, or return `fallback` when there is none
 * (server render) or it throws (disabled, quota, private mode). Losing what
 * the tab kept is fine; breaking the page over it is not.
 */
export function withStorage<T>(fallback: T, fn: (s: Storage) => T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    return fn(window.sessionStorage);
  } catch {
    return fallback;
  }
}

/** Forgets everything the tab kept for a draft: its warnings and its description. */
export function clearAiDraft(signupId: string): void {
  withStorage(undefined, (s) => {
    s.removeItem(AI_DRAFT_WARNINGS_KEY_PREFIX + signupId);
    s.removeItem(AI_DRAFT_DESCRIPTION_KEY_PREFIX + signupId);
  });
}
