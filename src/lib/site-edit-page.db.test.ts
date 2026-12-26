import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { commitToSlot, getOwnCommitment } from '@/services/commitments';
import type { EditPage } from '@/services/site-rules';
import { createSignup, deleteSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';
import { editPageExtrasFor } from './site-edit-page';

// What the site adds, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({ editPage: null as EditPage | null }));
vi.mock('@/site/edit-page', () => ({
  get editPage() {
    return site.editPage;
  },
}));

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const wsSlug = `edit-page-${workspaceId.slice(-8).toLowerCase()}`;
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: `${wsSlug}@example.test`,
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({ id: organizerId, email: actor.email, name: 'Pat' });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: wsSlug,
    name: 'Edit page test',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
});

afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});

afterEach(() => {
  site.editPage = null;
});

/** Sam's sign-up on the second of a published signup's two slots, as their edit page reads it. */
async function samsSignUp() {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  const signupId = created.value.id;
  await addSlot(db, actor, signupId, { values: {}, capacity: 1 });
  const slot = await addSlot(db, actor, signupId, { values: {}, capacity: 3 });
  if (!slot.ok) throw new Error(slot.error.message);
  const published = await publishSignup(db, actor, signupId);
  if (!published.ok) throw new Error(published.error.message);
  const made = await commitToSlot(db, slot.value.id, {
    name: 'Sam Example',
    email: 'sam@example.com',
    quantity: 1,
  });
  if (!made.ok) throw new Error(made.error.message);
  const { editToken } = made.value;
  const own = await getOwnCommitment(db, made.value.commitment.id, editToken);
  if (!own.ok) throw new Error(own.error.message);
  return { signupId, slotId: slot.value.id, commitment: own.value, editToken };
}

describe('what a site adds to an edit page (db)', () => {
  it('is worked out from the sign-up’s own slot and signup, whole rows', async () => {
    const { signupId, slotId, commitment, editToken } = await samsSignUp();
    site.editPage = async (_db, opening) => ({
      cancelLabel: `${opening.commitment.participantName}, ${opening.signup.title}, ${opening.slot.capacity}`,
      lockQuantity: opening.slot.id === slotId && opening.signup.id === signupId,
      below: opening.editToken,
    });
    expect(await editPageExtrasFor(commitment, editToken, 'en')).toEqual({
      cancelLabel: 'Sam Example, Snack duty, 3',
      lockQuantity: true,
      below: editToken,
    });
  });

  it('is nothing, and the site isn’t asked, once the signup is deleted', async () => {
    const { signupId, commitment, editToken } = await samsSignUp();
    const asked = vi.fn<EditPage>(async () => ({ below: 'See you there.' }));
    site.editPage = asked;
    const deleted = await deleteSignup(db, actor, signupId);
    expect(deleted.ok).toBe(true);
    expect(await editPageExtrasFor(commitment, editToken, 'en')).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});
