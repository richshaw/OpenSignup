'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/db/client';
import { requireOrganizerSession, toActor } from '@/auth/session';
import type { CatalogLocale } from '@/i18n/config';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { sitePublishWords, siteWords } from '@/i18n/site-words';
import type { StatusRefusal } from '@/components/signup/StatusActionForm';
import { refusalAsResult, type ServiceError } from '@/lib/errors';
import { refusalQuery } from '@/lib/organizer-errors';
import { requireOrganizer, requireWorkspaceWrite } from '@/lib/policy';
import {
  checkBeforePublish,
  publishCheckCopy,
  publishCheckTarget,
  readPublishAnswer,
  sitePublishAnswer,
  sitePublishRefusal,
  type PublishCheckAnswer,
} from '@/lib/publish-check';
import { DASHBOARD_PATH, signupTabPath } from '@/lib/organizer-paths';
import { runAgainEntryPoint } from '@/lib/run-again';
import { closeSignupQuestion, spotCounts } from '@/lib/spot-counts';
import { removeCommitment } from '@/services/commitments';
import { copySignup } from '@/services/copy-signup';
import {
  closeSignup,
  deleteSignup,
  getSignupForOrganizer,
  publishSignup,
  recordPublishCheck,
  reopenSignup,
  updateSignup,
} from '@/services/signups';
import { isSitePath } from '@/services/site-rules';
import { publishAnswers } from '@/site/publish-answers';
import { removeRefusal } from './responses/remove-refusal';
import { copyRefusalPath } from '@/lib/copy-refusal';
import { siteRefusalLine } from './site-refusal-line';
import { statusRefusal } from './status-refusal';

function revalidateSignup(id: string) {
  revalidatePath(`/app/signups/${id}`, 'layout');
}

async function requireActor() {
  return toActor(await requireOrganizerSession());
}

/** Who is acting, and the language their screens are in, for what the header shows. */
async function requireActorIn() {
  const session = await requireOrganizerSession();
  return { actor: toActor(session), locale: localeOfOrganizer(session) };
}

/**
 * What to tell the organizer, in `locale`: the site's words when its own rule
 * refused and it has some (`sitePublishRefusal`), else `statusRefusal`'s line.
 */
function refusal(
  error: ServiceError,
  change: 'publish' | 'close' | 'reopen',
  locale: CatalogLocale,
): StatusRefusal {
  const bySite = sitePublishRefusal(sitePublishWords(locale), error.details);
  if (bySite) return { error: siteRefusalLine(bySite) };
  return {
    error: statusRefusal(error, change, {
      signup: getServerTranslator(locale, 'organizer.signup.refusal'),
      errors: getServerTranslator(locale, 'organizer.errors'),
    }),
  };
}

/**
 * The header's Publish, Close signup and Reopen signup. A refusal (a
 * viewer's role, a signup already published, closed or reopened in another
 * tab) returns what to tell the organizer, and revalidates nothing. It shows
 * under the header on a computer for Publish and Reopen signup, in Close
 * signup's panel, and by the button on a phone.
 *
 * All three stay on the tab they were pressed on and re-render the layout.
 * Publish says it published, which is what opens the header's share panel:
 * an answer to this press, not a flag in the URL, so a reload or a shared
 * link never opens it again. Reopen opens no panel: the link was shared when
 * the signup was first published.
 *
 * Publish first checks a draft as it's stored (the header has saved the Build
 * tab's edits by then): no slots, no fields or every slot empty answers with
 * the check and publishes nothing. A slot saying "TBD" publishes: the
 * organizer may mean it. The check
 * reads without a lock, so an edit landing between it and the publish (from
 * another tab, or an AI assistant) isn't checked: a narrow
 * race, and what's published is what the page then shows. A viewer is
 * refused before anything is checked. A signup that isn't a draft goes
 * straight to the service, which says it changed since the page loaded. The
 * service doesn't check; the MCP tool and the REST API publish without it.
 *
 * The service does ask the site's own rule (`src/site/publish-rule.ts`), last.
 * Its refusal shows in the check's panel, in the site's words, or as a general
 * line when the site has none for it. When the panel asks something, the button
 * pressed there comes back in `form` as `answer`: the site stores it
 * (`src/site/publish-answers.ts`), then this publishes, or goes to the page the
 * site names.
 */
