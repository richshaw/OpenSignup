import { createHash, randomBytes } from 'node:crypto';
import { issueLoginCode } from '@/auth/login-code';
import { verificationTokens } from '@/db/schema/auth';
import { getEnv } from '@/lib/env';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { TEST_LOCALES, type TestLocale } from '@/i18n/testing/locales';
import { getTranslator } from '@/i18n/translator';
import { sessions } from '@/db/schema/auth';
import { rateLimits } from '@/db/schema/rate-limits';
import { workspaceMembers } from '@/db/schema/members';
import { oauthRecords } from '@/db/schema/oauth';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import { commitmentEditPath, unsubscribePath } from '@/lib/links';
import type { Actor } from '@/lib/policy';
import { RateLimits } from '@/lib/rate-limit';
import { commitments } from '@/db/schema/commitments';
import { signups, type Signup as SignupRow } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import type { SignupTemplate } from '@/lib/signup-templates';
import { TEXT_DEFAULT_MAX_LENGTH } from '@/schemas/slot-fields';
import { cancelOwnCommitment, commitToSlot, type CommitResult } from '@/services/commitments';
import { releaseHeldCommitment } from '@/services/held-commitments';
import { reminderOptOutTokenFor, setReminderOptOut } from '@/services/reminder-optout';
import {
  archiveSignup,
  closeSignup,
  createSignup,
  deleteSignup,
  publishSignup,
} from '@/services/signups';
import { addSlot } from '@/services/slots';

const E2E_ORGANIZER_EMAIL = 'e2e@example.test';
const E2E_WORKSPACE_SLUG = 'e2e-workspace';
// See createSoloOrganizer. The address shows in a help screenshot.
const SOLO_ORGANIZER_EMAIL = 'you@example.test';
const SOLO_WORKSPACE_SLUG = 'e2e-solo-workspace';

const SEED_FILE = path.join(process.cwd(), 'tests', 'e2e', '.seed.json');

export interface SeedData {
  sessionToken: string;
  organizerId: string;
  organizerEmail: string;
  /** Published signup with an open slot ("Cookies") and a full slot ("Brownies"). */
  publicSlug: string;
  publicTitle: string;
  openSlotLabel: string;
  fullSlotLabel: string;
  /** Draft signup for the organizer publish flow. */
  draftSignupId: string;
  draftTitle: string;
  /** Published signup with a seeded commitment for the edit-token flow. */
  editSlug: string;
  editSlotId: string;
  editCommitmentId: string;
  editToken: string;
  /** Deleted signup, and an edit link to a commitment that was on it. */
  deletedSlug: string;
  deletedCommitmentId: string;
  deletedToken: string;
  /** Published signup whose settings make the email optional, with an open slot. */
  optionalEmailSlug: string;
  optionalEmailSlotLabel: string;
  /** The unsubscribe link of someone on a signup of its own who has turned reminders off. */
  optedOutUnsubscribePath: string;
  /**
   * In each test language (`TEST_LOCALES`): an open signup, a draft for its
   * Build tab, and a closed and an archived signup (see makeSignupsIn), and
   * an organizer whose account stores the language (see makeOrganizerIn).
   */
  languages: Record<TestLocale, LanguageSeed>;
}

/**
 * A sign-up as the browser that made it remembers it: its entry in the
 * returning-participant cookie (`os_commit`), which shows its person their
 * own spots on the signup's page.
 */
export interface Remembered {
  signupId: string;
  commitmentId: string;
  token: string;
}

/**
 * The open test signup's slots, by what each exercises. Grouped by date, so
 * the slots with no date sit under the date field's "(no …)" heading.
 */
interface OpenSlots {
  /**
   * Capacity 20, one taken: "19 left", "19 of 20 spots left". Its name is one
   * word with letters beyond A to Z, which the calendar file's name keeps as
   * they are.
   */
  many: string;
  /** Capacity 1, open: the row's Sign up and nothing in the count column. */
  one: string;
  /** Capacity 1, taken: Full. */
  full: string;
  /** No date, no limit, one taken: "1 signed up", the plural's one. */
  unlimitedOne: string;
  /** No date, no limit, two taken: "2 signed up", the plural's other. */
  unlimitedTwo: string;
}

/**
 * What an organizer writing in a test language would give its test signups:
 * titles, slots' names, and the names of the people on them. It's their own
 * text, not the catalog's, so it changes nothing a test checks, but it makes
 * the translation screenshots read as such a signup would. A language with no
 * entry in `ORGANIZER_TEXT` gets `ANY_LANGUAGE`'s. The fields a new signup
 * names ("What", "Date") take their names from the language's catalog
 * (`participant.defaults`), as a new signup's do.
 */
