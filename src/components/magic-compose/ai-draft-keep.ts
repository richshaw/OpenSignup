import type { DraftWarning } from '@/lib/magic-compose/draft-warnings';
import {
  AI_DRAFT_DESCRIPTION_KEY_PREFIX,
  AI_DRAFT_WARNINGS_KEY_PREFIX,
  withStorage,
} from './ai-draft-storage';

/**
 * Keeps what a new draft came with, under its id: its warnings for its page's
 * banner, as codes with their arguments (`DraftWarning`), which the banner
 * words in the organizer's language when it shows them (a draft with none
 * keeps none); and the text it was made from, as the organizer last had it
 * (with the answers to any questions written in), for New signup to fill its
 * box with when they come back from the draft's banner (`?redraft=`).
 */
export function keepAiDraft(
  signupId: string,
  warnings: readonly DraftWarning[],
  description: string,
): void {
  withStorage(undefined, (s) => {
    // A new draft's id has nothing kept under it yet, so no warnings means
    // nothing to write, and nothing to remove.
    if (warnings.length)
      s.setItem(AI_DRAFT_WARNINGS_KEY_PREFIX + signupId, JSON.stringify(warnings));
    s.setItem(AI_DRAFT_DESCRIPTION_KEY_PREFIX + signupId, description);
  });
}

/** The text a draft was made from, or null when this tab kept none. */
export function readAiDraftDescription(signupId: string): string | null {
  return withStorage(null, (s) => s.getItem(AI_DRAFT_DESCRIPTION_KEY_PREFIX + signupId));
}
