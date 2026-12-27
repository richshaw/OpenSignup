import { DrizzleQueryError } from 'drizzle-orm';
import pino from 'pino';

const isDev = process.env.NODE_ENV !== 'production';

// How far down an error's `cause` chain to look for a query error.
const MAX_CAUSE_DEPTH = 8;

/**
 * A `DrizzleQueryError` puts every bind value of the failed query in its
 * `message`, its `stack` and an enumerable `params`. Those values are refresh
 * tokens (oidc-provider looks records up by their own value), participant
 * emails and names, and more, so this stands in an error that keeps the query
 * text and the driver's own message and `code`, and nothing else. The
 * driver's `detail` is left out too: for a unique violation it reads
 * `Key (...)=(...) already exists`, with the row's values in it.
 */
function withoutParams(err: DrizzleQueryError): Error {
  const safe = new Error(`Failed query: ${err.query}`);
  safe.name = 'DrizzleQueryError';
  // Keep the frames, never the header: the header is the message, params
  // included. A stack that doesn't start with it keeps no frames at all.
  const header = `${err.name}: ${err.message}`;
  const frames = err.stack?.startsWith(header) ? err.stack.slice(header.length) : '';
  safe.stack = `${safe.name}: ${safe.message}${frames}`;
  if (err.cause instanceof Error) {
    const driver = new Error(err.cause.message);
    driver.name = err.cause.name;
    driver.stack = `${driver.name}: ${driver.message}`;
    safe.cause = driver;
    // The serializer flattens a cause into the message and stack, so the
    // driver's code goes on the error itself to reach the log line.
    const code = (err.cause as { code?: unknown }).code;
    if (typeof code === 'string') Object.assign(safe, { code });
  }
  return safe;
}

/** The error with any query error in its `cause` chain swapped for its safe stand-in. */
function scrubQueryErrors(err: unknown, depth = 0): unknown {
  if (err instanceof DrizzleQueryError) return withoutParams(err);
  if (!(err instanceof Error) || depth >= MAX_CAUSE_DEPTH) return err;
  const cause = scrubQueryErrors(err.cause, depth + 1);
  if (cause === err.cause) return err;
  // A copy with the same prototype and own properties, so the standard
  // serializer reads it exactly as it would have read the original.
  const copy = Object.create(
    Object.getPrototypeOf(err) as object,
    Object.getOwnPropertyDescriptors(err),
  ) as Error;
  Object.defineProperty(copy, 'cause', {
    value: cause,
    enumerable: Object.prototype.propertyIsEnumerable.call(err, 'cause'),
    writable: true,
    configurable: true,
  });
  return copy;
}

/**
 * Field names whose value is a secret. The logger removes a field with one of
 * these names wherever it sits in what's logged: at the top level, nested any
 * depth down, inside an array, or on an object attached to an error. A new
 * secret-shaped name goes here and nowhere else.
 */
export const SECRET_FIELD_NAMES = [
  // The site's own settings, by their environment names.
  'AUTH_SECRET',
  'DATABASE_URL', // holds the database password
  'GOOGLE_CLIENT_SECRET',
  'LLM_API_KEY',
  'OAUTH_STATIC_CLIENTS',
  'RESEND_API_KEY',
  'SMTP_PASSWORD',
  // The same kind of thing once it has been read into an object.
  'apiKey',
  'password',
  // Tokens in our own code.
  'token',
  'accessToken',
  'refreshToken',
  'editToken',
  'sessionToken', // the Auth.js sign-in cookie
  // Tokens as Auth.js's accounts table and oidc-provider spell them.
  'access_token',
  'refresh_token',
  'id_token',
  // Not named like secrets, but as good as one.
  'callbackUrl', // can be the sign-in link itself, token and all
  'idempotencyKey', // whoever has a sign-up's key can get its edit link
] as const;

const SECRET_FIELDS: ReadonlySet<string> = new Set(SECRET_FIELD_NAMES);

// How far down `withoutSecrets` walks. Anything deeper is dropped, not printed.
const MAX_WALK_DEPTH = 10;

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * A copy of `value` with every field named in `SECRET_FIELD_NAMES` removed,
 * however deep. Only plain objects, arrays and errors are walked and copied;
 * dates, buffers and other class instances are left as they are, since copying
 * one by its properties breaks it. An error is copied as an error (same
 * prototype, `message`, `stack` and `cause`) so the serializer reads the copy
 * as it would the original. The caller's object is never changed. `copies`
 * maps each object already walked to its copy, so a cycle in the original
 * becomes the same cycle in the copy instead of a loop.
 */
function withoutSecrets(
  value: unknown,
  copies = new WeakMap<object, unknown>(),
  depth = 0,
): unknown {
  if (value === null || typeof value !== 'object') return value;
  const known = copies.get(value);
  if (known !== undefined) return known;
  const isArray = Array.isArray(value);
  const isError = value instanceof Error;
  if (!isArray && !isError && !isPlainObject(value)) return value;
  if (depth >= MAX_WALK_DEPTH) return undefined;

  if (isArray) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    for (const item of value) copy.push(withoutSecrets(item, copies, depth + 1));
    return copy;
  }

  // Own properties, enumerable or not, so an error's `cause` is walked too and
  // keeps its enumerability. An accessor is read on the original and copied as
  // its value: V8's `stack` is one, and its getter reads the original error.
  const copy = Object.create(Object.getPrototypeOf(value) as object | null) as object;
  copies.set(value, copy);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (SECRET_FIELDS.has(key)) continue;
    const own: unknown = 'value' in descriptor ? descriptor.value : Reflect.get(value, key);
    Object.defineProperty(copy, key, {
      value: withoutSecrets(own, copies, depth + 1),
      enumerable: descriptor.enumerable ?? false,
      writable: true,
      configurable: true,
    });
  }
  return copy;
}

/** What a log call or the `err` serializer is given, ready to log. */
function scrubbed(value: unknown): unknown {
  return withoutSecrets(scrubQueryErrors(value));
}

// Everything but where the lines go, so a test can send them to its own stream.
export const logOptions = {
  level: process.env.LOG_LEVEL ?? (isDev ? 'debug' : 'info'),
  base: { service: 'signup' },
  // pino copies an error's message into `msg` before any serializer runs
  // (`log.error(err)`, or `{ err }` with no message), so the hook scrubs the
  // error, and removes secret fields, on the way in. The serializer catches
  // `err` bound on a child logger.
  hooks: {
    logMethod(args, method) {
      const [first] = args;
      if (first instanceof Error) {
        args[0] = scrubbed(first);
      } else if (first && typeof first === 'object') {
        args[0] = withoutSecrets(
          'err' in first ? { ...first, err: scrubQueryErrors(first.err) } : first,
        );
      }
      method.apply(this, args);
    },
  },
  serializers: {
    err: (err: unknown) => pino.stdSerializers.err(scrubbed(err) as Error),
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.headers.authorization',
      // The hook never sees a child logger's bindings (`log.child({ token })`),
      // so the names are redacted there too, at the top level and one down.
      ...SECRET_FIELD_NAMES.flatMap((name) => [name, `*.${name}`]),
    ],
    remove: true,
  },
} satisfies pino.LoggerOptions;

export const log = pino({
  ...logOptions,
  ...(isDev && {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true, translateTime: 'HH:MM:ss.l' },
    },
  }),
});