interface OrganizerText {
  /** Each sign-up's person, numbered: "Deltagare 1", deltagare1@example.test. */
  person: { name: string; mailbox: string };
  open: { title: string; description: string; slots: OpenSlots };
  /**
   * Its first slot keeps a sign-up, made by `mailbox`1@example.test. That slot
   * and `held`'s first are one long word where the language has such words, for
   * the bars that name your own slot beside a link (slot-row-layout.spec.ts).
   */
  closed: { title: string; mailbox: string; slots: readonly [string, string] };
  archived: { title: string; slot: string };
  /** Open, its one slot a month ago: see makeOverSignupIn. */
  over: { title: string; slot: string };
  /** With sign-ups its site holds: see makeHeldSignupIn. */
  held: { title: string; slots: readonly [string, string] };
  /**
   * Grouped by a text field (`group`), with a date and a time (`time`) on
   * each slot. `groups` are the group field's values, in the order the draft
   * makes its slots: names whose order depends on the language, as Å, Ä and
   * Ö come after Z in Swedish but among the A's and O's in English.
   */
  build: {
    title: string;
    labels: { group: string; time: string };
    groups: readonly [string, string, string, string];
  };
}

/** The test signups' own text in a language, where it has some. */
const ORGANIZER_TEXT: { [L in TestLocale]?: OrganizerText } = {
  sv: {
    person: { name: 'Deltagare', mailbox: 'deltagare' },
    open: {
      title: 'Fika till vårfesten',
      description: 'Ta med något gott till vårfesten.',
      slots: {
        many: 'Räksmörgås',
        one: 'Saft',
        full: 'Bullar',
        unlimitedOne: 'Disk',
        unlimitedTwo: 'Städning',
      },
    },
    closed: {
      title: 'Loppis i aulan',
      mailbox: 'loppis',
      slots: ['Kanelbulleförsäljning', 'Tårta'],
    },
    archived: { title: 'Vårkonsert', slot: 'Biljettbord' },
    over: { title: 'Julmarknad', slot: 'Glögg' },
    held: { title: 'Kurs i första hjälpen', slots: ['Församlingshemmet', 'Biblioteket'] },
    build: {
      title: 'Städdag i parken',
      labels: { group: 'Grupp', time: 'Tid' },
      groups: ['Ödla', 'Zebra', 'Äpple', 'Apa'],
    },
  },
  de: {
    person: { name: 'Gast', mailbox: 'gast' },
    open: {
      title: 'Kuchenbuffet zum Sommerfest',
      description: 'Bring etwas Leckeres zum Sommerfest mit.',
      slots: {
        many: 'Apfelkuchen',
        one: 'Kaffee',
        full: 'Brezeln',
        unlimitedOne: 'Abwasch',
        unlimitedTwo: 'Aufräumen',
      },
    },
    closed: {
      title: 'Flohmarkt in der Aula',
      mailbox: 'flohmarkt',
      slots: ['Kaffeeausschank', 'Torte'],
    },
    archived: { title: 'Frühlingskonzert', slot: 'Kasse' },
    over: { title: 'Weihnachtsmarkt', slot: 'Glühwein' },
    held: { title: 'Erste-Hilfe-Kurs', slots: ['Gemeindezentrum', 'Stadtbibliothek'] },
    build: {
      title: 'Putztag im Park',
      labels: { group: 'Gruppe', time: 'Uhrzeit' },
      groups: ['Öl', 'Zebra', 'Äpfel', 'Affe'],
    },
  },
};

/**
 * For a language with none of its own: names that read as names in most
 * languages (dishes and places) and labels that are notation, none of them
 * an English word the specs look for on a translated page.
 */
const ANY_LANGUAGE: OrganizerText = {
  person: { name: 'Alex', mailbox: 'alex' },
  open: {
    title: 'Café Mozart',
    description: '☕',
    slots: {
      many: 'Smørrebrød',
      one: 'Espresso',
      full: 'Croissant',
      unlimitedOne: 'Tiramisù',
      unlimitedTwo: 'Baklava',
    },
  },
  closed: { title: 'Bazar', mailbox: 'bazar', slots: ['Strudel', 'Pavlova'] },
  archived: { title: 'Concerto', slot: 'Kiosk' },
  over: { title: 'Trattoria', slot: 'Gelato' },
  held: { title: 'Judo', slots: ['Kata', 'Randori'] },
  build: {
    title: 'Picnic',
    labels: { group: 'A–Z', time: 'hh:mm' },
    groups: ['Örebro', 'Zürich', 'Ålesund', 'Aachen'],
  },
};

/** A test signup that is open, with sign-ups on it: see makeOpenSignupIn. */
interface OpenSeed {
  id: string;
  slug: string;
  title: string;
  /** The heading over the slots with no date: the date field's "(no …)". */
  noDateHeading: string;
  slots: OpenSlots;
  /** The date `slots.many` is on, as its date field stores it (YYYY-MM-DD). */
  manyDate: string;
  /** The edit link and the unsubscribe link of the sign-up on `slots.many`, and who made it. */
  editPath: string;
  /** That sign-up as its browser remembers it. */
  remembered: Remembered;
  unsubscribePath: string;
  editName: string;
  editEmail: string;
  /**
   * The edit link of a sign-up on `slots.many` that was cancelled, which shows
   * the cancelled page. Cancelled, it takes no spot, so the counts stay as above.
   */
  cancelledEditPath: string;
  /** The unsubscribe link of the person on `slots.unlimitedOne`, who has turned reminders off, and their email. */
  optedOutUnsubscribePath: string;
  optedOutEmail: string;
}

