import type { Db } from '@/db/client';
import type { Signup as SignupRow } from '@/db/schema/signups';
import { copiedSignupLocale } from '@/i18n/locale';
import { serviceError, type ServiceError } from '@/lib/errors';
import { requireOrganizerId, requireWorkspaceWrite, type Actor } from '@/lib/policy';
import { consumeRateLimit, RateLimits } from '@/lib/rate-limit';
import { err, type Result } from '@/lib/result';
import { todayUtc } from '@/lib/shift-dates';
import { findStarter, toDraft } from '@/lib/signup-starters';
import { createSignup } from './signups';

/**
 * Make a new draft in `workspaceId` from the site's starter `key` names, for
 * New signup's Make my copy (`?starter=`): its title, description, fields,
 * slots and grouping, with nobody signed up and its dates moved forward by
 * whole weeks to at least a week after `today` (`toDraft`). It's made the way
 * every new signup is (`createSignup`), so its fields, slots, their times and
 * the activity row are written in one transaction.
 *
 * It takes write access to the workspace, then charges the per-organizer
 * create quota the New signup form, `POST /api/signups` and the AI
 * connector's `create_signup` charge, so a starter is no way round it. A key
 * no starter has, or one in a language that hasn't shipped (`findStarter`),
 * is `not_found`, and charges nothing.
 *
 * Its language is the starter's, as a copy's is the original's
 * (`copiedSignupLocale`): its words are in it, whoever makes it.
 * `signup.created` records `templateId: 'starter'` and the starter's key as
 * `starter`.
 */
export async function createFromStarter(
  db: Db,
  actor: Actor,
  workspaceId: string,
  key: string,
  today: string = todayUtc(),
): Promise<Result<SignupRow, ServiceError>> {
  requireWorkspaceWrite(actor, workspaceId);
  const starter = findStarter(key);
  if (!starter) {
    return err(
      serviceError('not_found', 'no starter has that key', { field: 'starter', received: key }),
    );
  }

  await consumeRateLimit(db, RateLimits.signupCreatePerOrganizer, requireOrganizerId(actor));

  const { input, template } = toDraft(starter, today);
  const locale = copiedSignupLocale(starter.locale);
  return createSignup(
    db,
    actor,
    workspaceId,
    { ...input, settings: { ...input.settings, ...(locale === null ? {} : { locale }) } },
    { template, starter: starter.key },
  );
}
