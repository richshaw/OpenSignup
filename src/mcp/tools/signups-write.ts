import { z } from 'zod';
import { SHIPPED } from '@/i18n/config';
import { log } from '@/lib/log';
import { persistDraft } from '@/lib/magic-compose/persist';
import { FullDraftSchema } from '@/lib/magic-compose/prompt';
import { requireWorkspaceWrite } from '@/lib/policy';
import { RateLimits, consumeRateLimit } from '@/lib/rate-limit';
import { ok } from '@/lib/result';
import {
  SIGNUP_INPUT_REASONS,
  SignupCopyInputSchema,
  SignupSettingsSchema,
  SignupUpdateInputSchema,
} from '@/schemas/signups';
import { copySignup } from '@/services/copy-signup';
import {
  archiveSignup,
  checkSignupLocale,
  closeSignup,
  deleteSignup,
  getSignupForOrganizer,
  publishSignup,
  reopenSignup,
  updateSignup,
} from '@/services/signups';
import { resolveWorkspaceId, type ToolContext } from '../context';
import { defineTool } from '../registry';
import { FIELD_GUIDE } from './guides';
import { UNREAD_SETTINGS, signupDetail, signupWithContents, signupWithLinks } from './signups-read';

/** The languages a signup may be set to, as the descriptions list them. */
const SIGNUP_LANGUAGES = SHIPPED.participant.join(', ');

export const createSignupTool = defineTool({
  name: 'create_signup',
  scope: 'signups:write',
  title: 'Create signup',
  description: `Create a signup with its fields and slots in one step. It starts as a draft that participants cannot see until publish_signup. The result lists every field and slot with its id, so a slot id can go straight to update_slot or delete_slot without calling get_signup. If the result has a note instead of fields and slots, the signup was still created, and get_signup with its id returns it. The result includes links.edit to change the signup and links.preview to see what participants will see; links.public only says the signup is not ready yet until it is published. ${FIELD_GUIDE} groupBy names a field ref to group slots by on the public page. locale sets the language of OpenSignup's own wording on the signup's page and in its emails to participants (the title, fields and slots stay as written). It takes a language code, one of: ${SIGNUP_LANGUAGES}. Without it, the signup starts in the organizer's language for new signups. A value that does not fit its field, or a field with no value in any slot, makes the whole call fail with invalid_input and nothing is created, so fix the call and send it again.`,
  annotations: { readOnlyHint: false, destructiveHint: false },
  // `locale` is the tool's, not the draft's: FullDraftSchema is also Magic
  // Compose's output schema.
  inputSchema: FullDraftSchema.extend({
    workspaceId: z
      .string()
      .min(1)
      .optional()
      .describe('Defaults to the account default workspace.'),
    locale: z
      .string()
      .optional()
      .describe(
        `A language code, one of: ${SIGNUP_LANGUAGES}. Defaults to the organizer's language for new signups.`,
      ),
  }),
  inputReasons: SIGNUP_INPUT_REASONS,
  handler: async (ctx, input) => {
    const { workspaceId, locale, ...draft } = input;
    // Checked with the rest of the input, so a refused one costs no quota, and
    // named as the tool's input names it.
    const sent = checkSignupLocale(locale, 'locale');
    if (!sent.ok) return sent;
    const ws = resolveWorkspaceId(ctx, workspaceId);
    if (!ws.ok) return ws;
    // Policy first: a viewer's attempt must not cost a create-quota unit.
    requireWorkspaceWrite(ctx.actor, ws.value);
    await consumeRateLimit(ctx.db, RateLimits.signupCreatePerOrganizer, ctx.actor.id);
    // The language the assistant sent, else the organizer's, chosen as for a
    // signup made in the browser (`createSignup` decides).
    const persisted = await persistDraft(ctx.db, ctx.actor, ws.value, draft, {
      templateId: 'mcp',
      strict: true,
      organizer: { locale: ctx.locale },
      ...(sent.value === undefined ? {} : { locale: sent.value }),
    });
    if (!persisted.ok) return persisted;
    // No `warnings`: a strict create refuses anything it cannot represent, so
    // there is never a dropped value left to report.
    return readBackNew(ctx, persisted.value.signup, 'create_signup', {
      done: 'Created',
      again: 'create it again',
    });
  },
});

/**
 * A signup a tool has just made, read back so ids and order are the stored
 * ones, exactly as get_signup shows them. The signup exists by then, so a
 * read that fails, or throws, still reports it: an error would invite a
 * retry that makes it twice. The note says so and points at get_signup.
 */