interface ClosedSeed {
  slug: string;
  /** The sign-up still on it, as its browser remembers it, and its edit link. */
  remembered: Remembered;
  editPath: string;
  /** The edit link of a sign-up cancelled before the signup closed. */
  cancelledEditPath: string;
}

interface ArchivedSeed {
  slug: string;
}

interface BuildSeed {
  id: string;
  /** Its page's address: a draft's, which tells visitors it isn't ready. */
  slug: string;
  /** The group field's values, in the order the draft made its slots. */
  groups: readonly string[];
}

/** A test language's signups: see makeSignupsIn. */
interface LanguageSignups {
  /** Published, with sign-ups on it. */
  open: OpenSeed;
  /** A draft, for its Build tab. */
  build: BuildSeed;
  closed: ClosedSeed;
  archived: ArchivedSeed;
}

/** A signup with sign-ups its site holds: see makeHeldSignupIn. */
interface HeldSeed {
  id: string;
  slug: string;
  slots: {
    /** One spot, held: Held. */
    full: string;
    /** Four spots: one sign-up is final, one held, and one was held and let go. */
    some: string;
  };
  /** The held sign-up on `slots.full`, as its browser remembers it. */
  remembered: Remembered;
  /** The edit link of the held one on `slots.some`, which has a spot left. */
  editPath: string;
  /** The edit link of the one that was let go, which shows the cancelled page. */
  releasedEditPath: string;
}

/**
 * An organizer whose account stores a test language, signed in through a
 * session of their own, with signups of their own in it: see makeOrganizerIn.
 */
interface OrganizerSeed {
  id: string;
  email: string;
  sessionToken: string;
  /**
   * Made as the language's test signups are (makeSignupsIn), in their own
   * workspace, so Your signups shows one in each state, and Responses people
   * on the open one.
   */
  signups: LanguageSignups;
  /**
   * Open, but over: its one slot was a month ago (makeOverSignupIn). The
   * state most signups end in, never closed, so its header and ⋯ sheet show
   * Run it again beside Share and Close signup.
   */
  over: { id: string };
  /** With sign-ups its site holds (makeHeldSignupIn). */
  held: HeldSeed;
}

/** A test language's signups, and its organizer. */
interface LanguageSeed extends LanguageSignups {
  organizer: OrganizerSeed;
}

/** Removes an e2e organizer and its data. Workspace delete cascades signups →
 *  slots → participants → commitments; organizer delete cascades sessions. */
async function removeOrganizer(db: Db, email: string, workspaceSlug: string): Promise<void> {
  const [org] = await db
    .select({ id: organizers.id })
    .from(organizers)
    .where(eq(organizers.email, email))
    .limit(1);
  await db.delete(workspaces).where(eq(workspaces.slug, workspaceSlug));
  if (org) {
    // Apps they connected: nothing ties these rows to the organizer, so
    // they would otherwise outlive them until they expire.
    await db.delete(oauthRecords).where(eq(oauthRecords.accountId, org.id));
    await db.delete(organizers).where(eq(organizers.id, org.id));
  }
}

/** An organizer with a personal workspace they own, as first sign-in makes. */
async function insertOrganizer(
  db: Db,
  email: string,
  workspaceSlug: string,
  names: { organizer: string; workspace: string },
  locale: TestLocale | null = null,
): Promise<{ organizerId: string; workspaceId: string }> {
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({
      id: organizerId,
      email,
      name: names.organizer,
      defaultWorkspaceId: workspaceId,
      locale,
    });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug: workspaceSlug,
      name: names.workspace,
      type: 'personal',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values({
      id: makeId('mem'),
      workspaceId,
      organizerId,
      role: 'owner',
      status: 'active',
    });
  });
  return { organizerId, workspaceId };
}

function unwrap<T>(
  result: { ok: true; value: T } | { ok: false; error: { message: string } },
  what: string,
): T {
  if (!result.ok) throw new Error(`seed: ${what} failed: ${result.error.message}`);
  return result.value;
}

async function makePublishedSignup(
  db: Db,
  actor: Actor,
  workspaceId: string,
  title: string,
  slotLabels: { label: string; capacity: number }[],
  settings: { requireEmail?: boolean } = {},
): Promise<{ id: string; slug: string; slotIds: string[] }> {
  const signup = unwrap(
    await createSignup(db, actor, workspaceId, {
      title,
      description: 'Seeded by tests/e2e/helpers/seed.ts',
      tags: [],
      visibility: 'unlisted' as const,
      settings,
    }),
    `createSignup(${title})`,
  );
  // createSignup applies the default template: a 'what' text field, a 'date'
  // field, and one empty slot. Keep the fields, drop the placeholder slot so
  // the page shows exactly the labeled slots below.
  await db.delete(slots).where(eq(slots.signupId, signup.id));
  const slotIds: string[] = [];
  for (const { label, capacity } of slotLabels) {
    const slot = unwrap(
      await addSlot(db, actor, signup.id, { values: { what: label }, capacity }),
      `addSlot(${label})`,
    );
    slotIds.push(slot.id);
  }
  unwrap(await publishSignup(db, actor, signup.id), `publishSignup(${title})`);
  return { id: signup.id, slug: signup.slug, slotIds };
}

