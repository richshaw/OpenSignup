import type { ReactNode } from 'react';
import type { OrganizerSession } from '@/auth/organizer-session';
import { toActor } from '@/auth/session';
import { getDb } from '@/db/client';
import { localeOfOrganizer } from '@/i18n/locale';
import { log } from '@/lib/log';
import { canWriteWorkspace } from '@/lib/policy';
import type { SignupWithSlots } from '@/services/signups';
import { signupNotice } from '@/site/signup-notice';

/**
 * A site's own notice over a signup (`src/site/signup-notice.tsx`), or null for
 * none, as OpenSignup has without reading anything. Call it only for a signup
 * already checked to be this organizer's.
 *
 * It never throws: the notice is an extra over every one of the signup's tabs,
 * so an error of the site's is logged and costs only the notice. That can't be
 * done for one in a component it returns, which React runs later.
 */
export async function siteNoticeFor(
  signup: SignupWithSlots,
  session: OrganizerSession,
  place: 'tabs' | 'preview',
): Promise<ReactNode> {
  if (!signupNotice) return null;
  try {
    const data = await signupNotice.load(getDb(), {
      signup,
      session,
      canWrite: canWriteWorkspace(toActor(session), signup.workspaceId),
      locale: localeOfOrganizer(session),
    });
    return data === null ? null : signupNotice.show(data, place);
  } catch (err) {
    log.error({ err, signupId: signup.id }, "signup: the site's own notice failed");
    return null;
  }
}
