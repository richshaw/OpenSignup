import type { Db } from '@/db/client';
import type { ServiceError } from '@/lib/errors';
import type { Actor } from '@/lib/policy';
import { ok, type Result } from '@/lib/result';
import { SignupSettingsSchema } from '@/schemas/signups';
import { spotsBySlot, type SpotsBySlot } from '@/services/commitments';
import { getSignupForOrganizer, type SignupWithSlots } from '@/services/signups';

/**
 * What the Build tab shows of a signup. Its page makes it when it loads, and
 * `GET /api/signups/[id]/build` when a tab drawn from the client router's
 * memory reads again (`useBuildState`), so the two can't differ.
 */
export function toBuildTab(signup: SignupWithSlots, { taken, held }: SpotsBySlot) {
  return {
    title: signup.title,
    description: signup.description,
    fields: signup.fields,
    slots: signup.slots.map((s) => ({
      id: s.id,
      capacity: s.capacity,
      sortOrder: s.sortOrder,
      values: s.values,
    })),
    settings: SignupSettingsSchema.parse(signup.settings),
    taken,
    held,
  };
}

export type BuildTabReading = ReturnType<typeof toBuildTab>;

/** What the Build tab shows of a signup, as it is now. */
export async function getBuildTab(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<BuildTabReading, ServiceError>> {
  const signup = await getSignupForOrganizer(db, actor, signupId);
  if (!signup.ok) return signup;
  return ok(toBuildTab(signup.value, await spotsBySlot(db, signup.value)));
}
