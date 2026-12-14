'use client';

import { useEffect, useLayoutEffect, useId, useRef, useState, type Ref } from 'react';
import { Check, Code, Copy, Mail, Printer, Share } from 'lucide-react';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import type { CatalogLocale } from '@/i18n/config';
import { embedCode } from '@/lib/embed-code';
import { emailBody, withLink } from '@/lib/share-message';
import { emitSignupLinkEvent, type SignupLinkCopySurface } from '@/lib/signup-link-events';
import { ShareQrCode } from './ShareQrCode';
import type { SharePanelText, SharePrintText, ShareWebsiteText } from './share-text';

export interface SharePanelProps {
  /** A popover by the header's button on a computer, a sheet on a phone. */
  variant: 'desktop' | 'phone';
  /** Just published: says that nobody has the link yet. */
  firstTime: boolean;
  /** The signup the link is for, so a copy or a share is recorded against it. */
  signupId: string;
  /** The signup's title: the email's subject and the shared title. */
  title: string;
  /** The signup's slug, which names the QR code picture. */
  slug: string;
  /** The public link. */
  url: string;
  /**
   * The signup's embed address, which the code for a website frames; null
   * where the site serves no embeds, and the panel offers no code.
   */
  embedUrl: string | null;
  /**
   * The signup's sheet to print and put up (`signupPrintUrl`): on the same
   * site as the link.
   */
  printUrl: string;
  /**
   * The message to send with the link. The panel's owner keeps it, so an
   * edit is still there when the panel opens again.
   */
  message: string;
  /**
   * The message's `lang`: the signup's language, where it isn't the
   * organizer's, which the panel's own words are in.
   */
  messageLang?: CatalogLocale;
  onMessageChange: (message: string) => void;
  /**
   * Its words, in the organizer's language, from `shareText`. The message is
   * the signup's, in the signup's language.
   */
  text: SharePanelText;
}

type Copied = 'link' | 'message' | 'code';

/**
 * Ways to send a published signup's link: copy it, copy or email a message
 * with it, a QR code, a sheet to print with the QR code on it, code to put
 * its slots on a website, and on a phone the phone's own share menu. The sending happens in the browser or the
 * organizer's own apps. Each copy or share that worked is recorded
 * (`emitSignupLinkEvent`): which button, and nothing about the message or who
 * it went to. Loaded after the page, once it's idle, or when it opens if it
 * isn't in by then (`load-share-panel.ts`).
 *
 * The heading, "Published" and the ✕ are the container's (`ShareButton`),
 * so the popover or sheet is named and can be closed while this loads.
 *
 * Focus goes to the first way to send it: Copy link, or Share… where the
 * phone has a share menu. Each copy is announced; a copy the clipboard
 * refuses says so and selects what to copy by hand.
 */
