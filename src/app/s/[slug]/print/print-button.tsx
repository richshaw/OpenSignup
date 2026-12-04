'use client';

import { Printer } from 'lucide-react';

/**
 * The printed sheet's Print, on screen only: it opens the browser's own
 * print dialog, where the paper size and the printer are chosen. The one
 * piece of the sheet that runs in the browser. `label` is in the signup's
 * language, from the server.
 */
export function PrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-hover"
    >
      <Printer size={16} aria-hidden="true" />
      {label}
    </button>
  );
}
