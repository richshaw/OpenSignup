'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A refusal line, in a card far down a page, that brings the card into view
 * and takes the focus as it appears, so the organizer sees why their action
 * failed and a screen reader reads it. For a plain form whose action
 * redirects back to the page with the refusal in the query and the card's
 * `#anchorId` on the end: a full page load (no script yet, or none at all)
 * scrolls to the card by that alone, but after the action's redirect in the
 * browser Next drops the `#…` from the address and scrolls to the top of the
 * page, so this does what it would have done.
 *
 * In an effect, since Next scrolls to the top as it puts the page in place,
 * and React runs effects only once that's done: autoFocus, a ref or a layout
 * effect would come first and be undone. Next renders the page afresh after
 * each redirect, so a second refusal, the same one at the same address,
 * mounts it again and brings it back into view too.
 */
export function RefusalInView({ anchorId, children }: { anchorId: string; children: ReactNode }) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The card's top, where `#anchorId` lands, then the line itself if a tall
    // card leaves it below. jsdom has no scrollIntoView.
    document.getElementById(anchorId)?.scrollIntoView?.();
    line.current?.scrollIntoView?.({ block: 'nearest' });
    line.current?.focus({ preventScroll: true });
  }, [anchorId]);
  // Focusable by script only, so Tab goes on to the form under it; no ring,
  // since the line's own box shows where the focus is.
  return (
    <div ref={line} tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}
