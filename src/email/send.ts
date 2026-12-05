import { createElement } from 'react';
import { getEmailTransport } from './index';
import { sendScrubbed } from './send-error';
import { getServerTranslator } from '@/i18n/server';
import { draftNudgeSubject, endedEmailSubject, subjectOf, unseenEmailSubject } from './subjects';
import {
  CommitmentConfirmationEmail,
  type CommitmentConfirmationEmailProps,
} from './templates/commitment-confirmation';
import { DraftNudgeEmail, type DraftNudgeEmailProps } from './templates/draft-nudge';
import { ReminderEmail, type ReminderEmailProps } from './templates/reminder';
import { SignupEndedEmail, type SignupEndedEmailProps } from './templates/signup-ended';
import { SignupUnseenEmail, type SignupUnseenEmailProps } from './templates/signup-unseen';
import { SlotChangedEmail, type SlotChangedEmailProps } from './templates/slot-changed';
import { renderEmail } from './render';
import type { EmailMessage, EmailResult } from './transport';

/** Sends through the configured transport, scrubbed (see sendScrubbed). */
function send(message: EmailMessage): Promise<EmailResult> {
  return sendScrubbed(getEmailTransport(), message);
}

/** RFC 8058 one-click unsubscribe headers, POSTing to `unsubscribePostUrl`. */
function unsubscribeHeaders(unsubscribePostUrl: string) {
  return {
    'List-Unsubscribe': `<${unsubscribePostUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export async function sendCommitmentConfirmation(
  to: string,
  props: CommitmentConfirmationEmailProps,
) {
  const { html, text } = await renderEmail(createElement(CommitmentConfirmationEmail, props));
  return send({
    to,
    subject: subjectOf.confirmation(props),
    html,
    text,
  });
}

export async function sendReminder(
  to: string,
  props: ReminderEmailProps,
  /**
   * RFC 8058 one-click target. Deliberately separate from
   * `props.unsubscribeUrl`: that one is the human-visible link to a confirm
   * page, while this is POSTed unattended by the mail provider and must be the
   * API route that actually applies the opt-out.
   */
  opts: { unsubscribePostUrl: string },
) {
  const { html, text } = await renderEmail(createElement(ReminderEmail, props));
  return send({
    to,
    subject: subjectOf.reminder(props),
    html,
    text,
    headers: unsubscribeHeaders(opts.unsubscribePostUrl),
  });
}

/** Same one-click unsubscribe as a reminder: one opt-out silences both. */
export async function sendSlotChanged(
  to: string,
  props: SlotChangedEmailProps,
  opts: { unsubscribePostUrl: string },
) {
  const { html, text } = await renderEmail(createElement(SlotChangedEmail, props));
  return send({
    to,
    subject: subjectOf.slotChanged(props),
    html,
    text,
    headers: unsubscribeHeaders(opts.unsubscribePostUrl),
  });
}

/**
 * The email to an organizer about a draft they haven't published, with
 * one-click unsubscribe to the route that turns these emails off.
 */
export async function sendDraftNudge(
  to: string,
  props: DraftNudgeEmailProps,
  opts: { unsubscribePostUrl: string },
) {
  const { html, text } = await renderEmail(createElement(DraftNudgeEmail, props));
  return send({
    to,
    subject: draftNudgeSubject(
      getServerTranslator(props.locale, 'organizer.draftEmail'),
      props.signupTitle,
    ),
    html,
    text,
    headers: unsubscribeHeaders(opts.unsubscribePostUrl),
  });
}

/**
 * The email to an organizer once their signup is over, with one-click
 * unsubscribe to the same route as the draft email's: one switch turns both
 * off.
 */
export async function sendSignupEnded(
  to: string,
  props: SignupEndedEmailProps,
  opts: { unsubscribePostUrl: string },
) {
  const { html, text } = await renderEmail(createElement(SignupEndedEmail, props));
  return send({
    to,
    subject: endedEmailSubject(
      getServerTranslator(props.locale, 'organizer.endedEmail'),
      props.signupTitle,
      props.taken,
    ),
    html,
    text,
    headers: unsubscribeHeaders(opts.unsubscribePostUrl),
  });
}

/**
 * The email to an organizer whose signup nobody has signed up for two days
 * after it was published, with one-click unsubscribe to the same route as the
 * draft email's: one switch turns all three off.
 */
export async function sendSignupUnseen(
  to: string,
  props: SignupUnseenEmailProps,
  opts: { unsubscribePostUrl: string },
) {
  const { html, text } = await renderEmail(createElement(SignupUnseenEmail, props));
  return send({
    to,
    subject: unseenEmailSubject(
      getServerTranslator(props.locale, 'organizer.unseenEmail'),
      props.signupTitle,
    ),
    html,
    text,
    headers: unsubscribeHeaders(opts.unsubscribePostUrl),
  });
}
