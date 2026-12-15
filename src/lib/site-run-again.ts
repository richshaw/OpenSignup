/**
 * Ways into Run it again that a site adds of its own: a link to the card from
 * an email its worker sends (src/jobs/extensions/), say. Each is a `via` the
 * link carries (`runAgainPath`), which a copy made from there records on its
 * `signup.created`, beside OpenSignup's own (`RUN_AGAIN_ENTRY_POINTS` in
 * ./run-again.ts). Each starts `site.`, so it never meets one of OpenSignup's.
 * Empty here: a site that adds one lists it in its own copy of this file.
 *
 * Keep this file to the list, so such a copy merges cleanly with later
 * updates.
 */
export const SITE_RUN_AGAIN_ENTRY_POINTS = [] as const satisfies readonly `site.${string}`[];