export async function publishAction(
  signupId: string,
  form?: FormData,
): Promise<StatusRefusal | { published: true } | PublishCheckAnswer> {
  const { actor, locale } = await requireActorIn();
  const db = getDb();
  const read = await refusalAsResult(async () => {
    const loaded = await getSignupForOrganizer(db, actor, signupId);
    if (loaded.ok) requireWorkspaceWrite(actor, loaded.value.workspaceId);
    return loaded;
  });
  if (!read.ok) return refusal(read.error, 'publish', locale);
  if (read.value.status === 'draft') {
    const check = checkBeforePublish(read.value);
    if (check) {
      // #525's count of refused publishes, now that the service doesn't see these.
      await recordPublishCheck(db, actor, read.value, check);
      const copy = publishCheckCopy(check, getServerTranslator(locale, 'organizer.signup.check'));
      return { check, copy, target: publishCheckTarget(check) };
    }
    const answer = publishAnswers
      ? readPublishAnswer(form?.get('answer'), publishAnswers.buttons)
      : null;
    if (publishAnswers && answer) {
      requireOrganizer(actor); // for its type: the guard above refuses anyone else
      const { give } = publishAnswers;
      const given = await refusalAsResult(() =>
        give(db, { signupId, ...answer, organizer: actor }),
      );
      if (!given.ok) return refusal(given.error, 'publish', locale);
      // What it answered shows on the signup's pages, published or not.
      revalidateSignup(signupId);
      const { goTo } = given.value;
      if (goTo !== undefined) {
        if (!isSitePath(goTo)) {
          throw new Error(`a site's publish answer needs a goTo on this site, not ${goTo}`);
        }
        redirect(goTo);
      }
    }
  }
  const result = await refusalAsResult(() => publishSignup(db, actor, signupId));
  if (!result.ok) {
    const bySite = sitePublishRefusal(sitePublishWords(locale), result.error.details);
    return bySite
      ? sitePublishAnswer(
          bySite,
          getServerTranslator(locale, 'organizer.signup.check'),
          publishAnswers?.buttons[bySite.name],
        )
      : refusal(result.error, 'publish', locale);
  }
  revalidateSignup(signupId);
  return { published: true };
}

export async function closeAction(signupId: string): Promise<StatusRefusal | null> {
  const { actor, locale } = await requireActorIn();
  const result = await refusalAsResult(() => closeSignup(getDb(), actor, signupId));
  if (!result.ok) return refusal(result.error, 'close', locale);
  revalidateSignup(signupId);
  return null;
}

export async function reopenAction(signupId: string): Promise<StatusRefusal | null> {
  const { actor, locale } = await requireActorIn();
  const result = await refusalAsResult(() => reopenSignup(getDb(), actor, signupId));
  if (!result.ok) return refusal(result.error, 'reopen', locale);
  revalidateSignup(signupId);
  return null;
}

/**
 * What Close signup asks, from the spots taken now. The question the header
 * has is from when the page loaded, and switching tabs doesn't reload it, so
 * the ⋯ menu asks for this as it opens. It only reads: nothing is revalidated,
 * so the page isn't rendered again and records no view. A refusal comes back
 * like Close signup's, and the menu keeps the question it has.
 */
export async function closeQuestionAction(
  signupId: string,
): Promise<{ question: string } | StatusRefusal> {
  const { actor, locale } = await requireActorIn();
  const result = await refusalAsResult(() =>
    getSignupForOrganizer(getDb(), actor, signupId, { includeFilled: true }),
  );
  if (!result.ok) return refusal(result.error, 'close', locale);
  const { slots, committedBySlot } = result.value;
  const t = getServerTranslator(locale, 'organizer.signup.close');
  return { question: closeSignupQuestion(spotCounts(slots, committedBySlot ?? {}), t) };
}

/**
 * The Settings tab's Save. One form holds "Ask for an email address" and,
 * once a second language has shipped to participants, "Signup language", so
 * one Save keeps both (#899's tophat: with a Save on each card, saving one
 * dropped an unsaved change in the other without a word).
 *
 * Each choice comes with the value the tab showed it with (`…Shown`), and only
 * a choice the organizer changed is sent, as the Build tab sends only the
 * setting it changed (#314): so a Save doesn't put back a language that
 * account Settings' switch or an AI assistant changed after the tab loaded,
 * or store the instance's language on a signup that has none of its own.
 * `updateSignup` merges what's sent over the stored settings, and refuses a
 * language that hasn't shipped. A Save that changed nothing still goes
 * through it, so a viewer is refused rather than told it saved.
 *
 * Anything but Optional is Required, the default. A form that showed the
 * language choice but sends no language sends an empty string, which is
 * refused: null would clear the stored language and still say it saved.
 *
 * Comes back to the tab with `saved=1`, or a refusal's code in `error`, which
 * the tab words at its top.
 */
