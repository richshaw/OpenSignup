import type { ReactNode } from 'react';
import type { OrganizerSession } from '@/auth/organizer-session';
import type { Db, Queryable, Tx } from '@/db/client';
import type { Commitment } from '@/db/schema/commitments';
import type { Signup } from '@/db/schema/signups';
import type { Slot } from '@/db/schema/slots';
import type { CatalogLocale } from '@/i18n/config';
import type { Namespace } from '@/i18n/translator';
import { serviceError, type ServiceError } from '@/lib/errors';
import type { Actor } from '@/lib/policy';
import type { Result } from '@/lib/result';
import type { PublicCommitment } from '@/lib/public-commitment';
import type { SlotFieldConfig, SlotFieldDefinition } from '@/schemas/slot-fields';
import type { ListedCommitment, OwnCommitment } from './commitments';
import type { SignupWithSlots } from './signups';

/**
 * The types of a site's own answers, the files in `src/site/` (see the README
 * there). They live here, apart from those files, so OpenSignup can change
 * what they say without touching a file a site has filled in.
 */

/**
 * A site's refusal. It reaches the person as a `conflict` whose
 * `details.reason` is `reason` and whose `details.values` are `values`;
 * screens word it from the site's own catalog, by the name that follows
 * `site.` (`<audience>.extensions.errors.<name>`, or
 * `organizer.extensions.publish.<name>` for a publish or a reopen), never
 * from `message`, which is English for API callers.
 */
export interface SiteRefusal {
  kind: 'refuse';
  /** `site.` and a name of letters, digits and underscores, such as `site.members_only`. */
  reason: `site.${string}`;
  /** English, for API callers. No screen shows it. */
  message: string;
  /** What the site's words for the refusal may print, such as a count. */
  values?: Readonly<Record<string, string | number>>;
}

/** A site's answer to a question: go ahead, or refuse. */
export type SiteAnswer = { kind: 'confirm' } | SiteRefusal;

/**
 * Whether `path`, from a site's own answer, is a path on this site: it starts
 * with a single `/`. A browser takes `//` and `/\` as the start of another
 * site's address, and drops tabs and line breaks before it looks.
 */
export function isSitePath(path: string): boolean {
  return /^\/(?![\t\n\r]*[/\\])/.test(path);
}

/**
 * The `conflict` a site's refusal becomes, or the error it throws when its
 * `reason` isn't `site.` and a name, or its `href` isn't a path on this site:
 * a site's mistake, which undoes the change as any thrown error does.
 */
export function siteRefusalError(refusal: SiteRefusal | PublishRefusal): ServiceError {
  if (!/^site\.[A-Za-z0-9_]+$/.test(refusal.reason)) {
    throw new Error(
      `a site's refusal needs a reason like site.members_only, not ${refusal.reason}`,
    );
  }
  const href = 'href' in refusal ? refusal.href : undefined;
  if (href !== undefined && !isSitePath(href)) {
    throw new Error(`a site's refusal needs an href on this site, like /app/venues, not ${href}`);
  }
  return serviceError('conflict', refusal.message, {
    details: {
      reason: refusal.reason,
      values: { ...refusal.values },
      ...(href !== undefined ? { href } : {}),
    },
  });
}

/**
 * A site's answer about a new sign-up: any `SiteAnswer`, or `hold`, which
 * makes the sign-up but not final. Its spots are taken, no confirmation,
 * reminder or time-changed email goes out, and it stays that way until the
 * site calls `confirmHeldCommitment` or `releaseHeldCommitment`
 * (src/services/held-commitments.ts). OpenSignup never ends a hold by itself.
 * A move can't start held: answered `hold`, it is refused, and the old sign-up
 * stays.
 */
type NewSignUpAnswer = SiteAnswer | { kind: 'hold' };

/** What a site's rule is told about a sign-up OpenSignup is about to make. */
export interface NewSignUp {
  /** The signup, as read in the sign-up's transaction. */
  signup: Signup;
  /** The slot, locked for the rest of the transaction. */
  slot: Slot;
  /** The spots asked for. */
  quantity: number;
  /**
   * Who is signing up. `id` is null for someone new, who has no row yet.
   * `name` is the one they typed, or on a move that sends none, the one their
   * sign-up is under. `email` is null when they gave none, or, on a move, when
   * their participant has none.
   */
  participant: { id: string | null; name: string | null; email: string | null };
  /** The id of the commitment being moved to this slot, or null for a new sign-up. */
  from: string | null;
}

