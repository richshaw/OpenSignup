import { describe, expect, it } from 'vitest';
import { describeSendError, isPermanentSendFailure, sendScrubbed } from './send-error';
import type { EmailTransport } from './transport';

/** A nodemailer-style SMTP error: the server's whole reply, its code and the command refused. */
function smtpError(response: string, command: string, code = 'EENVELOPE') {
  return Object.assign(new Error(`Can't send mail: ${response}`), {
    code,
    response,
    responseCode: Number(response.slice(0, 3)),
    command,
  });
}

/** The error ResendTransport throws for a non-ok answer. */
function resendError(status: number, body: object) {
  return new Error(`resend send failed (${status}): ${JSON.stringify(body)}`);
}

describe('isPermanentSendFailure', () => {
  // The jobs see the copy sendScrubbed rejects with, so classify that, not the original.
  const classify = async (reason: unknown) => {
    const transport: EmailTransport = { send: () => Promise.reject(reason) };
    const message = { to: 'pat@example.com', subject: 's', html: 'h', text: 't' };
    return isPermanentSendFailure(
      await sendScrubbed(transport, message).then(
        () => undefined,
        (failure: unknown) => failure,
      ),
    );
  };

  it.each([
    '550 5.1.1 <pat@example.com>: Recipient address rejected: User unknown',
    '550-5.1.1 The email account that you tried to reach does not exist.',
    '553 5.1.3 Bad recipient address syntax',
    '554 5.1.2 Host or domain name not found',
    '551 5.1.6 User has moved',
    '556 5.1.10 Recipient address has null MX',
  ])('is true for a bad recipient address at RCPT TO: %s', async (response) => {
    expect(await classify(smtpError(response, 'RCPT TO'))).toBe(true);
  });

  it.each([
    '421 4.7.0 Try again later',
    '450 4.2.0 Mailbox busy',
    '451 4.3.0 Temporary lookup failure',
    '452 4.5.3 Too many recipients',
  ])('is false for a temporary answer at RCPT TO: %s', async (response) => {
    expect(await classify(smtpError(response, 'RCPT TO'))).toBe(false);
  });

  it.each([
    '554 5.7.1 <pat@example.com>: Relay access denied',
    '550 5.7.1 Service unavailable; client host blocked using zen.example.org',
    '550 5.1.8 <noreply@example.org>: Sender address rejected: Domain not found',
    '550 5.1.0 Sender denied',
    '550 unknown user',
  ])('is false for a 5xx at RCPT TO that may refuse every email: %s', async (response) => {
    expect(await classify(smtpError(response, 'RCPT TO'))).toBe(false);
  });

  it('is false for an SMTP 5xx that is not about the recipient', async () => {
    expect(
      await classify(smtpError('535 5.7.8 Authentication failed', 'AUTH PLAIN', 'EAUTH')),
    ).toBe(false);
    expect(await classify(smtpError('553 5.1.1 Sender address unknown', 'MAIL FROM'))).toBe(false);
    expect(await classify(smtpError('554 5.5.1 Protocol error', 'CONN', 'EPROTOCOL'))).toBe(false);
  });

  it.each([
    [422, { name: 'validation_error', message: 'Invalid `to` field.' }],
    [422, { name: 'invalid_from_address', message: 'Invalid `from` field.' }],
    [401, { name: 'missing_api_key' }],
    [403, { name: 'invalid_api_key' }],
    [429, { name: 'rate_limit_exceeded' }],
    [500, { name: 'internal_server_error' }],
  ])('is false for Resend %i', async (status, body) => {
    expect(await classify(resendError(status, body))).toBe(false);
  });

  it('is false for a network error', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:587'), {
      code: 'ECONNECTION',
    });
    expect(await classify(refused)).toBe(false);
    expect(await classify(new TypeError('fetch failed', { cause: new Error('ECONNRESET') }))).toBe(
      false,
    );
  });

  it('is false for something that is not an Error', () => {
    expect(isPermanentSendFailure('550 5.1.1 unknown user')).toBe(false);
    expect(isPermanentSendFailure(undefined)).toBe(false);
  });
});

describe('describeSendError', () => {
  it("keeps only the enhanced status code of the server's reply, not its text", () => {
    const described = describeSendError(
      smtpError('550 5.1.1 <pat@example.com>: Recipient address rejected', 'RCPT TO'),
    );
    expect(described).toMatchObject({ enhancedStatus: '5.1.1', command: 'RCPT TO' });
    expect(described).not.toHaveProperty('response');
    expect(JSON.stringify(described)).not.toContain('pat@example.com');
  });
});
