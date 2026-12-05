import NextAuth, { type NextAuthConfig } from 'next-auth';
import Nodemailer from 'next-auth/providers/nodemailer';
import { createElement } from 'react';
import { getDb } from '@/db/client';
import { renderEmail } from '@/email/render';
import { getEmailTransport } from '@/email';
import { signInSubject } from '@/email/subjects';
import { MagicLinkEmail } from '@/email/templates/magic-link';
import { getServerTranslator } from '@/i18n/server';
import { recordActivityBestEffort } from '@/lib/activity';
import { signInEmailSuggestion } from '@/lib/email-suggest';
import { getEnv } from '@/lib/env';
import { normalizeEmail } from '@/schemas/common';
import { SignupAdapter } from './adapter';
import { buildOAuthProviders } from './oauth-providers';
import { canonicalizeMagicLinkUrl, buildConfirmationUrl } from './magic-link-url';
import { extractEmailDomain } from './email-domain';
import { authLogger } from './logger';
import { getMagicLinkMaxAgeSeconds } from './magic-link-expiry';
import { consumeMagicLinkRateLimits } from './magic-link-rate-limit';
import { getCurrentRequestIp } from './request-context';
import { issueLoginCode } from './login-code';
import { sendMagicLinkEmail } from './magic-link-send';
import { signInEmailLocale } from './sign-in-email-locale';
import { magicLinkDestination } from './sign-in-destination';
import { SESSION_MAX_AGE_SECONDS } from './session-lifetime';

// Built lazily on first request: SignupAdapter() touches getDb() → getEnv(),
// which would otherwise fire at module-load and break `next build`'s page-data
// collection (no env in the build container).
let cached: NextAuthConfig | null = null;
function buildConfig(): NextAuthConfig {
  if (cached) return cached;
  cached = {
    adapter: SignupAdapter(),
    session: { strategy: 'database', maxAge: SESSION_MAX_AGE_SECONDS },
    trustHost: true,
    logger: authLogger,
    providers: [
      Nodemailer({
        // `server` and `from` are required by the Nodemailer provider but unused —
        // `sendVerificationRequest` below is overridden to use our own email transport,
        // which reads EMAIL_FROM lazily at request time.
        // Because of that override Auth.js never sends mail through nodemailer, so
        // its nodemailer peer range (^7 || ^8) is waived for 10 in package.json.
        server: 'smtp://user:pass@localhost:2525',
        from: 'noreply@opensignup.invalid',
        maxAge: getMagicLinkMaxAgeSeconds(),
        async sendVerificationRequest({ identifier, url, expires }) {
          const subject = normalizeEmail(identifier);
          // Throws MagicLinkRateLimited, which the login form tells apart
          // from a send that failed.
          await consumeMagicLinkRateLimits(getDb(), {
            email: subject,
            ip: await getCurrentRequestIp(),
          });
          // Only now, once the request is charged to the limits above: the
          // language of the account at this address, else the instance's.
          const locale = await signInEmailLocale(getDb(), subject);
          const expiresInMinutes = Math.max(
            1,
            Math.round((expires.getTime() - Date.now()) / 60_000),
          );
          const safeUrl = canonicalizeMagicLinkUrl(url, getEnv().AUTH_URL);
          const confirmUrl = buildConfirmationUrl(safeUrl, getEnv().AUTH_URL);
          // The code redeems the same single-use callback as the link, from
          // whichever window the person started in (see ./login-code.ts).
          const { code, expiresAt: codeExpiresAt } = await issueLoginCode(getDb(), {
            email: subject,
            callbackUrl: safeUrl,
            expiresAt: expires,
          });
          const node = createElement(MagicLinkEmail, {
            locale,
            url: confirmUrl,
            email: identifier,
            expiresInMinutes,
            codeExpiresInMinutes: Math.max(
              1,
              Math.ceil((codeExpiresAt.getTime() - Date.now()) / 60_000),
            ),
            code,
          });
          const { html, text } = await renderEmail(node);
          await sendMagicLinkEmail(getEmailTransport(), {
            to: identifier,
            subject: signInSubject(getServerTranslator(locale, 'auth.email')),
            html,
            text,
          });
          await recordActivityBestEffort(getDb(), {
            actor: { actorId: null, actorType: 'system' },
            eventType: 'auth.magic_link_sent',
            payload: {
              emailDomain: extractEmailDomain(identifier),
              expiresInMinutes,
              // Where signing in goes next, from a closed set, never the URL.
              next: magicLinkDestination(url),
              // An address /login would have asked about, worked out from
              // the domain above, so nothing more about it is kept.
              ...(signInEmailSuggestion(subject) ? { looksMistyped: true } : {}),
            },
          });
        },
      }),
      // Optional, env-gated OAuth providers (e.g. Google). Empty when none are
      // configured, so the magic-link flow is unaffected by default.
      ...buildOAuthProviders(),
    ],
    pages: {
      signIn: '/login',
      verifyRequest: '/login/check',
      error: '/login',
    },
    callbacks: {
      async session({ session, user }) {
        if (session.user && user) {
          session.user.id = user.id;
        }
        return session;
      },
    },
    events: {
      async signIn({ user, isNewUser }) {
        if (!user?.id) return;
        await recordActivityBestEffort(getDb(), {
          actor: { actorId: user.id, actorType: 'organizer' },
          eventType: 'auth.signed_in',
          payload: { isNewUser: Boolean(isNewUser) },
        });
      },
    },
  };
  return cached;
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => buildConfig());
