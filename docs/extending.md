# Extending OpenSignup

This guide is for a site that runs its own copy of OpenSignup, a clone or a fork it updates from here, and wants it to do something OpenSignup doesn't: send an email of its own, say, or run a nightly export.

The aim is to add what you need without editing OpenSignup's files. A file only you have never conflicts when you merge a new version of OpenSignup, so each place below is either a folder OpenSignup leaves empty or a short file that holds a single value or list. The guide walks through one example from start to finish, then covers the rules worth knowing and the other places a site can add things.

## Where things go

| You want to                                          | Add it here                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Run code on a schedule, or when something queues it  | A `*.jobs.ts` file in `src/jobs/extensions/` ([README](../src/jobs/extensions/README.md))  |
| Show people words, in every language                 | `src/messages/extensions/<language>.json` ([README](../src/messages/extensions/README.md)) |
| Remember what a job did                              | Activity rows under event names starting `site.`                                           |
| Keep data that changes, or that must be unique       | A table in `src/db/site-schema.ts` ([below](#a-table-of-your-own))                         |
| Send an email                                        | A template in a folder of your own, such as `src/email/templates/site/`                    |
| Link to a signup's Run it again card from an email   | A `via` of your own in `src/lib/site-run-again.ts`                                         |
| Let people stop an email                             | A page and a route of your own, with `UnsubscribeCard`                                     |
| Say what your additions do with people's data        | `src/lib/privacy-additions.ts`                                                             |
| Link your own pages from the footer                  | `src/lib/footer-links.ts`                                                                  |
| Offer example signups to start from                  | `src/lib/site-starters.ts`                                                                 |
| Turn down a sign-up by a rule of your own            | `src/site/new-sign-up.ts` ([README](../src/site/README.md))                                |
| Hold a sign-up until something else is checked       | The same file, then `src/services/held-commitments.ts` ([below](#holding-a-sign-up))       |
| Take a held sign-up on to a page of your own         | `src/site/held-next.ts` ([README](../src/site/README.md#held-nextts))                      |
| Let one person sign up twice for the same slot       | `src/site/another-sign-up.ts` ([README](../src/site/README.md#another-sign-upts))          |
| Act on, or refuse, a sign-up being cancelled         | `src/site/sign-up-changes.ts` ([below](#a-say-before-a-sign-up-changes))                   |
| Say something of your own where people cancel        | `src/site/edit-page.tsx` ([below](#something-of-your-own-on-the-edit-page))                |
| Check a signup by a rule of your own before it opens | `src/site/publish-rule.ts` ([README](../src/site/README.md))                               |
| Ask the organizer something before it opens          | `src/site/publish-answers.ts` ([README](../src/site/README.md#publish-answersts))          |
| Show a notice of your own over a signup              | `src/site/signup-notice.tsx` ([README](../src/site/README.md#signup-noticetsx))            |
| Say something of your own on the Build tab           | `src/site/build-tab.tsx`, `build-lines.tsx` ([below](#lines-of-your-own-on-the-build-tab)) |
| Let organizers choose something for each signup      | `src/site/settings-cards.tsx` ([below](#a-setting-of-your-own-on-a-signup))                |
| Link a page of your own from account Settings        | `src/site/account-sections.ts` ([README](../src/site/README.md#account-sectionsts))        |
| Keep that choice when a signup is copied             | `src/site/copied-signup.ts` ([below](#a-setting-of-your-own-on-a-signup))                  |
| Show what you know about each sign-up on Responses   | `src/site/responses.tsx` ([below](#something-of-your-own-on-responses))                    |
| Tell a connected AI assistant about a signup         | `src/site/assistant-notice.ts` ([README](../src/site/README.md#assistant-noticets))        |

There is no place for a column of your own on one of OpenSignup's tables. Put it in a table of yours that refers to that one, or propose the column here.

## A worked example: tell an organizer their signup is full

This example emails the person who made a signup, once, when every spot on it has been taken. It has four parts, the words, the email, the jobs and the tests, and then it is translated and run. Each file is shown whole, and every one was built and tested in a copy of this repository before it went into this guide.

### 1. The words

People read the email, so its text goes in the message catalogs, translated like OpenSignup's own. An organizer reads it, so it goes under `organizer.extensions`, which puts it in the organizer's language. `src/messages/extensions/en.json`:

```json
{
  "organizer": {
    "extensions": {
      "fullEmail": {
        "subject": "{title} is full",
        "heading": "Every spot is taken",
        "intro": "<b>{title}</b> is full. Nobody else can sign up unless someone cancels or you add more spots.",
        "button": "Add more spots"
      }
    }
  }
}
```

Then run `pnpm dev` once (or `pnpm build`). It writes `src/messages/extensions/en.d.json.ts`, which gives the new messages their types. Until it does, `pnpm typecheck` says `"organizer.extensions.fullEmail"` is not a `Namespace`. Commit that file with the messages.

How to write plurals, selects and tags, and which namespace each audience reads, is in [docs/translating.md](translating.md) and [the messages README](../src/messages/extensions/README.md).

### 2. The email

Templates use the same layout and pieces as OpenSignup's own emails, from `src/email/templates/layout.tsx`. Put yours in a folder of your own under `src/email/templates/`. The lint that stops hard-coded text covers that whole folder, so every word has to come from the catalog. `src/email/templates/site/full-email.tsx`:

```tsx
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { EmailButton, EmailHeading, EmailIntro, EmailLayout, strong } from '../layout';

/** The subject line, which the email's preview text repeats. */
export function fullEmailSubject(locale: CatalogLocale, title: string): string {
  return getServerTranslator(locale, 'organizer.extensions.fullEmail')('subject', { title });
}

export function FullEmail({
  locale,
  title,
  buildUrl,
}: {
  locale: CatalogLocale;
  title: string;
  buildUrl: string;
}) {
  const t = getServerTranslator(locale, 'organizer.extensions.fullEmail');
  return (
    <EmailLayout locale={locale} preview={fullEmailSubject(locale, title)}>
      <EmailHeading>{t('heading')}</EmailHeading>
      <EmailIntro>{t.rich('intro', { title, b: strong })}</EmailIntro>
      <EmailButton href={buildUrl}>{t('button')}</EmailButton>
    </EmailLayout>
  );
}
```

### 3. The jobs

Two jobs, the same shape as OpenSignup's reminders (`src/jobs/reminders.ts`):

- A **scan** on a schedule finds the signups that might need the email and queues one send job for each.
- A **send job** checks again that its signup still needs the email, sends it, and records that it did.

Nothing is queued when someone signs up. The scan is the scheduler, and the record of a sent email is what stops a second one. `src/jobs/extensions/full-email/full-email.ts`:

```ts
import { and, eq, isNull, sql } from 'drizzle-orm';
import { createElement } from 'react';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { getEmailTransport } from '@/email';
import { renderEmail } from '@/email/render';
import { isPermanentSendFailure, sendScrubbed } from '@/email/send-error';
import { FullEmail, fullEmailSubject } from '@/email/templates/site/full-email';
import { localeOfOrganizer } from '@/i18n/locale';
import { getBoss } from '@/jobs/queue';
import { recordActivity } from '@/lib/activity';
import { buildPageUrl } from '@/lib/links';
import { spotCounts } from '@/lib/spot-counts';
import { committedBySlot } from '@/services/commitments';
import { listSlotsForSignup } from '@/services/slots';

export const FULL_EMAIL_QUEUES = {
  dispatch: 'site.full-email.dispatch',
  send: 'site.full-email.send',
};

const SENT = 'site.full_email.sent';
const REFUSED = 'site.full_email.refused';

/** What each send job is sent. */
export interface FullEmailJob {
  signupId: string;
}

/** Still worth an email: open, not deleted, and not emailed about yet. */
const stillDue = and(
  eq(signups.status, 'open'),
  isNull(signups.deletedAt),
  sql`NOT EXISTS (
    SELECT 1 FROM ${activity}
    WHERE ${activity.signupId} = ${signups.id}
      AND ${activity.eventType} IN (${SENT}, ${REFUSED})
  )`,
);

/** Someone signed up in the last hour: what makes a signup worth checking. */
const signedUpLately = sql`EXISTS (
  SELECT 1 FROM ${commitments}
  WHERE ${commitments.signupId} = ${signups.id}
    AND ${commitments.createdAt} > now() - interval '1 hour'
)`;

/** The scan: one send job for each signup that might have just filled up. */
export async function dispatchFullEmails(): Promise<{ enqueued: number }> {
  const due = await getDb()
    .select({ signupId: signups.id })
    .from(signups)
    .where(and(stillDue, signedUpLately));
  const boss = await getBoss();
  for (const { signupId } of due) {
    const job: FullEmailJob = { signupId };
    await boss.send(FULL_EMAIL_QUEUES.send, job);
  }
  return { enqueued: due.length };
}

/** Emails the signup's creator if it is full and still due, and records that it did. */
export async function sendFullEmailJob({ signupId }: FullEmailJob): Promise<void> {
  const db = getDb();
  // Ask `stillDue` again: the job can run long after the scan, and another
  // job for the same signup may have sent the email since.
  const [row] = await db
    .select({
      id: signups.id,
      title: signups.title,
      workspaceId: signups.workspaceId,
      organizerId: organizers.id,
      email: organizers.email,
      locale: organizers.locale,
    })
    .from(signups)
    .innerJoin(organizers, eq(organizers.id, signups.organizerId))
    .where(and(eq(signups.id, signupId), stillDue))
    .limit(1);
  if (!row) return;

  const counts = spotCounts(await listSlotsForSignup(db, row), await committedBySlot(db, row));
  if (!(counts.allSlotsOpen && counts.open === 0 && counts.taken > 0)) return;

  // In the organizer's own language, as their screens are.
  const locale = localeOfOrganizer({ locale: row.locale });
  const { html, text } = await renderEmail(
    createElement(FullEmail, { locale, title: row.title, buildUrl: buildPageUrl(row.id) }),
  );

  let eventType: typeof SENT | typeof REFUSED = SENT;
  try {
    await sendScrubbed(getEmailTransport(), {
      to: row.email,
      subject: fullEmailSubject(locale, row.title),
      html,
      text,
    });
  } catch (err) {
    // Anything but a refusal for good throws, and pg-boss tries again.
    if (!isPermanentSendFailure(err)) throw err;
    eventType = REFUSED;
  }

  await recordActivity(db, {
    signupId: row.id,
    workspaceId: row.workspaceId,
    actor: { actorId: null, actorType: 'system' },
    eventType,
    payload: { organizerId: row.organizerId },
  });
}
```

A few things it does on purpose:

- **It counts spots the way the signup's page does.** `spotCounts` with `listSlotsForSignup` and `committedBySlot` is how OpenSignup's own screens count, so "full" means what the organizer sees. A slot with no limit is never full (`open` is null). A signup with a closed slot never counts as full either (`allSlotsOpen` is false), because a closed slot can still have free spots, though the people signed up to it do count as taken.
- **It checks `deletedAt` itself.** A job reads the database directly, so nothing else skips a deleted signup for it.
- **It records a refusal too.** When the mail server refuses the address for good, the job records `site.full_email.refused` instead of failing, so the next scan doesn't queue it again. Any other failure throws, and pg-boss tries again.
- **It sends through `sendScrubbed`,** which takes the address out of a failure before anything logs it.
- **It reads the organizer's language** from their account with `localeOfOrganizer`, the same rule their screens use. An email about a signup that its participants read would use `localeOfSignup(signup.settings.locale)` instead.

Then the file the worker loads, which lists the jobs. `src/jobs/extensions/full-email.jobs.ts`:

```ts
import type { JobDefinition } from '@/jobs/registry';
import {
  FULL_EMAIL_QUEUES,
  dispatchFullEmails,
  sendFullEmailJob,
  type FullEmailJob,
} from './full-email/full-email';

export const jobs: JobDefinition[] = [
  {
    name: FULL_EMAIL_QUEUES.send,
    run: (data: FullEmailJob) => sendFullEmailJob(data),
    failureMessage: 'full email failed',
    logFields: (data: FullEmailJob) => ({ signupId: data.signupId }),
  },
  {
    name: FULL_EMAIL_QUEUES.dispatch,
    schedule: '*/15 * * * *', // every 15 minutes
    run: () => dispatchFullEmails(),
    failureMessage: 'full email dispatch failed',
  },
];
```

The worker imports every `*.jobs.ts` file in that folder when it starts. Helpers and tests can sit beside them, in a folder of their own as here. [The jobs README](../src/jobs/extensions/README.md) explains each field of a job, and what happens when one fails to load.

The scan looks back one hour and runs every 15 minutes, so each new sign-up gets about four chances to be noticed. If the worker is stopped for longer than an hour, a signup that filled during that time is missed. That's acceptable for this email. For an email that mustn't be missed, look further back instead.

### 4. Tests

`pnpm test` runs every `*.test.ts` and `*.test.tsx` file under `src/`, and `pnpm test:db` runs every `*.db.test.ts` file against the local Postgres, so tests of yours go beside the code they test.

The email, rendered in every language with a catalog. `src/email/templates/site/full-email.test.tsx`:

```tsx
import { describe, expect, it } from 'vitest';
import { renderEmail } from '@/email/render';
import { CATALOG_LOCALES } from '@/i18n/config';
import { FullEmail, fullEmailSubject } from './full-email';

describe('full email', () => {
  it.each(CATALOG_LOCALES)('names the signup and links to it in %s', async (locale) => {
    const { html, text } = await renderEmail(
      <FullEmail locale={locale} title="Snack duty" buildUrl="https://example.com/app/b" />,
    );
    expect(text).toContain('Snack duty');
    expect(html).toContain('href="https://example.com/app/b"');
    expect(html).toContain(`lang="${locale}"`);
    expect(fullEmailSubject(locale, 'Snack duty')).toContain('Snack duty');
  });
});
```

The jobs, against a real database. The test makes its signups through OpenSignup's own services, so they look like real ones. It replaces pg-boss with a stand-in that records what the scan queues, so no worker needs to run. It also watches the email transport (the console transport in development and tests), so it sends nothing. `src/jobs/extensions/full-email/full-email.db.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { getEmailTransport } from '@/email';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot } from '@/services/commitments';
import { createSignup, publishSignup } from '@/services/signups';
import { listSlotsForSignup } from '@/services/slots';
import { FULL_EMAIL_QUEUES, dispatchFullEmails, sendFullEmailJob } from './full-email';

// pg-boss as the scan sees it: records each job it's sent, with no worker running.
const queue = vi.hoisted(() => ({ send: vi.fn(async (..._job: unknown[]) => 'job-id') }));
vi.mock('@/jobs/queue', () => ({ getBoss: async () => ({ send: queue.send }) }));

const db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: 'pat@example.com',
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: 'pat@example.com', name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `full-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Full email test',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
});

afterAll(async () => {
  // The workspace cascades its signups, slots, sign-ups and activity.
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});

/** A published signup with one slot of `capacity`, and `taken` sign-ups on it. */
async function makeSignup(capacity: number, taken: number): Promise<string> {
  const created = await createSignup(
    db,
    actor,
    workspaceId,
    { title: 'Snack duty', description: '', tags: [], visibility: 'unlisted', settings: {} },
    {
      template: {
        id: 'default',
        fields: [
          {
            ref: 'what',
            label: 'What',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: [{ capacity, values: { what: 'Oranges' } }],
      },
    },
  );
  if (!created.ok) throw new Error(created.error.message);
  const published = await publishSignup(db, actor, created.value.id);
  if (!published.ok) throw new Error(published.error.message);
  const [slot] = await listSlotsForSignup(db, { id: created.value.id, workspaceId });
  for (let i = 0; i < taken; i++) {
    const commit = await commitToSlot(db, slot!.id, {
      name: 'Sam Example',
      email: `sam${i}@example.com`,
      quantity: 1,
    });
    if (!commit.ok) throw new Error(commit.error.message);
  }
  return created.value.id;
}

const sentRows = (signupId: string) =>
  db
    .select({ id: activity.id })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'site.full_email.sent')));

describe('full email (db)', () => {
  it('queues a signup someone just signed up for', async () => {
    const signupId = await makeSignup(2, 1);
    queue.send.mockClear();
    await dispatchFullEmails();
    expect(queue.send).toHaveBeenCalledWith(FULL_EMAIL_QUEUES.send, { signupId });
  });

  it('emails once when every spot is taken', async () => {
    const signupId = await makeSignup(2, 2);
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendFullEmailJob({ signupId });
      await sendFullEmailJob({ signupId });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0]).toMatchObject({ to: 'pat@example.com' });
      expect(await sentRows(signupId)).toHaveLength(1);
    } finally {
      send.mockRestore();
    }
  });

  it("doesn't queue a signup it has emailed about", async () => {
    const signupId = await makeSignup(1, 1);
    await sendFullEmailJob({ signupId });
    queue.send.mockClear();
    await dispatchFullEmails();
    expect(queue.send).not.toHaveBeenCalledWith(FULL_EMAIL_QUEUES.send, { signupId });
  });

  it("doesn't email while a spot is open", async () => {
    const signupId = await makeSignup(2, 1);
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendFullEmailJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(await sentRows(signupId)).toHaveLength(0);
    } finally {
      send.mockRestore();
    }
  });
});
```

Before you trust a test like "emails once", break the code it guards on purpose (drop the `NOT EXISTS`, say) and check the test fails. A test that can't fail proves nothing.

### 5. Translate

Every language that has shipped needs the new words before the catalog check passes. Today that's Swedish. Until then `pnpm test src/i18n` fails with lines like `sv organizer.extensions.fullEmail.subject: missing, but sv is in SHIPPED.organizer`. A language that hasn't shipped yet, German today, only gets a warning, but translate it too so it's ready when it launches.

If you use Claude Code, the `translate` skill (`.claude/skills/translate/SKILL.md`) does this for you, review included. By hand:

1. List what each language is missing:

   ```bash
   pnpm exec tsx .claude/skills/translate/scripts/to-translate.mjs sv --audience organizer
   ```

2. Write the translations in `src/messages/extensions/sv.json`, under the same keys as in `en.json`. Follow the glossary in [docs/translating.md](translating.md).
3. Record the English each one was translated from. This writes `src/i18n/translated-from/extensions/sv.json`, which you commit, and which the check uses to spot a translation whose English has changed since:

   ```bash
   pnpm exec tsx .claude/skills/translate/scripts/mark-translated.mjs sv organizer.extensions.fullEmail
   ```

Do the same for `de`. Never edit the record by hand.

### 6. Check and run it

Run the same checks as for any change:

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm knip && pnpm test && pnpm test:db
```

Then start the worker (`pnpm worker`) beside the app. Its log says `worker extension loaded`, with your file and its queues. With the console transport (`EMAIL_TRANSPORT=console`, the default in development), sent emails print to the worker's log instead of going out. Fill a signup and wait for the next quarter hour.

Before it goes live:

- **Say so on your privacy page.** This email uses the organizer's address for something OpenSignup doesn't do, so describe it in `src/lib/privacy-additions.ts` (see [Branding your instance](../README.md#branding-your-instance)).
- **Think about a way to stop it.** This email goes once per signup, to the person who made it, about their own signup. An email that repeats, or that people didn't ask for, also needs a link that turns it off (see [Letting people stop an email](#letting-people-stop-an-email)).
- **Publish your source.** Your jobs change what the code does. OpenSignup is AGPL-3.0, so if your site is open to other people, point `NEXT_PUBLIC_SOURCE_URL` at where your copy's code can be read.

## Rules worth knowing

### A job acts for nobody

The services that change signups take an organizer's `Actor`, and the policy layer checks it. A job has no organizer, so it doesn't call them. Like the reminder jobs, it reads the database directly. That means the conditions in its own queries are all that decide whom it emails and about what. Keep them in one place, as `stillDue` is above, so the scan and the send job can't drift apart. Check `deletedAt` yourself.

### Each email goes once only if one worker runs

The only thing that stops a second email is the send job checking for its `sent` row before it sends. That check isn't a lock. It works because an instance runs exactly one worker, which runs each queue's jobs one at a time. Jobs of two different queues do run side by side, so if two of yours could email the same person the same news, have one of them not send while the other is due. Two worker processes could both find no row and both send. pg-boss also retries a job that throws, and a job still running after 15 minutes, so:

- Check the record first.
- Record right after sending, before anything else that can throw.

An email that went out just before the recording failed is sent again by the retry. OpenSignup's reminders accept that too.

### Activity rows are yours to name, and others can see them

Record anything under an event name starting `site.` (`SiteActivityEvent` in `src/db/schema/activity.ts`). OpenSignup's code never records one or acts on one. A row with a `signupId` does show with the rest of that signup's activity, for example in `GET /api/signups/{id}/activity`, so leave out anything a member of the workspace shouldn't see.

The activity log is append-only. To keep a setting that can change, such as someone turning an email off and on again, record each change and read the newest.

### Columns in a select's fields lose their table name

Drizzle writes a column in a `sql` template as `"signups"."id"` in a `where`, and in any query with a join. But in the fields of a select from one table (`db.select({ due: sql`…` }).from(signups)`), it writes just `"id"`. Inside a subquery, `"id"` then means the inner table's own `id`. The condition compares a row with itself and is quietly wrong:

```sql
select EXISTS (SELECT 1 FROM "activity" WHERE "signup_id" = "id") from "signups"
```

The example only uses its conditions in a `where`, so it's safe. If a condition of yours can end up in a select's fields (to log which conditions failed, say), name the tables in plain SQL with an alias for the inner one:

```ts
sql`EXISTS (SELECT 1 FROM activity a WHERE a.signup_id = signups.id)`;
```

### Links in emails

`@/lib/links` builds absolute links to OpenSignup's own pages: `publicSignupUrl(slug)`, `buildPageUrl(signupId)`, `signupPrintUrl(slug)` and more. For a page of your own, join `NEXT_PUBLIC_APP_URL` from `getEnv()` (`@/lib/env`) and your path.

## Other things a site can add

### A table of your own

Activity rows suit a job that has to remember it did something. For data that changes, or that must be unique, add a table. Its migrations go in a list of their own, which `pnpm db:migrate` runs after OpenSignup's, so the two never collide.

This example records who turned up, once for each sign-up. Like the email above, it was built and run in a copy of this repository first.

1. **Write the table** in `src/db/site-schema.ts`, in place of its empty `export {}`. The name starts with `site_`, and column names are written in snake_case in the database, as OpenSignup's are:

   ```ts
   import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
   import { commitments } from '@/db/schema/commitments';
   import { workspaces } from '@/db/schema/workspaces';

   /** Who turned up: a row for each sign-up an organizer has checked in. */
   export const siteCheckIns = pgTable('site_check_ins', {
     commitmentId: text()
       .primaryKey()
       .references(() => commitments.id, { onDelete: 'cascade' }),
     workspaceId: text()
       .notNull()
       .references(() => workspaces.id, { onDelete: 'cascade' }),
     checkedInAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
   });
   ```

2. **Write its migration**, read it, and commit it with the `meta` folder beside it:

   ```bash
   pnpm db:generate:site --name check_ins
   ```

   It writes `src/db/site-migrations/0000_check_ins.sql`. Never edit a migration that has already run anywhere: change the table and run the command again, which writes the next one.

3. **Run it.** `pnpm db:migrate` runs OpenSignup's migrations and then yours, each once. A deploy that already runs that command needs no change.

4. **Use it** from a service of your own, by the rules OpenSignup's services follow: call the policy guard before touching the workspace's data, skip deleted signups, and record the change in the same transaction. `src/services/site/check-ins.ts`:

   ```ts
   import { and, eq, isNull } from 'drizzle-orm';
   import type { Db } from '@/db/client';
   import { commitments } from '@/db/schema/commitments';
   import { signups } from '@/db/schema/signups';
   import { siteCheckIns } from '@/db/site-schema';
   import { activityActor, recordActivity } from '@/lib/activity';
   import { serviceError, type ServiceError } from '@/lib/errors';
   import { requireWorkspaceWrite, type Actor } from '@/lib/policy';
   import { err, ok, type Result } from '@/lib/result';
   import { isActiveCommitment } from '@/services/commitments';

   /** Checks in one sign-up. Doing it again changes nothing. */
   export async function checkIn(
     db: Db,
     actor: Actor,
     commitmentId: string,
   ): Promise<Result<{ commitmentId: string }, ServiceError>> {
     const [found] = await db
       .select({ signupId: signups.id, workspaceId: signups.workspaceId })
       .from(commitments)
       .innerJoin(signups, eq(signups.id, commitments.signupId))
       .where(and(eq(commitments.id, commitmentId), isActiveCommitment, isNull(signups.deletedAt)))
       .limit(1);
     if (!found?.workspaceId) return err(serviceError('not_found', 'sign-up not found'));
     const { signupId, workspaceId } = found;
     requireWorkspaceWrite(actor, workspaceId);

     await db.transaction(async (tx) => {
       const added = await tx
         .insert(siteCheckIns)
         .values({ commitmentId, workspaceId })
         .onConflictDoNothing()
         .returning();
       if (added.length === 0) return;
       await recordActivity(tx, {
         signupId,
         workspaceId,
         actor: activityActor(actor),
         eventType: 'site.check_in.added',
         payload: { commitmentId },
       });
     });
     return ok({ commitmentId });
   }
   ```

   Its test goes beside it, as `check-ins.db.test.ts`, made as the email's is.

The rules:

- **Start every table's name with `site_`.** OpenSignup never does, so a table of its own never takes your name, and `pnpm db:push` leaves yours alone. `pnpm test src/db` fails if one of yours doesn't.
- **Never change one of OpenSignup's tables from there,** by hand in a migration or by exporting it from `site-schema.ts`. Its next migration expects them as it left them.
- **Use a `text` column with a `$type`, not a `pgEnum`.** `pnpm db:push` would offer to drop the enum, since it only knows to leave tables alone.
- **Say what deleting does on every foreign key to one of OpenSignup's tables.** With `cascade`, your row goes with the row it refers to. With `restrict`, or with no `onDelete` at all, your row makes OpenSignup's delete fail, and the organizer gets a 500: one check-in would stop them deleting that slot. Use it only behind a rule of yours that refuses first ([`src/site/sign-up-changes.ts`](#a-say-before-a-sign-up-changes)). And while a slot or a sign-up is locked, adding a row that refers to it waits for that lock, which can deadlock: [`src/site/README.md`](../src/site/README.md#what-is-locked-in-within) says which rows to keep a foreign key off.
- **Not every delete removes a row.** A deleted signup is only marked (`signups.deletedAt`), and so is a cancelled sign-up (`commitments.status`), so your row stays and your queries have to check.
- **Look before you upgrade.** OpenSignup's migrations run before yours. If a new version drops or changes a column one of your foreign keys refers to, its migration can fail on that key. Deploy a migration of yours that lets go of the column first, then the new version.

If the table keeps anything about people, say so on your privacy page (see below).

### A rule for who may sign up

`src/site/new-sign-up.ts` exports `null`. Replace it with a function, and OpenSignup asks it before each new sign-up and each move to another slot, once its own checks (closed, full, the per-person limit) have passed and before anything is written:

```ts
import type { NewSignUpRule } from '@/services/site-rules';

export const newSignUp: NewSignUpRule | null = async (_tx, { participant }) =>
  participant.email?.toLowerCase().endsWith('@chess.example.org')
    ? { kind: 'confirm' }
    : { kind: 'refuse', reason: 'site.members_only', message: 'only club members can sign up' };
```

A refusal is a `409` with `details.reason` `site.members_only`, and the sign-up sheet says `participant.extensions.errors.members_only` from your catalog, or its general line when you have none. If your rule needs an email address, as this one does, `needsEmail` makes the sheet ask for one before anyone is turned down ([below](#lines-of-your-own-where-people-sign-up)). The rule runs inside the sign-up's transaction, with the slot's row locked, so it reads what it needs through the `tx` it is given and calls no service. [The folder's README](../src/site/README.md) gives the rules, what the rule is told, how screens word a refusal, how to budget the statements it adds, and how to test it.

### Holding a sign-up

The same rule can answer `{ kind: 'hold' }`, for a sign-up that isn't final until something else has happened: an organizer approves it, say, or another service answers. The person's spot is taken and their screens say you're holding it, but no email goes out. Then code of yours, a job or a route, ends the hold with one of two functions from `@/services/held-commitments`:

```ts
const confirmed = await confirmHeldCommitment(db, commitmentId); // final: reminders go out as usual
if (confirmed.ok) {
  await notifyCommitmentCreated(db, commitmentId, editTokenFor(commitmentId)); // the usual confirmation
}

await releaseHeldCommitment(db, commitmentId); // cancelled: someone else can take the spot
```

Check what comes back, as here: the person may have cancelled first, and then nothing was confirmed. `notifyCommitmentCreated` is in `@/email/notify`, and `editTokenFor` in `@/lib/token`.

When the person has something to do first, such as accept a venue's waiver, give the path of your page for it in `src/site/held-next.ts`. The sign-up sheet then goes straight there, and the signup's page and the edit page link to it as "Finish" for as long as the spot is held:

```ts
export const heldNext: HeldNext | null = ({ slug, commitmentId, editToken }) =>
  `/s/${slug}/waiver/${commitmentId}?token=${encodeURIComponent(editToken)}`;
```

**OpenSignup never ends a hold by itself,** so a site that holds sign-ups must also release them, or the spots stay taken. Both functions take your open transaction too, and neither checks who is asking: do that first. [The folder's README](../src/site/README.md#holding-a-sign-up) says what each answers, and what people can and can't do with a sign-up while it is held.

### A say before a sign-up changes

A site that keeps something beside each sign-up, such as a locker or a place on a course, needs to know when one is about to end. `src/site/sign-up-changes.ts` exports `null`. Replace it with one or both of these, and OpenSignup asks before someone cancels, takes more or fewer spots or moves to another slot, before an organizer removes them, and before an organizer deletes a slot or a signup:

```ts
import { eq } from 'drizzle-orm';
import { siteLockers } from '@/db/site-schema';
import type { SignUpChanges } from '@/services/site-rules';
import { courseHasBegun } from './course/calendar';

export const signUpChanges: SignUpChanges | null = {
  // Asked first, outside any transaction, so it may call another service.
  before: async (_db, change) =>
    change.kind === 'cancel' && (await courseHasBegun(change.commitment.slotId))
      ? { kind: 'refuse', reason: 'site.course_begun', message: 'the course has already begun' }
      : { kind: 'confirm' },
  // Asked in the change's own transaction: what it writes is undone if the change fails.
  within: async (tx, change) => {
    if (change.kind === 'cancel' || change.kind === 'remove') {
      await tx.delete(siteLockers).where(eq(siteLockers.commitmentId, change.commitment.id));
    }
    return { kind: 'confirm' };
  },
};
```

Either can refuse, which leaves everything as it was, and screens word the refusal from your catalog as they do for a new sign-up. **A change that `before` let through can still fail afterwards**, so what `before` does has to be safe to have done for nothing. **It can also go through on a sign-up that changed while `before` was answering**, and only `within` is told how it stands by then, so a refusal that has to hold belongs in `within`. [The folder's README](../src/site/README.md#sign-up-changests) says what each kind of change comes with, which rows are locked in `within` and how to avoid a deadlock there, and how to remove someone as part of a transaction of your own.

### Something of your own on the edit page

A refusal comes after someone has pressed the button. `src/site/edit-page.tsx`, `null` here, lets the page where people change or cancel their sign-up say what to expect first. This example, built and run in a copy of this repository first, goes with the lockers above:

```tsx
import { eq } from 'drizzle-orm';
import { siteLockers } from '@/db/site-schema';
import { getServerTranslator } from '@/i18n/server';
import type { EditPage } from '@/services/site-rules';

export const editPage: EditPage | null = async (db, { commitment, locale }) => {
  const t = getServerTranslator(locale, 'participant.extensions.locker');
  if (commitment.status === 'cancelled') return { cancelled: t('freed') };
  const [locker] = await db
    .select()
    .from(siteLockers)
    .where(eq(siteLockers.commitmentId, commitment.id));
  if (!locker) return null;
  return {
    beforeCancel: t('goes'),
    cancelLabel: t('cancel'),
    // One locker, one spot. `signUpChanges` refuses a new quantity as well.
    lockQuantity: true,
    below: <p className="text-sm">{t('yours', { number: String(locker.number) })}</p>,
  };
};
```

Its words are yours, under `participant.extensions.locker`: `yours` ("Your locker is number {number}."), `goes` ("If you cancel, your locker goes to someone else."), `cancel` ("Cancel and give up my locker") and `freed` ("If you had a locker, it's free for someone else now."). It can also put something above the form (`above`), which on a held sign-up takes the place of OpenSignup's own notice. If it throws, the error is logged and the page shows without any of it, so people can always cancel. **It only says things:** what refuses a change is still `signUpChanges`. [The folder's README](../src/site/README.md#edit-pagetsx) says what it is given and where each part shows.

### A setting of your own on a signup

A rule like that often needs a choice from the organizer: this signup is for members only, that one isn't. Two files in `src/site/`, both `null` here, make room for it. `settings-cards.tsx` shows a card of yours on the signup's Settings tab, and `copied-signup.ts` copies what the organizer chose when they run the signup again. This example, like the others, was built and run in a copy of this repository first.

1. **A table for the choice**, in `src/db/site-schema.ts`, with its migration ([as above](#a-table-of-your-own)):

   ```ts
   import { pgTable, text } from 'drizzle-orm/pg-core';
   import { signups } from '@/db/schema/signups';
   import { workspaces } from '@/db/schema/workspaces';

   /** The signups only club members may sign up for: a row for each, none for the rest. */
   export const siteMembersOnly = pgTable('site_members_only', {
     signupId: text()
       .primaryKey()
       .references(() => signups.id, { onDelete: 'cascade' }),
     workspaceId: text()
       .notNull()
       .references(() => workspaces.id, { onDelete: 'cascade' }),
   });
   ```

2. **The card**, a server component, in `src/site/members-only/card.tsx`. Its words are yours, under `organizer.extensions.membersOnly` (`title`, `label`, `save` and `saving`), but for OpenSignup's "Saved":

   ```tsx
   import { eq } from 'drizzle-orm';
   import { getDb } from '@/db/client';
   import { siteMembersOnly } from '@/db/site-schema';
   import { getServerTranslator } from '@/i18n/server';
   import type { SettingsCardsProps } from '@/services/site-rules';
   import { MembersOnlyForm } from './form';

   export async function MembersOnlyCard({ signup, locale }: SettingsCardsProps) {
     const t = getServerTranslator(locale, 'organizer.extensions.membersOnly');
     const rows = await getDb()
       .select()
       .from(siteMembersOnly)
       .where(eq(siteMembersOnly.signupId, signup.id));
     return (
       <section
         aria-labelledby="members-only-heading"
         className="rounded-xl border border-surface-sunk bg-white p-6"
       >
         <h2 id="members-only-heading" className="text-sm font-semibold">
           {t('title')}
         </h2>
         <MembersOnlyForm
           signupId={signup.id}
           on={rows.length > 0}
           text={{
             label: t('label'),
             save: t('save'),
             saving: t('saving'),
             saved: getServerTranslator(locale, 'organizer.saveNotice')('saved'),
           }}
         />
       </section>
     );
   }
   ```

   Its form is a client component, in `src/site/members-only/form.tsx`, so it can say "Saved" beside its button, or why a save was refused, without a new address:

   ```tsx
   'use client';

   import { useActionState } from 'react';
   import { AsyncSubmitButton } from '@/components/ui/async-submit-button';
   import { FormError } from '@/components/ui/form-error';
   import { SavedNotice } from '@/components/ui/save-notice';
   import { saveMembersOnlyAction } from './actions';

   export function MembersOnlyForm({
     signupId,
     on,
     text,
   }: {
     signupId: string;
     on: boolean;
     text: { label: string; save: string; saving: string; saved: string };
   }) {
     const [state, save] = useActionState(saveMembersOnlyAction.bind(null, signupId), {});
     return (
       // Keyed on the stored value, so after a save the box shows it.
       <form key={String(on)} action={save} className="mt-3 flex flex-col items-start gap-4">
         <label className="flex cursor-pointer items-center gap-2 text-sm">
           <input type="checkbox" name="on" defaultChecked={on} className="h-4 w-4 accent-brand" />
           {text.label}
         </label>
         {state.refused ? <FormError>{state.refused}</FormError> : null}
         <div className="flex flex-wrap items-center gap-3">
           <AsyncSubmitButton
             loadingLabel={text.saving}
             className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover"
           >
             {text.save}
           </AsyncSubmitButton>
           {state.saved ? <SavedNotice role="status">{text.saved}</SavedNotice> : null}
         </div>
       </form>
     );
   }
   ```

   and `src/site/settings-cards.tsx` names it:

   ```tsx
   import type { SettingsCards } from '@/services/site-rules';
   import { MembersOnlyCard } from './members-only/card';

   export const settingsCards: SettingsCards | null = MembersOnlyCard;
   ```

3. **The action that saves it**, in `src/site/members-only/actions.ts`. The tab checks nothing for you here, because anyone can call a server action without opening the tab. This one calls `requireOrganizerSession` itself, and `withSignupWriteLock` calls `requireWorkspaceWrite`. Saved or refused, it answers the form and doesn't redirect, not even to the tab: that can build the whole tab again and drop an unsaved choice in the tab's own form, and a refusal put in the address would still be there after the next save works:

   ```ts
   'use server';

   import { eq } from 'drizzle-orm';
   import { revalidatePath } from 'next/cache';
   import { requireOrganizerSession, toActor } from '@/auth/session';
   import { getDb } from '@/db/client';
   import { siteMembersOnly } from '@/db/site-schema';
   import { localeOfOrganizer } from '@/i18n/locale';
   import { getServerTranslator } from '@/i18n/server';
   import { activityActor, recordActivity } from '@/lib/activity';
   import { refusalAsResult } from '@/lib/errors';
   import { refusalText } from '@/lib/organizer-errors';
   import { signupTabPath } from '@/lib/organizer-paths';
   import { ok } from '@/lib/result';
   import { withSignupWriteLock } from '@/services/locks';

   /** What the form shows after Save: that it saved, or why it was refused. Neither before. */
   type SaveState = { saved?: boolean; refused?: string };

   export async function saveMembersOnlyAction(
     signupId: string,
     _state: SaveState,
     formData: FormData,
   ): Promise<SaveState> {
     const session = await requireOrganizerSession();
     const actor = toActor(session);
     const on = formData.get('on') === 'on';
     const result = await refusalAsResult(() =>
       // Finds the signup, calls requireWorkspaceWrite and locks the row.
       withSignupWriteLock(getDb(), actor, signupId, async (tx, { workspaceId }) => {
         if (on && workspaceId !== null) {
           await tx.insert(siteMembersOnly).values({ signupId, workspaceId }).onConflictDoNothing();
         } else {
           await tx.delete(siteMembersOnly).where(eq(siteMembersOnly.signupId, signupId));
         }
         await recordActivity(tx, {
           signupId,
           workspaceId,
           actor: activityActor(actor),
           eventType: 'site.members_only.saved',
           payload: { on },
         });
         return ok(null);
       }),
     );
     if (!result.ok) {
       const t = getServerTranslator(localeOfOrganizer(session), 'organizer.errors');
       return { refused: refusalText(t, result.error) };
     }
     revalidatePath(signupTabPath(signupId, 'settings'));
     return { saved: true };
   }
   ```

4. **The copy.** Run it again copies only what OpenSignup knows about, so without this a copy of a members-only signup would be open to everyone, and nobody would be told. `src/site/copied-signup.ts`:

   ```ts
   import { eq } from 'drizzle-orm';
   import { siteMembersOnly } from '@/db/site-schema';
   import type { CopiedSignupWriter } from '@/services/site-rules';

   export const copiedSignup: CopiedSignupWriter | null = async (
     tx,
     { originalId, copyId, workspaceId },
   ) => {
     const [on] = await tx
       .select()
       .from(siteMembersOnly)
       .where(eq(siteMembersOnly.signupId, originalId));
     if (on) await tx.insert(siteMembersOnly).values({ signupId: copyId, workspaceId });
   };
   ```

   It runs in the copy's transaction, so if it throws, no copy is made. It covers a copy made through the REST API or by an AI assistant too. A copy's fields keep their `ref`s, but its fields and slots have new ids.

5. **The rule reads it**, through the transaction it is given. `src/site/new-sign-up.ts`:

   ```ts
   import { eq } from 'drizzle-orm';
   import { siteMembersOnly } from '@/db/site-schema';
   import type { NewSignUpRule } from '@/services/site-rules';

   export const newSignUp: NewSignUpRule | null = async (tx, { signup, participant }) => {
     const [on] = await tx
       .select()
       .from(siteMembersOnly)
       .where(eq(siteMembersOnly.signupId, signup.id));
     return !on || participant.email?.toLowerCase().endsWith('@chess.example.org')
       ? { kind: 'confirm' }
       : { kind: 'refuse', reason: 'site.members_only', message: 'only club members can sign up' };
   };
   ```

   It now sends one more statement for each sign-up, so give your number in `budgets.instance.json` ([Budgets](../src/site/README.md#budgets)).

[The folder's README](../src/site/README.md) says what each file is given and the rules for both.

### A rule for what may be published

`src/site/publish-rule.ts` exports `null` too. Replace it with a function, and OpenSignup asks it before a signup is published or reopened, from the web app, the REST API and the AI connector alike, once the service's own checks have passed. It's asked as well when a change to a closing time that has passed would open the signup again:

```ts
import type { PublishRule } from '@/services/site-rules';

export const publishRule: PublishRule | null = async (_tx, { signup }) =>
  signup.description
    ? null
    : {
        kind: 'refuse',
        reason: 'site.no_description',
        message: 'Add a description that says who to contact, then publish again.',
      };
```

Null lets it go ahead. A refusal is a `409` with `details.reason` `site.no_description`, and an AI assistant reads its `message`, so say there what to do. In the web app it opens the panel by Publish and share, in the words of `organizer.extensions.publish.no_description` in your catalog: `title`, `body`, and, when the refusal has an `href` to a page of yours that puts it right, `action` for the link. The rule runs with the signup and its slots locked, so it reads through the `tx` it is given and calls no service. [The folder's README](../src/site/README.md) has the rest.

Nobody should first hear of a rule like this when they press Publish. `src/site/signup-notice.tsx` can say it over the signup from the start, and `src/site/assistant-notice.ts` says it to a connected AI assistant, for an organizer who isn't looking at OpenSignup at all. When the refusal is really a question ("Publish without one?"), `src/site/publish-answers.ts` lets a button in the panel answer it and go on to publish. The README has an example of each.

### Lines of your own on the Build tab

A rule like that is easier to follow when the organizer hears about it while they build. Two files in `src/site/`, both `null` here, put lines of yours on the Build tab: one under each cell of the slot being edited, which changes as they type, and one at the end of a saved field's form. This example, built and run in a copy of this repository first, checks a field called Room against the rooms a club has, kept in a table of its own (`siteRooms`, with a `workspaceId` and a `name`; [how](#a-table-of-your-own)).

1. **What the lines need**, read on the server each time the tab is shown. `src/site/build-tab.tsx`:

   ```tsx
   import { eq } from 'drizzle-orm';
   import { siteRooms } from '@/db/site-schema';
   import type { BuildTab } from '@/services/site-rules';

   /** What the lines are given: the club's rooms. */
   export type Rooms = { rooms: string[] };

   export const buildTab: BuildTab<Rooms> | null = {
     load: async (db, { signup }) => {
       const rows = await db
         .select({ name: siteRooms.name })
         .from(siteRooms)
         .where(eq(siteRooms.workspaceId, signup.workspaceId ?? ''));
       return { rooms: rows.map((row) => row.name) };
     },
     messages: ['organizer.extensions.rooms'],
   };
   ```

   `messages` names the section of your catalog that goes to the browser with it.

2. **The lines**, client components, in `src/site/build-lines.tsx`. Their words are yours, under `organizer.extensions.rooms`: `unknown` ("“{room}” isn't one of the club's rooms.") and `list` ("The club's rooms: {rooms}."):

   ```tsx
   'use client';

   import { useLocale, useTranslations } from 'next-intl';
   import type { BuildLines } from '@/services/site-rules';
   import type { Rooms } from './build-tab';

   export const buildLines: BuildLines<Rooms> | null = {
     CellLine: function RoomCheck({ field, value, data }) {
       const t = useTranslations('organizer.extensions.rooms');
       if (field.name !== 'Room' || value === '' || data.rooms.includes(value)) return null;
       return t('unknown', { room: value });
     },
     FieldLine: function RoomList({ field, data }) {
       const t = useTranslations('organizer.extensions.rooms');
       const locale = useLocale();
       if (field.name !== 'Room') return null;
       return t('list', { rooms: new Intl.ListFormat(locale).format(data.rooms) });
     },
   };
   ```

A third kind of line, `NewFieldLine`, asks something in the form for a new field, and `saveAnswer` beside it sends the answer to a route of yours once the field is saved.

A line only says something. The tab still saves whatever is typed, so to stop a signup opening with an unknown room, check for it in `src/site/publish-rule.ts` as well. The lines add to the tab's JavaScript, which has a limit ([Budgets](../src/site/README.md#budgets)). [The folder's README](../src/site/README.md) has the rest, including a control of your own in a field's form.

### Lines of your own where people sign up

A rule about who may sign up ([above](#a-rule-for-who-may-sign-up)) turns people away only once they've tried. Two more files in `src/site/`, both `null` here, let a site say so first. `src/site/signup-page.tsx` is server code: its `load` reads what the lines need, once each time a signup's page is made, and the rest put a line under the title, a line under a slot, or the site's own words on a held sign-up's bar, on the signup's page, the organizer's preview and the embed. `src/site/sheet-extras.tsx` is client code: a line above the sign-up sheet's buttons, which changes with the number of spots typed, and the button's own words. `load` runs for everyone who opens the page, signed in or not, so return nothing a stranger shouldn't see; if it throws, the page shows without the lines and people can still sign up, which is why the rule itself stays in `new-sign-up.ts`. `signup-page.tsx` can also say, in `needsEmail`, that a sign-up on a slot has to give an email address, for a rule that checks it: the sheet's box is then "Email" and has to be filled in, even where the organizer left the email optional. That changes the sheet alone, so the rule still refuses a blank one. [The folder's README](../src/site/README.md#signup-pagetsx-and-sheet-extrastsx) has the rules and an example. What `load` reads adds to the statements of the signup's page and its embed, so give your numbers in `budgets.instance.json`. The sheet's part adds to the JavaScript of the one page that has the sheet, the signup's own page, which has a limit ([Budgets](../src/site/README.md#budgets)).

### Something of your own on Responses

What a site keeps about each sign-up is most use where the organizer already looks. `src/site/responses.tsx`, `null` here, adds to the table on a signup's Responses tab and to its CSV: something above the table, columns, a status or an action in place of OpenSignup's, and columns in the file. This example, built and run in a copy of this repository first, shows who has been checked in, from the table [above](#a-table-of-your-own):

```tsx
import { inArray } from 'drizzle-orm';
import { StatusPill } from '@/components/status-pill';
import { siteCheckIns } from '@/db/site-schema';
import { getServerTranslator } from '@/i18n/server';
import type { SiteResponses } from '@/services/site-rules';

/** When each sign-up was checked in, by its id. */
type CheckIns = Map<string, Date>;

const words = 'organizer.extensions.checkIns';

export const responses: SiteResponses<CheckIns> | null = {
  load: async (db, { commitments }) => {
    if (commitments.length === 0) return null;
    const ids = commitments.map((c) => c.id);
    const rows = await db
      .select()
      .from(siteCheckIns)
      .where(inArray(siteCheckIns.commitmentId, ids));
    return new Map(rows.map((row) => [row.commitmentId, row.checkedInAt]));
  },
  above: (checkIns, locale) => (
    <p className="text-sm text-ink-muted">
      {getServerTranslator(locale, words)('summary', { count: checkIns.size })}
    </p>
  ),
  columns: (checkIns, locale) => [
    {
      header: getServerTranslator(locale, words)('time'),
      cell: ({ id }) =>
        checkIns
          .get(id)
          ?.toLocaleTimeString(locale, { timeStyle: 'short', timeZone: 'Europe/Stockholm' }),
    },
  ],
  status: (checkIns, { id }, locale) =>
    checkIns.has(id) ? (
      <StatusPill status="confirmed" label={getServerTranslator(locale, words)('here')} />
    ) : null,
  // Nobody who came is taken off by mistake: no Remove on their row.
  action: (checkIns, { id }) => (checkIns.has(id) ? <></> : null),
  csvColumns: (checkIns, locale) => [
    {
      header: getServerTranslator(locale, words)('time'),
      value: ({ id }) => checkIns.get(id)?.toISOString() ?? null,
    },
  ],
};
```

Its words are yours, under `organizer.extensions.checkIns`: `summary` ("{count, plural, one {# person is} other {# people are}} here"), `time` ("Checked in") and `here` ("here"). `load` reads everything at once, and the rest is asked with what it returned. `load` is also told whether the organizer may change the signup (`canWrite`), for a site that offers an action of its own. [The folder's README](../src/site/README.md#responsestsx) says what each part is given and where it shows.

### A way into Run it again

A link from your email to a signup's Run it again card, on its Settings tab, can say where the organizer came from: `runAgainPath(signupId, via)` from `@/lib/run-again`. A copy made from the card records that `via` on its `signup.created` row. Name each of yours, starting `site.`, in `src/lib/site-run-again.ts`. A `via` that isn't listed there is dropped:

```ts
export const SITE_RUN_AGAIN_ENTRY_POINTS = [
  'site.email',
] as const satisfies readonly `site.${string}`[];
```

### Visits

Each visit to a signup's public page is a `signup.viewed` row. Its `isOrganizer` says whether the visitor was signed in as one of the signup's organizers, so a job can tell whether anyone else has looked at it:

```sql
payload->>'isOrganizer' IS DISTINCT FROM 'true'
```

Rows from before the flag existed don't have it, which this condition counts as someone else.

### Letting people stop an email

Copy the reminder's opt-out. Its page is `src/app/s/[slug]/unsubscribe/` and its route is `src/app/api/public/reminder-optout/route.ts`:

- **The link carries an id and a token.** `editTokenFor(id, 'your-scope')` from `@/lib/token` makes a token from the site's secret. Your own scope string means it can't be used as any other kind of token. Check it with `verifyHash(token, hashToken(editTokenFor(id, 'your-scope')))` before reading anything.
- **The page turns nothing off by itself.** Mail scanners open links, so the link leads to a page that asks first, with a button that posts to your route. Show it in `UnsubscribeCard` (`@/components/unsubscribe-card`), the card the reminder's link opens on. A page for organizers that works signed out goes under `src/app/(organizer)/login/`, the root layout that reads no session.
- **The route charges a rate limit first.** It is open to anyone, so it calls `consumeRateLimit(db, { bucket, max, windowSeconds }, ipSubject(extractClientIp(request.headers)))` before anything else. Then it checks the token and records the choice as a `site.` row.
- **The email names the route for one-click unsubscribe:** the `List-Unsubscribe: <url>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers, through `headers` on the message you pass to `sendScrubbed`.
- **The job reads the newest choice** before it sends.

### Pages and routes of your own

A new page goes under one of the existing root layouts, never outside them (see Routes in [CLAUDE.md](../CLAUDE.md)):

- `src/app/(organizer)/app/` for signed-in organizers
- `src/app/(organizer)/login/` for pages nobody needs to be signed in on
- `src/app/s/[slug]/` for a signup's participants
- `src/app/(site)/` for static public pages

Give it a path OpenSignup is unlikely to use, and words from your catalog. Several of these folders are covered by the lint that stops hard-coded text (`TRANSLATED` in `eslint.config.mjs`).

To list an organizer page on the account Settings page, name it in [`src/site/account-sections.ts`](../src/site/README.md#account-sectionsts).

A route under `src/app/api/` that anyone can call charges a rate limit before it does any work.

### The privacy page, footer links and starter signups

Each is a file that holds one value or list:

- `src/lib/privacy-additions.ts`
- `src/lib/footer-links.ts`
- `src/lib/site-starters.ts`

[Branding your instance](../README.md#branding-your-instance) in the README covers all three.

## When you merge a new version

Files only you have never conflict. The short files above that hold a single value or list can, if OpenSignup changes the same lines, so keep your edits to the value itself. After each merge:

1. Run `pnpm db:migrate`, then the checks and `pnpm test:db`.
2. Then run the worker once. A job file that no longer loads is skipped rather than stopping the worker, so look for `worker extension loaded` in its log, not `worker extension skipped`.

Anything of OpenSignup's that your code imports can change in a new version. The checks are what tell you.
