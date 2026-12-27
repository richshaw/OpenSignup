import { cookies } from 'next/headers';
import { getDb } from '@/db/client';
import { commitmentEditUrl } from '@/lib/links';
import { COMMIT_COOKIE_NAME, parseReturningCommits } from '@/lib/returning-participant';
import { getOwnCommitmentsForSignup } from '@/services/commitments';

/**
 * The active sign-ups on a signup that this browser remembers, from the
 * returning-participant cookie, oldest first, each with its edit token and the
 * link that carries it. For the signup's page and the edit page. One statement,
 * and none without the cookie.
 */
export async function rememberedSignUps(signup: { id: string; slug: string }) {
  const raw = (await cookies()).get(COMMIT_COOKIE_NAME)?.value ?? null;
  // Drop entries the cookie says belong to a different signup; legacy entries
  // (no signupId) fall through and are filtered by the signupId-scoped query.
  const candidates = parseReturningCommits(raw).filter(
    (e) => !e.signupId || e.signupId === signup.id,
  );
  const found = await getOwnCommitmentsForSignup(getDb(), signup.id, candidates);
  const tokenById = new Map(candidates.map((c) => [c.commitmentId, c.token]));
  return found.map((c) => {
    const editToken = tokenById.get(c.id) ?? '';
    return { ...c, editToken, editUrl: commitmentEditUrl(signup.slug, c.id, editToken) };
  });
}
