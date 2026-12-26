import type { RefObject } from 'react';

/** How long a press still counts once it's let go: a tap's click comes a moment after. */
const LET_GO_MS = 300;

/**
 * Something open, or on its way, in the sheet: a slot's editor; a menu or
 * dialog, whose button says it's expanded; and a slot being dragged.
 */
const UNDER_WAY = '[data-slot-editor], [aria-expanded="true"], [data-dragging]';

/**
 * Tells whether the organizer is in the middle of something on the Build tab,
 * when what's on screen has to stay as it is: a control replaced or moved then
 * loses what's typed in it, its menu, its focus or the click it was about to
 * get. Every way of being in the middle of something is one of these:
 *
 * - **Focus on anything in the sheet**: a slot's cell, a group's heading, the
 *   title or the description being typed, a time list, and any button or
 *   closed slot reached by keyboard. Read from `activeElement`, since `:focus`
 *   stops matching while another window has the focus.
 * - **A slot open**, with focus in it or not.
 * - **A menu open**, a List cell's or heading's, which Safari gives no focus
 *   when it's opened by a click.
 * - **Fields open**, and so everything in that dialog: a column's name being
 *   typed, the rest of its form, the group-by menu, a column being dragged.
 * - **A mouse button or a finger held down** anywhere, until its click has come.
 * - **A slot being dragged**, which ends the press it began with.
 *
 * An edit waiting to save, or a save on its way, is `useBuildState`'s to add.
 * Watches for presses until `signal` is aborted.
 */
export function watchUse(sheet: RefObject<HTMLElement | null>, signal: AbortSignal): () => boolean {
  let pressedUntil = 0;
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(
      type,
      () => {
        pressedUntil = type === 'pointerdown' ? Infinity : Date.now() + LET_GO_MS;
      },
      { capture: true, signal },
    );
  }
  return () => {
    const el = sheet.current;
    return (
      Date.now() < pressedUntil ||
      !el ||
      el.contains(document.activeElement) ||
      !!el.querySelector(UNDER_WAY)
    );
  };
}
