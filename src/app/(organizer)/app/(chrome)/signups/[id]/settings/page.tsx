import { requireOrganizerSession, toActor } from '@/auth/session';
import { AsyncSubmitButton } from '@/components/ui/async-submit-button';
import { SavedNotice } from '@/components/ui/save-notice';
import { LanguageRadios } from '@/components/ui/language-radios';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import type { Translator } from '@/i18n/translator';
import { localeOfOrganizer, localeOfSignup, offersLanguageChoice } from '@/i18n/locale';
import { refusalFromQuery } from '@/lib/organizer-errors';
import { DATE_INPUT_MAX, DATE_INPUT_MIN, findReminderFields } from '@/lib/reminder-fields';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import { runAgainEntryPoint, type RunAgainEntryPoint } from '@/lib/run-again';
import { todayUtc } from '@/lib/shift-dates';
import { TITLE_MAX_LENGTH, TITLE_MIN_LENGTH } from '@/lib/signup-limits';
import { requiresEmail, sendsReminders, showsNamesAndNotes } from '@/schemas/signups';
import { loadSignupForOrganizer } from '@/services/signups.cached';
import { trackOrganizerView } from '@/lib/view-tracker';
import { FormError } from '@/components/ui/form-error';
import { RefusalInView } from '@/components/ui/refusal-in-view';
import { copySignupAction, saveSignupSettingsAction } from '../actions';
import { copyDates, type CopyDates } from './copy-dates';
import {
  copyRefusal,
  copyTyped,
  type CopyRefusal,
  type CopyRefusalQuery,
  type CopyTyped,
} from '@/lib/copy-refusal';
import { DeleteSignupForm } from './delete-signup-form';

type PageParams = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; via?: string } & CopyRefusalQuery>;
};

