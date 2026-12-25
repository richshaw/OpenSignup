import { organizerRoute } from '@/lib/organizer-route';
import { getBuildTab } from '@/services/build-tab';

/**
 * The Build tab as it is now, for a tab drawn from the client router's memory
 * (`useBuildState`). Unlike `router.refresh()`, a read that fails leaves the
 * tab alone, and it isn't counted as another view of the signup.
 */
export const GET = organizerRoute<{ id: string }>(({ db, actor, params }) =>
  getBuildTab(db, actor, params.id),
);
