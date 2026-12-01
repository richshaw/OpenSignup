import { describe, expect, it } from 'vitest';
import { isPermanentSendFailure, toSendFailure } from './send-error';

/** A nodemailer-style SMTP error: its code, the server's reply code and the command refused. */
function smtpError(responseCode: number, command: string, code = 'EENVELOPE') {
  return Object.assign(new Error(`${responseCode} refused`), { code, responseCode, command });
}

/** The error ResendTransport throws for a non-ok answer. */
function resendError(status: number) {
  return Object.assign(new Error(`resend send failed (${status}): {}`), { status });
}

describe('isPermanentSendFailure', () => {
  // The jobs see the copy send() rejects with, so classify that, not the original.
  const classify = (reason: unknown) => isPermanentSendFailure(toSendFailure(reason));

  it.each([550, 551, 553, 554])('is true for an SMTP %i refusing the recipient', (code) => {
    expect(classify(smtpError(code, 'RCPT TO'))).toBe(true);
  });

  it.each([421, 450, 451, 452])('is false for a temporary SMTP %i to the recipient', (code) => {
    expect(classify(smtpError(code, 'RCPT TO'))).toBe(false);
  });

  it('is false for an SMTP 5xx that is not about the recipient', () => {
    expect(classify(smtpError(535, 'AUTH PLAIN', 'EAUTH'))).toBe(false);
    expect(classify(smtpError(553, 'MAIL FROM'))).toBe(false);
    expect(classify(smtpError(554, 'CONN', 'EPROTOCOL'))).toBe(false);
  });

  it("is true for Resend's 422", () => {
    expect(classify(resendError(422))).toBe(true);
  });

  it.each([401, 403, 429, 500, 502, 503])('is false for Resend %i', (status) => {
    expect(classify(resendError(status))).toBe(false);
  });

  it('is false for a network error', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:587'), {
      code: 'ECONNECTION',
    });
    expect(classify(refused)).toBe(false);
    expect(classify(new TypeError('fetch failed', { cause: new Error('ECONNRESET') }))).toBe(false);
  });

  it('is false for something that is not an Error', () => {
    expect(isPermanentSendFailure('550 unknown user')).toBe(false);
    expect(isPermanentSendFailure(undefined)).toBe(false);
  });
});
