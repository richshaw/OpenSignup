import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ClientMessages } from '@/i18n/ClientMessages';
import { isShipped, type CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { messagesFor, type Translator } from '@/i18n/translator';
import { siteErrorNamespaces } from '@/i18n/site-words';
import { isBlankSlotValue } from '@/lib/blank-slot-value';
import { signUpForSlotPath } from '@/lib/participant-paths';
import { spotsLeft } from '@/lib/spot-counts';
import { willSendReminder } from '@/lib/reminder-eligibility';
import { Banner } from '@/components/banner';
import { COMMIT_DIALOG_NAMESPACES } from './client-namespaces';
import type CommitDialog from './commit-dialog';
import { NEW_TAB, NEW_TAB_NOTE_ID } from './new-tab';
import {
  ACTION_SIZING,
  capacityLabel,
  slotAccessibleName,
  slotContext,
  slotDisplayName,
  slotRefusal,
  formatGroupLabel,
} from './slot-format';
import { buildMetaSegments } from '@/lib/slot-label';
import { slotLayout, slotTitle } from './slot-groups';
import { SiteLine } from './site-line';
import type {
  KnownAs,
  OwnCommitment,
  SignupViewField,
  SignupViewSignup,
  SignupViewSlot,
} from './signup-view-types';
import type { SitePage } from './site-page';

export type { SignupViewField, SignupViewSlot };

interface SignupViewCommonProps {
  signup: SignupViewSignup;
  fields: SignupViewField[];
  groupByRef: string | null;
  slots: SignupViewSlot[];
  slug: string;
  /**
   * The language slot dates and times are read in: the signup's own
   * (`localeOfSignup`), worked out by each page that shows it.
   */
  locale: CatalogLocale;
  /** This browser's sign-ups here, oldest first. One slot can have several. */
  ownCommitments?: OwnCommitment[];
  /**
   * A site's own lines here (`loadSitePage`), or null for none: the signup's
   * page, its preview and its embed ask for them, and there are none when the
   * site has no `signupPage` or reading for it failed.
   */
  site?: SitePage | null;
}

/**
 * - 'live': real signup, real sign-up sheet (`Sheet`).
 * - 'preview': organizer-only preview (Build tab); Sign-up button is
 *   disabled and the preview banner explains why.
 * - 'showcase': marketing/example use (homepage); Sign-up button is rendered
 *   as an inert solid-blue span so the card matches a published signup
 *   visually. The wrapping context must convey that it's not real.
 * - 'embed': shown inside another website's page (`/s/[slug]/embed`), for
 *   looking only. Each Sign up is a link that opens the signup's own page in
 *   a new tab, with that slot's form open (`signUpForSlotPath`), so nobody
 *   signs up inside the frame and nothing in it changes anything.
 */
type SignupViewProps = SignupViewCommonProps &
  (
    | {
        mode: 'live';
        /**
         * The sign-up sheet, `./commit-dialog`'s CommitDialog, which only the
         * live page passes in. Imported here, it would be in the JavaScript of
         * every page that renders this view, the home page, the embed and the
         * preview included, which can never show it.
         */
        Sheet: typeof CommitDialog;
        /**
         * The slot whose sign-up form opens as the page loads, from the
         * page's address (`SIGN_UP_SLOT_PARAM`). Ignored unless that slot
         * can be signed up for: open, with a place left, and not already
         * this browser's (unless `another`).
         */
        openSlotId?: string | null;
        /**
         * The address also asks for another sign-up on that slot
         * (`ANOTHER_SIGN_UP_PARAM`): its row then has the form even when it is
         * already this browser's, in place of Edit, and the form asks the
         * server for another. The server decides whether there can be one.
         * Ignored while this browser's newest there is only held.
         */
        another?: boolean;
        /** Who this browser's sign-up on that slot is under, with `another`. */
        knownAs?: KnownAs | null;
      }
    | { mode: 'showcase' | 'embed' }
    | {
        mode: 'preview';
        /**
         * The language of the Preview banner and the disabled button's tip,
         * which are the organizer's, not the participants': the organizer
         * app's for the organizer looking (`localeOfOrganizer`).
         */
        organizerLocale: CatalogLocale;
        /** A site's own notice to the organizer, under the banner (`siteNoticeFor`). */
        notice?: ReactNode;
      }
  );

/** The Preview's tip, which describes each disabled Sign up button. One per page. */
const PREVIEW_TIP_ID = 'preview-sign-up-tip';

/**
 * The bars above the slots for the browser's own sign-ups: the text, which
 * names a slot, then a link. The link goes beside the text, or under it when
 * the longest word leaves no room for both, as one long word in a slot's name
 * ("Gemeindezentrum") does on a 320px phone. `break-words` breaks a word only
 * when it's wider than the whole bar.
 */
const OWN_BAR =
  'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-surface-sunk px-4 py-3 text-sm';
const OWN_BAR_TEXT = 'max-w-full flex-1 break-words';

/**
 * The group a slot's name starts with, or null when the signup isn't grouped
 * or the slot has no value for the group field: "(no date)" heads that group
 * on the page, but says nothing in a slot's name.
 */
function nameGroupFor(
  slot: SignupViewSlot,
  groupField: SignupViewField | null,
  locale: CatalogLocale,
  tSlot: Translator<'participant.slot'>,
): string | null {
  if (!groupField) return null;
  const raw = slot.values[groupField.ref];
  return isBlankSlotValue(raw) ? null : formatGroupLabel(groupField, raw, locale, tSlot);
}

export function SignupViewBody(props: SignupViewProps) {
  const { signup, fields, groupByRef, slots, slug, locale, mode, ownCommitments, site } = props;
  const t = getServerTranslator(locale, 'participant.signupView');
  const tSlot = getServerTranslator(locale, 'participant.slot');
  // The live row's Sign up is the dialog's, which reads these in the browser;
  // the Preview's disabled button and the showcase's stand-in say the same.
  const tDialog = getServerTranslator(locale, 'participant.dialog');
  const isPreview = mode === 'preview';
  const Sheet = props.mode === 'live' ? props.Sheet : null;
  const openSlotId = props.mode === 'live' ? (props.openSlotId ?? null) : null;
  const anotherSlotId = props.mode === 'live' && props.another ? openSlotId : null;
  const knownAs = props.mode === 'live' ? (props.knownAs ?? null) : null;
  // The Preview banner and the disabled button's tip are the organizer's, not
  // the participants': in the organizer app's language, and marked so where
  // the element allows, since a preview is otherwise in the signup's.
  const preview =
    props.mode === 'preview'
      ? {
          locale: props.organizerLocale,
          t: getServerTranslator(props.organizerLocale, 'organizer.preview'),
          notice: props.notice,
        }
      : null;
  const effectiveStatus = isPreview && signup.status === 'draft' ? 'open' : signup.status;
  const { groupField, groupRef, primary, primaryRef, groups } = slotLayout(
    fields,
    groupByRef,
    slots,
    locale,
    tSlot,
  );
  // The newest on each slot, since they come oldest first and the last one
  // stays: what a row's Edit opens. Its page links any others there.
  const ownBySlot = new Map((ownCommitments ?? []).map((c) => [c.slotId, c]));
  // The sign-ups that are final, which share one bar, and those only held,
  // which get one each: each may still go either way. The shared bar counts
  // slots, and opens the newest final one on the first.
  const finalOwn = (ownCommitments ?? []).filter((c) => !c.held);
  const heldOwn = (ownCommitments ?? []).filter((c) => c.held);
  const finalBySlot = new Map(finalOwn.map((c) => [c.slotId, c]));
  const firstOwn = [...finalBySlot.values()][0] ?? null;
  const ownSlotCount = finalBySlot.size;
  const ownName = (own: OwnCommitment) => {
    const slot = slots.find((s) => s.id === own.slotId);
    return slot
      ? slotDisplayName(
          nameGroupFor(slot, groupField, locale, tSlot),
          slotTitle(slot, primary, locale, t),
          buildMetaSegments({ fields, slot, primaryRef, groupRef, locale }),
        )
      : '';
  };
  const Title = mode === 'showcase' ? 'h2' : 'h1';
  // The sign-up sheet's line under Done leads to the home page, which is in
  // the site's languages only, so only a signup in one of them shows it: a
  // Swedish participant isn't sent to an English page. Decided here rather
  // than in the sheet, so the list of languages stays out of the browser's
  // JavaScript.
  const invite = isShipped('site', locale);
  // Whether an embed's rows link out to sign up: the line above the list says
  // where those links go, so it shows only when there's one to follow.
  const embedLinksOut =
    mode === 'embed' &&
    effectiveStatus === 'open' &&
    slots.some((s) => slotRefusal(s, true) === null);

  // Closing only stops new sign-ups: everyone keeps their place and can still
  // change or cancel it, so a returning participant sees these bars under the
  // Closed banner too. It doesn't end a hold either.
  const heldBars = heldOwn.map((own, i) => {
    // The same links on every bar, so each is described by its bar's text,
    // which names the slot. In the darker blue: the usual one is 4.3:1 on
    // this tint, under the 4.5:1 small text needs.
    const link = {
      'aria-describedby': `held-spot-${i}`,
      className: 'shrink-0 font-medium text-brand-hover hover:underline',
    };
    const edit = (
      <Link href={own.editUrl} {...link}>
        {t('editOrCancel')}
      </Link>
    );
    // A site's own words for the bar, in place of ours and of Finish.
    const siteBar = site && own.id ? site.bar(own.id, locale) : null;
    // A plain <a>: the site's page may be under another root layout.
    const next = siteBar ? (
      siteBar.link ? (
        <a href={siteBar.link.href} {...link}>
          {siteBar.link.label}
        </a>
      ) : null
    ) : own.next ? (
      <a href={own.next} {...link}>
        {t('finish')}
      </a>
    ) : null;
    return (
      <div key={own.editUrl} className={`${OWN_BAR} bg-warn/5`}>
        <span id={`held-spot-${i}`} className={OWN_BAR_TEXT}>
          {siteBar
            ? siteBar.text
            : t.rich('holding', {
                name: ownName(own),
                b: (chunks) => <span className="font-medium">{chunks}</span>,
                slot: (chunks) => <span className="font-medium text-ink">{chunks}</span>,
              })}
        </span>
        {next ? (
          // Two links leave the text no room beside them on a phone, so there
          // they go under it together.
          <span className="flex w-full flex-wrap gap-x-3 gap-y-1 sm:w-auto">
            {next}
            {edit}
          </span>
        ) : (
          edit
        )}
      </div>
    );
  });
  const signedUpBar = firstOwn ? (
    <div className={`${OWN_BAR} bg-success/5`}>
      <span className={OWN_BAR_TEXT}>
        {t.rich('signedUp', {
          count: ownSlotCount,
          name: ownName(firstOwn),
          b: (chunks) => <span className="font-medium">{chunks}</span>,
          slot: (chunks) => <span className="font-medium text-ink">{chunks}</span>,
        })}
      </span>
      <Link href={firstOwn.editUrl} className="shrink-0 font-medium text-brand hover:underline">
        {ownSlotCount === 1 ? t('editOrCancel') : t('manage')}
      </Link>
    </div>
  ) : null;

  const view = (
    <>
      {preview ? (
        // A wrapper for its language, rather than a prop on the shared
        // Banner, so the organizer pages' banners stay byte for byte as they
        // were. It lays out as the banner alone would.
        <div lang={preview.locale}>
          <Banner
            kind="preview"
            title={preview.t('title')}
            body={preview.t('body', { status: signup.status })}
          />
          {preview.notice ? <div className="mt-4">{preview.notice}</div> : null}
        </div>
      ) : effectiveStatus === 'closed' ? (
        <>
          <Banner
            kind="closed"
            title={t('closedBanner.title')}
            body={
              firstOwn
                ? t('closedBanner.keepsYours', { count: finalOwn.length })
                : t('closedBanner.body')
            }
          />
          {heldBars}
          {signedUpBar}
        </>
      ) : (
        <>
          {heldBars}
          {signedUpBar}
        </>
      )}

      <header className="space-y-2">
        {/* On /s/[slug] this title *is* the page heading, so it's an h1. In
            'showcase' mode the card is embedded in a page that already has its
            own h1 (the marketing headline), and a second h1 is an SEO defect —
            demote to h2 there. Styling is identical either way. */}
        <Title className="text-3xl font-semibold tracking-tight [overflow-wrap:anywhere]">
          {signup.title}
        </Title>
        <SiteLine>{site?.underTitle(locale, mode === 'embed')}</SiteLine>
        {signup.description ? (
          <p className="whitespace-pre-line text-ink-muted [overflow-wrap:anywhere]">
            {signup.description}
          </p>
        ) : null}
      </header>

      {embedLinksOut ? (
        // Said once above the list, where everyone sees it before choosing, as
        // GOV.UK advises for a list of links that open a new tab; each link
        // also says it to screen readers (NEW_TAB).
        <p className="flex items-start gap-1.5 text-sm text-ink-muted">
          {/* On the first line's middle, should the sentence wrap. */}
          <ArrowUpRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t('embedHint')}
        </p>
      ) : null}

      <div className="flex flex-col gap-7">
        {groups.map((group) => (
          <section key={group.key} className="flex flex-col gap-2.5">
            {groupField ? (
              <h2 className="break-words text-lg font-semibold tracking-tight text-ink">
                {group.label}
              </h2>
            ) : null}
            <ul className="overflow-hidden rounded-lg border border-surface-sunk bg-white">
              {group.slots.map((slot, idx) => {
                const left = spotsLeft(slot.capacity, slot.committed);
                const refusal = slotRefusal(slot, effectiveStatus === 'open');
                const closed = refusal !== null;
                const title = slotTitle(slot, primary, locale, t);
                const meta = buildMetaSegments({ fields, slot, primaryRef, groupRef, locale });
                const own = ownBySlot.get(slot.id) ?? null;
                const isOwn = own !== null;
                // Not while their newest there is only held: the server refuses
                // another until that one is settled, so the row stays on Edit.
                const another = slot.id === anotherSlotId && !closed && !own?.held;
                // A closed row says "Closed", "Full" or "Held", and "2 left" beside it
                // would offer spots nobody can take.
                const count = closed
                  ? { text: '', sr: null }
                  : capacityLabel(slot.committed, slot.capacity, tSlot);
                const actionName = slotAccessibleName(group.label || null, title, meta);
                const nameGroup = nameGroupFor(slot, groupField, locale, tSlot);
                const linksOut = mode === 'embed' && !closed && !isOwn;
                const siteLine = site?.onSlot(slot.id, locale, mode === 'embed') ?? null;
                return (
                  <li
                    key={slot.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 sm:gap-4 sm:px-[18px] sm:py-3 ${
                      idx > 0 ? 'border-t border-surface-sunk' : ''
                    } ${own ? (own.held ? 'bg-warn/5' : 'bg-success/5') : ''} ${
                      linksOut ? 'group relative transition hover:bg-surface-raised' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      {/* Two lines, not `truncate`: the part a long name cut
                          off was usually what to bring ("a dozen"), and two is
                          enough on a 390px phone without one pasted paragraph
                          pushing the rest of the sheet down. */}
                      <p className="line-clamp-2 break-words text-[15px] font-medium tracking-tight">
                        {title}
                      </p>
                      {meta.length ? (
                        // Wrapped, not `truncate`. The fixed right rail left
                        // ~160px for text at 390px, so one clamped line dropped
                        // the last segment — usually the location — from every
                        // row. The title above clamps at two lines for the same
                        // reason.
                        //
                        // Three lines below `sm`, because a row that also shows
                        // a count has a third column competing for a 360px
                        // screen and two lines still clipped the location. This
                        // is a ceiling, not a height: short meta still wraps to
                        // one line.
                        <p className="line-clamp-3 text-sm text-ink-muted sm:line-clamp-2">
                          {meta.join(' · ')}
                        </p>
                      ) : null}
                      {siteLine !== null ? (
                        // A site's own line, which on a held slot says what
                        // "It may open again." would.
                        <SiteLine>{siteLine}</SiteLine>
                      ) : refusal === 'held' && !isOwn ? (
                        <p className="text-sm text-ink-muted">{t('mayOpen')}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {count.text ? (
                        // `min-w`, not `w`: a fixed 36px column clipped "10/12".
                        <span className="min-w-9 text-right text-sm tabular-nums text-ink-muted">
                          <span aria-hidden="true">{count.text}</span>
                          <span className="sr-only">{count.sr}</span>
                        </span>
                      ) : null}
                      <div className="flex">
                        {own && !another ? (
                          <Link
                            href={own.editUrl}
                            aria-label={t('editFor', { slot: actionName })}
                            className={`${ACTION_SIZING} border border-surface-sunk bg-white font-medium transition hover:bg-surface-raised`}
                          >
                            {t('edit')}
                          </Link>
                        ) : closed ? (
                          <span className={`${ACTION_SIZING} font-medium text-ink-soft`}>
                            {t(refusal)}
                          </span>
                        ) : preview ? (
                          // The button's name and text are the participants',
                          // in the signup's language. Its tip is the
                          // organizer's: a mouse gets it from `title`, which
                          // can't carry a language of its own, and screen
                          // readers from PREVIEW_TIP_ID, which does.
                          <button
                            type="button"
                            disabled
                            title={preview.t('signUpDisabled', { status: signup.status })}
                            aria-label={tDialog('signUpFor', { slot: actionName })}
                            aria-describedby={PREVIEW_TIP_ID}
                            className={`${ACTION_SIZING} cursor-not-allowed bg-brand font-medium text-white opacity-60`}
                          >
                            {tDialog('signUp')}
                          </button>
                        ) : mode === 'showcase' ? (
                          <span className={`${ACTION_SIZING} bg-brand font-medium text-white`}>
                            {tDialog('signUp')}
                          </span>
                        ) : mode === 'embed' ? (
                          // A plain link, not next/link: prefetching the
                          // signup's page from every website it's shown on
                          // would render it for nobody. A link's look, not
                          // the sheet's solid button, and the whole row is it
                          // (`after:`): it goes to the signup's page rather
                          // than signing anyone up here. ACTION_SIZING's
                          // height, but a minimum width, so the arrow fits
                          // beside a longer word.
                          <a
                            href={signUpForSlotPath(slug, slot.id)}
                            aria-label={tDialog('signUpFor', { slot: actionName })}
                            className="inline-flex min-h-11 min-w-20 items-center justify-center gap-1 whitespace-nowrap rounded-lg text-sm font-medium text-brand after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand group-hover:underline sm:min-h-9 sm:min-w-24"
                            {...NEW_TAB}
                          >
                            {tDialog('signUp')}
                            <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
                          </a>
                        ) : Sheet ? (
                          <Sheet
                            slotId={slot.id}
                            slotTitle={title}
                            actionName={actionName}
                            slotName={slotDisplayName(nameGroup, title, meta)}
                            slotContext={slotContext(nameGroup, meta)}
                            slotAt={slot.slotAt}
                            slotHasTime={slot.hasTime}
                            slotEndAt={slot.endAt}
                            spotsLeft={left}
                            capacity={slot.capacity}
                            signupTitle={signup.title}
                            slug={slug}
                            requireEmail={
                              signup.requireEmail || (site?.needsEmail(slot.id) ?? false)
                            }
                            sendsReminder={willSendReminder({
                              sendReminders: signup.sendReminders,
                              slotAt: slot.slotAt ? new Date(slot.slotAt) : null,
                            })}
                            invite={invite}
                            openOnLoad={slot.id === openSlotId}
                            another={another || undefined}
                            knownAs={another ? knownAs : null}
                            {...(site ? { site: { data: site.data } } : {})}
                          />
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {mode === 'embed' ? (
        // What every link out of an embed is described by (NEW_TAB).
        <p id={NEW_TAB_NOTE_ID} hidden>
          {t('opensInNewTab')}
        </p>
      ) : null}
      {preview ? (
        // The disabled Sign up buttons' tip, as their description: in the
        // organizer's language and marked with it, which their `title`
        // can't be. Hidden, since a mouse gets the same words from the title.
        <p id={PREVIEW_TIP_ID} lang={preview.locale} hidden>
          {preview.t('signUpDisabled', { status: signup.status })}
        </p>
      ) : null}
    </>
  );
  const siteMessages = site?.messages ?? [];
  if (mode !== 'live') {
    // A site's lines may read their words in the browser on these pages too.
    return siteMessages.length ? (
      <ClientMessages locale={locale} messages={messagesFor(locale, siteMessages)}>
        {view}
      </ClientMessages>
    ) : (
      view
    );
  }
  // The sign-up dialog's text, which it reads in the browser: only the live
  // page has the dialog, and the messages go into the page with it.
  return (
    <ClientMessages
      locale={locale}
      messages={messagesFor(locale, [
        ...COMMIT_DIALOG_NAMESPACES,
        ...siteErrorNamespaces('participant'),
        ...siteMessages,
      ])}
    >
      {view}
    </ClientMessages>
  );
}

export default function SignupView(props: SignupViewProps) {
  return (
    <div className="container-tight flex flex-col gap-7">
      <SignupViewBody {...props} />
    </div>
  );
}
