import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SheetExtras } from '@/services/site-rules';
import { sheetExtras } from '@/site/sheet-extras';

// A site's own lines in the sign-up sheet, which OpenSignup has none of.
// Whatever uses a part of this file asks `sheetExtras ? … : …` itself, on the
// value it imports from the site's file: the minifier then sees the null, and
// leaves this whole file out of the page's JavaScript, as the Build tab's
// lines do (src/components/build-wysiwyg/site-lines.tsx).

/** The spots asked for in `form`, as typed so far: 1 where it doesn't ask. */
function quantityIn(form: HTMLFormElement | null | undefined): number {
  const box = form?.elements.namedItem('quantity');
  if (!(box instanceof HTMLInputElement)) return 1;
  const n = Number(box.value);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

/**
 * A site's lines above the sheet's buttons. They follow the quantity as it's
 * typed by listening to the form they're in, so the form itself needn't know
 * of them.
 */
export function SiteSheetLines({ data, slotId }: { data: unknown; slotId: string }) {
  const { Lines } = (sheetExtras ?? {}) as SheetExtras<never>;
  const ref = useRef<HTMLDivElement>(null);
  const [quantity, setQuantity] = useState(1);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const update = () => setQuantity(quantityIn(form));
    update();
    form.addEventListener('input', update);
    return () => form.removeEventListener('input', update);
  }, []);
  return Lines ? (
    <div ref={ref} className="break-words text-sm text-ink-muted empty:hidden">
      <Lines data={data as never} slotId={slotId} quantity={quantity} />
    </div>
  ) : null;
}

/** The sheet's button words: a site's own, or ours (`children`) where it has none. */
export function SiteButtonLabel({
  data,
  slotId,
  children,
}: {
  data: unknown;
  slotId: string;
  children: ReactNode;
}) {
  const { ButtonLabel } = (sheetExtras ?? {}) as SheetExtras<never>;
  return ButtonLabel ? (
    <ButtonLabel data={data as never} slotId={slotId}>
      {children}
    </ButtonLabel>
  ) : (
    children
  );
}