/**
 * Asked by `commitParticipantToSlot`, for a new sign-up and for a move to
 * another slot, after every check of OpenSignup's has passed and before
 * anything is written. `tx` is the sign-up's transaction, which holds the
 * slot's row lock: read what the rule needs through it, and call no service.
 * Asked a second time, now with an `id`, when someone new turns out to have a
 * row by the time theirs goes in, made by another sign-up with the same email.
 * An error it throws undoes the sign-up and answers 500.
 */
export type NewSignUpRule = (tx: Queryable, signUp: NewSignUp) => Promise<NewSignUpAnswer>;

/** What a site's rule is told when someone asks for another sign-up on a slot. */
export interface AnotherSignUp {
  /** The signup, as read in the sign-up's transaction. */
  signup: Signup;
  /** The slot, locked for the rest of the transaction. */
  slot: Slot;
  /**
   * The sign-ups the person has on the slot now, oldest first: at least one,
   * and none of them held or cancelled.
   */
  existing: readonly Commitment[];
}

/**
 * Asked by `commitParticipantToSlot` when a new sign-up says `another: true`
 * and its person already has one on the slot, none of them held. True lets it
 * go on to every other check (capacity, the per-person limit, then
 * `NewSignUpRule`), as a first sign-up does; false refuses it as if the site
 * had no rule. `tx` is the sign-up's transaction, which holds the slot's row
 * lock: read what the rule needs through it, and call no service. An error it
 * throws undoes the sign-up and answers 500.
 */
export type AnotherSignUpRule = (tx: Queryable, about: AnotherSignUp) => Promise<boolean>;

type OrganizerActor = Extract<Actor, { kind: 'organizer' }>;

/**
 * What is about to happen to a sign-up someone already has, or to a slot or a
 * signup along with the sign-ups on it. `commitment` is the sign-up as it
 * stands before the change, and may be a held one (`status` `tentative`).
 */
export type SignUpChange =
  /** The person cancels it, from their edit link. */
  | { kind: 'cancel'; commitment: PublicCommitment }
  /** An organizer takes them off the slot, from the Responses tab. */
  | { kind: 'remove'; commitment: PublicCommitment; organizer: OrganizerActor }
  /** The person changes how many spots it takes, up or down, to `quantity`. */
  | { kind: 'quantity'; commitment: PublicCommitment; quantity: number }
  /**
   * The person moves it to the slot `toSlotId`, where it will take `quantity`
   * spots. The move cancels it and makes a new commitment there.
   */
  | { kind: 'move'; commitment: PublicCommitment; toSlotId: string; quantity: number }
  /** An organizer deletes a slot, and its commitments with it. */
  | { kind: 'delete_slot'; slotId: string; signupId: string; organizer: OrganizerActor }
  /** An organizer deletes a signup, whose commitments can't be reached from then on. */
  | { kind: 'delete_signup'; signupId: string; organizer: OrganizerActor };

/**
 * What a site does before a `SignUpChange`, in two parts, each optional. Both
 * are asked only about a change that OpenSignup would otherwise make, once
 * its permission or edit-token check and its own rules have passed, and either
 * may refuse, which leaves everything as it was (`withChangeRule`,
 * src/services/change-rule.ts).
 */
export interface SignUpChanges {
  /**
   * Asked first, once, with no transaction open and no row locked, so it may
   * call another service. The change can still fail afterwards, so what it does
   * has to be safe to have done for nothing. The change can also go through on
   * a sign-up that has changed since, or take one made since, and this isn't
   * asked again: a refusal that has to hold belongs in `within`. Not asked when
   * the change is part of a transaction the site opened itself
   * (`removeCommitment`).
   */
  before?: (db: Db, change: SignUpChange) => Promise<SiteAnswer>;
  /**
   * Asked in the change's own transaction, under its locks, just before it is
   * written, and told how things stand then, whatever `before` was told: read
   * and write the site's own tables through `tx`, and those rows stand or fall
   * with the change. It calls no service, of ours or anyone else's. An error it
   * throws undoes the change and answers 500.
   */
  within?: (tx: Tx, change: SignUpChange) => Promise<SiteAnswer>;
}

