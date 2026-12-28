import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { commitments, type Commitment } from '@/db/schema/commitments';
import { PUBLIC_COMMITMENT_FIELDS, toPublicCommitment } from './public-commitment';

const row = (): Commitment => ({
  id: 'com_sample',
  slotId: 'slot_sample',
  signupId: 'sig_sample',
  workspaceId: 'ws_sample',
  participantId: 'par_sample',
  position: 4,
  status: 'cancelled',
  quantity: 2,
  notes: 'Bringing a folding table',
  name: 'Sam Sample',
  customFieldValues: { shirt: 'M' },
  editTokenHash: 'hash-of-the-edit-token',
  idempotencyKeyHash: 'hash-of-the-idempotency-key',
  createdAt: new Date('2026-03-01T10:00:00Z'),
  updatedAt: new Date('2026-03-02T11:00:00Z'),
  cancelledAt: new Date('2026-03-03T12:00:00Z'),
});

describe('toPublicCommitment', () => {
  it('gives the public fields, in their order, with the values of the row', () => {
    const from = row();
    const sent = toPublicCommitment(from);

    expect(Object.keys(sent)).toEqual([...PUBLIC_COMMITMENT_FIELDS]);
    for (const field of PUBLIC_COMMITMENT_FIELDS) expect(sent[field], field).toBe(from[field]);
  });

  it('gives neither hash, under any name', () => {
    const sent = toPublicCommitment(row());

    expect(sent).not.toHaveProperty('editTokenHash');
    expect(sent).not.toHaveProperty('idempotencyKeyHash');
    expect(JSON.stringify(sent)).not.toContain('hash-of-the');
  });

  // The first two were sent once, though they only ever held these values. The
  // last stands for a column added to the table that nobody has listed.
  it.each([
    ['paymentId', null],
    ['notesVisibility', 'public'],
    ['addedLater', 'for the server'],
  ])('leaves out %s, even when the row has it', (column, value) => {
    expect(toPublicCommitment({ ...row(), [column]: value })).not.toHaveProperty(column);
  });

  it('leaves the row as it was', () => {
    const from = row();
    toPublicCommitment(from);
    expect(from).toStrictEqual(row());
  });
});

describe('PUBLIC_COMMITMENT_FIELDS', () => {
  // Fails when a column is added to `commitments`: decide whether participants
  // see it, then add it to PUBLIC_COMMITMENT_FIELDS or to this list.
  // `name` goes out as `participantName`, from `getOwnCommitment`, which falls
  // back to the participant's on a sign-up made before commitments kept one.
  const SERVER_ONLY_FIELDS = ['editTokenHash', 'idempotencyKeyHash', 'name'];

  it('covers every commitments column but the server-only ones', () => {
    const columns = Object.keys(getTableColumns(commitments));

    expect([...PUBLIC_COMMITMENT_FIELDS, ...SERVER_ONLY_FIELDS].sort()).toStrictEqual(
      [...columns].sort(),
    );
  });
});
