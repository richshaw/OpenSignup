import type { Metadata } from 'next';
import Link from 'next/link';
import { SESSION_MAX_AGE_DAYS } from '@/auth/session-lifetime';
import { pageMetadata } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';
import {
  COMMIT_COOKIE_AFTER_SLOT,
  COMMIT_COOKIE_MAX,
  COMMIT_COOKIE_MIN,
  OAUTH_SESSION_LIFETIME,
} from '@/lib/lifetimes';
import { LegalHeader } from '../legal-header';

/** When this page's text last changed, as YYYY-MM-DD. */
const PAGE_UPDATED = '2026-12-05';

export const metadata: Metadata = pageMetadata({
  path: '/cookies',
  title: 'Cookies',
  description: `The cookies and browser storage ${INSTANCE_NAME} uses, what they are for, and how long they last.`,
  siteName: INSTANCE_NAME,
});

/** One row of the table: what a group of cookies is for, and how long they last. */
function CookieRow({ use, purpose, lifetime }: { use: string; purpose: string; lifetime: string }) {
  return (
    <tr>
      <td className="px-4 py-3 font-medium">{use}</td>
      <td className="px-4 py-3">{purpose}</td>
      <td className="px-4 py-3">{lifetime}</td>
    </tr>
  );
}

export default function CookiesPage() {
  return (
    <>
      <LegalHeader title="Cookies" updated={PAGE_UPDATED} />

      <section className="space-y-3">
        <p>
          {INSTANCE_NAME} uses cookies to keep organizers signed in, to let people get back to their
          own sign-ups, and to connect apps. It uses no advertising cookies, and none that track you
          across other sites. If you sign in with another provider, such as Google, that provider
          may set its own cookies on its own site.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Cookies we set</h2>
        <div className="overflow-hidden rounded-lg border border-surface-sunk">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-raised text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Used for</th>
                <th className="px-4 py-3 font-medium">What they do</th>
                <th className="px-4 py-3 font-medium">How long</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-sunk">
              <CookieRow
                use="Signing in"
                purpose="Keep organizers signed in, and keep signing in secure."
                lifetime={`Up to ${SESSION_MAX_AGE_DAYS} days`}
              />
              <CookieRow
                use="Your sign-ups"
                purpose="Keep your private links to change or cancel, so you can come back from the same browser."
                lifetime={`${COMMIT_COOKIE_MIN}, or until ${COMMIT_COOKIE_AFTER_SLOT} after your latest slot if that is later (at most ${COMMIT_COOKIE_MAX})`}
              />
              <CookieRow
                use="Connecting an app"
                purpose="Used while an organizer connects an app or AI assistant to their account."
                lifetime={`Up to ${OAUTH_SESSION_LIFETIME}`}
              />
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Other storage in your browser</h2>
        <p>
          After you sign up for a slot, your browser keeps the name and email address you entered,
          so the form can be filled in for you next time. It stays until you clear this site&apos;s
          data. On a shared computer, the next person to sign up in that browser could see your
          details, so clear this site&apos;s data when you have finished.
        </p>
        <p>
          While an organizer reviews an AI-drafted signup, the browser tab also keeps that
          draft&apos;s warnings, and the description it was drafted from so it can be changed and
          drafted again, until the tab is closed.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Related</h2>
        <p>
          See the{' '}
          <Link href="/privacy" className="text-brand underline">
            privacy policy
          </Link>{' '}
          for what data we keep and how to ask for a copy or deletion.
        </p>
      </section>
    </>
  );
}
