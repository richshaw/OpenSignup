import { Fragment, type ReactNode } from 'react';
import { correction, generate } from 'lean-qr/nano';
import { QrSvg } from '@/components/share/QrSvg';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { qrSide, qrSvgPath } from '@/lib/qr';
import { TIME_ZONE } from '@/i18n/time-zone';
import { INSTANCE_NAME } from '@/lib/site-config';
import type { SignupViewField, SignupViewSignup, SignupViewSlot } from '../signup-view-types';
import { buildMetaSegments, pickPrimaryField } from '../slot-format';
import { groupSlots, slotTitle } from '../slot-groups';
import { urlBreakSegments } from '../url-breaks';
import { LocalDay } from './local-day';
import { PrintButton } from './print-button';
import { printedDay } from './printed-day';
import { printedSpots } from './spots';

/**
 * Its margins on paper, the same on A4 and US Letter. Only the page's own
 * `@page`, so nothing else prints differently.
 */
const PAGE_MARGINS = '@page { margin: 14mm; }';

/**
 * A group of at most this many slots starts a new page rather than split
 * across two, which fits it on one page under its heading. A longer group
 * would only leave a page empty and still split, so it runs on from where the
 * last ended. Rows and headings are never split either way.
 */
const KEEP_TOGETHER = 10;

/**
 * The line that dates the counts prints on a page with the last slots, never
 * on one alone. A last group kept whole (`KEEP_TOGETHER`) takes it along; a
 * longer one ends in a list of its own, of this many rows, kept whole with
 * the line, so they move to a new page together. Asking a browser not to
 * break before the line isn't enough: Chromium still does, after a list that
 * runs across pages.
 */
const ROWS_WITH_LINE = 2;