export async function saveSignupSettingsAction(signupId: string, formData: FormData) {
  const settings: Record<string, unknown> = {};
  const requireEmail = formData.get('requireEmail') === 'optional' ? 'optional' : 'required';
  if (requireEmail !== formData.get('requireEmailShown')) {
    settings.requireEmail = requireEmail === 'required';
  }
  if (formData.has('localeShown')) {
    const locale = formData.get('locale');
    if (locale !== formData.get('localeShown')) {
      settings.locale = typeof locale === 'string' ? locale : '';
    }
  }

  const actor = await requireActor();
  const settingsPath = `/app/signups/${signupId}/settings`;
  const result = await refusalAsResult(() => updateSignup(getDb(), actor, signupId, { settings }));
  if (!result.ok) redirect(`${settingsPath}?${refusalQuery(result.error)}`);
  // This tab re-renders with the saved choices. The public page is dynamic,
  // so it reads the change on its next request.
  revalidateSignup(signupId);
  redirect(`${settingsPath}?saved=1`);
}

/**
 * The Settings tab's Make a copy, under Run it again: a new draft of this
 * signup, with the title in its box and, if one was picked, every date moved
 * so the earliest is the New first date (`copySignup`, which charges the
 * create quota the New signup form charges). On success it goes to the copy's
 * Build tab, as the New signup form does. Refused (a viewer's role, the
 * quota, a title too short once trimmed, a first date that has passed, the
 * signup deleted meanwhile), it comes back to the card with the refusal's
 * code, which the card words, and with what was typed, which the card shows
 * again (`copyRefusalPath`). A plain form, so it works before the page's
 * script has loaded.
 *
 * A card reached by Run it again sends where it was chosen (`via`, from the
 * tab's address), which the copy's `signup.created` records; anything off the
 * closed list is dropped (`runAgainEntryPoint`).
 */
export async function copySignupAction(signupId: string, formData: FormData) {
  const session = await requireOrganizerSession();
  const title = formData.get('title');
  const firstDate = formData.get('firstDate');
  const via = runAgainEntryPoint(formData.get('via'));
  const typed = {
    ...(typeof title === 'string' ? { title } : {}),
    // A date box left blank sends an empty string: keep the dates.
    ...(typeof firstDate === 'string' && firstDate !== '' ? { firstDate } : {}),
  };
  const result = await refusalAsResult(() =>
    copySignup(getDb(), toActor(session), signupId, typed, { via }),
  );
  if (!result.ok) {
    redirect(
      copyRefusalPath(`${signupTabPath(signupId, 'settings')}#use-again`, result.error, typed, via),
    );
  }
  redirect(signupTabPath(result.value.id, 'build'));
}

/**
 * The Responses tab's Remove. Once the person is off the slot, revalidates the
 * signup's pages, so the row re-renders as removed, and returns null. A
 * refusal (a viewer's role, a signup deleted meanwhile, a site's own rule)
 * returns what to tell the organizer (`removeRefusal`), in their language, and
 * revalidates nothing: the page stays as it is, so the confirmation stays open
 * to show it. After a delete, a revalidate would swap the page for "signup not
 * found" and the message would never be seen.
 */
export async function removeCommitmentAction(
  signupId: string,
  commitmentId: string,
): Promise<{ error: string } | null> {
  const session = await requireOrganizerSession();
  const result = await refusalAsResult(() =>
    removeCommitment(getDb(), toActor(session), commitmentId, signupId),
  );
  if (!result.ok) {
    const locale = localeOfOrganizer(session);
    return {
      error: removeRefusal(
        result.error,
        {
          responses: getServerTranslator(locale, 'organizer.responses'),
          errors: getServerTranslator(locale, 'organizer.errors'),
        },
        siteWords(locale, 'organizer'),
      ),
    };
  }
  // The public page and the edit link are dynamic, so they read the change on
  // their next request.
  revalidateSignup(signupId);
  return null;
}

export async function deleteSignupAction(signupId: string) {
  const actor = await requireActor();
  const result = await refusalAsResult(() => deleteSignup(getDb(), actor, signupId));
  // Its code, which the tab words, as for Save on the same tab.
  if (!result.ok) redirect(`/app/signups/${signupId}/settings?${refusalQuery(result.error)}`);
  // Bust any open tab on the deleted signup so the next interaction shows the
  // organizer "signup not found" state instead of a stale cached layout.
  revalidatePath(`/app/signups/${signupId}`, 'layout');
  revalidatePath(DASHBOARD_PATH);
  redirect(DASHBOARD_PATH);
}