/** What a site's rule is told about a signup OpenSignup is about to open. */
export interface OpeningSignup {
  /**
   * The signup as it stands, locked for the rest of the transaction. Its
   * `status` is `draft` for a publish. Anything else is a reopen: `closed`, or
   * `open` with a closing time that has passed, which a change to that time
   * reopens too. Such a change isn't in the row yet.
   */
  signup: Signup;
  /** Its fields, in the order they show. */
  fields: readonly SlotFieldDefinition[];
  /**
   * Its slots, in the order they show, locked as the signup is. At least one,
   * unless it's a new closing time that opens the signup: that needs no slots.
   */
  slots: readonly Slot[];
}

/** A `SiteRefusal` of a publish or a reopen, which can say where to put it right. */
export interface PublishRefusal extends SiteRefusal {
  /**
   * The path of a page on this site where the organizer can put it right, such
   * as `/app/venues`. The web app links to it, with the site's words for the
   * link (`action`); API callers get it as `details.href`.
   */
  href?: string;
}

/**
 * Asked before a signup is published or reopened (`transitionStatus`), or
 * opened again by removing a closing time that has passed or moving it later
 * (`updateSignup`), from the web app, the REST API and the MCP tools alike,
 * after every check of OpenSignup's in there has passed and before anything is
 * written. Null lets it go ahead. `tx` is the change's transaction, which holds
 * the signup's row lock and its slots': read what the rule needs through it,
 * and call no service. An error it throws undoes the change and answers 500.
 */
export type PublishRule = (tx: Queryable, opening: OpeningSignup) => Promise<PublishRefusal | null>;

/** The two buttons of the panel a site's refusal of a publish opens, by the words they show. */
export type PublishButtonName = 'action' | 'dismiss';

/** What an organizer answered in the panel by Publish and share. */
interface PublishAnswer {
  signupId: string;
  /** The refusal's name: what follows `site.` in its `reason`. */
  name: string;
  /** The button they pressed. */
  button: PublishButtonName;
  organizer: OrganizerActor;
}

/**
 * Lets the panel a refusal of `PublishRule` opens ask the organizer something,
 * and go on to publish with their answer. Without it the panel's `action` only
 * links somewhere, and its `dismiss` only closes it.
 */
export interface PublishAnswers {
  /**
   * Which buttons answer, by the refusal's name: `{ no_venue: ['dismiss'] }`.
   * The rest stay as they are. An `action` of a refusal that has an `href` is a
   * link, whatever this says.
   */
  buttons: Readonly<Record<string, readonly PublishButtonName[]>>;
  /**
   * Called by the web app's Publish, for one of those buttons, with no
   * transaction open, to store the answer. Publish has loaded the signup and
   * checked that the organizer may change it, but a service that writes checks
   * again. The panel can have been open a while, so it also checks that the
   * question still stands: somebody else may have answered it. Then the signup
   * is published, which asks `PublishRule` again, unless this answers with
   * `goTo`: the path of a page on this site to take them to instead. An error
   * shows as Publish's own refusals do.
   */
  give: (db: Db, answer: PublishAnswer) => Promise<Result<{ goTo?: string }, ServiceError>>;
}

/** What a site is told about a signup whose organizer is looking at it. */
interface SignupNoticeOpening {
  /** The signup, with its fields and slots. */
  signup: SignupWithSlots;
  /** Who is looking at it. */
  session: OrganizerSession;
  /** Whether they may change the signup: false for a viewer. */
  canWrite: boolean;
  /** The language their screens are in, for the notice's words. */
  locale: CatalogLocale;
}

/**
 * A site's own notice over a signup, for its organizer: above its tabs, so on
 * every one of them, and under the Preview banner on its preview. Nobody else
 * ever sees it.
 */