export function SharePanel({
  variant,
  firstTime,
  signupId,
  title,
  slug,
  url,
  embedUrl,
  printUrl,
  message,
  messageLang,
  onMessageChange,
  text,
}: SharePanelProps) {
  const link = useClipboardCopy();
  const messageCopy = useClipboardCopy();
  const codeCopy = useClipboardCopy();
  // Whether to offer Share…: only on a phone that has a share menu. Decided
  // after mount, so a server render and the first client render agree, but
  // before paint, so the buttons don't move once they're seen.
  const [canShare, setCanShare] = useState<boolean | null>(variant === 'phone' ? null : false);
  const [shared, setShared] = useState(false);
  // The last copy that worked, which the live region says while its button
  // says Copied; or the last that the clipboard refused, which shows until
  // a copy works. `n` makes each refusal select again.
  const [lastCopied, setLastCopied] = useState<Copied | null>(null);
  const [refused, setRefused] = useState<{ what: Copied; n: number } | null>(null);
  const messageId = useId();
  const copyRef = useRef<HTMLButtonElement>(null);
  const shareRef = useRef<HTMLButtonElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const codeField = useRef<HTMLTextAreaElement>(null);
  const focused = useRef(false);

  useLayoutEffect(() => {
    if (variant === 'phone') setCanShare(typeof navigator.share === 'function');
  }, [variant]);

  // The computer's box fits the message as it changes, before it's seen,
  // until the organizer drags its corner: then the size they chose stays.
  const fitted = useRef<string | null>(null);
  useLayoutEffect(() => {
    const box = messageField.current;
    if (variant === 'phone' || !box) return;
    if (fitted.current !== null && box.style.height !== fitted.current) return;
    fitted.current = fitToMessage(box);
  }, [variant, message]);

  useEffect(() => {
    if (canShare === null || focused.current) return;
    focused.current = true;
    (canShare ? shareRef : copyRef).current?.focus();
  }, [canShare]);

  useEffect(() => {
    if (!refused) return;
    const field = {
      link: linkField.current,
      message: messageField.current,
      code: codeField.current,
    }[refused.what];
    field?.focus();
    field?.select();
  }, [refused]);

  const toSend = withLink(message, url);
  const code = embedUrl === null ? null : embedCode(embedUrl, title);
  const mailto = `mailto:?subject=${encodeURIComponent(title.trim())}&body=${encodeURIComponent(
    emailBody(message, title, url),
  )}`;

  async function copy(what: Copied) {
    const worked = await (what === 'link'
      ? link.copy(url)
      : what === 'message'
        ? messageCopy.copy(toSend)
        : codeCopy.copy(code ?? ''));
    if (worked) {
      setRefused(null);
      setLastCopied(what);
      emitSignupLinkEvent(signupId, 'copied', COPY_SURFACE[what]);
    } else {
      setLastCopied(null);
      setRefused((was) => ({ what, n: (was?.n ?? 0) + 1 }));
    }
  }

  async function share() {
    try {
      // The link goes in the text, not as `url` too, or many apps paste it twice.
      await navigator.share({ title: title.trim(), text: toSend });
    } catch {
      // Closing the menu without sending rejects with AbortError, and a
      // refused share rejects too. Neither sent anything, so neither counts.
      return;
    }
    setShared(true);
    emitSignupLinkEvent(signupId, 'shared', 'share_menu');
  }

  const lead = firstTime ? text.lead.firstTime : text.lead[variant];
  const phone = variant === 'phone';
  // On a computer, as wide as "Copy message" at its widest, so its "Copied"
  // doesn't move Email it beside it. On a phone, half the row each, lined up
  // with Copy link and QR code above, which keeps them still too.
  const messageAction = `${SECONDARY} ${
    phone ? 'h-11 px-4 text-[15px]' : 'h-[34px] min-w-[124px] px-3 text-[13px]'
  }`;
  const copiedNow =
    lastCopied === 'link' && link.copied
      ? text.linkCopied
      : lastCopied === 'message' && messageCopy.copied
        ? text.messageCopied
        : '';

  const copyLinkButton = (
    <button
      ref={copyRef}
      type="button"
      onClick={() => void copy('link')}
      className={
        phone
          ? `${PHONE_BUTTON} h-12 text-[15px] ${canShare ? PHONE_SECONDARY : PHONE_PRIMARY}`
          : `${DESKTOP_PRIMARY} min-w-[112px] shrink-0`
      }
    >
      {link.copied ? (
        <Check size={phone ? 16 : 14} strokeWidth={2.6} aria-hidden="true" />
      ) : (
        <Copy size={phone ? 16 : 14} aria-hidden="true" />
      )}
      {link.copied ? text.copied : text.copyLink}
    </button>
  );

  const messageBox = (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={messageId} className="text-[13px] font-semibold text-ink">
        {text.messageLabel}
      </label>
      <textarea
        ref={messageField}
        id={messageId}
        lang={messageLang}
        rows={phone ? PHONE_ROWS : MIN_ROWS}
        value={message}
        onChange={(e) => onMessageChange(e.target.value)}
        className={`w-full rounded-[10px] border border-surface-sunk bg-white px-3 py-2 leading-normal text-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand ${
          phone ? 'resize-none text-base' : 'resize-y text-[13px]'
        }`}
      />
      {canShare ? null : (
        <div className={phone ? 'grid grid-cols-2 gap-2' : 'flex flex-wrap gap-2'}>
          <button type="button" onClick={() => void copy('message')} className={messageAction}>
            {messageCopy.copied ? <Check size={14} strokeWidth={2.6} aria-hidden="true" /> : null}
            {messageCopy.copied ? text.copied : text.copyMessage}
          </button>
          <a
            href={mailto}
            // Counted on the click: what happens in the email app isn't ours to see.
            onClick={() => emitSignupLinkEvent(signupId, 'shared', 'email')}
            className={messageAction}
          >
            <Mail size={14} aria-hidden="true" />
            {text.emailIt}
          </a>
        </div>
      )}
      {canShare ? null : (
        <p aria-live="polite" className={refused?.what === 'message' ? REFUSED : 'sr-only'}>
          {refused?.what === 'message' ? text.messageRefused : ''}
        </p>
      )}
    </div>
  );

  // Under the link's row: a refused copy of the link, seen, or else the last
  // copy that worked, link or message, unseen. A refused copy of the message
  // shows under its own row, above.
  const linkNotice = (
    <p aria-live="polite" className={refused?.what === 'link' ? REFUSED : 'sr-only'}>
      {refused?.what === 'link' ? text.linkRefused : refused ? '' : copiedNow}
    </p>
  );

  // Last on both, after Print sheet: the way fewest organizers need, and the
  // tallest. Its copies are said in its own line, as a refused copy is
  // shown there.
  const websiteRow =
    code === null ? null : (
      <WebsiteCode
        code={code}
        phone={phone}
        text={text.website}
        copied={codeCopy.copied}
        copiedLabel={text.copied}
        notice={
          refused?.what === 'code'
            ? text.codeRefused
            : lastCopied === 'code' && codeCopy.copied
              ? text.codeCopied
              : ''
        }
        refused={refused?.what === 'code'}
        fieldRef={codeField}
        onCopy={() => void copy('code')}
      />
    );

  // Straight after the QR code on a computer, and after the message on a
  // phone, where the QR code sits beside Copy link: the sheet carries the
  // code, so the two ways to share on paper or in person stay together.
  const printRow = (
    <PrintSheetRow
      href={printUrl}
      phone={phone}
      text={text.print}
      onOpen={() => emitSignupLinkEvent(signupId, 'shared', 'print')}
    />
  );

  return (
    <div className="flex flex-col gap-3.5">
      <p className={`leading-snug text-ink-muted ${phone ? 'text-sm' : 'text-[13px]'}`}>{lead}</p>

      {phone ? (
        <>
          {canShare ? (
            <div className="flex flex-col gap-1.5">
              <button
                ref={shareRef}
                type="button"
                onClick={() => void share()}
                className={`${PHONE_BUTTON} h-[52px] text-base ${PHONE_PRIMARY}`}
              >
                <Share size={17} aria-hidden="true" />
                {text.shareMenu}
              </button>
              <p aria-live="polite" className="text-balance text-center text-[13px] text-ink-muted">
                {shared ? text.shareMenuSent : text.shareMenuHint}
              </p>
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            {/* The link to copy by hand, and why, once the clipboard has
                refused it. */}
            {refused?.what === 'link' ? (
              <div className="flex">
                <LinkField url={url} label={text.linkField} ref={linkField} />
              </div>
            ) : null}
            {linkNotice}
            {/* Half the row each, as Copy message and Email it are below,
                so the two rows line up; the QR code shows large across both
                columns, under these. */}
            <div className="grid grid-cols-2 gap-2">
              {copyLinkButton}
              <ShareQrCode
                signupId={signupId}
                title={title}
                slug={slug}
                url={url}
                variant="phone"
                text={text.qr}
              />
            </div>
          </div>
          {messageBox}
          {printRow}
          {websiteRow}
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex gap-2">
              <LinkField url={url} label={text.linkField} ref={linkField} />
              {copyLinkButton}
            </div>
            {linkNotice}
          </div>
          {messageBox}
          <ShareQrCode
            signupId={signupId}
            title={title}
            slug={slug}
            url={url}
            variant="desktop"
            text={text.qr}
          />
          {printRow}
          {websiteRow}
        </>
      )}
    </div>
  );
}

/** Which copy each button records (`signup.link_copied`). */
const COPY_SURFACE = {
  link: 'share_panel',
  message: 'share_message',
  code: 'share_embed',
} as const satisfies Record<Copied, SignupLinkCopySurface>;

/**
 * Put it on your website: the code that shows the signup's slots inside
 * another website's page (`embedCode`), in a read-only box selected whole
 * when it gets focus, so it can be copied by hand where the clipboard
 * refuses, and Copy code.
 */
function WebsiteCode({
  code,
  phone,
  text,
  copied,
  copiedLabel,
  notice,
  refused,
  fieldRef,
  onCopy,
}: {
  code: string;
  phone: boolean;
  text: ShareWebsiteText;
  /** Whether Copy code has just copied, so it says Copied. */
  copied: boolean;
  copiedLabel: string;
  /** What its live line says: a refused copy, shown, or a copy that worked, unseen. */
  notice: string;
  refused: boolean;
  fieldRef: Ref<HTMLTextAreaElement>;
  onCopy: () => void;
}) {
  const id = useId();
  const leadId = useId();
  return (
    <div className="flex flex-col gap-1.5 border-t border-surface-sunk pt-3">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-surface-sunk bg-white text-ink-muted">
          <Code size={20} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <label htmlFor={id} className="text-[13px] font-semibold text-ink">
            {text.heading}
          </label>
          <span
            id={leadId}
            className={`leading-snug text-ink-muted ${phone ? 'text-sm' : 'text-[13px]'}`}
          >
            {text.lead}
          </span>
        </div>
      </div>
      {/* The padding is the frame's, not the box's, so the box ends on a
          whole row rather than showing the next one cut through. */}
      <div className="rounded-[10px] border border-surface-sunk bg-surface-raised px-3 py-2 focus-within:border-brand focus-within:ring-1 focus-within:ring-brand">
        <textarea
          ref={fieldRef}
          id={id}
          readOnly
          rows={3}
          value={code}
          aria-describedby={leadId}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          className="block w-full resize-none break-all border-0 bg-transparent p-0 font-mono text-[12px] leading-normal text-ink focus:outline-none focus:ring-0"
        />
      </div>
      <div className={phone ? 'grid grid-cols-2 gap-2' : 'flex'}>
        <button
          type="button"
          onClick={onCopy}
          className={`${SECONDARY} ${
            phone ? 'h-11 px-4 text-[15px]' : 'h-[34px] min-w-[124px] px-3 text-[13px]'
          }`}
        >
          {copied ? (
            <Check size={14} strokeWidth={2.6} aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
          {copied ? copiedLabel : text.copy}
        </button>
      </div>
      <p aria-live="polite" className={refused ? REFUSED : 'sr-only'}>
        {notice}
      </p>
    </div>
  );
}

/**
 * Print sheet: the signup's sheet to print and put up, with its slots, the
 * spots left and the QR code, in a new tab, where its Print opens the
 * browser's print dialog. Counted on the click, as Email it is: whether it
 * was printed isn't ours to see.
 */
function PrintSheetRow({
  href,
  phone,
  text,
  onOpen,
}: {
  href: string;
  phone: boolean;
  text: SharePrintText;
  onOpen: () => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-surface-sunk pt-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-surface-sunk bg-white text-ink-muted">
        <Printer size={20} aria-hidden="true" />
      </span>
      <span
        className={`min-w-0 flex-1 leading-snug text-ink-muted ${phone ? 'text-sm' : 'text-[13px]'}`}
      >
        {text.lead}
      </span>
      <a
        href={href}
        target="_blank"
        rel="noopener"
        onClick={onOpen}
        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[10px] font-semibold text-brand hover:underline ${
          phone ? '-mr-3 h-11 px-3 text-[15px]' : '-mr-2.5 h-[34px] px-2.5 text-[13px]'
        }`}
      >
        {text.open}
      </a>
    </div>
  );
}

/**
 * The public link in a read-only box, selected whole when it gets focus, so
 * it can be copied by hand where the clipboard refuses.
 */
function LinkField({
  url,
  label,
  ref,
}: {
  url: string;
  /** Its name, said rather than shown. */
  label: string;
  ref: Ref<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        type="text"
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        className="h-10 min-w-0 flex-1 rounded-[10px] border border-surface-sunk bg-surface-raised px-3 font-mono text-[12.5px] text-ink"
      />
    </>
  );
}

// The message box's rows: on a phone, where the sheet scrolls, one size; on
// a computer, where it fits the message (see `fitToMessage`), the fewest.
const PHONE_ROWS = 6;
const MIN_ROWS = 5;
const MAX_ROWS = 12;

/**
 * Makes the computer's message box as tall as the message, from 5 rows (its
 * `rows`) to 12, so a message of up to 10 lines shows whole however wide
 * its text runs: the browser's own measure of it (`scrollHeight`), not a
 * guess at characters a row, which wide letters such as Chinese outran.
 * Returns the height it set.
 */
function fitToMessage(box: HTMLTextAreaElement): string {
  const style = getComputedStyle(box);
  const px = (value: string) => parseFloat(value) || 0;
  const frame = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const line = parseFloat(style.lineHeight);
  const most = Number.isFinite(line)
    ? MAX_ROWS * line + px(style.paddingTop) + px(style.paddingBottom) + frame
    : Infinity;
  // Back to its rows first, so it can shrink as well as grow.
  box.style.height = '';
  const height = `${Math.min(box.scrollHeight + frame, most)}px`;
  box.style.height = height;
  return height;
}

const DESKTOP_PRIMARY =
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] bg-brand px-4 text-[13.5px] font-semibold text-white transition hover:bg-brand-hover';

// Copy message and Email it.
const SECONDARY =
  'inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-surface-sunk bg-white font-semibold text-ink transition hover:bg-surface-raised';

// A refused copy's line, under the row of the button that was refused.
const REFUSED = 'text-[13px] font-medium leading-snug text-danger';

const PHONE_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-[12px] font-semibold transition';

const PHONE_PRIMARY = 'bg-brand text-white hover:bg-brand-hover';

const PHONE_SECONDARY = 'border border-surface-sunk bg-white text-ink hover:bg-surface-raised';
