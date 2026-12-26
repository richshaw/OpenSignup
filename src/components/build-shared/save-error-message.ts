import type { Translator } from '@/i18n/translator';
import { MIN_DATE_YEAR } from '@/lib/reminder-fields';
import { siteRefusal, type SiteWords } from '@/lib/site-refusal';
import { TITLE_MIN_LENGTH } from '@/lib/signup-limits';
import type { SaveError } from './useBuildState';

/**
 * The messages the rail words a refusal with, in the organizer's language:
 * the Build tab's own (`organizer.build`), and the lines the pages rendered on
 * the server use too (`organizer.errors`).
 */
export type RefusalTranslators = {
  build: Translator<'organizer.build'>;
  errors: Translator<'organizer.errors'>;
  /** The site's words for its own refusals (`useSiteWords('organizer')`). */
  site?: SiteWords;
};

/**
 * What the Build tab's rail says when a save is refused: its own words for
 * each refusal the tab can meet that it words itself, chosen by the error's
 * `details.reason` (see `ErrorReason`), else the line for its code
 * (`organizer.errors.code`). Never the server's `message`, which is English
 * for API callers. In English most lines read as the rail read before there
 * were reasons; the field change and 1900 lines are worded for organizers
 * rather than developers (#944), and the 1900 line no longer prints the date
 * field's ref. A Spots number below the spots taken never reaches the rail:
 * the slot's own editor says why, beside its Spots box, and the rail stays
 * quiet (`setCapacity` in useBuildState, #1281).
 *
 * A code the catalog doesn't know gets the line for `internal`. `slot_has_signups` never reaches the
 * tab: its Delete always sends `?force=true` (`DELETE /api/slots/[id]`), so
 * only API callers and the AI connector's `delete_slot` are refused with it,
 * and it gets its code's line like any reason the tab doesn't word.
 *
 * A refusal by a site's own rule (`site.<name>`) reads as the site's words
 * for it, or as the line for `internal` when it has none.
 */
export function saveErrorMessage(
  error: SaveError,
  { build, errors, site }: RefusalTranslators,
): string {
  const details = error.details ?? {};
  const bySite = siteRefusal(site, details);
  if (bySite) return bySite.line ?? errors('code.internal');
  switch (details.reason) {
    case 'title_too_short':
      return errors('titleTooShort', { min: TITLE_MIN_LENGTH });
    case 'date_too_early':
      return build('refusal.dateTooEarly', { year: MIN_DATE_YEAR });
    case 'slot_ids_mismatch':
      return build('refusal.slotsMoved');
    case 'field_ids_mismatch':
      return build('refusal.fieldsMoved');
    case 'invalidates_slot_values':
      return build('refusal.invalidatesSlotValues');
  }
  return errors.has(`code.${error.code}`) ? errors(`code.${error.code}`) : errors('code.internal');
}
