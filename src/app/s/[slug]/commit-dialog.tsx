'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import { useLocale, useTranslations } from 'next-intl';
import { useSiteWords } from '@/lib/use-site-words';
import { suggestEmail } from '@/lib/email-suggest';
import { homePath } from '@/lib/landing-cta';
import { buildIcs, calendarFileName } from '@/lib/ics';
import {
  ANOTHER_SIGN_UP_PARAM,
  publicSignupPath,
  SIGN_UP_SLOT_PARAM,
} from '@/lib/participant-paths';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { FormError } from '@/components/ui/form-error';
import { offersAlternatives } from './capacity-message';
import {
  participantErrorCopy,
  type ApiErrorLike,
  type ParticipantErrorCopy,
} from './participant-error';
import { PREFILL_KEY } from './prefill-key';
import { Field, NotesAndSpots } from './participant-fields';
import type { KnownAs } from './signup-view-types';
import { ACTION_SIZING } from './slot-format';
import { urlBreakSegments } from './url-breaks';

interface CommitDialogProps {
  slotId: string;
  slotTitle: string;
  /** Full disambiguating name for the button; see slotAccessibleName. */
  actionName: string;
  /**
   * The slot's name for reading, group and every value (`slotDisplayName`).
   * "You're in." and the share text use it, because by then the row and its
   * group heading are out of sight.
   */
  slotName: string;
  /**
   * The slot's group and other values without its title (`slotContext`),
   * shown above the title in the sheet. Empty for a slot with only a title.
   */
  slotContext: string;
  slotAt: string | null;
  /**
   * Whether the slot carries a time of its own: the row's `hasTime`, which the
   * server decides. A date-only slot's `slotAt` is a noon-UTC anchor (see
   * `extractSlotAt`), not a time anyone typed, so its calendar export is an
   * all-day event.
   */
  slotHasTime: boolean;
  /** When the slot ends, the row's `endAt`, so its calendar event does too. */
  slotEndAt: string | null;
  /**
   * Places still open on the slot when the page rendered, or `null` when it is
   * unlimited. At 1 the only quantity the server can accept is 1, so the
   * quantity field is left out and the form sends the default; above 1 it is
   * the field's `max`. The server's capacity check stays the authority; this
   * only decides what to ask.
   */
  spotsLeft: number | null;
  /** The slot's capacity, or `null` when unlimited; the sheet's header says
   *  "2 of 4 spots left" from this and `spotsLeft`. */
  capacity: number | null;
  signupTitle: string;
  slug: string;
  /**
   * The signup's `requireEmail` setting when the page rendered. When false the
   * email box is optional, and someone who leaves it blank gets no email, so
   * the success screen tells them to save the link it shows.
   */
  requireEmail: boolean;
  /**
   * Whether someone who gives an email gets a reminder before this slot
   * (`willSendReminder`, decided when the page rendered). The optional email
   * box's help text mentions one only then.
   */
  sendsReminder: boolean;
  /**
   * Whether "You're in." ends with a line saying they could make a signup of
   * their own, decided when the page rendered. The line leads to the home
   * page, which is in the site's languages only (`SHIPPED.site`), so the page
   * says yes only on a signup in one of them.
   */
  invite: boolean;
  /**
   * Open as the page loads, because its address named this slot
   * (`SIGN_UP_SLOT_PARAM`): someone chose it on an embedded signup and came
   * here to sign up for it. It opens once, and the address loses the
   * parameter, so a reload, or Done's refresh, doesn't open it again.
   */
  openOnLoad?: boolean;
  /**
   * Ask for another sign-up on a slot the person already has one on, because
   * the address said so too (`ANOTHER_SIGN_UP_PARAM`). Refused as a second
   * sign-up always is unless the site allows it.
   */
  another?: true | undefined;
  /**
   * Who to start the form as, in place of what this browser remembers: the
   * person whose sign-up on the slot the page found. The email shows even
   * where it's optional, since another sign-up has to be under the same one.
   */
  knownAs?: KnownAs | null;
}

