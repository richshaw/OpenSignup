import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

/**
 * A save's confirmation, next to whatever saved it: the Build tab's status,
 * the Settings tab's forms and account Settings' language. It has no hooks,
 * so a server page can show it without adding script. Its text is the
 * caller's, in the organizer's language: "Saved" (`organizer.saveNotice`),
 * or a longer line in the same style, such as account Settings' "Saved. 3 of
 * your signups are open, and they're all in Svenska now." Pass
 * `role="status"` where it appears after a save on its own. Pass `oneLine`
 * where it shares a row it mustn't push onto a second line: its text then
 * cuts short with an ellipsis rather than taking more room.
 */
export function SavedNotice({
  role,
  oneLine,
  children,
}: {
  role?: 'status';
  oneLine?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      role={role}
      className={`inline-flex items-center gap-1.5 text-xs font-semibold text-success${oneLine ? ' min-w-0' : ''}`}
    >
      <Check size={11} className="shrink-0" />
      {/* One flex item, so a longer line's words and parts keep their own spacing. */}
      <span className={oneLine ? 'truncate' : undefined}>{children}</span>
    </span>
  );
}