export interface SignupNotice<Data = unknown> {
  /**
   * Reads what the notice needs, or null when there's nothing to say. Asked
   * when the signup is opened and after anything that loads its layout again,
   * such as Publish or a `router.refresh()`, and not as the organizer goes from
   * one tab to another, or as the Build tab saves: a client component in the
   * notice hears of those through `useBuildBridge().onSaved`. If it throws, the
   * error is logged and the signup shows without the notice.
   */
  load: (db: Db, opening: SignupNoticeOpening) => Promise<Data | null>;
  /**
   * The notice: server code, which reads nothing. `place` is where it shows. An
   * error it throws is logged too, but one in a component it returns isn't
   * caught, and takes every tab of the signup down with it.
   */
  show: (data: Data, place: 'tabs' | 'preview') => ReactNode;
}

/** What a site is told about a signup an AI assistant has just read or changed. */
export interface AssistantCall {
  signupId: string;
  /** The tool it called, such as `update_slot`. */
  tool: string;
  /** The organizer it acts for. */
  organizer: OrganizerActor;
}

/**
 * Asked after a connected AI assistant's tool has worked on a signup, for what
 * the assistant should know of it that OpenSignup doesn't. The answer goes in
 * the tool's result as `notice`, or null adds nothing. English, for the
 * assistant, which puts it in the organizer's words: say how things stand and
 * where they're changed, not what the assistant should do. Not asked when a tool
 * was refused, for a tool about no one signup, or about a signup just deleted.
 * If it throws, the error is logged and the result goes without it: what the
 * tool did is done.
 */
export type AssistantNotice = (db: Db, call: AssistantCall) => Promise<string | null>;

/** What a site's cards on a signup's Settings tab are given. */
export interface SettingsCardsProps {
  /** The signup, with its fields and slots. */
  signup: SignupWithSlots;
  /** The organizer looking at the tab, who may be a viewer. */
  session: OrganizerSession;
  /** The language their screens are in, for the cards' words. */
  locale: CatalogLocale;
}

/**
 * A site's own cards on a signup's Settings tab: a server component, shown
 * after the Reminders card and before Run it again. It shows a choice; saving
 * one is the site's own server action or route, which gets none of the tab's
 * checks and makes its own (`requireOrganizerSession`, then
 * `requireWorkspaceWrite`).
 */
export type SettingsCards = (props: SettingsCardsProps) => ReactNode | Promise<ReactNode>;

/** A row on the account Settings page, which links to a page of the site's own. */
export interface AccountSection {
  /** The page's path, such as `/app/membership`. */
  href: string;
  title: string;
  /** One line under the title that says what's there. */
  description: string;
}

/**
 * A site's own rows on the account Settings page, shown after Connected apps,
 * or none for an organizer it has nothing for. `locale` is the language their
 * screens are in. The page a row opens makes its own checks. An error it throws
 * is logged and costs only the rows.
 */
export type AccountSections = (
  db: Db,
  opening: { session: OrganizerSession; locale: CatalogLocale },
) => readonly AccountSection[] | Promise<readonly AccountSection[]>;

/** What a site's `load` for the Responses tab and its CSV is told. */
export interface ResponsesOpening {
  /** The signup, with its fields and slots. */
  signup: SignupWithSlots;
  /** Its sign-ups, cancelled ones too, oldest first. Empty while nobody has signed up. */
  commitments: readonly ListedCommitment[];
  /** Whether the organizer may change the signup: false for a viewer. */
  canWrite: boolean;
}

/** A column of a site's own in the Responses table. */
interface ResponsesColumn {
  /** Its heading, which a phone shows over each cell. */
  header: string;
  /** What a sign-up's row shows in it. Null leaves the cell empty. */
  cell: (commitment: ListedCommitment) => ReactNode;
}

/** A column of a site's own in the responses CSV. */
interface ResponsesCsvColumn {
  header: string;
  /** A sign-up's plain value. Null leaves the cell empty. */
  value: (commitment: ListedCommitment) => string | number | null;
}

/**
 * What a site adds to a signup's Responses tab and to the CSV it downloads.
 * All of it is server code. Only `load` has to be there, and it alone reads:
 * it runs once each time the tab or the file is made, after the check that the
 * organizer may see the signup, and what it returns (`Data`) is handed to the
 * rest. `locale` is the language the organizer's screens are in. An error any
 * of it throws fails the tab or the download, as any other does.
 */