/** What the sheet says went wrong, and whether to offer other slots. */
interface DialogError extends ParticipantErrorCopy {
  seeAlternatives?: boolean;
}

/**
 * 128 random bits, URL-safe. `getRandomValues` rather than `randomUUID`,
 * which a self-hosted site served over plain HTTP does not have.
 */
function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function readPrefill(): KnownAs | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PREFILL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<KnownAs>;
    if (typeof parsed.name !== 'string' || typeof parsed.email !== 'string') return null;
    return { name: parsed.name, email: parsed.email };
  } catch {
    return null;
  }
}

/** The bold in the success screen's messages (`<b>` in the catalog). */
function strong(chunks: ReactNode) {
  return <strong className="text-ink">{chunks}</strong>;
}

function writePrefill(value: KnownAs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFILL_KEY, JSON.stringify(value));
  } catch {
    // ignore quota / private mode
  }
}

export default function CommitDialog({
  slotId,
  slotTitle,
  actionName,
  slotName,
  slotContext,
  slotAt,
  slotHasTime,
  slotEndAt,
  spotsLeft,
  capacity,
  signupTitle,
  slug,
  requireEmail,
  sendsReminder,
  invite,
  openOnLoad = false,
  another,
  knownAs,
}: CommitDialogProps) {
  const router = useRouter();
  // Its text, from the messages the page gives ClientMessages in the signup's
  // language: COMMIT_DIALOG_NAMESPACES (./client-namespaces.ts) lists them.
  const t = useTranslations('participant.dialog');
  const tFields = useTranslations('participant.fields');
  const tSlot = useTranslations('participant.slot');
  const tErrors = useTranslations('participant.errors');
  const tSite = useSiteWords('participant');
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<DialogError | null>(null);
  const [success, setSuccess] = useState<{
    commitmentId: string;
    editUrl: string;
    /** The site's rule holds this sign-up, so it isn't final yet. */
    held: boolean;
    /**
     * False when they left the email blank, or the sign-up is only held, so
     * nothing sends them the link.
     */
    emailed: boolean;
    /** The address the link went to, as they typed it, or '' when blank. */
    email: string;
  } | null>(null);
  const [prefill, setPrefill] = useState<KnownAs | null>(null);
  const [emailValue, setEmailValue] = useState('');
  // The organizer can make the email required again after this page rendered.
  // The server then refuses a blank one, and the box says so from then on.
  const [emailNowRequired, setEmailNowRequired] = useState(false);
  const emailRequired = requireEmail || emailNowRequired;
  // Both buttons copy the same link and only one is on screen at a time, so one
  // hook covers them. It owns the "Link copied" window, and clears the previous
  // timer on a second copy — the hand-written versions here did not.
  const linkCopy = useClipboardCopy();
  // What happened to the last Copy link, said in a live region.
  const [copyFailed, setCopyFailed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // What the last Confirm sent, and the idempotency key it went with. Pressing
  // Confirm again with the same details, say after a network error, sends the
  // same key, so if the first press did get the place the server hands that
  // sign-up back rather than making a second. Changed details are a new
  // sign-up, with a new key. Kept when the sheet closes without a sign-up,
  // since the row still says Sign up and it may be opened again for a retry;
  // forgotten once one goes through.
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);

  // Read before the sheet opens, so the form's first render already has the
  // remembered name and the autofocus below can go by it.
  const handleOpen = useCallback(() => {
    const stored = knownAs ?? readPrefill();
    setPrefill(stored);
    // Where the email is optional the box starts blank, so someone who chose
    // to leave it out does not send a remembered one by accident.
    setEmailValue(requireEmail || knownAs ? (stored?.email ?? '') : '');
    setOpen(true);
  }, [requireEmail, knownAs]);

  // After hydration, since the remembered name and email are only in the
  // browser. The ref keeps it to once: React runs effects twice in
  // development, and a refresh can hand the same props back.
  const openedOnLoad = useRef(false);
  useEffect(() => {
    if (!openOnLoad || openedOnLoad.current) return;
    openedOnLoad.current = true;
    handleOpen();
    // In a task of its own: the router learns of a replaceState only once its
    // own effect has run, after this one, and a router that missed it puts
    // the old address back at its next refresh, such as the one after signing up.
    window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete(SIGN_UP_SLOT_PARAM);
      url.searchParams.delete(ANOTHER_SIGN_UP_PARAM);
      window.history.replaceState(null, '', url);
    }, 0);
  }, [openOnLoad, handleOpen]);

  // The sheet's body scrolls under an 85vh cap, and the alert renders below the
  // fields. A screen reader announces it either way, but on a short viewport a
  // sighted participant would see only the buttons re-enable and no reason why.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  /**
   * Autofocus the first field still to be filled, rather than the sheet's close
   * button. Scoped to this dialog's own refs: the document-wide query this
   * replaced would focus whichever `input[name="email"]` came first in the DOM,
   * not necessarily the one on screen.
   */
  function handleOpenAutoFocus(event: Event) {
    const target = prefill?.name ? emailRef.current : nameRef.current;
    // Only take the focus away from Radix if we actually have somewhere to put
    // it. Pre-empting it with nothing to focus would strand the caret on the
    // trigger, which is outside the sheet's focus trap and aria-hidden by then.
    if (!target) return;
    event.preventDefault();
    target.focus();
  }

  /**
   * Back to Sign up once the sheet closes (Escape, the X, Cancel or a tap
   * outside). Radix would focus its own trigger, but the button here isn't
   * one, so without this the focus fell to the page. After a sign-up, Done's
   * refresh swaps the button for the row's Edit, which this can't reach.
   */
  function handleCloseAutoFocus(event: Event) {
    event.preventDefault();
    triggerRef.current?.focus();
  }

  // The signup's language, which picks the domains a typo is checked against.
  const locale = useLocale();
  const emailHint = useMemo(() => suggestEmail(emailValue, locale), [emailValue, locale]);
  const askQuantity = spotsLeft === null || spotsLeft > 1;
  // The row's own count ("2 left") is behind the sheet, and hidden from
  // assistive tech while it is open, so the header says how many are left.
  // Only on a slot with more than one spot, as the row only counts those:
  // "1 of 1 spots left" would say nothing.
  //
  // After a capacity error the server's numbers are newer than the page's, so
  // the header and the field's max use them; otherwise the header kept saying
  // "2 of 4 spots left" beside an error saying only 1 was. They last until the
  // sheet closes. Not a router.refresh(): a slot that just filled would turn
  // its row to "Full" and take this sheet, error and all, off the page.
  const [reported, setReported] = useState<{ left: number; capacity: number | null } | null>(null);
  const left = reported ? reported.left : spotsLeft;
  const slotCapacity = reported ? reported.capacity : capacity;
  const showSpotsLeft = left !== null && slotCapacity !== null && slotCapacity > 1;
  const spotsLeftId = useId();
  const emailHelpId = useId();
  const emailHintId = useId();

  function handleAcceptSuggestion() {
    if (emailHint) setEmailValue(emailHint);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const email = String(data.get('email') ?? '').trim();
    const body = {
      name,
      // Left out when blank, which only a signup with the email optional takes.
      email: email || undefined,
      notes: String(data.get('notes') ?? '') || undefined,
      // No Spots field when only one place is open (see `spotsLeft`), so 1.
      quantity: Number(data.get('quantity') ?? 1),
      // Left out of what is sent unless the address asked for it.
      another,
    };
    const sent = JSON.stringify(body);
    if (lastAttempt.current?.body !== sent) {
      lastAttempt.current = { body: sent, key: newIdempotencyKey() };
    }
    const idempotencyKey = lastAttempt.current.key;
    try {
      const res = await fetch(`/api/slots/${slotId}/commitments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, idempotencyKey }),
      });
      // Not the API's JSON (an error page from a proxy, say) reads as null.
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) {
        // Never its `message` or `suggestion`, which are English for API
        // callers (see `participantErrorCopy`).
        const failure: ApiErrorLike | undefined = payload?.error;
        setError(
          // Every error the API sends has a code, and comes after it has undone
          // anything it began, so its copy may say the sign-up didn't happen.
          // An answer without one may come from a proxy after the server made
          // the sign-up, so its copy doesn't say whether it did. Confirm again
          // with the same details gives that sign-up back, as after a dropped
          // connection.
          failure?.code
            ? {
                ...participantErrorCopy(failure, 'join', tErrors, tSite),
                seeAlternatives: offersAlternatives(failure),
              }
            : { message: t('unreadable.message'), suggestion: t('unreadable.suggestion') },
        );
        // The organizer made the email required after this page rendered.
        if (failure?.details?.reason === 'email_required') setEmailNowRequired(true);
        const remaining = failure?.details?.remaining;
        if (failure?.code === 'capacity_full' && typeof remaining === 'number') {
          const reportedCapacity = failure.details?.capacity;
          setReported({
            left: remaining,
            capacity: typeof reportedCapacity === 'number' ? reportedCapacity : capacity,
          });
        }
        return;
      }
      // A blank email keeps the one remembered from an earlier sign-up.
      writePrefill({ name, email: email || (readPrefill()?.email ?? '') });
      setSuccess({
        commitmentId: payload.data.commitment.id,
        editUrl: payload.data.editUrl,
        held: payload.data.held === true,
        emailed: email !== '' && payload.data.held !== true,
        email,
      });
      // Don't refresh server state yet — that would re-render the parent and
      // replace this dialog (slot row swaps to "Edit" once cookie is read),
      // dismissing the success view with its calendar/share affordances.
      // Refresh on close instead.
    } catch {
      // Offline, or the connection dropped, perhaps after the server made the
      // sign-up: Confirm again sends the same idempotency key, so it gives
      // that sign-up back rather than making a second.
      setError({ message: t('unreachable.message'), suggestion: t('unreachable.suggestion') });
    } finally {
      setSubmitting(false);
    }
  }

  function handleClose() {
    const wasSuccess = success !== null;
    setOpen(false);
    setSuccess(null);
    setError(null);
    setReported(null);
    if (wasSuccess) lastAttempt.current = null;
    // The sheet stays mounted, so a copy just before Done would otherwise
    // still say Link copied on the next sign-up's panel.
    linkCopy.reset();
    setCopyFailed(false);
    if (wasSuccess) router.refresh();
  }

  function handleDownloadIcs() {
    if (!slotAt || !success) return;
    const start = new Date(slotAt);
    const ics = buildIcs({
      uid: `${success.commitmentId}@opensignup.org`,
      title: t('calendarTitle', { title: signupTitle, slot: slotTitle }),
      description: t('calendarDescription', { url: success.editUrl }),
      url: success.editUrl,
      start,
      end: slotEndAt ? new Date(slotEndAt) : null,
      allDay: !slotHasTime,
    });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = calendarFileName(slug, slotTitle);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  // The link changes or cancels this person's spot, so the share sheet is for
  // keeping it (Notes, a message to yourself or a partner), not for telling
  // the group: the button and the text it fills in both say so, and the text
  // says to keep the link private in every language (tested for each).
  async function handleShare() {
    if (!success) return;
    const shareData = {
      title: signupTitle,
      text: t('shareText', { slot: slotName }),
      url: success.editUrl,
    };
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (typeof nav.share === 'function') {
      try {
        await nav.share(shareData);
        return;
      } catch {
        // user cancelled or share failed; fall through to copy
      }
    }
    // last resort: if the clipboard refuses, do nothing — the link is on screen
    await linkCopy.copy(success.editUrl);
  }

  // Someone without an email gets Copy link, not Save your link: the link is how
  // they change or cancel, and a share sheet invites them to post it.
  async function handleCopy() {
    if (!success) return;
    // No clipboard over plain HTTP, or the browser refused: say so in the region.
    setCopyFailed(!(await linkCopy.copy(success.editUrl)));
  }

  // Save your link and Copy link each say "Link copied" on themselves after a copy.
  const linkCopied = linkCopy.copied && !copyFailed;
  // The trigger's name and the sheet's: every row's button reads "Sign up".
  const signUpFor = t('signUpFor', { slot: actionName });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleOpen}
        // Every row's button reads "Sign up", so without this a screen-reader
        // user swiping the list hears the same name N times with no way to tell
        // which slot they are committing to.
        aria-label={signUpFor}
        className={`${ACTION_SIZING} bg-brand font-medium text-white transition hover:bg-brand-hover`}
      >
        {t('signUp')}
      </button>
      {/* The shared sheet, not a hand-rolled overlay: it locks body scroll, so
          the list no longer scrolls away under the sheet on a phone, and it
          brings Escape, a focus trap and hiding the rest of the page from
          assistive tech with it. The slot name is the sheet's title, so
          neither branch below repeats it as a heading. */}
      <BottomSheet
        open={open}
        // Backdrop tap and Escape arrive here too, so an in-flight submit is
        // the one thing that holds the sheet open: dismissing mid-POST would
        // leave the participant unsure whether they got the spot.
        onClose={() => {
          if (!submitting) handleClose();
        }}
        busy={submitting}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        // On screen the heading is the slot's own name, which is what the
        // participant just tapped, below a line (the eyebrow) with its group
        // and other values: on a phone the sheet covers the list, and
        // "Cookies" alone repeats across every date of a grouped signup. The
        // name the dialog is *announced* by is the one the trigger uses, which
        // already holds all of that, so both visible lines are hidden from
        // assistive tech rather than read twice.
        title={
          success ? (
            t(success.held ? 'holding.title' : 'youreIn')
          ) : (
            <>
              <span className="sr-only">{signUpFor}</span>
              <span aria-hidden="true">{slotTitle}</span>
            </>
          )
        }
        closeLabel={t('close')}
        eyebrow={success ? undefined : slotContext || undefined}
        description={
          !success && showSpotsLeft ? tSlot('leftOf', { left, capacity: slotCapacity }) : undefined
        }
        descriptionId={spotsLeftId}
      >
        {success ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-muted">
              {success.held
                ? t('holding.body')
                : success.emailed
                  ? // Named so a typo the suggestion list doesn't know is seen
                    // here, not when no confirmation ever arrives.
                    t.rich('savedEmailed', {
                      slot: slotName,
                      address: success.email,
                      b: strong,
                      email: (chunks) => <strong className="break-words text-ink">{chunks}</strong>,
                    })
                  : t.rich('savedNotEmailed', {
                      slot: slotName,
                      // The calendar event carries the link: see handleDownloadIcs.
                      calendar: slotAt ? 'yes' : 'no',
                      b: strong,
                    })}
            </p>
            <a
              href={success.editUrl}
              className="block break-words rounded-lg bg-surface-raised px-3 py-2 font-mono text-xs"
            >
              {/* Breaks only between these pieces, except inside a token too
                  long for one line, which break-words still wraps. */}
              {urlBreakSegments(success.editUrl).map((piece, i) => (
                <Fragment key={i}>
                  {i > 0 ? <wbr /> : null}
                  {piece}
                </Fragment>
              ))}
            </a>
            <div>
              <div className="flex flex-wrap gap-2">
                {slotAt ? (
                  <button
                    type="button"
                    onClick={handleDownloadIcs}
                    className="flex-1 rounded-lg border border-surface-sunk px-3 py-2 text-sm font-medium transition hover:bg-surface-raised"
                  >
                    {t('addToCalendar')}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={success.emailed ? handleShare : handleCopy}
                  className="flex-1 rounded-lg border border-surface-sunk px-3 py-2 text-sm font-medium transition hover:bg-surface-raised"
                >
                  {linkCopied
                    ? t('linkCopied')
                    : success.emailed
                      ? t('saveYourLink')
                      : t('copyLink')}
                </button>
              </div>
              {success.emailed ? null : (
                // In the page from the start, so a screen reader hears it
                // change. Not display:none while empty, which would stop that.
                // A copy shows on the button itself, so only the failure, which
                // says what to do next, shows here on screen.
                <p role="status" className={copyFailed ? 'mt-2 text-sm text-ink-muted' : 'sr-only'}>
                  {copyFailed ? t('copyFailed') : linkCopied ? t('copied') : null}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="w-full rounded-lg bg-brand px-4 py-3 text-sm font-medium text-white"
            >
              {t('done')}
            </button>
            {invite ? (
              // One quiet line after the participant's own next step, never a
              // button. A new tab, since this screen holds their private link,
              // and without an email it's the only copy. The ref tells the
              // home page which link this was (`INVITE_REFS`).
              <p className="text-center text-xs text-ink-soft">
                {t.rich('invite', {
                  link: (chunks) => (
                    <a
                      href={homePath('dialog_done')}
                      target="_blank"
                      rel="noopener"
                      className="underline hover:text-ink"
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Field
              label={tFields('name')}
              inputRef={nameRef}
              type="text"
              name="name"
              required
              minLength={1}
              autoComplete="name"
              defaultValue={prefill?.name ?? ''}
            />
            {/* The hint and the help text sit outside the label so that they
                describe the box rather than becoming part of its name. */}
            <div>
              <Field
                label={emailRequired ? tFields('email') : tFields('emailOptional')}
                inputRef={emailRef}
                type="email"
                name="email"
                required={emailRequired}
                aria-describedby={
                  [emailHint ? emailHintId : null, emailRequired ? null : emailHelpId]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                autoComplete="email"
                inputMode="email"
                value={emailValue}
                onChange={(e) => setEmailValue(e.target.value)}
              />
              {/* Always there, so the hint is announced as it appears, to
                  someone who has already moved on from the box too. */}
              <div aria-live="polite">
                {emailHint ? (
                  <p id={emailHintId} className="mt-1 text-xs text-ink-muted">
                    {t.rich('didYouMean', {
                      email: emailHint,
                      suggestion: (chunks) => (
                        <button
                          type="button"
                          onClick={handleAcceptSuggestion}
                          className="font-medium text-brand underline"
                        >
                          {chunks}
                        </button>
                      ),
                    })}
                  </p>
                ) : null}
              </div>
              {emailRequired ? null : (
                <p id={emailHelpId} className="mt-1 text-xs text-ink-muted">
                  {t('emailHelp', { reminder: sendsReminder ? 'yes' : 'no' })}
                </p>
              )}
            </div>
            <NotesAndSpots
              notes={{ placeholder: t('notesPlaceholder') }}
              spots={
                askQuantity
                  ? {
                      // Stops an over-ask before it reaches the server. The
                      // count can be stale, so the server's check still
                      // decides. At least 1: once the slot has filled, a max
                      // of 0 would only add a browser bubble to the error
                      // already shown.
                      max: left === null ? undefined : Math.max(left, 1),
                      defaultValue: 1,
                      describedBy: showSpotsLeft ? spotsLeftId : undefined,
                    }
                  : undefined
              }
            />
            {error ? (
              <FormError ref={errorRef}>
                <p className="font-medium">{error.message}</p>
                {error.suggestion ? <p className="mt-1 text-xs">{error.suggestion}</p> : null}
                {error.seeAlternatives ? (
                  <div className="mt-1 text-xs">
                    <a
                      href={publicSignupPath(slug)}
                      className="inline-flex items-center font-medium underline max-sm:-my-2.5 max-sm:min-h-11"
                    >
                      {t('seeAlternatives')}
                    </a>
                  </div>
                ) : null}
              </FormError>
            ) : null}
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                className="flex-1 rounded-lg border border-surface-sunk px-4 py-3 text-sm font-medium transition disabled:opacity-50"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 rounded-lg bg-brand px-4 py-3 text-sm font-medium text-white transition hover:bg-brand-hover disabled:opacity-50"
              >
                {submitting ? t('signingUp') : t('confirm')}
              </button>
            </div>
          </form>
        )}
      </BottomSheet>
    </>
  );
}