/**
 * Writes `locale` into a signup's row as its language. A language that hasn't
 * shipped can't be chosen (`createSignup` refuses it), so the seed writes it
 * after creating the signup, and the signup shows in it only on a server
 * started with it in `E2E_UNSHIPPED_LOCALES`, which playwright.config.ts
 * gives the server it starts (`localeOfSignup` in src/i18n/locale.ts).
 */
async function writeLanguage(db: Db, signup: SignupRow, locale: TestLocale): Promise<void> {
  await db
    .update(signups)
    .set({ settings: { ...signup.settings, locale } })
    .where(eq(signups.id, signup.id));
}

/** A day `days` from today, as a date field stores it (YYYY-MM-DD). */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * The fields a test signup in `locale` is made with: a text field and a date
 * field, named as a new signup's are in that language
 * (`participant.defaults`: "Vad" and "Datum" in Swedish).
 */
function whatAndDate(locale: TestLocale): SignupTemplate['fields'] {
  const defaults = getTranslator(locale, 'participant.defaults', {
    onError: (error) => {
      throw error;
    },
  });
  return [
    {
      ref: 'what',
      label: defaults('what'),
      fieldType: 'text',
      sortOrder: 0,
      config: { fieldType: 'text', maxLength: TEXT_DEFAULT_MAX_LENGTH },
    },
    {
      ref: 'date',
      label: defaults('date'),
      fieldType: 'date',
      sortOrder: 1,
      config: { fieldType: 'date' },
    },
  ];
}

/**
 * A published signup in `locale`, for the specs that check the participant
 * pages in a language other than English: its fields named in the language
 * (`whatAndDate`), its other text the organizer's (`text`), and the language
 * written into its row afterwards (`writeLanguage`).
 */
async function makeOpenSignupIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
  text: OrganizerText,
): Promise<OpenSeed> {
  const { title, slots: names } = text.open;
  const manyDate = dayFromNow(30);
  const fields = whatAndDate(locale);
  const template: SignupTemplate = {
    id: `e2e-${locale}`,
    fields,
    slots: [
      { capacity: 20, values: { what: names.many, date: manyDate } },
      { capacity: 1, values: { what: names.one, date: dayFromNow(30) } },
      { capacity: 1, values: { what: names.full, date: dayFromNow(31) } },
      { capacity: null, values: { what: names.unlimitedOne } },
      { capacity: null, values: { what: names.unlimitedTwo } },
    ],
  };
  const signup = unwrap(
    await createSignup(
      db,
      actor,
      workspaceId,
      {
        title,
        description: `${text.open.description} Seeded by tests/e2e/helpers/seed.ts`,
        tags: [],
        visibility: 'unlisted' as const,
        // Email optional, so the sheet shows the email box's help, with its
        // reminder clause on a dated slot and without it on one with no date.
        settings: { groupByFieldRefs: ['date'], requireEmail: false },
      },
      { template },
    ),
    `createSignup(${title})`,
  );
  await writeLanguage(db, signup, locale);
  unwrap(await publishSignup(db, actor, signup.id), `publishSignup(${title})`);

  const slotIds = new Map(
    (
      await db
        .select({ id: slots.id, values: slots.values })
        .from(slots)
        .where(eq(slots.signupId, signup.id))
    ).map((slot) => [slot.values.what, slot.id]),
  );
  const taken: [string, number][] = [
    [names.many, 1],
    [names.full, 1],
    [names.unlimitedOne, 1],
    [names.unlimitedTwo, 2],
  ];
  const { name: who, mailbox } = text.person;
  let n = 0;
  const made: (CommitResult & { name: string; email: string })[] = [];
  for (const [label, people] of taken) {
    for (let i = 0; i < people; i += 1) {
      n += 1;
      const person = { name: `${who} ${n}`, email: `${mailbox}${n}@example.test` };
      made.push({
        ...unwrap(
          await commitToSlot(db, slotIds.get(label)!, { ...person, quantity: 1 }),
          `commitToSlot(${label})`,
        ),
        ...person,
      });
    }
  }
  // The first is the one on `many`, which has a date.
  const { commitment, editToken, name, email } = made[0]!;

  n += 1;
  const cancelled = unwrap(
    await commitToSlot(db, slotIds.get(names.many)!, {
      name: `${who} ${n}`,
      email: `${mailbox}${n}@example.test`,
      quantity: 1,
    }),
    'commitToSlot(cancelled)',
  );
  unwrap(
    await cancelOwnCommitment(db, cancelled.commitment.id, cancelled.editToken),
    'cancelOwnCommitment',
  );
  // The third is the one on `unlimitedOne`.
  const optedOutPerson = made[2]!;
  const optedOut = optedOutPerson.commitment.participantId;
  unwrap(
    await setReminderOptOut(db, optedOut, reminderOptOutTokenFor(optedOut), true),
    'setReminderOptOut',
  );

  const noValue = getTranslator(locale, 'participant.slot', {
    onError: (error) => {
      throw error;
    },
  });
  return {
    id: signup.id,
    slug: signup.slug,
    title,
    // As src/app/s/[slug]/slot-format.ts heads it: the label, lowercased.
    noDateHeading: noValue('noValue', { label: fields[1]!.label.toLocaleLowerCase(locale) }),
    slots: names,
    manyDate,
    editPath: commitmentEditPath(signup.slug, commitment.id, editToken),
    remembered: { signupId: signup.id, commitmentId: commitment.id, token: editToken },
    unsubscribePath: unsubscribePath(
      signup.slug,
      commitment.participantId,
      reminderOptOutTokenFor(commitment.participantId),
    ),
    editName: name,
    editEmail: email,
    cancelledEditPath: commitmentEditPath(
      signup.slug,
      cancelled.commitment.id,
      cancelled.editToken,
    ),
    optedOutUnsubscribePath: unsubscribePath(
      signup.slug,
      optedOut,
      reminderOptOutTokenFor(optedOut),
    ),
    optedOutEmail: optedOutPerson.email,
  };
}