/** The public link as printed under the code: without `https://`, to type it in. */
function shownLink(url: string): string {
  return url.replace(/^https:\/\//, '');
}

/**
 * A signup's sheet to print and put up: its title and description, its slots
 * in the groups and order its page shows them, each with its spots left (never
 * who took them), and a QR code that opens the signup's page, with its link
 * printed under it. The line at the end dates the counts, since paper doesn't
 * change when someone signs up, on the day it is in the browser that prints
 * it (`LocalDay`).
 *
 * The code is drawn here, on the server, so the sheet runs no code in the
 * browser but its Print button and that day. On screen the sheet is a page on
 * a grey ground with Print above it; on paper it's black on white, with
 * nothing around it, spaced a little tighter so a small signup fits one page
 * of A4 or US Letter, and the code about 5 cm across, to scan from a step
 * back. Slots aren't split across pages, and the line at the end never
 * prints on a page alone (`ROWS_WITH_LINE`). What holds the groups and rows is
 * laid out as plain blocks, not flex columns, since every browser keeps a
 * block whole across pages but not all keep a flex item.
 */
export function PrintableSheet({
  signup,
  fields,
  groupByRef,
  slots,
  url,
  locale,
  now,
}: {
  signup: SignupViewSignup;
  fields: SignupViewField[];
  groupByRef: string | null;
  slots: SignupViewSlot[];
  /** The signup's public link, which the code opens. */
  url: string;
  /** The signup's language (`localeOfSignup`). */
  locale: CatalogLocale;
  /** When the counts were read, for the line that dates them. */
  now: Date;
}) {
  const t = getServerTranslator(locale, 'participant.print');
  const tView = getServerTranslator(locale, 'participant.signupView');
  const tSlot = getServerTranslator(locale, 'participant.slot');
  const groupField = groupByRef ? (fields.find((f) => f.ref === groupByRef) ?? null) : null;
  const groupRef = groupField?.ref ?? null;
  const primary = pickPrimaryField(fields, groupRef);
  const primaryRef = primary?.ref;
  const groups = groupSlots(slots, groupField, locale, tSlot);
  const last = groups.at(-1);
  const code = generate(url, { minCorrectionLevel: correction.M });

  // A slot's row, with its spots left, ruled off from the one above unless
  // it's a group's first (`idx`).
  const row = (slot: SignupViewSlot, idx: number) => {
    const meta = buildMetaSegments({ fields, slot, primaryRef, groupRef, locale });
    const spots = printedSpots(slot, tSlot, tView);
    return (
      <li
        key={slot.id}
        className={`flex break-inside-avoid items-baseline justify-between gap-4 py-2.5 print:py-2 ${
          idx > 0 ? 'border-t border-surface-sunk print:border-black/30' : ''
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium tracking-tight">
            {slotTitle(slot, primary, locale, tView)}
          </p>
          {meta.length ? (
            <p className="text-sm text-ink-muted print:text-black">{meta.join(' · ')}</p>
          ) : null}
        </div>
        {spots ? <p className="shrink-0 text-right text-sm tabular-nums">{spots}</p> : null}
      </li>
    );
  };
  // A group's rows from `from` up to `to`, as a list ruled `border` (above,
  // below, or both).
  const list = (group: (typeof groups)[number], from: number, to: number, border: string) => (
    <ul className={`${border} border-surface-sunk print:border-black`}>
      {group.slots.slice(from, to).map((slot, i) => row(slot, from + i))}
    </ul>
  );

  const dated = (
    <footer className="text-xs text-ink-muted print:text-black">
      {t.rich('asOf', {
        date: printedDay(now, locale, TIME_ZONE),
        instance: INSTANCE_NAME,
        day: (chunks) => (
          <LocalDay at={now.toISOString()} locale={locale}>
            {chunks}
          </LocalDay>
        ),
      })}
    </footer>
  );

  // A group of slots under its heading. The last ends with the dated line,
  // kept whole with its last rows (`ROWS_WITH_LINE`): all of them when the
  // group is kept whole anyway, so it stays one list.
  const sheetGroup = (group: (typeof groups)[number], end?: ReactNode) => {
    const whole = group.slots.length <= KEEP_TOGETHER;
    const split = end && !whole ? group.slots.length - ROWS_WITH_LINE : 0;
    return (
      <section key={group.key} className={`space-y-2 ${whole ? 'break-inside-avoid' : ''}`}>
        {groupField ? (
          <h2 className="break-after-avoid break-words text-lg font-bold leading-6 tracking-tight text-ink print:text-black">
            {group.label}
          </h2>
        ) : null}
        {end ? (
          <div>
            {split ? list(group, 0, split, 'border-t') : null}
            <div className="break-inside-avoid space-y-8 print:space-y-6">
              {list(group, split, group.slots.length, split ? 'border-b' : 'border-y')}
              {end}
            </div>
          </div>
        ) : (
          list(group, 0, group.slots.length, 'border-y')
        )}
      </section>
    );
  };

  return (
    <main
      lang={locale}
      className="min-h-[100svh] bg-surface-raised px-4 py-6 sm:px-6 sm:py-10 print:min-h-0 print:bg-white print:p-0"
    >
      <style>{PAGE_MARGINS}</style>
      <div className="mx-auto mb-4 flex max-w-3xl justify-end print:hidden">
        <PrintButton label={t('print')} />
      </div>
      <article className="mx-auto max-w-3xl space-y-8 rounded-lg border border-surface-sunk bg-white p-6 shadow-card sm:p-10 print:max-w-none print:space-y-6 print:rounded-none print:border-0 print:p-0 print:text-black print:shadow-none">
        <header className="flex break-inside-avoid flex-col gap-6 sm:flex-row sm:items-start sm:justify-between print:flex-row print:items-start print:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight [overflow-wrap:anywhere]">
              {signup.title}
            </h1>
            {signup.description ? (
              <p className="whitespace-pre-line text-ink-muted [overflow-wrap:anywhere] print:text-black">
                {signup.description}
              </p>
            ) : null}
          </div>
          <figure className="flex w-44 shrink-0 flex-col items-center gap-2 self-center text-center sm:self-start print:w-60 print:gap-1 print:self-start">
            {/* The link under it says what the code holds, in words. */}
            <QrSvg
              side={qrSide(code)}
              path={qrSvgPath(code)}
              aria-hidden="true"
              className="aspect-square w-40 print:w-48"
            />
            <figcaption className="text-balance text-sm font-medium">{t('scan')}</figcaption>
            <a
              href={url}
              className="text-xs text-ink-muted underline print:text-black print:no-underline"
            >
              {urlBreakSegments(shownLink(url)).map((piece, i) => (
                <Fragment key={i}>
                  {i > 0 ? <wbr /> : null}
                  {piece}
                </Fragment>
              ))}
            </a>
          </figure>
        </header>

        <div className="space-y-6 print:space-y-5">
          {groups.slice(0, -1).map((group) => sheetGroup(group))}
          {last ? sheetGroup(last, dated) : dated}
        </div>
      </article>
    </main>
  );
}
