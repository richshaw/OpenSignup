import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { logOptions } from './log';

const QUERY = 'select "id", "payload" from "oauth_records" where "oauth_records"."id" = $1';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { logger: pino(logOptions, stream), output: () => lines.join('') };
}

function driverError(): Error {
  // The shape postgres.js gives a unique violation, `detail` included.
  return Object.assign(new Error('duplicate key value violates unique constraint "x_pkey"'), {
    name: 'PostgresError',
    code: '23505',
    detail: 'Key (email)=(pat@example.com) already exists.',
  });
}

function queryError() {
  return new DrizzleQueryError(
    QUERY,
    ['FAKE_TOKEN', 'pat@example.com', 'Pat Example'],
    driverError(),
  );
}

function keyInsertError() {
  return new DrizzleQueryError(
    'insert into "signing_keys" ("kid", "alg", "jwk") values ($1, $2, $3)',
    ['FAKE_KID', 'RS256', 'FAKE_PRIVATE_JWK'],
    driverError(),
  );
}

const SECRET_NAMES = [
  'password',
  'token',
  'editToken',
  'idempotencyKey',
  'apiKey',
  'RESEND_API_KEY',
  'SMTP_PASSWORD',
  'LLM_API_KEY',
  'AUTH_SECRET',
  'GOOGLE_CLIENT_SECRET',
  'OAUTH_STATIC_CLIENTS',
  'refreshToken',
  'accessToken',
  'callbackUrl',
  'refresh_token',
  'access_token',
  'id_token',
  'DATABASE_URL',
  'sessionToken',
];

describe('the redact list covers every secret name, top level and one level down', () => {
  const VALUE = 'SECRET-VALUE-3f9a';

  it('drops each name in both positions and keeps a plain field', () => {
    const { logger, output } = capture();
    for (const name of SECRET_NAMES) {
      logger.warn({ [name]: VALUE }, `top level ${name}`);
      logger.warn({ signup: { [name]: VALUE } }, `one level down ${name}`);
    }
    logger.warn({ signupId: 'sig_0123456789' }, 'a plain field');
    const text = output();
    expect(text).not.toContain(VALUE);
    expect(text).toContain('sig_0123456789');
  });

  it('keeps an error code, which is not a secret', () => {
    const { logger, output } = capture();
    logger.warn({ code: 'E_SIGNUP_FULL' }, 'a full signup');
    logger.warn({ err: Object.assign(new Error('boom'), { code: '23505' }) }, 'a driver error');
    const text = output();
    expect(text).toContain('E_SIGNUP_FULL');
    expect(text).toContain('23505');
  });
});

describe('log: query errors', () => {
  it('logs the query and the driver error, never the params or the detail', () => {
    const { logger, output } = capture();
    logger.error({ err: queryError() }, 'oauth: server error');
    const out = output();

    expect(out).not.toContain('FAKE_TOKEN');
    expect(out).not.toContain('pat@example.com');
    expect(out).not.toContain('Pat Example');
    const line = JSON.parse(out) as { err: { message: string; stack: string; code: string } };
    expect(line.err.code).toBe('23505');
    expect(line.err.stack).toMatch(/^DrizzleQueryError: Failed query: /);
    expect(line.err.message).toContain(QUERY);
    expect(line.err.message).toContain('duplicate key value violates unique constraint "x_pkey"');
    expect(line.err.stack).toContain('log.test.ts');
  });

  it('drops a fake private JWK from a key-insert error', () => {
    const { logger, output } = capture();
    logger.error({ err: keyInsertError() }, 'oauth: signing keys could not be created');
    const out = output();
    expect(out).not.toContain('FAKE_PRIVATE_JWK');
    const line = JSON.parse(out) as { err: { message: string } };
    expect(line.err.message).toContain('insert into "signing_keys"');
    expect(out).toContain('duplicate key value');
  });

  it('scrubs a query error that is the cause of another error', () => {
    const { logger, output } = capture();
    const wrapped = new Error('unhandled', { cause: queryError() });
    logger.error({ err: wrapped }, 'unhandled route error');
    const out = output();

    expect(out).not.toContain('FAKE_TOKEN');
    expect(out).not.toContain('pat@example.com');
    const line = JSON.parse(out) as { err: { message: string } };
    expect(line.err.message).toContain('unhandled');
    expect(line.err.message).toContain(QUERY);
    // The original is left as it was.
    expect((wrapped.cause as DrizzleQueryError).params).toContain('FAKE_TOKEN');
  });

  // With no message of its own, pino logs the error's message as `msg`.
  it('scrubs a query error passed as the only argument', () => {
    const { logger, output } = capture();
    logger.error(queryError());
    expect(output()).not.toContain('FAKE_TOKEN');
    expect((JSON.parse(output()) as { msg: string }).msg).toContain(QUERY);
  });

  it('scrubs a query error logged under err with no message', () => {
    const { logger, output } = capture();
    logger.warn({ err: queryError() });
    expect(output()).not.toContain('FAKE_TOKEN');
    expect((JSON.parse(output()) as { msg: string }).msg).toContain(QUERY);
  });

  it('scrubs a query error bound to a child logger', () => {
    const { logger, output } = capture();
    logger.child({ err: queryError() }).info('later');
    expect(output()).not.toContain('FAKE_TOKEN');
    expect(output()).not.toContain('pat@example.com');
  });

  it('logs other errors as before', () => {
    const { logger, output } = capture();
    logger.error({ err: Object.assign(new Error('boom'), { code: 'E_X' }) }, 'failed');
    const line = JSON.parse(output()) as { err: { message: string; code: string; type: string } };
    expect(line.err).toMatchObject({ message: 'boom', code: 'E_X', type: 'Error' });
  });
});

describe('log: redacted fields', () => {
  it('redacts secret-shaped fields at the top level and one level down', () => {
    const { logger, output } = capture();
    const secrets: [string, string][] = [
      ['password', 'SECRET_PASSWORD'],
      ['token', 'SECRET_TOKEN'],
      ['editToken', 'SECRET_EDIT_TOKEN'],
      ['idempotencyKey', 'SECRET_IDEMPOTENCY_KEY'],
      ['apiKey', 'SECRET_API_KEY'],
      ['RESEND_API_KEY', 'SECRET_RESEND_API_KEY'],
      ['SMTP_PASSWORD', 'SECRET_SMTP_PASSWORD'],
      ['LLM_API_KEY', 'SECRET_LLM_API_KEY'],
      ['AUTH_SECRET', 'SECRET_AUTH_SECRET'],
      ['GOOGLE_CLIENT_SECRET', 'SECRET_GOOGLE_CLIENT_SECRET'],
      ['OAUTH_STATIC_CLIENTS', 'SECRET_OAUTH_STATIC_CLIENTS'],
      ['refreshToken', 'SECRET_REFRESH_TOKEN'],
      ['accessToken', 'SECRET_ACCESS_TOKEN'],
      ['callbackUrl', 'SECRET_CALLBACK_URL'],
    ];
    for (const [field, value] of secrets) {
      logger.info(
        { signupId: 'signup-123', [field]: value, nested: { [field]: value } },
        'secret check',
      );
    }
    const out = output();
    for (const [, value] of secrets) {
      expect(out).not.toContain(value);
    }
    // A plain field still comes through.
    expect(out).toContain('signup-123');
  });
});
