import { eq } from 'drizzle-orm';
import type { Queryable } from '@/db/client';
import { signups } from '@/db/schema/signups';

/**
 * A signup's id and workspace, as the read helpers that list its slots,
 * fields and commitments take them, for a test that holds only the id.
 * It reads the workspace from the row, so the helper sees the signup's own.
 */
export async function signupRef(
  db: Queryable,
  signupId: string,
): Promise<{ id: string; workspaceId: string | null }> {
  const [row] = await db
    .select({ id: signups.id, workspaceId: signups.workspaceId })
    .from(signups)
    .where(eq(signups.id, signupId))
    .limit(1);
  if (!row) throw new Error(`signupRef: no signup ${signupId}`);
  return row;
}
