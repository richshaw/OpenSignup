import type { Metadata } from 'next';
import Link from 'next/link';
import {
  GOVERNING_LAW,
  INSTANCE_NAME,
  SOURCE_DISPLAY,
  SOURCE_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
  operatorLabel,
} from '@/lib/site-config';
import { pageMetadata } from '@/lib/seo';
import { LegalHeader } from '../legal-header';

/** The day this page was last reworded, as YYYY-MM-DD. */
const PAGE_UPDATED = '2026-12-03';

export const metadata: Metadata = pageMetadata({
  path: '/terms',
  title: 'Terms of service',
  description: `The terms for using ${INSTANCE_NAME}: who can use it, acceptable use, what organizers are responsible for, and the limits of our liability.`,
  siteName: INSTANCE_NAME,
});

export default function TermsPage() {
  const operator = operatorLabel();
  return (
    <>
      <LegalHeader title="Terms of service" updated={PAGE_UPDATED} />

      <section className="space-y-3">
        <p>
          These terms apply to anyone who uses {INSTANCE_NAME}, including by creating an account or
          signing up for a slot. By using it, you agree to them. In them, &ldquo;we&rdquo; and
          &ldquo;us&rdquo; mean {operator}, who runs this site. {INSTANCE_NAME} is built on
          OpenSignup, open-source software under the GNU AGPL-3.0 license:{' '}
          <a href={SOURCE_URL} className="text-brand underline">
            {SOURCE_DISPLAY}
          </a>
          .
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Who can use it</h2>
        <p>
          You must be 18 or older to create an organizer account. Children under 13 must not sign up
          for slots themselves; a parent or guardian can sign up for them.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Acceptable use</h2>
        <p>Don&apos;t use {INSTANCE_NAME} to:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Harass, threaten, or harm anyone.</li>
          <li>Organize anything illegal.</li>
          <li>Send spam.</li>
          <li>
            Ask people for government ID numbers, bank or card details, or more health details than
            your signup needs.
          </li>
          <li>Post anything that infringes someone else&apos;s rights.</li>
          <li>Get at data that isn&apos;t yours, or interfere with how the service runs.</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">If you run a signup</h2>
        <p>
          What you add stays yours. You let us store, show and send it as needed to run the service.
          You are responsible for:
        </p>
        <ul className="list-disc space-y-1 pl-6">
          <li>What your signups say and ask for.</li>
          <li>
            Having a good reason to collect the details people give when they sign up, using them
            only for what your signup is for, and telling people about any other use.
          </li>
          <li>
            Looking after the participant details you see, download or share, including with an app
            you connect.
          </li>
          <li>
            Following the laws that apply to you and your signup, including any about
            children&apos;s details.
          </li>
        </ul>
        <p>
          If someone makes a claim against us because of what you put in a signup, how you ran it or
          used people&apos;s details, or because you broke these terms, you agree to cover our
          reasonable costs and losses from that claim, as far as the law allows. This does not apply
          to the extent the claim was caused by something we did.
        </p>
        <p>
          You and we each answer for our own use of the details of people who sign up. Ours is in
          the{' '}
          <Link href="/privacy" className="text-brand underline">
            privacy policy
          </Link>
          . If your organization needs a data processing agreement with us, email{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">If you sign up for a slot</h2>
        <p>
          Give a name the organizer will recognise and, if you give an email address, one that is
          yours or that you have permission to use. Your link to change or cancel works like a
          password: anyone who has it can see, change or cancel your place, so don&apos;t share it.
        </p>
        <p>
          What you arrange through a signup is between you and its organizer. We provide the tool.
          We are not part of the arrangement, and we are not responsible for what organizers,
          participants or other companies&apos; services do.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Other services and connected apps</h2>
        <p>
          If you sign in with another company&apos;s account, or connect an app or AI assistant,
          that company&apos;s own terms also apply. An app you connect acts as you, in every
          workspace you belong to, with the permissions you approve, and what it does counts as your
          own action. Sharing participants&apos; details with it is your decision. We may block an
          app that abuses the service.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Availability and emails</h2>
        <p>
          We try to keep {INSTANCE_NAME} running, but we do not promise it will always be available
          or free of errors. We may change it or stop running it. If we plan to stop, we will try to
          tell organizers first so they can download their responses.
        </p>
        <p>
          Emails can be late, land in spam, or not arrive. Don&apos;t rely on them alone: confirm
          important arrangements directly, and keep your own copy of anything you can&apos;t afford
          to lose.
        </p>
        <p>
          We may remove a signup, or end anyone&apos;s access, at any time, for example for breaking
          these terms. We will tell you why, unless the law stops us or we have no way to reach you.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Our liability is limited</h2>
        <p>
          <strong>
            The service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without
            warranties of any kind, express or implied, including merchantability, fitness for a
            particular purpose and non-infringement. As far as the law allows, we are not liable for
            indirect or consequential loss, for lost data, or for an event that was missed or went
            wrong, and our total liability to you for anything to do with the service is limited to
            US$100.
          </strong>
        </p>
        <p>
          None of this limits our liability for fraud, for harm we cause on purpose or through gross
          negligence, for death or personal injury caused by our negligence, or for anything else
          the law does not let us limit. Where the law that protects you does not allow a limit,
          that limit does not apply to you. These limits also protect the contributors to the
          OpenSignup software and anyone who helps us run {INSTANCE_NAME}.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Changes to these terms</h2>
        <p>
          We may change these terms. If a change reduces your rights, we will email organizers at
          least 14 days before it takes effect. If you keep using {INSTANCE_NAME} after that, the
          new terms apply.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Governing law</h2>
        <p>
          These terms are governed by the laws of {GOVERNING_LAW}, without regard to conflict-of-law
          principles. Nothing in these terms limits any non-waivable rights you have under the law
          of the place where you live. If part of these terms can&apos;t be enforced, the rest still
          applies. We may pass these terms on to whoever takes over running this site.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Contact</h2>
        <p>
          Questions about these terms, or to report a signup you think breaks them or the law:{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </section>
    </>
  );
}
