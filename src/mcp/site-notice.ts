import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { slotFields } from '@/db/schema/slot-fields';
import { slots } from '@/db/schema/slots';
import { log } from '@/lib/log';
import { assistantNotice } from '@/site/assistant-notice';
import type { ToolContext } from './context';

type Values = Record<string, unknown>;

/**
 * Has a tool's result say what a site's own `assistantNotice`
 * (`src/site/assistant-notice.ts`) has to say of the signup it was about, under
 * `notice`. Without one, as in OpenSignup, the result is the tool's own and
 * nothing is read.
 *
 * Takes the call before the tool runs, since a field or a slot it deletes no
 * longer says whose it was, and what it returns is given the result of a call
 * that worked: by then the service has checked that the signup is the
 * organizer's. Never fails, because what the tool did is done: an error is
 * logged and the result goes without the notice.
 */
export async function siteNoticeOn(
  ctx: ToolContext,
  tool: string,
  input: unknown,
): Promise<(value: Values) => Promise<Values>> {
  const ask = assistantNotice;
  if (!ask) return async (value) => value;
  const named = await orLogged(tool, () => signupNamedIn(ctx.db, (input ?? {}) as Values));
  return async (value) => {
    // Just deleted: there's nothing left to say anything of.
    if ('deletedAt' in value) return value;
    // The signup a result is headed by: for copy_signup, the copy.
    const { id = named } = (value.signup ?? {}) as { id?: string | null };
    if (!id) return value;
    const { actor: organizer, db } = ctx;
    const notice = await orLogged(tool, () => ask(db, { signupId: id, tool, organizer }));
    return notice ? { ...value, notice } : value;
  };
}

/** The signup a tool's input names, by its own id or by one of its slots or fields. */
async function signupNamedIn(db: Db, input: Values): Promise<string | null> {
  const { signupId, slotId, fieldId } = input;
  if (typeof signupId === 'string') return signupId;
  const [row] =
    typeof slotId === 'string'
      ? await db.select({ id: slots.signupId }).from(slots).where(eq(slots.id, slotId))
      : typeof fieldId === 'string'
        ? await db
            .select({ id: slotFields.signupId })
            .from(slotFields)
            .where(eq(slotFields.id, fieldId))
        : [];
  return row?.id ?? null;
}

async function orLogged<T>(tool: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    log.error({ err, tool }, "mcp: the site's own notice failed");
    return null;
  }
}