/**
 * A draft in `locale`, for the specs on its Build tab, which sorts groups in
 * the signup's language and names a new field's defaults in it. Grouped by a
 * text field, so the order of its groups depends on the language, with a
 * date and a time on each slot, which the tab formats. The language is
 * written into the row afterwards, as for makeOpenSignupIn. Specs may add
 * fields to it.
 */
async function makeBuildSignupIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
  text: OrganizerText,
): Promise<BuildSeed> {
  const { title, labels, groups } = text.build;
  const template: SignupTemplate = {
    id: `e2e-${locale}-build`,
    fields: [
      {
        ref: 'group',
        label: labels.group,
        fieldType: 'text',
        sortOrder: 0,
        config: { fieldType: 'text', maxLength: TEXT_DEFAULT_MAX_LENGTH },
      },
      { ...whatAndDate(locale)[1]!, sortOrder: 1 },
      {
        ref: 'time',
        label: labels.time,
        fieldType: 'time',
        sortOrder: 2,
        config: { fieldType: 'time' },
      },
    ],
    slots: groups.map((group, i) => ({
      capacity: 2,
      values: { group, date: dayFromNow(30 + i), time: '18:30' },
    })),
  };
  const signup = unwrap(
    await createSignup(
      db,
      actor,
      workspaceId,
      {
        title,
        description: 'Seeded by tests/e2e/helpers/seed.ts',
        tags: [],
        visibility: 'unlisted' as const,
        settings: { groupByFieldRefs: ['group'] },
      },
      { template },
    ),
    `createSignup(${title})`,
  );
  await writeLanguage(db, signup, locale);
  return { id: signup.id, slug: signup.slug, groups };
}

/**
 * Two more signups in `locale`, for the pages a signup shows once it has
 * closed or been archived, which a translation's review reads from the
 * screenshots the spec saves (`translationShot`). The closed one keeps one
 * sign-up, whose own page and edit page say it's still theirs, and has one
 * cancelled before it closed. The language is written into each row
 * (`writeLanguage`).
 */
async function makeClosedAndArchivedIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
  text: OrganizerText,
): Promise<{ closed: ClosedSeed; archived: ArchivedSeed }> {
  const fields = whatAndDate(locale);
  const make = async (title: string, slotValues: { what: string; capacity: number }[]) => {
    const signup = unwrap(
      await createSignup(
        db,
        actor,
        workspaceId,
        {
          title,
          description: 'Seeded by tests/e2e/helpers/seed.ts',
          tags: [],
          visibility: 'unlisted' as const,
          settings: { requireEmail: false },
        },
        {
          template: {
            id: `e2e-${locale}-states`,
            fields,
            slots: slotValues.map(({ what, capacity }) => ({
              capacity,
              values: { what, date: dayFromNow(20) },
            })),
          },
        },
      ),
      `createSignup(${title})`,
    );
    await writeLanguage(db, signup, locale);
    unwrap(await publishSignup(db, actor, signup.id), `publishSignup(${title})`);
    return signup;
  };

  const { title: closedTitle, mailbox, slots: closedSlots } = text.closed;
  const [keptSlot, otherSlot] = closedSlots;
  const closed = await make(closedTitle, [
    { what: keptSlot, capacity: 4 },
    { what: otherSlot, capacity: 1 },
  ]);
  const kept = (
    await db
      .select({ id: slots.id, values: slots.values })
      .from(slots)
      .where(eq(slots.signupId, closed.id))
  ).find((slot) => slot.values.what === keptSlot);
  const stays = unwrap(
    await commitToSlot(db, kept!.id, {
      name: `${text.person.name} 1`,
      email: `${mailbox}1@example.test`,
      quantity: 1,
    }),
    `commitToSlot(${keptSlot})`,
  );
  const cancelled = unwrap(
    await commitToSlot(db, kept!.id, {
      name: `${text.person.name} 2`,
      email: `${mailbox}2@example.test`,
      quantity: 1,
    }),
    `commitToSlot(${keptSlot}, cancelled)`,
  );
  unwrap(
    await cancelOwnCommitment(db, cancelled.commitment.id, cancelled.editToken),
    `cancelOwnCommitment(${keptSlot})`,
  );
  unwrap(await closeSignup(db, actor, closed.id), `closeSignup(${closedTitle})`);

  const { title: archivedTitle, slot: archivedSlot } = text.archived;
  const archived = await make(archivedTitle, [{ what: archivedSlot, capacity: 2 }]);
  unwrap(await archiveSignup(db, actor, archived.id), `archiveSignup(${archivedTitle})`);

  return {
    closed: {
      slug: closed.slug,
      remembered: {
        signupId: closed.id,
        commitmentId: stays.commitment.id,
        token: stays.editToken,
      },
      editPath: commitmentEditPath(closed.slug, stays.commitment.id, stays.editToken),
      cancelledEditPath: commitmentEditPath(
        closed.slug,
        cancelled.commitment.id,
        cancelled.editToken,
      ),
    },
    archived: { slug: archived.slug },
  };
}

