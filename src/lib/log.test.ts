import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { logOptions, SECRET_FIELD_NAMES } from './log';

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

const KEY_INSERT =
  'insert into "oauth_signing_keys" ("kid", "alg", "jwk") values ($1, $2, $3) returning "kid"';
const FAKE_PRIVATE_KEY = 'made-up-private-key-for-this-test';

/** A signing key that failed to save. Postgres repeats the row in `detail`, key and all. */
function signingKeyError() {
  const jwk = JSON.stringify({ kty: 'EC', crv: 'P-256', d: FAKE_PRIVATE_KEY });
  const driver = Object.assign(
    new Error('null value in column "alg" violates not-null constraint'),
    { name: 'PostgresError', code: '23502', detail: `Failing row contains (key-1, null, ${jwk}).` },
  );
  return new DrizzleQueryError(KEY_INSERT, ['key-1', null, jwk], driver);
}

const VALUE = 'SECRET-VALUE-3f9a';

describe('log: secret fields', () => {
  it.each(SECRET_FIELD_NAMES)('removes %s wherever it sits', (name) => {
    const { logger, output } = capture();
    logger.warn({ [name]: VALUE }, 'top level');
    logger.warn({ signup: { [name]: VALUE } }, 'one level down');
    logger.warn({ a: { b: { c: { [name]: VALUE } } } }, 'three levels down');
    logger.warn({ items: [{ [name]: VALUE }] }, 'inside an array');
    logger.warn({ items: [[{ deep: { [name]: VALUE } }]] }, 'inside nested arrays');
    const attached = () =>
      Object.assign(new Error('request failed'), { response: { [name]: VALUE } });
    logger.warn({ err: attached() }, 'on an object attached to an error');
    logger.error(attached());
    logger.warn({ err: new Error('wrapped', { cause: attached() }) }, 'on a cause');
    logger.child({ [name]: VALUE }).warn('bound at the top level');
    logger.child({ signup: { [name]: VALUE } }).warn('bound one level down');
    logger.child({ err: attached() }).warn('an error bound to a child');
    const text = output();
    expect(text).not.toContain(VALUE);
    expect(text.trim().split('\n')).toHaveLength(11);
  });

  it.each([
    [
      'nested in objects',
      { slot: { helper: { name: 'Robin', token: VALUE } } },
      { slot: { helper: { name: 'Robin' } } },
    ],
    [
      'inside an array',
      { helpers: [{ name: 'Robin', password: VALUE }] },
      { helpers: [{ name: 'Robin' }] },
    ],
  ])('keeps what sits beside a secret %s', (_where, given, kept) => {
    const { logger, output } = capture();
    logger.info({ given });
    expect((JSON.parse(output()) as { given: unknown }).given).toEqual(kept);
  });

  it('keeps a code, which says what went wrong', () => {
    const { logger, output } = capture();
    logger.warn({ code: 'capacity_full' }, 'refused');
    logger.warn({ err: driverError() }, 'insert failed');
    const [refused, failed] = output()
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { code?: string; err?: { code?: string } });
    expect(refused?.code).toBe('capacity_full');
    expect(failed?.err?.code).toBe('23505');
  });

  it("leaves the caller's objects as they were", () => {
    const { logger } = capture();
    const logged = { a: { b: { token: VALUE } }, items: [{ password: VALUE }] };
    const err = Object.assign(new Error('boom'), { response: { token: VALUE } });
    logger.warn(logged, 'object');
    logger.warn({ err }, 'error');
    logger.error(err);
    expect(logged).toEqual({ a: { b: { token: VALUE } }, items: [{ password: VALUE }] });
    expect(err.response.token).toBe(VALUE);
  });

  it('logs an error as an error after removing a secret from it', () => {
    const { logger, output } = capture();
    const err = Object.assign(new TypeError('bad response'), {
      status: 502,
      response: { token: VALUE },
    });
    logger.error({ err }, 'upstream failed');
    const line = JSON.parse(output()) as {
      err: { type: string; message: string; stack: string; status: number; response: object };
    };
    expect(line.err).toMatchObject({
      type: 'TypeError',
      message: 'bad response',
      status: 502,
      response: {},
    });
    expect(line.err.stack).toContain('log.test.ts');
  });

  it('leaves dates and other class instances as they are', () => {
    const { logger, output } = capture();
    const at = new Date('2026-01-02T03:04:05.000Z');
    logger.warn({ at, nested: { at } }, 'a date');
    expect(output()).toContain('"at":"2026-01-02T03:04:05.000Z"');
  });

  it('logs an object that refers to itself without hanging', () => {
    const { logger, output } = capture();
    const loop: Record<string, unknown> = { token: VALUE, name: 'loop' };
    loop.self = loop;
    loop.list = [loop];
    const err = Object.assign(new Error('loop'), { token: VALUE }) as Error & { again?: Error };
    err.again = err;
    logger.warn({ loop }, 'a cycle');
    logger.warn({ err }, 'an error cycle');
    const text = output();
    expect(text).not.toContain(VALUE);
    expect(text).toContain('"name":"loop"');
  });

  it('drops what lies past the depth cap rather than print it', () => {
    const { logger, output } = capture();
    let deep: Record<string, unknown> = { note: 'BOTTOM' };
    for (let i = 0; i < 20; i++) deep = { next: deep };
    logger.warn({ deep }, 'very deep');
    expect(output()).not.toContain('BOTTOM');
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

  it('never logs a signing key that failed to save', () => {
    const { logger, output } = capture();
    const err = signingKeyError();
    // Drizzle's own message has it, so there is something to keep out.
    expect(err.message).toContain(FAKE_PRIVATE_KEY);
    logger.error({ err }, 'no signing key');
    const out = output();

    expect(out).not.toContain(FAKE_PRIVATE_KEY);
    const line = JSON.parse(out) as { err: { message: string } };
    expect(line.err.message).toContain(KEY_INSERT);
    expect(line.err.message).toContain('null value in column "alg" violates not-null constraint');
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
