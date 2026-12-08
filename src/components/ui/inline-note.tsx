import type { ReactNode } from 'react';
import { AlertCircle, Info } from 'lucide-react';

/**
 * A small tinted note inside a builder panel: something the organizer should
 * know about what they are editing, not a save result. `warning` is for what
 * stops a change saving, said beside the box it's about.
 */
export function InlineNote({
  id,
  className = '',
  tone = 'info',
  children,
}: {
  id?: string;
  className?: string;
  tone?: 'info' | 'warning';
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
      {/* A div, not a span, so a note can hold a list. */}
      <div className="min-w-0">{children}</div>
    </div>
  );
}
