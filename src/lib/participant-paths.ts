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
 * A sign-up's own API path, which reads, changes and cancels it with its edit
 * token. Relative, like the rest of the API's links.
 */
export function commitmentApiPath(commitmentId: string, token: string): string {
  return `/api/commitments/${encodeURIComponent(commitmentId)}?token=${encodeURIComponent(token)}`;
}
