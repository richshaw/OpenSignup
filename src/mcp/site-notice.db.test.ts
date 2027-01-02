import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Client } from '@modelcontextprotocol/client';
import { getDb } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { AssistantCall, AssistantNotice } from '@/services/site-rules';
import { connectTestClient } from './testing/client';
import { contextForOrganizer } from './testing/context';
import { TOOLS } from './tools';

// The site's own notice, which each test sets, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({ notice: null as AssistantNotice | null }));
vi.mock('@/site/assistant-notice', () => ({
  get assistantNotice() {
    return site.notice;
  },
}));

const db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
let client: Client;

beforeAll(async () => {
  await db.insert(organizers).values({
    id: organizerId,
    email: `${organizerId.toLowerCase()}@example.com`,
    defaultWorkspaceId: workspaceId,
  });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: organizerId.toLowerCase(),
    name: 'Notices',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
  client = await connectTestClient(await contextForOrganizer(db, organizerId), TOOLS);
});
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});
beforeEach(() => {
  site.notice = null;
});

type Result = Record<string, unknown> & {
  signup: { id: string };
  slots: { id: string }[];
  fields: { id: string }[];
};
async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError ?? false, value: result.structuredContent as Result };
}

const create = async () =>
  (
    await call('create_signup', {
      title: 'Snack duty',
      fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
      slots: [{ values: { what: 'Fruit' } }, { values: { what: 'Juice' } }],
    })
  ).value;

/** Says something about every call, and keeps what it was told. */
function noticing() {
  const calls: Omit<AssistantCall, 'organizer'>[] = [];
  site.notice = async (_db, { organizer, ...call }) => {
    expect(organizer.id).toBe(organizerId);
    calls.push(call);
    return 'Nobody has the key to the hall yet.';
  };
  return calls;
}

describe("a site's own notice in an AI assistant's results (db)", () => {
  it('goes with what every tool says of a signup, whichever id it was called with', async () => {
    const calls = noticing();
    const made = await create();
    const signupId = made.signup.id;
    const [slot, other] = made.slots;
    const field = made.fields[0]!;
    const toolCalls: [string, Record<string, unknown>][] = [
      ['get_signup', { signupId }],
      ['update_signup', { signupId, title: 'Snacks' }],
      ['add_field', { signupId, ref: 'hall', label: 'Hall', fieldType: 'text' }],
      ['update_field', { fieldId: field.id, label: 'Bring' }],
      ['update_slot', { slotId: slot!.id, capacity: 3 }],
      ['delete_slot', { slotId: other!.id }],
      ['delete_field', { fieldId: field.id }],
      ['publish_signup', { signupId }],
    ];
    expect(made.notice).toBe('Nobody has the key to the hall yet.');
    for (const [name, args] of toolCalls) {
      const { isError, value } = await call(name, args);
      expect(isError, name).toBe(false);
      expect(value.notice, name).toBe('Nobody has the key to the hall yet.');
    }
    expect(calls).toEqual(
      ['create_signup', ...toolCalls.map(([name]) => name)].map((tool) => ({ signupId, tool })),
    );
  });

  it('is about the copy, for a copy', async () => {
    const { signup } = await create();
    const calls = noticing();
    const copy = await call('copy_signup', { signupId: signup.id });
    expect(copy.isError).toBe(false);
    expect(copy.value.signup.id).not.toBe(signup.id);
    expect(calls).toEqual([{ signupId: copy.value.signup.id, tool: 'copy_signup' }]);
  });

  it("isn't asked about a list, a refusal or a signup just deleted", async () => {
    const { signup } = await create();
    const calls = noticing();
    expect((await call('list_signups', {})).value).not.toHaveProperty('notice');
    expect((await call('reopen_signup', { signupId: signup.id })).isError).toBe(true);
    expect((await call('update_slot', { slotId: 'slot_nobodys', capacity: 1 })).isError).toBe(true);
    const gone = await call('delete_signup', { signupId: signup.id });
    expect(gone.value).toMatchObject({ deleted: true });
    expect(gone.value).not.toHaveProperty('notice');
    expect(calls).toEqual([]);
  });

  it('leaves the result as it was with nothing to say, or when it breaks', async () => {
    const plain = await create();
    const { signup } = plain;
    const before = await call('get_signup', { signupId: signup.id });
    expect(before.value).not.toHaveProperty('notice');
    site.notice = async () => null;
    expect(await call('get_signup', { signupId: signup.id })).toEqual(before);
    site.notice = async () => {
      throw new Error('the site broke');
    };
    expect(await call('get_signup', { signupId: signup.id })).toEqual(before);
  });
});
