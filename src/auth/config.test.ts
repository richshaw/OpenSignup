import type { NextAuthConfig } from 'next-auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordActivityBestEffort } from '@/lib/activity';
import { NEW_SIGNUP_PATH } from '@/lib/organizer-paths';
import { consentPath } from '@/oauth/config';

// Auth.js is handed a function that builds the config; keep it to call here.
const nextAuth = vi.hoisted(() => ({ build: null as null | (() => NextAuthConfig) }));
vi.mock('next-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next-auth')>()),
  default: (build: () => NextAuthConfig) => {
    nextAuth.build = build;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
// The provider as given, so its sendVerificationRequest is this file's own.
vi.mock('next-auth/providers/nodemailer', () => ({ default: (config: unknown) => config }));
vi.mock('./adapter', () => ({ SignupAdapter: () => ({}) }));
vi.mock('./oauth-providers', () => ({ buildOAuthProviders: () => [] }));
vi.mock('@/db/client', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ AUTH_URL: 'http://localhost:3000', AUTH_MAGIC_LINK_MAX_AGE_MINUTES: 15 }),
}));
vi.mock('./magic-link-rate-limit', () => ({ consumeMagicLinkRateLimits: vi.fn(async () => {}) }));
vi.mock('./request-context', () => ({ getCurrentRequestIp: async () => null }));
vi.mock('./sign-in-email-locale', () => ({ signInEmailLocale: async () => 'en' }));
vi.mock('./login-code', () => ({
  issueLoginCode: async () => ({ code: '000000', expiresAt: new Date(Date.now() + 600_000) }),
}));
vi.mock('@/email', () => ({ getEmailTransport: () => ({ send: vi.fn() }) }));
vi.mock('@/email/render', () => ({ renderEmail: async () => ({ html: '', text: '' }) }));
vi.mock('./magic-link-send', () => ({ sendMagicLinkEmail: vi.fn(async () => {}) }));
vi.mock('@/lib/activity', () => ({ recordActivityBestEffort: vi.fn(async () => {}) }));

type SendVerificationRequest = (params: {
  identifier: string;
  url: string;
  expires: Date;
}) => Promise<void>;

/** The magic-link provider's own `sendVerificationRequest`, from the real config. */
async function sendVerificationRequest(): Promise<SendVerificationRequest> {
  await import('./config');
  const config = nextAuth.build?.();
  const provider = config?.providers[0] as unknown as {
    sendVerificationRequest: SendVerificationRequest;
  };
  return provider.sendVerificationRequest;
}

/** A link shaped as Auth.js hands it over, its callback made absolute. */
function link(callbackPath: string): string {
  const params = new URLSearchParams({
    callbackUrl: `http://localhost:3000${callbackPath}`,
    token: 'not-a-real-token',
    email: 'pat@example.com',
  });
  return `http://localhost:3000/api/auth/callback/nodemailer?${params}`;
}

beforeEach(() => {
  vi.mocked(recordActivityBestEffort).mockClear();
});

describe('sendVerificationRequest', () => {
  it.each([
    [`${NEW_SIGNUP_PATH}?manual=1`, 'new_signup'],
    [consentPath('abc'), 'connect'],
    ['/app/settings', 'other'],
  ])('records where a link back to %s is headed as next: %s', async (callback, next) => {
    const send = await sendVerificationRequest();
    await send({
      identifier: 'pat@example.com',
      url: link(callback),
      expires: new Date(Date.now() + 15 * 60_000),
    });
    expect(recordActivityBestEffort).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        eventType: 'auth.magic_link_sent',
        payload: expect.objectContaining({ emailDomain: 'example.com', next }),
      }),
    );
  });

  it('records that a link went to an address that looks mistyped', async () => {
    const send = await sendVerificationRequest();
    await send({
      identifier: 'pat@gmial.com',
      url: link('/app'),
      expires: new Date(Date.now() + 15 * 60_000),
    });
    expect(recordActivityBestEffort).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        eventType: 'auth.magic_link_sent',
        payload: expect.objectContaining({ emailDomain: 'gmial.com', looksMistyped: true }),
      }),
    );
  });

  it('records nothing of the kind for an address that doesn’t', async () => {
    const send = await sendVerificationRequest();
    await send({
      identifier: 'pat@example.com',
      url: link('/app'),
      expires: new Date(Date.now() + 15 * 60_000),
    });
    expect(recordActivityBestEffort).toHaveBeenCalledOnce();
    const [, row] = vi.mocked(recordActivityBestEffort).mock.calls[0] ?? [];
    expect(row?.payload).not.toHaveProperty('looksMistyped');
  });
});
