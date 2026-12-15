/**
 * A site's own messages: the words of what a site adds to OpenSignup in its
 * own code, such as an email its worker sends (src/jobs/extensions/). They
 * live in src/messages/extensions/<language>.json, which OpenSignup ships
 * empty, so a site that runs its own copy fills them in and its updates never
 * meet a change of ours. See the README in that folder.
 *
 * Each sits in a section named `extensions` inside one of the catalog's
 * namespaces, written out in the file as in any catalog:
 * `organizer.extensions.digest.subject` is under `organizer`, so the
 * organizer audience reads it, in the organizer's language, like the rest of
 * `organizer`. OpenSignup's own catalogs never name a section `extensions`
 * (the catalog check fails one that does), so the two never collide.
 *
 * The translator lays them together with `withExtensions`, and the catalog
 * check and the translate skill's scripts read them the same way.
 */

/** The section, in any namespace, that holds a site's own messages. */
export const EXTENSIONS_SECTION = 'extensions';

/** Whether the full key (`organizer.extensions.digest.subject`) is a site's own message. */
export function isExtensionKey(key: string): boolean {
  return key.split('.')[1] === EXTENSIONS_SECTION;
}

type Tree = { readonly [key: string]: unknown };

/** A section: an object, not a message (a string, or a compiled message, which is an array). */
function isSection(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `core` with a site's own messages, `extensions`, laid into it section by
 * section. Where both have a message at the same key, `core`'s stays: a
 * site's catalog can add messages, never change one of OpenSignup's. The
 * catalog check fails any such key, and any extension message outside an
 * `extensions` section, so here it only has to never throw.
 */
export function withExtensions<T extends object>(core: T, extensions: object): T {
  return mergeUnder(core as Tree, extensions as Tree) as T;
}

function mergeUnder(core: Tree, extensions: Tree): Tree {
  const result: Record<string, unknown> = { ...core };
  for (const [key, value] of Object.entries(extensions)) {
    const there = result[key];
    if (there === undefined) result[key] = value;
    else if (isSection(there) && isSection(value)) result[key] = mergeUnder(there, value);
  }
  return result;
}
