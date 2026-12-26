import { inspect } from 'node:util';
import { getDb } from '@/db/client';
import type { CatalogLocale } from '@/i18n/config';
import { getSlotAndSignupRows, type OwnCommitment } from '@/services/commitments';
import type { EditPageExtras } from '@/services/site-rules';
import { editPage } from '@/site/edit-page';
import { log } from './log';

/**
 * What a site adds to a sign-up's edit page (`src/site/edit-page.tsx`), or null
 * when it adds nothing, as OpenSignup itself does without reading anything.
 * Call it only for a commitment already checked against `editToken`.
 *
 * It never throws: this is the only page where someone can cancel, so an error
 * of the site's is logged and costs only what the site would have added.
 */
export async function editPageExtrasFor(
  commitment: OwnCommitment,
  editToken: string,
  locale: CatalogLocale,
): Promise<EditPageExtras | null> {
  if (!editPage) return null;
  try {
    const db = getDb();
    const rows = await getSlotAndSignupRows(db, commitment);
    // Deleted since the token was checked.
    if (!rows) return null;
    return await editPage(db, { commitment, editToken, ...rows, locale });
  } catch (err) {
    // The site was given the token, so its error may repeat it: a link that
    // couldn't be opened, say.
    const hasToken = inspect(err, { depth: 10, maxStringLength: Infinity }).includes(editToken);
    log.error(
      { err: hasToken ? 'left out: the edit token is in it' : err, commitmentId: commitment.id },
      "edit page: the site's own additions failed",
    );
    return null;
  }
}
