import { readOptionalJson, respond } from '@/lib/api-response';
import { newSignupLinks } from '@/lib/links';
import { organizerRoute } from '@/lib/organizer-route';
import { copySignup } from '@/services/copy-signup';

/**
 * A new draft of this signup, to run it again: `{ title?, firstDate? }`, as
 * the Settings tab's Make a copy sends them (`copySignup`). It answers as
 * `POST /api/signups` does, with the new signup and its links. The service
 * guards the workspace, checks the input and then charges the per-organizer
 * create quota, so a refused copy costs nothing and a copy costs what a new
 * signup does. Since both keys are optional, no body at all makes a plain
 * copy, but a body that isn't JSON is refused (`readOptionalJson`) rather
 * than read as a plain copy.
 */
export const POST = organizerRoute<{ id: string }>(async ({ req, db, actor, params }) =>
  respond(await copySignup(db, actor, params.id, await readOptionalJson(req)), newSignupLinks),
);
