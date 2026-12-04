import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { safeCallbackUrl } from '@/auth/callback-url';
import { signIn } from '@/auth/config';
import { signInDestination } from '@/auth/sign-in-destination';
import { redeemLoginCode } from '@/auth/login-code';
import { getOrganizerSession } from '@/auth/session';
import { getEnabledOAuthProviders } from '@/auth/oauth-providers';
import { getCurrentRequestIp } from '@/auth/request-context';
import { CenteredPageFrame } from '@/components/centered-page-frame';
import { FormError } from '@/components/ui/form-error';
import { getDb } from '@/db/client';
import { signInLocale } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { signInEmailSuggestion } from '@/lib/email-suggest';
import { RateLimits, chargeRateLimit, ipSubject } from '@/lib/rate-limit';
import { INSTANCE_NAME } from '@/lib/site-config';
import { withSiteName } from '@/lib/tab-title';
import { EmailSchema } from '@/schemas/common';
import { codeRefusal } from './code-refusal';
import { LoginForm, type CodeActionResult, type LoginActionResult } from './login-form';
import { loginFormText, loginPageText, loginTabTitle } from './login-text';
import { OAuthButtons } from './oauth-buttons';
import { requestMagicLink } from './request-magic-link';

// The tab title, with the site name after it. Next applies the root layout's
// title template only to the segments below the layout's own, and this page
// shares its segment with that layout (./layout.tsx), so it writes the site
// name in itself, the way the template does for every other page.
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}): Promise<Metadata> {
  const t = getServerTranslator(signInLocale(), 'auth');
  const destination = signInDestination((await searchParams).callbackUrl);
  return {
    title: { absolute: withSiteName(loginTabTitle(t, destination), INSTANCE_NAME) },
    robots: { index: false },
  };
}

// Force dynamic so the layout's and generateMetadata's signInLocale() (→ getEnv())
// run at request time, not during `next build` where server env is absent, as
// the check and confirm pages do.
export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string | string[] }>;
}) {
  const params = await searchParams;
  const session = await getOrganizerSession();
  const callbackUrl = safeCallbackUrl(params.callbackUrl);
  if (session) redirect(callbackUrl);

  const oauthProviders = getEnabledOAuthProviders();
  const locale = signInLocale();
  const t = getServerTranslator(locale, 'auth');
  // Worded from the path sign-in goes back to, never from the rest of the query.
  const text = loginPageText(t, {
    destination: signInDestination(callbackUrl),
    instance: INSTANCE_NAME,
    withProviders: oauthProviders.length > 0,
  });

  async function handle(formData: FormData): Promise<LoginActionResult> {
    'use server';
    const raw = String(formData.get('email') ?? '').trim();
    const parsed = EmailSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, reason: 'invalid_email' };
    // A domain that looks mistyped is asked about before anything is sent,
    // charged or recorded, unless they've answered that it's right.
    const suggestion = formData.get('asTyped') === '1' ? null : signInEmailSuggestion(parsed.data);
    if (suggestion) return { ok: false, reason: 'did_you_mean', suggestion };
    return requestMagicLink(signIn, { email: parsed.data, callbackUrl });
  }

  async function redeem(formData: FormData): Promise<CodeActionResult> {
    'use server';
    const email = EmailSchema.safeParse(String(formData.get('email') ?? ''));
    const code = String(formData.get('code') ?? '');
    if (!email.success) return { ok: false, reason: 'no_email' };
    const db = getDb();
    // IP first so one client cannot burn a victim's per-email allowance.
    if (
      (await chargeRateLimit(
        db,
        RateLimits.loginCodePerIp,
        ipSubject(await getCurrentRequestIp()),
      )) !== null ||
      (await chargeRateLimit(db, RateLimits.loginCodePerEmail, email.data)) !== null
    ) {
      return { ok: false, reason: 'rate_limited' };
    }
    const result = await redeemLoginCode(db, { email: email.data, code });
    if (!result.ok) return { ok: false, reason: codeRefusal(result.error) };
    // The browser must make a real top-level navigation to this URL: Auth.js
    // sets the session cookie on its 302, and a redirect() from inside a
    // server action is followed by the framework's own fetch, which drops
    // that cookie on the floor. Handing the URL back is what clicking the
    // emailed link does, to the browser that just proved it holds the code.
    return { ok: true, url: result.value };
  }

  return (
    <CenteredPageFrame gap="gap-8" locale={locale}>
      <div className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">{text.heading}</h1>
        {text.connect ? <p>{text.connect}</p> : null}
        <p className="text-ink-muted">{text.intro}</p>
      </div>
      {params.error ? (
        <FormError>
          {params.error === 'Verification' ? t('login.linkInvalid') : t('login.failed')}
        </FormError>
      ) : null}
      <OAuthButtons providers={oauthProviders} callbackUrl={callbackUrl} t={t} />
      <LoginForm
        action={handle}
        redeem={redeem}
        callbackUrl={callbackUrl}
        text={loginFormText(t)}
      />
    </CenteredPageFrame>
  );
}