async function readBackNew(
  ctx: ToolContext,
  signup: Parameters<typeof signupWithLinks>[0],
  tool: string,
  words: { done: string; again: string },
) {
  const found = await getSignupForOrganizer(ctx.db, ctx.actor, signup.id).catch(
    (error: unknown) => ({ ok: false as const, error }),
  );
  if (found.ok) return ok(signupWithContents(found.value));
  log.warn({ err: found.error, signupId: signup.id }, `mcp: ${tool} read-back failed`);
  return ok({
    ...signupWithLinks(signup),
    note:
      `${words.done}, but its fields and slots could not be read back. ` +
      `Call get_signup with this id; do not ${words.again}.`,
  });
}

export const copySignupTool = defineTool({
  name: 'copy_signup',
  scope: 'signups:write',
  title: 'Copy signup',
  description:
    "Make a new signup from an existing one, to run it again: the same description, tags, fields, slots (their values and capacity, in the same order) and settings, in the original's workspace. Its participants get the language the original's participants get. Who signed up is never copied, nor the activity or the closing time, so every slot in the copy starts with no places filled, and the original does not change. title is the copy's title; without it the copy has the original's. firstDate, as YYYY-MM-DD, moves every date in the slots by the same whole number of days, so the earliest date falls on firstDate and the days between dates stay the same; times, and dates written in text fields, stay as they are. A firstDate before today (a UTC day) is refused with first_date_passed. Without firstDate every date stays as it is. The result is the copy as get_signup returns it, with its own id, fields, slots and links. It starts as a draft that participants cannot see until publish_signup; links.public only says the signup is not ready yet until it is published. If the result has a note instead of fields and slots, the copy was still made, and get_signup with its id returns it.",
  // Purely additive: it makes a new draft and leaves the original alone.
  annotations: { readOnlyHint: false, destructiveHint: false },
  inputSchema: SignupCopyInputSchema.extend({
    signupId: z.string().describe('The signup to copy.'),
    title: SignupCopyInputSchema.shape.title.describe(
      "The copy's title. Defaults to the original's.",
    ),
    firstDate: SignupCopyInputSchema.shape.firstDate.describe(
      'YYYY-MM-DD, today or later (UTC). The day the earliest date in the slots moves to; every other date moves by the same number of days. Without it the dates stay as they are.',
    ),
  }),
  // The title's checks are the schema's, so its refusal needs the service's reasons.
  inputReasons: SIGNUP_INPUT_REASONS,
  handler: async (ctx, input) => {
    const { signupId, ...copy } = input;
    // The service guards the workspace and checks the input before it charges
    // the per-organizer create quota, as create_signup does, so a refused
    // copy costs nothing. Charging here too would count a copy twice.
    const copied = await copySignup(ctx.db, ctx.actor, signupId, copy);
    if (!copied.ok) return copied;
    return readBackNew(ctx, copied.value, 'copy_signup', {
      done: 'Copied',
      again: 'copy it again',
    });
  },
});

/**
 * Settings arrive sparse: only the keys the model wants to change. The service
 * merges them over the row.
 *
 * Every setting in UNREAD_SETTINGS is left out. maxSpotsPerParticipant is
 * enforced now, but stays out until organizers and participants can see the
 * limit too (#317). The others would tell the organizer about a hidden notes
 * box, names on the public page or a confirmation message that never appear:
 * names on the public page are `showNamesAndNotes`, not `showWhoSignedUp`.
 * Strict, so a client that sends one anyway is refused rather than told the
 * change went through.
 *
 * No defaults either: `.partial()` keeps each setting's `.default()`, which the
 * JSON Schema advertises, and a client that fills in defaults would send
 * `requireEmail: true` with an unrelated change and quietly undo the
 * organizer's choice.
 *
 * `locale` is taken as sent, not with the stored schema, which reads anything
 * that isn't a short string as no language: here that would turn a value to
 * refuse into one that clears the stored language. `updateSignup` refuses a
 * language that hasn't shipped to participants, with the REST API's message,
 * and `null` clears it, as over REST.
 */
const settingsShape = SignupSettingsSchema.removeDefault().omit({
  ...UNREAD_SETTINGS,
  locale: true,
}).shape;
type WithoutDefaults<T extends z.ZodRawShape> = {
  [K in keyof T]: T[K] extends z.ZodDefault<infer Inner> ? Inner : T[K];
};
const SparseSettingsSchema = z
  .object({
    ...(Object.fromEntries(
      Object.entries(settingsShape).map(([key, field]) => [
        key,
        field instanceof z.ZodDefault ? field.removeDefault() : field,
      ]),
    ) as WithoutDefaults<typeof settingsShape>),
    locale: z
      .string()
      .nullable()
      .describe(
        `The language of OpenSignup's own wording on the signup's page and in its emails to participants (the title, fields and slots stay as written), as a language code, one of: ${SIGNUP_LANGUAGES}. null removes it, and the signup is then in the site's default language.`,
      ),
  })
  .partial()
  .strict();

