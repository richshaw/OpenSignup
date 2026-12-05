import type { Metadata } from 'next';
import Link from 'next/link';
import { INSTANCE_NAME, SUPPORT_EMAIL, SUPPORT_MAILTO, operatorLabel } from '@/lib/site-config';
import { pageMetadata } from '@/lib/seo';
import { ACCESS_TOKEN_LIFETIME, GRANT_LIFETIME, UNSEEN_EMAIL_AFTER } from '@/lib/lifetimes';
import { PRIVACY_ADDITIONS } from '@/lib/privacy-additions';
import { formatDay, LegalHeader } from '../legal-header';

/** When this page's own text last changed, as YYYY-MM-DD. */
const PAGE_UPDATED = '2026-12-05';

/** The heading an instance's own sections go under (src/lib/privacy-additions.ts). */
const ADDED_HEADING = 'Added on this site';

export const metadata: Metadata = pageMetadata({
  path: '/privacy',
  title: 'Privacy policy',
  description: `How ${INSTANCE_NAME} collects, uses, and stores your data — what we keep for organizers and participants, who else handles it, and how long we keep it.`,
  siteName: INSTANCE_NAME,
});

export default function PrivacyPage() {
  const operator = operatorLabel();
  const added = PRIVACY_ADDITIONS;
  // Checking both dates here, before either is compared, refuses a mistyped
  // instance date even when the page's own date is later.
  formatDay(PAGE_UPDATED);
  if (added) formatDay(added.lastUpdated, 'lastUpdated in src/lib/privacy-additions.ts');
  const lastUpdated = added && added.lastUpdated > PAGE_UPDATED ? added.lastUpdated : PAGE_UPDATED;
  // What the page says the software does, where a site's own sections may add to it.
  const sender = added ? 'On its own, the OpenSignup software' : INSTANCE_NAME;
  return (
    <>
      <LegalHeader title="Privacy policy" updated={lastUpdated} />

      <section className="space-y-3">
        <p>
          This page explains what personal data {INSTANCE_NAME} keeps, why, who else sees it, and
          for how long. {INSTANCE_NAME} is run by {operator} (&ldquo;we&rdquo;), who is responsible
          for the data described here. You can reach us at{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
        {added ? (
          <p>
            This site also does some things the OpenSignup software doesn&apos;t do on its own.
            They&apos;re described under &ldquo;{ADDED_HEADING}&rdquo; below. Where they add to or
            differ from what this page says elsewhere, what they say applies.
          </p>
        ) : null}
        <p>
          When you sign up for a slot, the organizer of that signup sees your name, email address
          and note, and can download them. What they do with them is up to them, and they are
          responsible for it. Other visitors to the signup see how many places are taken.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">What we keep about organizers</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Your email address, which you sign in with.</li>
          <li>
            If you sign in with another provider, such as Google: the name, profile picture link,
            account identifier and sign-in tokens it gives us, which we use to sign you in.
          </li>
          <li>Your language.</li>
          <li>The signups, slots and settings you create.</li>
          <li>
            A record of activity in your account, such as sign-ins, changes to your signups, which
            of your pages you open and on what kind of device, sign-ups to your signups, and the
            emails we send about them.
          </li>
          <li>
            The sign-in links and codes we email you, until shortly after they are used or expire.
          </li>
          <li>If you connect an app or AI assistant, its approval and what keeps it connected.</li>
          {added ? (
            <li>Whatever &ldquo;{ADDED_HEADING}&rdquo; below says this site keeps.</li>
          ) : null}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">
          What we keep about people who sign up
        </h2>
        <p>People who sign up for a slot never create an account. We keep:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            Your name, which you need to give to sign up. We keep it with each slot you sign up for,
            so several people signed up with one email address each keep their own.
          </li>
          <li>
            Your email address, which you need to give unless the organizer has made it optional. We
            use it to send you a confirmation with your link to change or cancel, and, if the
            organizer has reminders on, a reminder and an email if your slot moves to a new date or
            time. If you leave it blank, we send you no email, and you get your link on screen and
            in your browser instead.
          </li>
          <li>
            Which slot you took, how many places, and your note. The organizer sees your note, so
            put in it only what they need to know, and leave out health or other sensitive details
            unless they need them.
          </li>
          <li>
            A record of what happens to your sign-up, such as when it is made, changed or cancelled,
            when we email you, when your link is opened, and whether you have turned reminders off.
          </li>
          {added ? (
            <li>Whatever &ldquo;{ADDED_HEADING}&rdquo; below says this site keeps.</li>
          ) : null}
        </ul>
        <p>
          Your browser keeps your link to change or cancel, and the name and email address you
          entered, so it can fill in the form next time. On a shared computer, clear this
          site&apos;s data when you have finished. The{' '}
          <Link href="/cookies" className="text-brand underline">
            cookies page
          </Link>{' '}
          has the details.
        </p>
        <p>If you sign someone else up, let them know, and point them to this page.</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Everyone who visits</h2>
        <p>
          We count visits to our pages and to signup pages, and clicks on some buttons, to see how
          the site is used. A count records the page or button, the kind of browser, the site, or
          which of our own links, you came from and, on a signup page, whether this browser has
          signed up to it and whether you&apos;re signed in as one of its organizers; not your name,
          email address or IP address. The counts on a signup page also decide whether to email its
          organizer when nobody seems to have opened it. We don&apos;t make these counts when your
          browser sends a Do Not Track or Global Privacy Control signal. That doesn&apos;t apply to
          the record of activity in an organizer&apos;s own account, described above.
        </p>
        <p>
          To prevent abuse, we keep the IP address behind sign-ins, sign-ups and some other
          requests, and the email address a sign-in or sign-up is for, normally for a few hours. Our
          servers also keep logs of errors and events, to keep the service working.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Emails</h2>
        <p>
          {sender} sends organizers sign-in emails. It may also email an organizer once about a
          draft they haven&apos;t published; once when nobody has signed up {UNSEEN_EMAIL_AFTER}{' '}
          after they publish a signup, with its link to send; and once after the last date of a
          signup people signed up for, to say how it went and offer to run it again. Each has a link
          that turns all three off, and we keep that choice. We may also email organizers about
          changes to our terms or this policy. {sender} sends people who sign up with an email
          address a confirmation and, if the organizer has reminders on, a reminder before their
          slot and an email if the slot moves to a new date or time. Each of these participant
          emails has a private link to change or cancel, so don&apos;t forward them. Reminders and
          moved-slot emails also have a link that stops both for that signup. {sender} sends no
          other marketing email.
          {added ? (
            <>
              {' '}
              Anything else this site sends is described under &ldquo;{ADDED_HEADING}&rdquo; below.
            </>
          ) : null}
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Who else handles your data</h2>
        <p>
          Besides the organizer, your data is handled by the providers that host this site and send
          its email, to provide those services. We don&apos;t sell personal data, use it for
          advertising, or let other companies track you on this site.
        </p>
        {added ? (
          <p>
            Any other provider this site uses is named under &ldquo;{ADDED_HEADING}&rdquo; below.
          </p>
        ) : null}
        <p>
          If an organizer uses AI drafting, what they type into it is sent to the AI provider this
          site uses, which turns it into a draft under its own terms. It goes as typed, so leave out
          anything you wouldn&apos;t want the provider to see.
        </p>
        <p>
          If you sign in with another provider, such as Google, you sign in on its site, and its own
          terms and privacy policy apply there.
        </p>
        <p>
          An organizer can connect an app or AI assistant to their account. It acts as them, with
          the permissions they approve, and what it reads is handled by its maker under its own
          terms. Reading participants&apos; names and email addresses needs a separate permission.
          An organizer can disconnect an app under <strong>Connected apps</strong> in their
          settings; it can keep access for up to {ACCESS_TOKEN_LIFETIME} after that, and no approval
          lasts longer than {GRANT_LIFETIME} without being given again.
        </p>
      </section>

      {added ? (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold tracking-tight">{ADDED_HEADING}</h2>
          {added.sections.map((section, i) => (
            <div key={i} className="space-y-3">
              <h3 className="text-lg font-semibold tracking-tight">{section.heading}</h3>
              {section.paragraphs.map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </div>
          ))}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Why we use your data</h2>
        <p>Data protection law asks us to say what allows us to use your data. For each use:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            To provide what you asked for: an organizer&apos;s account, sign-in, signups, and the AI
            drafting and connected apps an organizer chooses to use; a participant&apos;s place on a
            slot, the confirmation email, and the link to change or cancel it. (In GDPR terms, this
            is necessary to provide the service you asked for.)
          </li>
          <li>
            To send reminders and moved-slot emails, when the organizer has them on, so people turn
            up at the right time. (Our and the organizer&apos;s legitimate interests. Every one of
            these emails has a link that stops them.)
          </li>
          <li>
            To email an organizer once about a draft they haven&apos;t published, once when nobody
            has signed up for a signup they published, with its link, and once after their signup is
            over, offering to run it again. (Our legitimate interest in helping organizers use the
            service. Each of these emails has a link that stops them.)
          </li>
          <li>
            To keep the service safe and working: the abuse-prevention records, the activity records
            and server logs. (Our legitimate interest in preventing abuse and fixing problems.)
          </li>
          <li>
            To count, in total, how the service is used. (Our legitimate interest in improving the
            service.)
          </li>
          {added?.sections.map((section, i) => (
            <li key={i}>{section.why}</li>
          ))}
          <li>Where the law requires it, for example to answer a valid legal request.</li>
        </ul>
        <p>Where we rely on legitimate interests, you can object by emailing us.</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">How long we keep it</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            Organizer accounts, signups, the people signed up to them, and activity records: we
            don&apos;t delete these on a schedule yet, so they can stay until someone asks us to
            erase them. Deleting a signup takes it off the site but doesn&apos;t erase it.
          </li>
          <li>Sign-in links and codes: until shortly after they are used or expire.</li>
          <li>Abuse-prevention records: normally a few hours.</li>
          <li>Connected-app approvals: until they expire or the organizer disconnects the app.</li>
          {added?.sections.map((section, i) => (
            <li key={i}>{section.kept}</li>
          ))}
          <li>Server logs: as long as the hosting this site runs on keeps them.</li>
          <li>
            What your browser keeps: see the{' '}
            <Link href="/cookies" className="text-brand underline">
              cookies page
            </Link>
            .
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Where your data is stored</h2>
        <p>
          Your data is kept on servers we run or rent, and by the providers described above
          {added ? <> and under &ldquo;{ADDED_HEADING}&rdquo;</> : null}. If they are in another
          country, your data goes to that country. Email{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>{' '}
          to find out where they are and how your data is protected there.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Children</h2>
        <p>
          {INSTANCE_NAME} is not for children under 13 to use on their own. When a signup is for a
          child, such as a class rota or a team&apos;s snack list, a parent or guardian should sign
          up for them, with their own email address. If you think a child under 13 has signed up on
          their own, email{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>
          . We will check and delete their details.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Your rights</h2>
        <p>
          You can ask us for a copy of your data, including in a form you can take elsewhere, or ask
          us to correct it, delete it, limit how we use it, or stop a use you object to, by emailing{' '}
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {SUPPORT_EMAIL}
          </a>
          . If you signed up for a slot, you can also ask the organizer about their own use of your
          details. You can also complain to the data protection authority where you live or work.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Changes to this policy</h2>
        <p>
          When we change this policy, we change the date at the top of this page. If a change means
          using your data in a new way, we will tell organizers by email before it takes effect. If
          someone else takes over running this site, your data goes to them, and we will tell
          organizers by email first.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Other sites</h2>
        <p>
          Other sites running OpenSignup are run by other people, who are responsible for the data
          there. The OpenSignup project publishes the code only, and has no access to their data.
        </p>
      </section>
    </>
  );
}