/**
 * Every signup the specs check a test language on (`TEST_LOCALES`): an open
 * one with sign-ups, a draft for its Build tab, and a closed and an archived
 * one. A language needs nothing written for it here: its text comes from
 * its catalog, and the organizer's from `ORGANIZER_TEXT`, or `ANY_LANGUAGE`.
 */
async function makeSignupsIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
): Promise<LanguageSignups> {
  const text = ORGANIZER_TEXT[locale] ?? ANY_LANGUAGE;
  const open = await makeOpenSignupIn(db, actor, workspaceId, locale, text);
  const build = await makeBuildSignupIn(db, actor, workspaceId, locale, text);
  const { closed, archived } = await makeClosedAndArchivedIn(db, actor, workspaceId, locale, text);
  return { open, build, closed, archived };
}

/**
 * A signup in `locale` that is open but over: published, its one slot dated
 * a month ago, so it has run its course without being closed
 * (`signupFinished`), and Run it again shows beside it with an open
 * signup's buttons. The language is written into the row (`writeLanguage`).
 */
async function makeOverSignupIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
  text: OrganizerText,
): Promise<{ id: string }> {
  const { title, slot } = text.over;
  const signup = unwrap(
    await createSignup(
      db,
      actor,
      workspaceId,
      {
        title,
        description: 'Seeded by tests/e2e/helpers/seed.ts',
        tags: [],
        visibility: 'unlisted' as const,
        settings: { requireEmail: false },
      },
      {
        template: {
          id: `e2e-${locale}-over`,
          fields: whatAndDate(locale),
          slots: [{ capacity: 3, values: { what: slot, date: dayFromNow(-30) } }],
        },
      },
    ),
    `createSignup(${title})`,
  );
  await writeLanguage(db, signup, locale);
  unwrap(await publishSignup(db, actor, signup.id), `publishSignup(${title})`);
  return { id: signup.id };
}

/**
 * A signup in `locale` with held sign-ups on it, for the words each screen
 * has for them. OpenSignup holds none itself: a site's own rule does
 * (`src/site/new-sign-up.ts`), and there's none here, so each is made final
 * and its status written into the row. The language is written too
 * (`writeLanguage`).
 */
async function makeHeldSignupIn(
  db: Db,
  actor: Actor,
  workspaceId: string,
  locale: TestLocale,
  text: OrganizerText,
): Promise<HeldSeed> {
  const { title, slots: names } = text.held;
  const [full, some] = names;
  const signup = unwrap(
    await createSignup(
      db,
      actor,
      workspaceId,
      {
        title,
        description: 'Seeded by tests/e2e/helpers/seed.ts',
        tags: [],
        visibility: 'unlisted' as const,
        settings: { requireEmail: false },
      },
      {
        template: {
          id: `e2e-${locale}-held`,
          fields: whatAndDate(locale),
          slots: [
            { capacity: 1, values: { what: full, date: dayFromNow(30) } },
            { capacity: 4, values: { what: some, date: dayFromNow(30) } },
          ],
        },
      },
    ),
    `createSignup(${title})`,
  );
  await writeLanguage(db, signup, locale);
  unwrap(await publishSignup(db, actor, signup.id), `publishSignup(${title})`);

  const rows = await db
    .select({ id: slots.id, values: slots.values })
    .from(slots)
    .where(eq(slots.signupId, signup.id));
  let n = 0;
  const signUp = async (what: string) => {
    n += 1;
    return unwrap(
      await commitToSlot(db, rows.find((row) => row.values.what === what)!.id, {
        name: `${text.person.name} ${n}`,
        email: `${text.person.mailbox}${n}@example.test`,
        quantity: 1,
      }),
      `commitToSlot(${what})`,
    );
  };
  const hold = async (what: string) => {
    const made = await signUp(what);
    await db
      .update(commitments)
      .set({ status: 'tentative' })
      .where(eq(commitments.id, made.commitment.id));
    return made;
  };

  const alone = await hold(full);
  await signUp(some);
  const held = await hold(some);
  const released = await hold(some);
  unwrap(await releaseHeldCommitment(db, released.commitment.id), `releaseHeldCommitment(${some})`);

  return {
    id: signup.id,
    slug: signup.slug,
    slots: { full, some },
    remembered: {
      signupId: signup.id,
      commitmentId: alone.commitment.id,
      token: alone.editToken,
    },
    editPath: commitmentEditPath(signup.slug, held.commitment.id, held.editToken),
    releasedEditPath: commitmentEditPath(signup.slug, released.commitment.id, released.editToken),
  };
}

