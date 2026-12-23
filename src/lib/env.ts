import { z } from 'zod';
import { CATALOG_LOCALES } from '@/i18n/config';
import { booleanFlag, formatIssues, requiredString } from './zod-env';
import { LLM_TIMEOUT_DEFAULT_MS } from './magic-compose/limits';
import { DEFAULT_SLUG_SUFFIX_LENGTH } from './slug';

const transportEnum = z.enum(['console', 'smtp', 'resend']);

/**
 * A request header name (an RFC 9110 token), lowercased, since header names
 * are matched without regard to case. `x-forwarded-for` and `forwarded` are
 * refused: neither holds a bare address (one is a list, which `extractClientIp`
 * already reads by default; the other is `for=…` pairs).
 */
const clientIpHeaderSetting = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[!#$%&'*+.^_`|~0-9a-z-]+$/,
    'CLIENT_IP_HEADER must be a header name, such as fly-client-ip',
  )
  .refine((name) => name !== 'x-forwarded-for' && name !== 'forwarded', {
    message:
      'CLIENT_IP_HEADER must name a header that holds one address; leave it unset to read X-Forwarded-For',
  })
  .optional();

// Required vars use `requiredString` so they report the same tailored message
// whether the var was never provided or explicitly emptied — the latter reaches
// the schema as absent, because `withoutBlankValues` strips it.
const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: requiredString('DATABASE_URL').min(1, 'DATABASE_URL is required'),
  AUTH_SECRET: requiredString('AUTH_SECRET').min(32, 'AUTH_SECRET must be at least 32 characters'),
  AUTH_URL: requiredString('AUTH_URL').url('AUTH_URL must be a valid URL'),
  AUTH_MAGIC_LINK_MAX_AGE_MINUTES: z.coerce
    .number()
    .int()
    .min(1, 'AUTH_MAGIC_LINK_MAX_AGE_MINUTES must be at least 1')
    .max(10_080, 'AUTH_MAGIC_LINK_MAX_AGE_MINUTES must be at most 10080 (1 week)')
    .default(60),
  EMAIL_TRANSPORT: transportEnum.default('console'),
  EMAIL_FROM: requiredString('EMAIL_FROM').min(1, 'EMAIL_FROM is required'),
  RESEND_API_KEY: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  // Trimmed because a stray space or newline from a secret store is never part
  // of a login name. The password is kept exactly: spaces can be part of it.
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_SECURE: booleanFlag(),
  // Unset requires STARTTLS whenever a login is set (see src/email/smtp.ts).
  SMTP_REQUIRE_TLS: booleanFlag(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  LLM_BASE_URL: z.string().url().optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(600_000).default(LLM_TIMEOUT_DEFAULT_MS),
  // The instance's language, for one that serves a single language community.
  // An organizer whose account stores no language follows it (and while it's
  // set, a new account stores none), and so does a signup with no language of
  // its own. It takes effect for an audience only once its language has
  // shipped to them (`resolveLocale` in src/i18n/config.ts). Unset is English.
  DEFAULT_LOCALE: z.enum(CATALOG_LOCALES).optional(),
  // JSON array of pre-registered OAuth clients for MCP clients that cannot
  // identify themselves with a Client ID Metadata Document (and for local
  // testing). Validated in src/oauth/static-clients.ts; unset means none.
  OAUTH_STATIC_CLIENTS: z.string().optional(),
  // Whether other websites may show a signup in an <iframe>, at
  // /s/[slug]/embed. Unset is on; `false` makes that address not found.
  // Read per request (embedsEnabled), not in next.config.mjs, whose headers
  // are fixed when the image is built.
  EMBEDS_ENABLED: booleanFlag(),
  // How many random characters end a new signup's public link (`toSlug`),
  // 5 bits each. Unset is 5 (25 bits); 26 gives 130 bits, for an instance
  // whose links must not be guessable. Links already made keep theirs.
  SLUG_SUFFIX_LENGTH: z.coerce
    .number()
    .int()
    .min(5, 'SLUG_SUFFIX_LENGTH must be at least 5')
    .max(32, 'SLUG_SUFFIX_LENGTH must be at most 32')
    .optional(),
  // The header the proxy in front of the app sets to the address it accepted
  // the connection from, replacing any the client sent: `fly-client-ip` on
  // Fly.io, `cf-connecting-ip` behind Cloudflare. Unset reads the last entry
  // of X-Forwarded-For. Read per request by `extractClientIp`, through
  // `clientIpHeader` below.
  CLIENT_IP_HEADER: clientIpHeaderSetting,
});

