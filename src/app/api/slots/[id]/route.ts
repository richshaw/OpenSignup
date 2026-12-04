import { readJson } from '@/lib/api-response';
import { organizerRoute } from '@/lib/organizer-route';
import { deleteSlot, updateSlot } from '@/services/slots';

export const PATCH = organizerRoute<{ id: string }>(async ({ req, db, actor, params }) =>
  updateSlot(db, actor, params.id, await readJson(req)),
);

// A slot people have signed up for is refused (`slot_has_signups`, with the
// spots they hold) unless the request says `?force=true`, as the AI
// connector's `delete_slot` is: the Build tab asks the organizer on that
// refusal, from the count as it is now, then sends again with it.
export const DELETE = organizerRoute<{ id: string }>(({ req, db, actor, params }) =>
  deleteSlot(db, actor, params.id, {
    force: req.nextUrl.searchParams.get('force') === 'true',
  }),
);