/**
 * An organizer whose account stores `locale`, for the specs that check the
 * organizer app in it (tests/e2e/translated-organizer.spec.ts), signed in
 * through a session of their own, with a signup of their own in each state
 * (makeSignupsIn), one that is open but over (makeOverSignupIn), and one with
 * held sign-ups (makeHeldSignupIn). A language that hasn't shipped can't be saved on an account
 * (`updateOrganizerLocale` refuses it), so it's written into the row,
 * and the organizer app shows it only on a server started with it in
 * `E2E_UNSHIPPED_LOCALES` (`localeOfOrganizer` in src/i18n/locale.ts), as
 * playwright.config.ts starts it. Nothing signs this session out.
 */
async function makeOrganizerIn(db: Db, locale: TestLocale): Promise<OrganizerSeed> {
  const email = `organizer-${locale}@example.test`;
  const workspaceSlug = `e2e-organizer-${locale}`;
  await removeOrganizer(db, email, workspaceSlug);
  const { organizerId, workspaceId } = await insertOrganizer(
    db,
    email,
    workspaceSlug,
    // Names, not words the no-English check looks for
    // (tests/e2e/helpers/no-english.ts).
    { organizer: 'Kim', workspace: 'Kim' },
    locale,
  );
  const sessionToken = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    sessionToken,
    userId: organizerId,
    expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const text = ORGANIZER_TEXT[locale] ?? ANY_LANGUAGE;
  return {
    id: organizerId,
    email,
    sessionToken,
    signups: await makeSignupsIn(db, actor, workspaceId, locale),
    over: await makeOverSignupIn(db, actor, workspaceId, locale, text),
    held: await makeHeldSignupIn(db, actor, workspaceId, locale, text),
  };
}

export async function seedE2E(): Promise<SeedData> {
  const db = getDb();
  await removeOrganizer(db, E2E_ORGANIZER_EMAIL, E2E_WORKSPACE_SLUG);

  const { organizerId, workspaceId } = await insertOrganizer(
    db,
    E2E_ORGANIZER_EMAIL,
    E2E_WORKSPACE_SLUG,
    { organizer: 'E2E Organizer', workspace: 'E2E Workspace' },
  );

  const sessionToken = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    sessionToken,
    userId: organizerId,
    expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: E2E_ORGANIZER_EMAIL,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };

  // Public signup: one open slot, one full slot. Twenty spots in the open
  // one, so the specs that sign up there, on each device and on a retry,
  // never fill it.
  const publicSignup = await makePublishedSignup(db, actor, workspaceId, 'Bake Sale', [
    { label: 'Cookies', capacity: 20 },
    { label: 'Brownies', capacity: 1 },
  ]);
  unwrap(
    await commitToSlot(db, publicSignup.slotIds[1]!, {
      name: 'Robin Baker',
      email: 'robin@example.test',
      quantity: 1,
    }),
    'commitToSlot(Brownies)',
  );

  // Edit-token signup: one slot with a seeded commitment.
  const editSignup = await makePublishedSignup(db, actor, workspaceId, 'Carpool Roster', [
    { label: 'Saturday drive', capacity: 20 },
  ]);
  const editCommit = unwrap(
    await commitToSlot(db, editSignup.slotIds[0]!, {
      name: 'Casey Editor',
      email: 'casey@example.test',
      quantity: 1,
    }),
    'commitToSlot(Saturday drive)',
  );

  // Deleted signup: its page and its edit links must read exactly as an
  // unknown slug does.
  const deletedSignup = await makePublishedSignup(db, actor, workspaceId, 'Removed Potluck', [
    { label: 'Salad', capacity: 3 },
  ]);
  const deletedCommit = unwrap(
    await commitToSlot(db, deletedSignup.slotIds[0]!, {
      name: 'Jordan Gone',
      email: 'jordan@example.test',
      quantity: 1,
    }),
    'commitToSlot(Salad)',
  );
  unwrap(await deleteSignup(db, actor, deletedSignup.id), 'deleteSignup(Removed Potluck)');

  // A signup that lets participants leave the email blank.
  const optionalEmailSignup = await makePublishedSignup(
    db,
    actor,
    workspaceId,
    'Litter Pick',
    [{ label: 'Park gate', capacity: 20 }],
    { requireEmail: false },
  );

  // A signup of its own, so nothing else counts the sign-up on it: its
  // person has turned reminders off, for the unsubscribe page's opted-out state.
  const optedOutSignup = await makePublishedSignup(db, actor, workspaceId, 'Reading Rota', [
    { label: 'Monday story time', capacity: 4 },
  ]);
  const optedOut = unwrap(
    await commitToSlot(db, optedOutSignup.slotIds[0]!, {
      name: 'Morgan Quiet',
      email: 'morgan@example.test',
      quantity: 1,
    }),
    'commitToSlot(Monday story time)',
  ).commitment.participantId;
  unwrap(
    await setReminderOptOut(db, optedOut, reminderOptOutTokenFor(optedOut), true),
    'setReminderOptOut(Reading Rota)',
  );

  const languages = {} as Record<TestLocale, LanguageSeed>;
  for (const locale of TEST_LOCALES) {
    languages[locale] = {
      ...(await makeSignupsIn(db, actor, workspaceId, locale)),
      organizer: await makeOrganizerIn(db, locale),
    };
  }

  // Draft signup for the organizer publish flow.
  const draft = unwrap(
    await createSignup(db, actor, workspaceId, {
      title: 'Draft Picnic',
      description: 'Seeded draft for the publish smoke test',
      tags: [],
      visibility: 'unlisted' as const,
      settings: {},
    }),
    'createSignup(Draft Picnic)',
  );

  const data: SeedData = {
    sessionToken,
    organizerId,
    organizerEmail: E2E_ORGANIZER_EMAIL,
    publicSlug: publicSignup.slug,
    publicTitle: 'Bake Sale',
    openSlotLabel: 'Cookies',
    fullSlotLabel: 'Brownies',
    draftSignupId: draft.id,
    draftTitle: 'Draft Picnic',
    editSlug: editSignup.slug,
    editSlotId: editSignup.slotIds[0]!,
    editCommitmentId: editCommit.commitment.id,
    editToken: editCommit.editToken,
    deletedSlug: deletedSignup.slug,
    deletedCommitmentId: deletedCommit.commitment.id,
    deletedToken: deletedCommit.editToken,
    optionalEmailSlug: optionalEmailSignup.slug,
    optionalEmailSlotLabel: 'Park gate',
    optedOutUnsubscribePath: unsubscribePath(
      optedOutSignup.slug,
      optedOut,
      reminderOptOutTokenFor(optedOut),
    ),
    languages,
  };
  writeFileSync(SEED_FILE, JSON.stringify(data, null, 2));
  return data;
}