export default async function SettingsTab({ params, searchParams }: PageParams) {
  const { id } = await params;
  const { error, saved, via: viaQuery, ...copyQuery } = await searchParams;
  const session = await requireOrganizerSession();
  const result = await loadSignupForOrganizer(toActor(session), id);
  if (!result.ok) return null;
  const sig = result.value;
  const requireEmail = requiresEmail(sig.settings);
  const namesShown = showsNamesAndNotes(sig.settings);
  // The field reminders count from, or null when the slots have no date.
  const { dateField } = findReminderFields(sig.settings, sig.fields);
  const reminders = dateField ? { on: sendsReminders(sig.settings), label: dateField.label } : null;

  // The tab is in the organizer's language. A refused save or delete comes
  // back as its code, worded here.
  const locale = localeOfOrganizer(session);
  const t = getServerTranslator(locale, 'organizer.signupSettings');
  const savedText = getServerTranslator(locale, 'organizer.saveNotice')('saved');
  const errors = getServerTranslator(locale, 'organizer.errors');
  const refusal = refusalFromQuery(errors, error);
  const copyRefused = copyRefusal(errors, copyQuery);
  // Where Run it again was chosen, on a finished signup (`runAgainPath`), if
  // the organizer came that way: the card sends it with the copy. The view
  // records it too, so the visits it brings can be set against the copies
  // made, but not again on the way back from a refused copy.
  const via = runAgainEntryPoint(viaQuery);
  await trackOrganizerView({
    actor: toActor(session),
    signupId: sig.id,
    workspaceId: sig.workspaceId,
    eventType: 'signup.editor_opened',
    payload: { section: 'settings', ...(via && !copyRefused ? { via } : {}) },
  });

  // Reminders are configured on the date field itself, in the Build tab's
  // field editor, so there's one switch (#200). This tab only says whether
  // they're on and where to change them (#592), since it's where organizers
  // look. Otherwise it keeps what has no better home: whether the sign-up
  // form asks for an email, the signup's language once there's a choice,
  // whether the signup's page lists who signed up, making a copy to run it
  // again, and deletion. The first three are one form
  // with one Save (#899's tophat: with a Save on each card, saving one dropped
  // an unsaved change in the other without a word).
  const current = signupLanguage(sig.settings.locale);
  return (
    <section className="max-w-2xl space-y-6">
      {refusal ? <FormError>{refusal}</FormError> : null}
      {/* A plain form, so this tab adds no script of its own. Keyed on the
          stored values, so after a save the choices shown are the saved ones.
          Gap, not space-y: the server's render starts the form with React's
          hidden action inputs and a client render doesn't, so sibling margins
          moved the first section 4px after a save. Each choice also sends the
          value it was shown with, so Save sends only what changed
          (`saveSignupSettingsAction`). */}
      <form
        key={`${requireEmail}-${namesShown}-${current ?? ''}`}
        action={saveSignupSettingsAction.bind(null, id)}
        className="flex flex-col gap-4 rounded-xl border border-surface-sunk bg-white p-6"
      >
        <section aria-labelledby="signup-form-heading" className="space-y-3">
          <h2 id="signup-form-heading" className="text-sm font-semibold">
            {t('signupForm.title')}
          </h2>
          {/* Each choice has its own line, and CSS shows the one picked, so it
              follows the radio before a save with no script. A screen reader
              hears each line with its own radio. */}
          <fieldset className="group">
            <legend className="text-sm font-medium">{t('signupForm.askForEmail')}</legend>
            <input
              type="hidden"
              name="requireEmailShown"
              value={requireEmail ? 'required' : 'optional'}
            />
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="requireEmail"
                  value="required"
                  defaultChecked={requireEmail}
                  aria-describedby="require-email-required-help"
                  className="h-4 w-4 accent-brand"
                />
                {t('signupForm.required')}
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  id="require-email-optional"
                  type="radio"
                  name="requireEmail"
                  value="optional"
                  defaultChecked={!requireEmail}
                  aria-describedby="require-email-optional-help"
                  className="h-4 w-4 accent-brand"
                />
                {t('signupForm.optional')}
              </label>
            </div>
            <p
              id="require-email-required-help"
              className="mt-2 text-sm text-ink-muted group-has-[#require-email-optional:checked]:hidden"
            >
              {reminders?.on
                ? t('signupForm.requiredHelpReminders', { hours: REMINDER_LEAD_HOURS })
                : t('signupForm.requiredHelp')}
            </p>
            <p
              id="require-email-optional-help"
              className="mt-2 hidden text-sm text-ink-muted group-has-[#require-email-optional:checked]:block"
            >
              {t('signupForm.optionalHelp')}
            </p>
          </fieldset>
        </section>
        <NamesOnPageSection shown={namesShown} t={t} />
        {current ? <SignupLanguageSection current={current} t={t} /> : null}
        <div className="flex flex-wrap items-center gap-3">
          <AsyncSubmitButton
            loadingLabel={t('saving')}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:brightness-90"
          >
            {t('save')}
          </AsyncSubmitButton>
          {saved === '1' ? <SavedNotice role="status">{savedText}</SavedNotice> : null}
        </div>
      </form>
      <section
        aria-labelledby="reminders-heading"
        className="space-y-1 rounded-xl border border-surface-sunk bg-white p-6"
      >
        <h2 id="reminders-heading" className="text-sm font-semibold">
          {t('reminders.title')}
        </h2>
        <p className="text-sm text-ink-muted">
          {reminders === null
            ? t('reminders.none')
            : reminders.on
              ? t('reminders.on', { hours: REMINDER_LEAD_HOURS, label: reminders.label })
              : t('reminders.off', { label: reminders.label })}
        </p>
      </section>
      <CopySignupCard
        signupId={id}
        title={sig.title}
        dates={copyDates(sig.slots, sig.fields, locale, todayUtc())}
        refusal={copyRefused}
        typed={copyTyped(copyQuery)}
        via={via}
        t={t}
      />
      <section
        aria-labelledby="delete-signup-heading"
        className="space-y-3 rounded-xl border border-danger/30 bg-danger/5 p-6"
      >
        <div>
          <h2 id="delete-signup-heading" className="text-sm font-semibold text-danger">
            {t('delete.title')}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{t('delete.body')}</p>
        </div>
        {/* A client component, so it takes its words as props and the page
            sends no messages to the browser. */}
        <DeleteSignupForm
          signupId={id}
          text={{
            start: t('delete.start'),
            label: t('delete.label'),
            question: t('delete.question'),
            confirm: t('delete.confirm'),
            deleting: t('delete.deleting'),
            cancel: t('delete.cancel'),
          }}
        />
      </section>
    </section>
  );
}

/**
 * The language the Settings tab shows as the signup's: the one its pages use
 * (`localeOfSignup`), so a signup with no language of its own, or one that has
 * since left the list, shows the instance's, and the choice shown is always
 * one that saves. None while one language has shipped to participants:
 * there's nothing to choose, so the tab has no "Signup language".
 */
