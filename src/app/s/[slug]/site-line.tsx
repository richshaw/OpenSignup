import type { ReactNode } from 'react';

/**
 * The page's small grey type, in which a long word breaks rather than widening
 * the page. A link in the line is lifted above the link that covers an embed's
 * whole row (Sign up's `after:`), which would take its clicks.
 */
export const SITE_LINE = 'break-words text-sm text-ink-muted [&_a]:relative [&_a]:z-10';

/** A line of a site's own on a signup's page (`src/site/signup-page.tsx`). */
export function SiteLine({ children }: { children: ReactNode }) {
  return children === null || children === undefined ? null : (
    <div className={SITE_LINE}>{children}</div>
  );
}
