import { createElement, type ReactElement } from 'react';
import { getEmailTransport } from './index';
import { sendScrubbed } from './send-error';
import { subjectOf } from './subjects';
import {
  CommitmentConfirmationEmail,
  type CommitmentConfirmationEmailProps,
} from './templates/commitment-confirmation';
import { ReminderEmail, type ReminderEmailProps } from './templates/reminder';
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

/** An email ready to render and send: its template's element and its subject. */
interface BuiltEmail {
  element: ReactElement;
  subject: string;
}

/**
 * Which template and which subject make each participant email. The send
 * functions below send these, and the samples (`scripts/lib/email-samples.ts`)
 * build theirs from them, so the two can't pair them differently.
 */
export const participantEmail = {
  confirmation: (props: CommitmentConfirmationEmailProps): BuiltEmail => ({
    element: createElement(CommitmentConfirmationEmail, props),
    subject: subjectOf.confirmation(props),
  }),
  reminder: (props: ReminderEmailProps): BuiltEmail => ({
    element: createElement(ReminderEmail, props),
    subject: subjectOf.reminder(props),
  }),
  slotChanged: (props: SlotChangedEmailProps): BuiltEmail => ({
    element: createElement(SlotChangedEmail, props),
    subject: subjectOf.slotChanged(props),
  }),
};

/** Renders a built email and sends it to `to`, with any extra headers. */
async function sendBuilt(
  to: string,
  { element, subject }: BuiltEmail,
  headers?: EmailMessage['headers'],
) {
  const { html, text } = await renderEmail(element);
  return send({ to, subject, html, text, ...(headers ? { headers } : {}) });
}

export async function sendCommitmentConfirmation(
  to: string,
  props: CommitmentConfirmationEmailProps,
) {
  return sendBuilt(to, participantEmail.confirmation(props));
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
  return sendBuilt(
    to,
    participantEmail.reminder(props),
    unsubscribeHeaders(opts.unsubscribePostUrl),
  );
}

/** Same one-click unsubscribe as a reminder: one opt-out silences both. */
export async function sendSlotChanged(
  to: string,
  props: SlotChangedEmailProps,
  opts: { unsubscribePostUrl: string },
) {
  return sendBuilt(
    to,
    participantEmail.slotChanged(props),
    unsubscribeHeaders(opts.unsubscribePostUrl),
  );
}
