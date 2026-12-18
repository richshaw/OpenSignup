import { z } from 'zod';
import { ok } from '@/lib/result';
import { SIGNUP_STATUSES, WORKSPACE_LIST_LIMIT, type SignupSettings } from '@/schemas/signups';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';
import {
  getSignupForOrganizer,
  listSignupSummariesForWorkspace,
  type SignupSummary,
  type SignupWithSlots,
} from '@/services/signups';
import { resolveWorkspaceId } from '../context';
import { signupLinks } from '../links';
import { defineTool } from '../registry';

type SignupRow = Omit<SignupWithSlots, 'slots' | 'fields'>;
type SlotRow = SignupWithSlots['slots'][number];

/** A field as every tool shows it. */
export function fieldOut(f: SlotFieldDefinition) {
  return {
    id: f.id,
    ref: f.ref,
    label: f.label,
    fieldType: f.fieldType,
    sortOrder: f.sortOrder,
    config: f.config,
  };
}

/** A slot as every tool shows it; `filled` is added where the count is known. */
export function slotOut(s: SlotRow) {
  return {
    id: s.id,
    values: s.values,
    capacity: s.capacity,
    status: s.status,
    sortOrder: s.sortOrder,
  };
}

function signupCore(row: SignupSummary) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    status: row.status,
    closesAt: row.closesAt ? row.closesAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The list shape: enough to pick a signup, small enough for 200 rows. */
function signupSummary(row: SignupSummary) {
  return { ...signupCore(row), links: signupLinks(row) };
}

/** The detail shape plus links: what every tool that changes a signup returns. */
export function signupWithLinks(row: SignupRow) {
  return { signup: signupDetail(row), links: signupLinks(row) };
}

/**
 * Settings the connector keeps out of reach. Sign-ups check
 * maxSpotsPerParticipant, but nothing tells participants about the limit
 * before they meet it, and organizers can't see or set it on the web, so it
 * stays hidden here until both can (#317). The rest are settings nothing
 * reads yet, so changing one changes nothing anyone sees: the notes box shows
 * whatever allowNotes says. The public page lists who signed up only when
 * showNamesAndNotes says so, whatever showWhoSignedUp says: every stored row
 * holds showWhoSignedUp as true without anyone choosing it, so it could never
 * be the switch. Nothing prints confirmationMessage.
 *
 * update_signup refuses them and every tool hides them, so an assistant can
 * neither report a change that never happened nor read back a value that
 * participants never meet. Stored rows still carry most of them, because
 * createSignup fills in the schema defaults. Take a key out of here in the
 * change that makes something read it, as locale left once the signup's
 * pages read it (`localeOfSignup`).
 */
export const UNREAD_SETTINGS = {
  maxSpotsPerParticipant: true,
  allowNotes: true,
  showWhoSignedUp: true,
  confirmationMessage: true,
} as const satisfies Partial<Record<keyof SignupSettings, true>>;

/**
 * Keys the settings no longer have but rows saved before still carry, hidden
 * like UNREAD_SETTINGS. maxCommitmentsPerParticipant was the per-person limit's
 * old name: it limits nothing (`spotsPerParticipantLimit` reads only the new
 * one), so showing it would tell an assistant about a limit nobody meets.
 */
const RETIRED_SETTINGS: ReadonlySet<string> = new Set(['maxCommitmentsPerParticipant']);

/**
 * The settings a tool shows: everything but UNREAD_SETTINGS and
 * RETIRED_SETTINGS, as stored. So
 * `locale` is the stored value, or absent when none is stored, even one that
 * has since left the list, which participants get as the instance's language
 * instead (`localeOfSignup`).
 */
function settingsOut(settings: SignupRow['settings']) {
  if (!settings || typeof settings !== 'object') return settings;
  return Object.fromEntries(
    Object.entries(settings).filter(
      ([key]) => !Object.hasOwn(UNREAD_SETTINGS, key) && !RETIRED_SETTINGS.has(key),
    ),
  );
}

/** The detail shape: everything the organizer can edit. */
export function signupDetail(row: SignupRow) {
  return {
    ...signupCore(row),
    description: row.description,
    tags: row.tags,
    settings: settingsOut(row.settings),
    workspaceId: row.workspaceId,
  };
}

/** A signup with its fields, slots and links: what get_signup and create_signup return. */
export function signupWithContents(
  found: SignupWithSlots & { committedBySlot?: Record<string, number> },
) {
  const { slots, fields, committedBySlot: filled = {}, ...row } = found;
  return {
    signup: signupDetail(row),
    fields: fields.map(fieldOut),
    slots: slots.map((s) => ({ ...slotOut(s), filled: filled[s.id] ?? 0 })),
    links: signupLinks(row),
  };
}

export const listSignups = defineTool({
  name: 'list_signups',
  scope: 'signups:read',
  title: 'List signups',
  description: `Signups in a workspace, newest first, up to ${WORKSPACE_LIST_LIMIT}. Filter by status: draft (not yet visible to participants), open (taking signups), closed, archived. Use get_signup for fields, slots and the description.`,
  annotations: { readOnlyHint: true },
  inputSchema: z.object({
    workspaceId: z
      .string()
      .min(1)
      .optional()
      .describe('Defaults to the account default workspace.'),
    status: z.enum(SIGNUP_STATUSES).optional(),
  }),
  handler: async (ctx, input) => {
    const ws = resolveWorkspaceId(ctx, input.workspaceId);
    if (!ws.ok) return ws;
    const rows = await listSignupSummariesForWorkspace(
      ctx.db,
      ctx.actor,
      ws.value,
      input.status ? { status: input.status } : {},
    );
    if (!rows.ok) return rows;
    return ok({ signups: rows.value.map(signupSummary) });
  },
});

export const getSignup = defineTool({
  name: 'get_signup',
  scope: 'signups:read',
  title: 'Get signup',
  description:
    'One signup with its fields (the columns every slot has), its slots (each with values keyed by field ref, capacity, and how many places are filled), and links: links.edit to change it, links.preview to see what participants will see, and links.public to share with participants once it is published. Never includes who signed up.',
  annotations: { readOnlyHint: true },
  inputSchema: z.object({ signupId: z.string() }),
  handler: async (ctx, input) => {
    const found = await getSignupForOrganizer(ctx.db, ctx.actor, input.signupId, {
      includeFilled: true,
    });
    return found.ok ? ok(signupWithContents(found.value)) : found;
  },
});