export const updateSignupTool = defineTool({
  name: 'update_signup',
  scope: 'signups:write',
  title: 'Update signup',
  description:
    'Change a signup title, description, tags, closing time (ISO datetime, or null to remove it) or settings. Only the settings you pass change. The slug and public link of a draft follow its title, so the result carries the new links.public; once published, a signup keeps its link whatever its title. settings.requireEmail is true by default, and every participant must give an email address. Set to false, the email is optional: someone who leaves it blank gets no confirmation or reminder emails. Their link to change or cancel their spot is shown on screen, and only the browser they signed up in remembers it. Setting it back to true applies only to people who sign up after that; anyone who already signed up without an email keeps their spot. settings.showNamesAndNotes is false by default, and the public page shows only how full each slot is. Set to true, the public page lists under each slot the name and note of everyone signed up for it, for anyone with the link to see (never their email), and the sign-up form tells people so before they sign up. There is no setting to limit how many spots one person can take, turn off notes or add a confirmation message. Use the field and slot tools to change what participants sign up for.',
  annotations: { readOnlyHint: false, destructiveHint: true },
  // organizerDisplayName and visibility are omitted on purpose: no column
  // stores the one and nothing reads the other, so accepting either would
  // report a change that never happened.
  inputSchema: SignupUpdateInputSchema.omit({
    settings: true,
    visibility: true,
    organizerDisplayName: true,
  }).extend({
    signupId: z.string(),
    settings: SparseSettingsSchema.optional(),
  }),
  inputReasons: SIGNUP_INPUT_REASONS,
  handler: async (ctx, input) => {
    const { signupId, ...rest } = input;
    const updated = await updateSignup(ctx.db, ctx.actor, signupId, rest);
    return updated.ok ? ok(signupWithLinks(updated.value)) : updated;
  },
});

function statusTool(
  name: string,
  title: string,
  description: string,
  askFirst: boolean,
  fn: typeof publishSignup,
  shape: (row: Parameters<typeof signupDetail>[0]) => Record<string, unknown> = signupWithLinks,
) {
  return defineTool({
    name,
    scope: 'signups:write',
    title,
    description,
    // Every status change is destructive: publishing puts a draft in front
    // of participants, and the rest end or hide it.
    annotations: { readOnlyHint: false, destructiveHint: true },
    ...(askFirst ? { askFirst: true as const } : {}),
    inputSchema: z.object({ signupId: z.string() }),
    handler: async (ctx, input) => {
      const r = await fn(ctx.db, ctx.actor, input.signupId);
      return r.ok ? ok(shape(r.value)) : r;
    },
  });
}

export const publishSignupTool = statusTool(
  'publish_signup',
  'Publish signup',
  'Publish a draft signup: its status becomes open, so participants can sign up at the public link. Only a draft can be published. Once it is published, links.public is the link to share with participants. A closing time that has already passed is removed, so people can sign up straight away, and the result then shows closesAt as null; a later closing time stays.',
  // Not in the ask-first line: the instructions give publishing a sentence of its own.
  false,
  publishSignup,
);
export const closeSignupTool = statusTool(
  'close_signup',
  'Close signup',
  'Stop taking signups. Existing commitments stay. reopen_signup starts taking signups again.',
  true,
  closeSignup,
);
export const reopenSignupTool = statusTool(
  'reopen_signup',
  'Reopen signup',
  'Start taking signups again on a closed signup, at the same public link. Existing commitments stay. Only a closed signup can be reopened, not a draft or an archived one; an open signup whose closing time has passed takes no signups and counts as closed here. A closing time that has already passed is removed, so people can sign up straight away, and the result then shows closesAt as null; a later closing time stays.',
  // Not in the ask-first line: a reopen only ever follows the organizer asking
  // for one, and close_signup undoes it. The line also sits in the part of the
  // instructions some clients cut off at 2048 bytes, which has little room left.
  false,
  reopenSignup,
);
export const archiveSignupTool = statusTool(
  'archive_signup',
  'Archive signup',
  "Take a signup out of use. Anyone opening the public link is told it is archived, and reminders stop. It stays in the organizer's list marked archived, with its data. This cannot be undone.",
  true,
  archiveSignup,
);
export const deleteSignupTool = statusTool(
  'delete_signup',
  'Delete signup',
  'Remove a signup from the account: it stops appearing in lists and its public link stops working. The record is marked deleted rather than erased, so erasing it for good is a separate request to the site owner. A delete leaves the signup status as it was, so deleted and deletedAt in the result show that it worked, not status.',
  true,
  deleteSignup,
  // No links: nothing to open after a delete. `deleted` makes the outcome explicit
  // even though status stays as it was (e.g. draft). deleteSignup sets deletedAt on
  // every ok() path, the idempotent re-delete included, so the fallback is only here
  // because the column is nullable in the schema.
  (row) => ({
    signup: signupDetail(row),
    deleted: true,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  }),
);