export interface SiteResponses<Data = unknown> {
  /** Null when the site has nothing to add for this signup: then none of the rest is asked. */
  load: (db: Db, opening: ResponsesOpening) => Promise<Data | null>;
  /**
   * Shown above the table, under the line that counts the sign-ups. Asked while
   * nobody has signed up too, and then shown above the line that says so.
   */
  above?: (data: Data, locale: CatalogLocale) => ReactNode;
  /** More columns, between Notes and Status. */
  columns?: (data: Data, locale: CatalogLocale) => readonly ResponsesColumn[];
  /**
   * What a sign-up's Status shows, or null for OpenSignup's own. Asked for every
   * row. The CSV keeps OpenSignup's word.
   */
  status?: (data: Data, commitment: ListedCommitment, locale: CatalogLocale) => ReactNode;
  /**
   * What a sign-up's Actions cell shows, or null for what OpenSignup shows:
   * Remove, or nothing on a cancelled one. Asked for every row, cancelled ones
   * too. What it links or posts to makes its own checks.
   */
  action?: (data: Data, commitment: ListedCommitment, locale: CatalogLocale) => ReactNode;
  /** More columns at the end of the CSV. */
  csvColumns?: (data: Data, locale: CatalogLocale) => readonly ResponsesCsvColumn[];
}

/** What a site is told about the sign-up an edit page is shown for. */
interface EditPageOpening {
  /**
   * The sign-up, with the name and email it is under. Its `status` says which
   * page this is: `tentative` while it is held, `cancelled` once it has ended,
   * and otherwise the form for one that stands.
   */
  commitment: OwnCommitment;
  /**
   * Its edit token, already checked, for a link of the site's own that needs
   * one. Whoever has it can change or cancel the sign-up, so never log it.
   */
  editToken: string;
  /** The slot it is, or was, for. */
  slot: Slot;
  /** The signup. */
  signup: Signup;
  /** The language the page is in, for the site's words. */
  locale: CatalogLocale;
}

/** What a site adds to the page where people change or cancel a sign-up. */
export interface EditPageExtras {
  /** Shown above the form. For a held sign-up, in place of OpenSignup's notice. */
  above?: ReactNode;
  /** A line beside the Cancel button, which stays while the page asks if they're sure. */
  beforeCancel?: ReactNode;
  /** The Cancel button's words. The question that follows it stays OpenSignup's. */
  cancelLabel?: string;
  /**
   * True leaves out the box for how many spots. It refuses nothing: `within` in
   * `SignUpChanges` does that, for the API too.
   */
  lockQuantity?: boolean;
  /** Shown under the form. */
  below?: ReactNode;
  /**
   * A line on the page shown in place of the form once the sign-up is
   * cancelled, an organizer has removed it, or its hold was released. The only
   * part that page shows, and the only page that shows it.
   */
  cancelled?: ReactNode;
}

/**
 * Asked each time an edit page is shown, once its edit token has been checked,
 * outside any transaction, for a sign-up that stands, is held or is cancelled.
 * Not for one that moved to another slot, whose old link only leads to the new
 * one. Null, or leaving a part out, adds nothing. Everything it answers with
 * goes to the person's browser. If it throws, the error is logged and the page
 * shows without any of it (`editPageExtrasFor`, src/lib/site-edit-page.ts), so
 * read what the parts need here rather than in a component among them.
 */
export type EditPage = (db: Db, opening: EditPageOpening) => Promise<EditPageExtras | null>;

/** What a site's `load` for the Build tab is told. */
export interface BuildTabOpening {
  /** The signup the tab is about, as it is stored. */
  signup: Signup;
  /** Its fields, in the order they show. */
  fields: readonly SlotFieldDefinition[];
  /** Whether the organizer may change the signup: false for a viewer. */
  canWrite: boolean;
  /** The language the organizer's screens are in. */
  locale: CatalogLocale;
}

/**
 * The server's half of a site's own lines on a signup's Build tab; the lines
 * themselves are `BuildLines`. `Data` is what the two share.
 */
export interface BuildTab<Data = unknown> {
  /**
   * Reads what the lines need, each time the tab is rendered on the server:
   * when it's opened, and after a `router.refresh()`. What it returns is sent
   * to the browser, so it must be plain data, and nothing the organizer
   * shouldn't see. If it throws, the error is logged and the tab shows without
   * the lines.
   */
  load: (db: Db, opening: BuildTabOpening) => Promise<Data>;
  /**
   * The sections of the site's catalog the lines read with `useTranslations`,
   * such as `organizer.extensions.venues`. No other section of it reaches them.
   */
  messages?: readonly Namespace[];
}

