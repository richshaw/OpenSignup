import { redactSignInCodes, redactUrlQueryStrings } from './console';
import type { EmailMessage, EmailResult, EmailTransport } from './transport';

// What a failed send rejects with, cleaned of the recipient's address: a mail
// server or Resend refusing an address names it, and that error goes on to a
// log. Shared by the sign-in email (src/auth/magic-link-send.ts) and the
// participant emails (./send.ts).

type SendError = {
  message: string;
  code?: unknown;
  responseCode?: unknown;
  /** The SMTP command the server refused, as nodemailer names it ('RCPT TO'). */
  command?: string;
  /**
   * The enhanced status code at the head of the mail server's reply, such as
   * '5.1.1' (RFC 3463). Only the code: the rest of the reply can name the
   * address.
   */
  enhancedStatus?: string;
  cause?: { message: string; code?: unknown };
};

/**
 * The message and codes that say what went wrong, and the same for its
 * `cause`, one level down: fetch, which the Resend transport uses, reports a
 * refused connection as just "fetch failed" and keeps the reason there.
 *
 * Never the whole error object: nodemailer hangs the server's raw response,
 * the failed command and an error per rejected recipient on it, and none of
 * that belongs in this line. The text that is kept is the mail server's (or
 * Resend's response body), which could quote the email it refused or the
 * address it refused it for, so the link's query string, anything shaped like
 * the sign-in code, and email addresses are blanked.
 */
export function describeSendError(reason: unknown): SendError {
  if (!(reason instanceof Error)) return { message: scrub(String(reason)) };
  const { code, responseCode, command, response, enhancedStatus, cause } = reason as Error & {
    code?: unknown;
    responseCode?: unknown;
    command?: unknown;
    response?: unknown;
    enhancedStatus?: unknown;
  };
  // nodemailer keeps the server's whole reply as `response`; a copy made by
  // toSendFailure has only the code, as `enhancedStatus`.
  const status = typeof enhancedStatus === 'string' ? enhancedStatus : enhancedStatusOf(response);
  return {
    message: scrub(reason.message),
    code,
    responseCode,
    ...(typeof command === 'string' && { command }),
    ...(status !== undefined && { enhancedStatus: status }),
    ...(cause !== undefined && { cause: describeCause(cause) }),
  };
}

/**
 * Sends `message` through `transport`, and on a refusal rejects with
 * toSendFailure's copy of the transport's error rather than the error itself.
 * A mail server or Resend refusing an address names it (in nodemailer's
 * `rejected` and `response`, or in Resend's response body), and whatever logs
 * the rejection (Auth.js's logger, the confirmation's catch, the worker's
 * queues) would print it. It still rejects, so the worker's jobs still retry.
 * The sign-in email and the participant emails both send through here.
 */
export function sendScrubbed(
  transport: EmailTransport,
  message: EmailMessage,
): Promise<EmailResult> {
  return transport.send(message).catch((reason: unknown) => {
    throw toSendFailure(reason);
  });
}

/**
 * An Error holding no more than describeSendError(reason) does, which reads
 * back the same from it.
 */
function toSendFailure(reason: unknown): Error {
  const { message, code, responseCode, command, enhancedStatus, cause } = describeSendError(reason);
  const failure = new Error(
    message,
    cause && { cause: withCode(new Error(cause.message), cause.code) },
  );
  withCode(failure, code);
  if (responseCode !== undefined) Object.assign(failure, { responseCode });
  if (command !== undefined) Object.assign(failure, { command });
  if (enhancedStatus !== undefined) Object.assign(failure, { enhancedStatus });
  return failure;
}

/**
 * The enhanced status codes (RFC 3463) that say this recipient's address is
 * bad: no such mailbox (5.1.1), no such domain (5.1.2), a malformed address
 * (5.1.3), a mailbox that has moved (5.1.6), a domain that takes no mail
 * (5.1.10). The rest of 5.1.x is left out on purpose: 5.1.7 and 5.1.8 are about
 * the sender, and 5.1.0 is used for either side.
 */
const BAD_RECIPIENT = new Set(['5.1.1', '5.1.2', '5.1.3', '5.1.6', '5.1.10']);

/**
 * Whether a failed send refused this one recipient for good, so sending the
 * same email to them again would only be refused again: a mail server's
 * permanent (5xx) answer to RCPT TO whose enhanced status code says the
 * address is bad, such as "550 5.1.1 unknown user".
 *
 * Everything else is worth another try, or is the instance's problem rather
 * than the address's, and would refuse every email alike: a temporary (4xx)
 * SMTP answer; a 5xx to RCPT TO for a policy reason (5.7.x, such as "Relay
 * access denied" when the SMTP sign-in is missing, or a blocklisted sending
 * IP), about the sender (5.1.8), or with no enhanced code to say which; a
 * refused sign-in (AUTH) or sender (MAIL FROM); and every failure from
 * Resend, which accepts an address that doesn't exist and bounces it later,
 * and whose refusals (a 422 for a malformed `EMAIL_FROM` among them) are the
 * instance's. Treating those as the address's would drop every participant's
 * email while the instance is misconfigured, where retrying delays them.
 */
export function isPermanentSendFailure(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false;
  const { responseCode, command, enhancedStatus } = describeSendError(reason);
  return (
    command === 'RCPT TO' &&
    typeof responseCode === 'number' &&
    responseCode >= 500 &&
    responseCode <= 599 &&
    enhancedStatus !== undefined &&
    BAD_RECIPIENT.has(enhancedStatus)
  );
}

/** '5.1.1' from "550 5.1.1 <…> unknown user" or "550-5.1.1 …", else undefined. */
function enhancedStatusOf(response: unknown): string | undefined {
  if (typeof response !== 'string') return undefined;
  return /^\d{3}[ -]([245]\.\d{1,3}\.\d{1,3})\b/.exec(response)?.[1];
}

function withCode(error: Error, code: unknown): Error {
  return code === undefined ? error : Object.assign(error, { code });
}

function describeCause(cause: unknown): NonNullable<SendError['cause']> {
  if (!(cause instanceof Error)) return { message: scrub(String(cause)) };
  const { code } = cause as Error & { code?: unknown };
  return { message: scrub(cause.message), code };
}

function scrub(text: string): string {
  return redactEmailAddresses(redactSignInCodes(redactUrlQueryStrings(text)));
}

// A mail server's refusal often quotes the recipient ("550 5.1.1
// <pat@example.com> … unknown user"), and Resend's 422 body names its `to`.
function redactEmailAddresses(text: string): string {
  return text.replace(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
}
