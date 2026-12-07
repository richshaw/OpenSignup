import type { ReactNode } from 'react';
import { AlertCircle, Info } from 'lucide-react';

/**
 * A small tinted note inside a builder panel: something the organizer should
 * know about what they are editing, not an error and not a save result. In
 * the `warning` tone, amber, it says what keeps a change from saving, beside
 * the thing it's about: a slot's Spots set below the spots already taken.
 */
export function InlineNote({
  id,
  tone = 'info',
  className = '',
  children,
}: {
  id?: string;
  tone?: 'info' | 'warning';
  className?: string;
  children: ReactNode;
}) {
  const warning = tone === 'warning';
  const Icon = warning ? AlertCircle : Info;
  return (
    <div
      {...(id ? { id } : {})}
      role="note"
      className={`flex items-start gap-1.5 rounded-md px-2.5 py-2 text-[11px] leading-[1.35] ${warning ? 'bg-warn/10 text-ink' : 'bg-brand/10 text-ink-muted'} ${className}`}
    >
      <Icon
        size={12}
        className={`mt-px shrink-0 ${warning ? 'text-warn' : 'text-brand'}`}
        aria-hidden="true"
      />
      <span>{children}</span>
    </div>
  );
}