/** A field, as the Build tab has it. */
export interface BuildLineField {
  id: string;
  /** What `load` can match its own fields by, and a slot's values are kept under. */
  ref: string;
  /** Its label. */
  name: string;
  config: SlotFieldConfig;
}

/** What both kinds of line are given. */
export interface FieldLineProps<Data = unknown> {
  field: BuildLineField;
  /** What `load` returned, last time the tab was rendered on the server. */
  data: Data;
  /** Whether the organizer may change the signup, as `load` was told. */
  canWrite: boolean;
}

/** What a line under a slot's cell is given. */
export interface CellLineProps<Data = unknown> extends FieldLineProps<Data> {
  /** The cell's value as typed so far, saved or not. Empty when it has none. */
  value: string;
}

/** What a question in a new field's form is given. */
export interface NewFieldLineProps<Data = unknown> {
  /** The type picked so far, and its settings. The field has no id or ref until it's added. */
  config: SlotFieldConfig;
  /** What `load` returned, last time the tab was rendered on the server. */
  data: Data;
  /** What the organizer has answered in this form so far, or null. */
  answer: string | null;
  /** Keeps their answer with the form, for `saveAnswer`. */
  onAnswer: (answer: string | null) => void;
}

/**
 * The browser's half: a site's own lines on the Build tab, client components.
 * Any can be left out, and any can return null to say nothing. They show only
 * while `BuildTab` is filled in too.
 */
export interface BuildLines<Data = unknown> {
  /** Shown under each cell of the slot being edited, as its value is typed. */
  CellLine?: (props: CellLineProps<Data>) => ReactNode;
  /** Shown at the end of a saved field's form, in the Fields dialog. */
  FieldLine?: (props: FieldLineProps<Data>) => ReactNode;
  /** Shown above the buttons of a new field's form, as its type is picked. */
  NewFieldLine?: (props: NewFieldLineProps<Data>) => ReactNode;
  /**
   * Sends the answer given in a new field's form to a route of the site's own,
   * once the field is added. Not called for a form that kept no answer. It's
   * part of the field's own save, so the tab says "Saved", or why it was
   * refused, when this has answered too. A refusal leaves the field added. The
   * route answers as OpenSignup's own do (`ok` and `fail`,
   * `@/lib/api-response`).
   */
  saveAnswer?: (field: BuildLineField, answer: string, data: Data) => Promise<Response>;
}

/** What a site is told about a copy OpenSignup has just made. */
export interface CopiedSignup {
  /** The id of the signup that was copied. */
  originalId: string;
  /** The id of the copy. */
  copyId: string;
  /** The workspace both are in. */
  workspaceId: string;
}

/**
 * Called by `createSignup` for a copy (`copySignup`), once the copy, its
 * fields and its slots are written and before they are committed, so a site
 * can write its own rows for the copy. `tx` is the copy's transaction: read
 * and write through it, since nothing outside it sees the copy yet, and call
 * no service. An error it throws undoes the copy and answers 500.
 */
export type CopiedSignupWriter = (tx: Tx, copied: CopiedSignup) => Promise<void>;

/** What a site is told about a held sign-up, to make the path to its own page for it. */
export interface HeldSignUp {
  /** The signup's slug. */
  slug: string;
  /** The held commitment's id. */
  commitmentId: string;
  /** Its edit token. Whoever has it can change or cancel the sign-up. */
  editToken: string;
}

/**
 * The path of the site's own page where a held sign-up goes on, starting with
 * one `/`, such as `/s/<slug>/waiver/<id>?token=<token>`. The sign-up sheet
 * goes there once the sign-up is made, and the signup's page and the edit page
 * link to it while it is held. Asked through `heldNextPath`
 * (src/lib/held-next.ts), outside any transaction and each time one of those
 * is rendered, so it reads nothing: a plain function of what it is given.
 */
export type HeldNext = (held: HeldSignUp) => string;

