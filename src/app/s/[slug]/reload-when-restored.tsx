'use client';

import { useEffect } from 'react';

/**
 * Loads the page again when the browser's Back button restores it as it was
 * left (the back-forward cache). For a page that links to a site's own page
 * for a held sign-up (`src/site/held-next.ts`, a bar's own link in
 * `src/site/signup-page.tsx`, or a link in `src/site/edit-page.tsx`): coming
 * back from there, the sign-up sheet would still be busy, and a sign-up made
 * or confirmed since would be missing from the page, or still read as held.
 */
export function ReloadWhenRestored() {
  useEffect(() => {
    const reload = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', reload);
    return () => window.removeEventListener('pageshow', reload);
  }, []);
  return null;
}
