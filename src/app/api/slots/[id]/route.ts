import { readJson } from '@/lib/api-response';
import { organizerRoute } from '@/lib/organizer-route';
import { deleteSlot, updateSlot } from '@/services/slots';

export const PATCH = organizerRoute<{ id: string }>(async ({ req, db, actor, params }) =>
  updateSlot(db, actor, params.id, await readJson(req)),
);

// A slot people have signed up for is refused (`slot_has_signups`, with the
// spots they hold) unless the request says `?force=true`, as the AI
// connector's `delete_slot` is. The Build tab always sends it: the open
// slot's note says what deleting does, and a closed row's trash icon is
// disabled while anyone holds a spot.
export const DELETE = organizerRoute<{ id: string }>(({ req, db, actor, params }) =>
  deleteSlot(db, actor, params.id, {
    force: req.nextUrl.searchParams.get('force') === 'true',
  }),
);