function signupLanguage(stored: unknown): CatalogLocale | null {
  return offersLanguageChoice() ? localeOfSignup(stored) : null;
}

/**
 * The Settings tab's "Show who signed up for each slot": whether the signup's
 * page lists, under each slot, the name and note of everyone holding it
 * (`showNamesAndNotes`), a section of the tab's one form, saved by its Save.
 * Hidden unless the organizer turns it on. As with "Ask for an email address",
 * each choice has its own help line, and CSS shows the one picked.
 */
function NamesOnPageSection({
  shown,
  t,
}: {
  shown: boolean;
  t: Translator<'organizer.signupSettings'>;
}) {
  return (
    <section
      aria-labelledby="names-on-page-heading"
      className="space-y-3 border-t border-surface-sunk pt-4"
    >
      <h2 id="names-on-page-heading" className="text-sm font-semibold">
        {t('namesOnPage.title')}
      </h2>
      <fieldset className="group">
        <legend className="text-sm font-medium">{t('namesOnPage.legend')}</legend>
        <input type="hidden" name="showNamesAndNotesShown" value={shown ? 'shown' : 'hidden'} />
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name="showNamesAndNotes"
              value="hidden"
              defaultChecked={!shown}
              aria-describedby="names-on-page-hidden-help"
              className="h-4 w-4 accent-brand"
            />
            {t('namesOnPage.hidden')}
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              id="names-on-page-shown"
              type="radio"
              name="showNamesAndNotes"
              value="shown"
              defaultChecked={shown}
              aria-describedby="names-on-page-shown-help"
              className="h-4 w-4 accent-brand"
            />
            {t('namesOnPage.shown')}
          </label>
        </div>
        <p
          id="names-on-page-hidden-help"
          className="mt-2 text-sm text-ink-muted group-has-[#names-on-page-shown:checked]:hidden"
        >
          {t('namesOnPage.hiddenHelp')}
        </p>
        <p
          id="names-on-page-shown-help"
          className="mt-2 hidden text-sm text-ink-muted group-has-[#names-on-page-shown:checked]:block"
        >
          {t('namesOnPage.shownHelp')}
        </p>
      </fieldset>
    </section>
  );
}

/**
 * The Settings tab's "Signup language": the language the signup's page and
 * emails use, a section of the tab's one form, saved by its Save. Each
 * language is named in itself (English, Svenska), so the organizer finds
 * theirs whatever language the rest of the tab is in; its own words are in
 * the organizer's (`t`).
 */
function SignupLanguageSection({
  current,
  t,
}: {
  /** The language shown as chosen (`signupLanguage`). */
  current: CatalogLocale;
  t: Translator<'organizer.signupSettings'>;
}) {
  return (
    <section
      aria-labelledby="signup-language-heading"
      className="space-y-3 border-t border-surface-sunk pt-4"
    >
      <h2 id="signup-language-heading" className="text-sm font-semibold">
        {t('language.title')}
      </h2>
      <fieldset>
        <legend className="text-sm font-medium">{t('language.legend')}</legend>
        <input type="hidden" name="localeShown" value={current} />
        <LanguageRadios current={current} describedBy="signup-language-help" />
        <p id="signup-language-help" className="mt-2 text-sm text-ink-muted">
          {t('language.help')}
        </p>
      </fieldset>
    </section>
  );
}

/** A date box's input, like the New signup form's title box. */
const BOX =
  'focus:border-brand focus:ring-brand w-full rounded-lg border border-surface-sunk bg-white px-4 py-3 shadow-sm focus:outline-none focus:ring-1';

/**
 * Run it again: Make a copy, a new draft of this signup to run it again
 * (`copySignupAction`). A plain form of its own, apart from the tab's Save,
 * so it works before any script has loaded. New title starts as this
 * signup's, named "new" so the copy gets a name of its own. New first date
 * shows only when a slot has a date to move (`dates`), with where the dates
 * start now and their weekday under it, to pick against; left blank, the
 * dates stay. When every date has passed, that line says so in the warning
 * colour, since a copy left as it is would open with last time's dates. A day
 * before today is refused (`copySignup`).
 *
 * A refused copy comes back here with its code, worded in `refusal`, and
 * with what was typed (`typed`), which the boxes show again. The form is
 * keyed on both, so it's built afresh with them rather than keeping, or
 * resetting to, what it showed before. A first date that has passed is said
 * under its box, which it describes; any other refusal at the top of the
 * card. The refusal line is the card's one bit of script (`RefusalInView`):
 * the card is far down the tab, and after the action's redirect in the
 * browser the address has lost its `#use-again`, so the line brings the card
 * into view and takes the focus itself.
 *
 * A viewer sees it as they see the rest of the tab, and is refused on
 * pressing it, with the line every screen gives a viewer.
 *
 * Reached by Run it again (`via`), the New title box takes the focus, since
 * the organizer came here to make a copy, and the form sends `via` with it.
 * Back from a refused copy, the refusal line takes the focus instead
 * (`RefusalInView`), so it is read first.
 */