/**
 * Empties the sign-in rate limits, for every address and IP. Their counts
 * outlive a run, and login-code.spec.ts sends a link to the seeded organizer
 * and redeems a code for it every time, so from the sixth local run in an
 * hour (5 links per address) the send would be refused and the page would
 * say it couldn't send.
 */
export async function clearSignInRateLimits(): Promise<void> {
  const buckets = [
    RateLimits.magicLinkPerEmail,
    RateLimits.magicLinkPerIp,
    RateLimits.loginCodePerEmail,
    RateLimits.loginCodePerIp,
  ].map((policy) => policy.bucket);
  await getDb().delete(rateLimits).where(inArray(rateLimits.bucket, buckets));
}

/**
 * A throwaway session for a test that signs out. Sign-out deletes the
 * session row, so such a test must never borrow the shared one — and must
 * mint a fresh row on every attempt, retries included.
 */
export async function createDisposableSession(organizerId: string): Promise<string> {
  const db = getDb();
  const token = randomBytes(32).toString('hex');
  await db.insert(sessions).values({
    sessionToken: token,
    userId: organizerId,
    expires: new Date(Date.now() + 60 * 60 * 1000),
  });
  return token;
}

/**
 * A fresh organizer of their own, with nothing in their account, signed in
 * through a new session. For a test that changes something account-wide,
 * like connecting an app, which tests sharing the seeded organizer would trip
 * over. Without a key, each call replaces the last one's organizer and data,
 * so a single test may use it at a time.
 *
 * With a `key`, the organizer is that key's alone (an address and workspace
 * of its own), so tests with different keys can run side by side; a call
 * replaces only the last one's for the same key. See signInAsOwnOrganizer.
 */
export async function createSoloOrganizer(key?: string): Promise<{
  organizerId: string;
  email: string;
  sessionToken: string;
}> {
  const db = getDb();
  const name = key?.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const email = name ? `solo-${name}@example.test` : SOLO_ORGANIZER_EMAIL;
  const workspaceSlug = name ? `e2e-solo-${name}` : SOLO_WORKSPACE_SLUG;
  await removeOrganizer(db, email, workspaceSlug);
  const { organizerId } = await insertOrganizer(db, email, workspaceSlug, {
    organizer: 'Solo Organizer',
    workspace: 'Solo Workspace',
  });
  return {
    organizerId,
    email,
    sessionToken: await createDisposableSession(organizerId),
  };
}

/**
 * Mint a real magic-link callback for the seeded organizer — a
 * `verification_tokens` row hashed the way Auth.js hashes it
 * (sha256(token + secret)) — and a sign-in code that redeems it. Lets a
 * browser test walk the code path end to end without reading an inbox.
 */
export async function mintLoginCodeForTest(email: string, callbackUrl: string): Promise<string> {
  const db = getDb();
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 10 * 60 * 1000);
  await db.insert(verificationTokens).values({
    identifier: email,
    token: createHash('sha256').update(`${token}${getEnv().AUTH_SECRET}`).digest('hex'),
    expires,
  });
  const authCallback = new URL('/api/auth/callback/nodemailer', getEnv().AUTH_URL);
  authCallback.searchParams.set('callbackUrl', callbackUrl);
  authCallback.searchParams.set('token', token);
  authCallback.searchParams.set('email', email);
  const { code } = await issueLoginCode(db, {
    email,
    callbackUrl: authCallback.toString(),
    expiresAt: expires,
  });
  return code;
}