/** What a site's `load` for a signup's page is told. */
export interface SignupPageOpening {
  /** The signup, as it is stored. */
  signup: Signup;
  /** Its fields, in the order they show. */
  fields: readonly SlotFieldDefinition[];
  /** Its slots, in the order they show. */
  slots: readonly Slot[];
  /**
   * The visitor's own sign-ups here, oldest first, held ones included: the
   * ones this browser remembers. Empty for anyone else, and always on the
   * organizer's preview and the embed.
   */
  own: readonly (PublicCommitment & { participantName: string; participantEmail: string | null })[];
  /** When the page is being made. */
  now: Date;
}

/** What a site puts on a held sign-up's bar, in place of OpenSignup's words and of "Finish". */
export interface SignupPageBar {
  /** The bar's words, which name the slot or not, as the site likes. */
  text: ReactNode;
  /** A link after them, or null for none. "Edit or cancel" stays beside it. */
  link: { href: string; label: ReactNode } | null;
}

/**
 * A site's own lines on a signup's page: on the page itself, the organizer's
 * preview and the embed. All of it is server code; the sign-up sheet's lines
 * are `SheetExtras`. Only `load` has to be there. `locale` is the signup's
 * language, which the page is in. `embed` is true on the embed, inside another
 * website's frame, where a link has to open a new tab: spread `NEW_TAB`
 * (`@/app/s/[slug]/new-tab`) on it there.
 */
export interface SignupPage<Data = unknown> {
  /**
   * Reads what the rest needs, once each time the page is made, for anyone
   * who opens it, signed in or not. What it returns goes to the sign-up sheet
   * in the visitor's browser too, so it must be plain data, and nothing a
   * stranger shouldn't see. If it throws, the error is logged and the page
   * shows without the site's lines.
   */
  load: (db: Db, opening: SignupPageOpening) => Promise<Data>;
  /** A line under the signup's title, or null for none. */
  underTitle?: (data: Data, locale: CatalogLocale, embed: boolean) => ReactNode;
  /**
   * What a held sign-up's bar says, or null for OpenSignup's own. Asked for
   * each of the visitor's held sign-ups, by its commitment id.
   */
  bar?: (data: Data, commitmentId: string, locale: CatalogLocale) => SignupPageBar | null;
  /**
   * A line under a slot's details, or null for none. On a slot shown as
   * "Held", it takes the place of "It may open again."
   */
  onSlot?: (data: Data, slotId: string, locale: CatalogLocale, embed: boolean) => ReactNode;
  /**
   * Whether a new sign-up on this slot has to give an email address, whatever
   * the signup's own setting says, so the sign-up sheet asks for one. It can
   * only add the need: false, or left out, leaves the setting to decide. Only
   * the sheet knows of it, so the site's `newSignUp` rule still has to refuse
   * a sign-up without one.
   */
  needsEmail?: (data: Data, slotId: string) => boolean;
  /**
   * The sections of the site's catalog read in the browser with
   * `useTranslations`, such as `participant.extensions.members`: by the
   * sheet's lines, and by a client component in a line on the page. No other
   * section of it reaches the browser.
   */
  messages?: readonly Namespace[];
}

/** What the sheet's lines are given. */
export interface SheetLinesProps<Data = unknown> {
  /** What `SignupPage.load` returned. */
  data: Data;
  /** The slot the sheet is for. */
  slotId: string;
  /** The spots asked for, as typed so far: 1 until it's changed, or where the sheet doesn't ask. */
  quantity: number;
}

/** What the sheet's button words are given. */
export interface SheetButtonLabelProps<Data = unknown> {
  /** What `SignupPage.load` returned. */
  data: Data;
  /** The slot the sheet is for. */
  slotId: string;
  /** OpenSignup's own words, to return for a slot the site has nothing to say about. */
  children: ReactNode;
}

/**
 * The browser's half of a site's own lines on a signup's page: client
 * components in the sign-up sheet. Either can be left out. They show only
 * while `SignupPage` is filled in too, and its `load` worked.
 */
export interface SheetExtras<Data = unknown> {
  /** Shown above the sheet's buttons, as the quantity is typed. */
  Lines?: (props: SheetLinesProps<Data>) => ReactNode;
  /** The words of the sheet's sign-up button. */
  ButtonLabel?: (props: SheetButtonLabelProps<Data>) => ReactNode;
}