function CopySignupCard({
  signupId,
  title,
  dates,
  refusal,
  typed,
  via,
  t,
}: {
  signupId: string;
  title: string;
  dates: CopyDates | null;
  refusal: CopyRefusal | null;
  typed: CopyTyped;
  via: RunAgainEntryPoint | undefined;
  t: Translator<'organizer.signupSettings'>;
}) {
  // A refusal about the first date goes under its box, while there is one.
  const atFirstDate = refusal?.box === 'firstDate' && dates !== null;
  return (
    <section
      id="use-again"
      aria-labelledby="copy-signup-heading"
      className="scroll-mt-4 space-y-4 rounded-xl border border-surface-sunk bg-white p-6"
    >
      <div>
        <h2 id="copy-signup-heading" className="text-sm font-semibold">
          {t('copy.title')}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">{t('copy.body')}</p>
      </div>
      {refusal && !atFirstDate ? (
        <RefusalInView anchorId="use-again">
          <FormError>{refusal.text}</FormError>
        </RefusalInView>
      ) : null}
      <form
        key={`${refusal?.text ?? ''}|${typed.title ?? ''}|${typed.firstDate ?? ''}`}
        action={copySignupAction.bind(null, signupId)}
        className="flex flex-col gap-4"
      >
        {via ? <input type="hidden" name="via" value={via} /> : null}
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t('copy.titleLabel')}</span>
          {/* React focuses it as it mounts it in the browser, which it does
              on the way in from another page or tab, as every Run it again
              is a link within the app. Keyed on `via`, so choosing Run it
              again on this tab mounts it again too. Best effort: on a full
              page load (a new tab, a reload) the browser scrolls to the card
              but leaves the focus where it was, since it skips autofocus on
              an address with a #fragment and React doesn't focus while
              hydrating; and the same Run it again chosen twice in a row
              mounts nothing new. */}
          <input
            key={via ?? ''}
            name="title"
            required
            minLength={TITLE_MIN_LENGTH}
            maxLength={TITLE_MAX_LENGTH}
            defaultValue={typed.title ?? title}
            autoFocus={via !== undefined && refusal === null}
            className={BOX}
          />
        </label>
        {dates ? (
          <div>
            <label htmlFor="copy-first-date" className="mb-1 block text-sm font-medium">
              {t('copy.firstDate')}
            </label>
            <input
              id="copy-first-date"
              type="date"
              name="firstDate"
              min={DATE_INPUT_MIN}
              max={DATE_INPUT_MAX}
              defaultValue={typed.firstDate ?? ''}
              aria-invalid={atFirstDate || undefined}
              aria-describedby={
                atFirstDate
                  ? 'copy-first-date-refusal copy-first-date-help'
                  : 'copy-first-date-help'
              }
              className={`${BOX} sm:w-auto`}
            />
            {atFirstDate ? (
              <div className="mt-2">
                <RefusalInView anchorId="use-again">
                  <FormError>
                    <span id="copy-first-date-refusal">{refusal.text}</span>
                  </FormError>
                </RefusalInView>
              </div>
            ) : null}
            <p
              id="copy-first-date-help"
              className={`mt-2 text-sm ${dates.passed ? 'text-warn' : 'text-ink-muted'}`}
            >
              {t('copy.firstDateHelp', {
                first: dates.first,
                weekday: dates.weekday,
                passed: dates.passed ? 'yes' : 'no',
              })}
            </p>
          </div>
        ) : null}
        <div>
          <AsyncSubmitButton
            loadingLabel={t('copy.submitting')}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:brightness-90"
          >
            {t('copy.submit')}
          </AsyncSubmitButton>
        </div>
      </form>
    </section>
  );
}
