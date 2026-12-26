/**
 * A signup's public page, as a path: what Your signups shows under its title,
 * and where the participant pages link back to.
 *
 * No imports: client components (the sign-up dialog, the edit form) use these,
 * and `links.ts` would bring the server env into their bundles.
 */
export function publicSignupPath(slug: string): string {
  return `/s/${slug}`;
}

/**
 * A signup's sheet to print and put up (`src/app/s/[slug]/print`), with its
 * slots, the spots left and a QR code: the share panel's Print sheet.
 */
export function printSheetPath(slug: string): string {
  return `${publicSignupPath(slug)}/print`;
}

/**
 * A sign-up's own API path, which reads, changes and cancels it with its edit
 * token. Relative, like the rest of the API's links.
 */
export function commitmentApiPath(commitmentId: string, token: string): string {
  return `/api/commitments/${encodeURIComponent(commitmentId)}?token=${encodeURIComponent(token)}`;
}

/**
 * The query parameter that has a signup's page open one slot's sign-up form
 * as it loads, naming the slot by id. The page takes it away again once the
 * form is open, so a reload or Back doesn't open it a second time.
 */
export const SIGN_UP_SLOT_PARAM = 'slot';

/**
 * Beside `SIGN_UP_SLOT_PARAM`, `another=1` has that form ask for another
 * sign-up on a slot the visitor already has one on. No screen here links to
 * it: a site whose own rule allows one (`src/site/another-sign-up.ts`) adds
 * its own link, and anywhere else the sign-up is refused as usual.
 */
export const ANOTHER_SIGN_UP_PARAM = 'another';

/**
 * A signup's page, opening the sign-up form for one of its slots: where an
 * embedded signup's Sign up buttons go, so someone who chose a slot on
 * another website doesn't have to find it again here.
 */
export function signUpForSlotPath(slug: string, slotId: string): string {
  return `${publicSignupPath(slug)}?${SIGN_UP_SLOT_PARAM}=${encodeURIComponent(slotId)}`;
}