const conditional = baseSchema.superRefine((env, ctx) => {
  // Two settings that only work as a pair. The issue goes on the one missing.
  const together = (a: keyof typeof env, b: keyof typeof env) => {
    if (Boolean(env[a]) !== Boolean(env[b])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [env[a] ? b : a],
        message: `${a} and ${b} must be set together (or both unset)`,
      });
    }
  };
  if (env.EMAIL_TRANSPORT === 'resend' && !env.RESEND_API_KEY) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['RESEND_API_KEY'],
      message: 'RESEND_API_KEY is required when EMAIL_TRANSPORT=resend',
    });
  }
  if (env.EMAIL_TRANSPORT === 'smtp') {
    for (const key of ['SMTP_HOST', 'SMTP_PORT'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when EMAIL_TRANSPORT=smtp`,
        });
      }
    }
    together('SMTP_USER', 'SMTP_PASSWORD');
  }
  together('LLM_BASE_URL', 'LLM_MODEL');
  together('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
});

export type Env = z.infer<typeof baseSchema>;

/**
 * The `.default()` fields exempt from the rule below, for which a blank `FOO=`
 * still means "unset".
 *
 * `.env.example` ships `LLM_TIMEOUT_MS=` bare, so the documented first-time
 * setup (`cp .env.example .env.local`) would otherwise fail on it. Unlike the
 * hazards named below, its default is not a development stand-in — it is simply
 * the value — so an operator who leaves it blank gets what the comment beside
 * it in `.env.example` promises.
 *
 * Add to this list only for a var whose default is safe in production; the
 * point of keeping it explicit is that a new `.default()` var has to be
 * considered rather than silently inheriting the exemption.
 */
const EMPTY_AS_UNSET_DEFAULTS: ReadonlySet<string> = new Set(['LLM_TIMEOUT_MS']);

/**
 * Whether a blank `FOO=` should be read as "unset" rather than as its value.
 *
 * True for everything except `.default()`-backed vars. A default is what an
 * *absent* var means, and for several of these that default is a development
 * value: silently accepting `EMAIL_TRANSPORT=` in production routes every
 * magic-link and reminder email to the log with nobody able to sign in and no
 * error raised; `NEXT_PUBLIC_APP_URL=` puts localhost links in outgoing email;
 * `NODE_ENV=` makes src/email/console.ts log magic-link URLs with their tokens
 * intact. Those must stay loud boot failures rather than quiet fallbacks.
 *
 * Required vars carry no default, so stripping them changes no outcome — both
 * paths fail — but it does keep one message for a var whether it was emptied or
 * never set, instead of an emptied `AUTH_SECRET` reporting a length complaint.
 */
function emptyMeansUnset(key: string): boolean {
  const field = (baseSchema.shape as Record<string, z.ZodTypeAny | undefined>)[key];
  if (!(field instanceof z.ZodDefault)) return true;
  return EMPTY_AS_UNSET_DEFAULTS.has(key);
}

/**
 * Empty, or nothing but whitespace and zero-width characters: a value that looks
 * empty in an env file or a secrets dashboard. `\s` covers the Unicode spaces
 * and U+FEFF but not U+200B–U+200D or U+2060, which paste in just as invisibly.
 */
const BLANK = /^[\s\u200B-\u200D\u2060]*$/;

function blankMeansUnset(key: string, value: string | undefined): boolean {
  return value !== undefined && BLANK.test(value) && emptyMeansUnset(key);
}

/**
 * Treat a blank `FOO=` as unset, for the keys where that is the honest reading.
 *
 * `.env.example` ships most optional vars as a bare `FOO=` placeholder, and
 * dotenv loads those as `''`. Without this, the documented first-time setup
 * produces an env that fails validation on `LLM_BASE_URL: Invalid url` — an
 * empty string is not a URL, and `.optional()` only tolerates `undefined`.
 * Stripping those empties makes an unfilled placeholder mean what it looks like
 * it means, without extending the same courtesy to vars where an empty value
 * would quietly select a different behaviour.
 *
 * Whitespace-only values go the same way, so every presence check in
 * `conditional` sees one answer: `SMTP_HOST="  "` is missing, not a host, and a
 * pair such as `GOOGLE_CLIENT_ID="  "` with a real secret fails at boot rather
 * than at every sign-in.
 */
function withoutBlankValues(
  raw: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(raw).filter(([key, value]) => !blankMeansUnset(key, value)),
  );
}

/**
 * Whitespace is invisible where operators look, so an error about a var that is
 * there but blank says why it counts as unset. `FOO=` needs no hint.
 */
function blankHint(key: string, value: string | undefined): string {
  return value !== '' && blankMeansUnset(key, value)
    ? '. Its value is only whitespace, which counts as unset.'
    : '';
}

export function parseEnv(raw: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const result = conditional.safeParse(withoutBlankValues(raw));
  if (!result.success) {
    const issues = formatIssues(result.error, (key) => blankHint(key, raw[key]));
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return result.data;
}

let cached: Env | null = null;

export function getEnv(): Env {
  if (!cached) {
    cached = parseEnv(process.env);
  }
  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}

export function magicComposeEnabled(): boolean {
  const env = getEnv();
  return Boolean(env.LLM_BASE_URL && env.LLM_MODEL);
}

/** The length of a new signup link's random suffix: `SLUG_SUFFIX_LENGTH`, else 5. */
export function slugSuffixLength(): number {
  return getEnv().SLUG_SUFFIX_LENGTH ?? DEFAULT_SLUG_SUFFIX_LENGTH;
}

/**
 * `CLIENT_IP_HEADER`, lowercased, or null when unset or blank.
 *
 * Parsed on its own rather than through `getEnv()`, so reading a request's IP
 * needs none of the database, auth or email settings (the route handlers'
 * unit tests set none). A value `getEnv()` would refuse fails here the same
 * way.
 */
export function clientIpHeader(): string | null {
  const result = z
    .object({ CLIENT_IP_HEADER: clientIpHeaderSetting })
    .safeParse(withoutBlankValues({ CLIENT_IP_HEADER: process.env.CLIENT_IP_HEADER }));
  if (!result.success) {
    throw new Error(`Invalid environment:\n${formatIssues(result.error)}`);
  }
  return result.data.CLIENT_IP_HEADER ?? null;
}

/** Whether `/s/[slug]/embed` serves signups: on unless `EMBEDS_ENABLED=false`. */
export function embedsEnabled(): boolean {
  return getEnv().EMBEDS_ENABLED ?? true;
}
