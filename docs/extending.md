# Extending OpenSignup

This guide is for a site that runs its own copy of OpenSignup, a clone or a fork it updates from here, and wants it to do something OpenSignup doesn't: send an email of its own, say, or run a nightly export.

The aim is to add what you need without editing OpenSignup's files. A file only you have never conflicts when you merge a new version of OpenSignup, so each place below is either a folder OpenSignup leaves empty or a short file that holds a single value or list. The guide walks through one example from start to finish, then covers the rules worth knowing and the other places a site can add things.

## Where things go

| You want to                                         | Add it here                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Run code on a schedule, or when something queues it | A `*.jobs.ts` file in `src/jobs/extensions/` ([README](../src/jobs/extensions/README.md))  |
| Show people words, in every language                | `src/messages/extensions/<language>.json` ([README](../src/messages/extensions/README.md)) |
| Remember what a job did                             | Activity rows under event names starting `site.`                                           |
| Send an email                                       | A template in a folder of your own, such as `src/email/templates/site/`                    |
| Link to a signup's Run it again card from an email  | A `via` of your own in `src/lib/site-run-again.ts`                                         |
| Let people stop an email                            | A page and a route of your own, with `UnsubscribeCard`                                     |
| Say what your additions do with people's data       | `src/lib/privacy-additions.ts`                                                             |
| Link your own pages from the footer                 | `src/lib/footer-links.ts`                                                                  |
| Offer example signups to start from                 | `src/lib/site-starters.ts`                                                                 |
| Turn down a sign-up by a rule of your own           | `src/site/new-sign-up.ts` ([README](../src/site/README.md))                                |

There is no place for database tables or columns of your own. Migrations are one numbered list, so a migration of yours would collide with OpenSignup's next one. Keep what a job needs to remember in activity rows (see below), or propose the column here.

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

The only thing that stops a second email is the send job checking for its `sent` row before it sends. That check isn't a lock. It works because an instance runs exactly one worker, which runs one job at a time. Two worker processes could both find no row and both send. pg-boss also retries a job that throws, and a job still running after 15 minutes, so:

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

### A rule for who may sign up

`src/site/new-sign-up.ts` exports `null`. Replace it with a function, and OpenSignup asks it before each new sign-up and each move to another slot, once its own checks (closed, full, the per-person limit) have passed and before anything is written:

```ts
import type { NewSignUpRule } from '@/services/site-rules';

export const newSignUp: NewSignUpRule | null = async (_tx, { participant }) =>
  participant.email?.toLowerCase().endsWith('@chess.example.org')
    ? { kind: 'confirm' }
    : { kind: 'refuse', reason: 'site.members_only', message: 'only club members can sign up' };
```

A refusal is a `409` with `details.reason` `site.members_only`, and the sign-up sheet says `participant.extensions.errors.members_only` from your catalog, or its general line when you have none. It runs inside the sign-up's transaction, with the slot's row locked, so it reads what it needs through the `tx` it is given and calls no service. [The folder's README](../src/site/README.md) gives the rules, what the rule is told, how screens word a refusal, how to budget the statements it adds, and how to test it.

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

A route under `src/app/api/` that anyone can call charges a rate limit before it does any work.

### The privacy page, footer links and starter signups

Each is a file that holds one value or list:

- `src/lib/privacy-additions.ts`
- `src/lib/footer-links.ts`
- `src/lib/site-starters.ts`

[Branding your instance](../README.md#branding-your-instance) in the README covers all three.

## When you merge a new version

Files only you have never conflict. The short files above that hold a single value or list can, if OpenSignup changes the same lines, so keep your edits to the value itself. After each merge:

1. Run the checks and `pnpm test:db`.
2. Then run the worker once. A job file that no longer loads is skipped rather than stopping the worker, so look for `worker extension loaded` in its log, not `worker extension skipped`.

Anything of OpenSignup's that your code imports can change in a new version. The checks are what tell you.
