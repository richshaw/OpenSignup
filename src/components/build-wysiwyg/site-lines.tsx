import { createContext, useContext } from 'react';
import type { BuildLineField, BuildLines, NewFieldLineProps } from '@/services/site-rules';
import { buildLines } from '@/site/build-lines';

// A site's own lines on the Build tab, which OpenSignup has none of. Whatever
// uses a part of this file asks `buildLines ? … : …` itself, on the value it
// imports from the site's file: the minifier then sees the null, and leaves
// the lines and this whole file out of the tab's JavaScript. Asked in here
// instead, or through a second constant, some of it stays in.

/** What the page read for a site's own lines (`buildTab`), for both kinds. */
export type SiteLinesData = { data: unknown; canWrite: boolean };

/**
 * Gives a site's lines what the page read for them. Held in props all the way
 * from the page, never in the tab's own state, so that a `router.refresh()`
 * brings every line up to date and touches nothing the organizer has typed.
 */
export const SiteLines = /* @__PURE__ */ createContext<SiteLinesData | undefined>(undefined);

/**
 * A site's line under a slot's cell, in the tab's small grey type. A long word,
 * such as a value it repeats, breaks rather than running into the next cell.
 */
export function SiteCellLine(props: { field: BuildLineField; value: string }) {
  const site = useContext(SiteLines);
  const { CellLine } = (buildLines ?? {}) as BuildLines<never>;
  return site && CellLine ? (
    <div className="break-words text-[11px] text-ink-muted empty:hidden">
      <CellLine {...props} data={site.data as never} canWrite={site.canWrite} />
    </div>
  ) : null;
}

/**
 * A site's line at the end of a saved field's form. Below the form's own
 * buttons, with a rule between, since Save there doesn't save it.
 */
export function SiteFieldLine(props: { field: BuildLineField }) {
  const site = useContext(SiteLines);
  const { FieldLine } = (buildLines ?? {}) as BuildLines<never>;
  return site && FieldLine ? (
    <div className="mt-3 break-words border-t border-surface-sunk pt-3 text-[11px] text-ink-muted empty:hidden">
      <FieldLine {...props} data={site.data as never} canWrite={site.canWrite} />
    </div>
  ) : null;
}

/**
 * Sends the answer to a site's own question about `field`, which has just been
 * added, when the site keeps answers and its data could be read.
 */
export async function saveSiteAnswer(
  site: SiteLinesData | undefined,
  field: BuildLineField,
  answer: string,
): Promise<Response | undefined> {
  const { saveAnswer } = (buildLines ?? {}) as BuildLines<never>;
  return site && saveAnswer?.(field, answer, site.data as never);
}

/** A site's question in a new field's form, above its buttons: Add field sends the answer. */
export function SiteNewFieldLine(props: Omit<NewFieldLineProps, 'data'>) {
  const site = useContext(SiteLines);
  const { NewFieldLine } = (buildLines ?? {}) as BuildLines<never>;
  return site && NewFieldLine ? (
    <div className="mb-2.5 break-words text-[11px] text-ink-muted empty:hidden">
      <NewFieldLine {...props} data={site.data as never} />
    </div>
  ) : null;
}
