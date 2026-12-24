import { is } from 'drizzle-orm';
import { PgTransaction } from 'drizzle-orm/pg-core';
import type { Queryable, Tx } from '@/db/client';
import type { ServiceError } from '@/lib/errors';
import { err, type Result } from '@/lib/result';
import { signUpChanges } from '@/site/sign-up-changes';
import { siteRefusalError, type SignUpChange } from './site-rules';

/**
 * Asks the site about the change a transaction is about to write. What it
 * throws undoes that transaction, so never catch it.
 */
export type AskSite = (tx: Tx, change: SignUpChange) => Promise<void>;

/** Whether `db` is a transaction already open, rather than the database handle. */
const isTransaction = (db: Queryable): db is Tx => is(db, PgTransaction);

/** Undoes a first run that got as far as asking the site about `change`. */
class ReachedTheSite extends Error {
  constructor(readonly change: SignUpChange) {
    super('undone, to ask the site before the change');
  }
}

/** Undoes a change the site refused. */
class RefusedBySite extends Error {
  constructor(readonly refusal: ServiceError) {
    super(refusal.message);
  }
}

/**
 * Runs `work`, a change to a sign-up someone already has, in a transaction,
 * and gives the site its say first (`src/site/sign-up-changes.ts`). `work`
 * calls `askSite` once its locks are held and its own checks have passed, just
 * before it writes, and not at all when it has nothing to change or refuses.
 * On a site with nothing to say `askSite` is null, `work` runs once, and no
 * statement is added.
 *
 * The site's `within` is asked right there. Its refusal undoes the
 * transaction, along with anything the site wrote in it, and is the result.
 *
 * Its `before` may call another service, so it is asked with no transaction
 * open and no row locked, and only about a change that would go through as
 * things stand. So on a site that has one, `work` runs twice: once up to where
 * it asks, which is undone, and again for real when `before` lets it, by how
 * things stand by then, which may not be what `before` was told. A first run
 * that never asks changed nothing the site has a say in, or was refused by a
 * rule of ours, so it stands and the site hears nothing.
 *
 * Given a transaction that is already open, it skips `before`: rows can be
 * locked by then, and nobody should wait for them while another service
 * answers. The caller sees to that part itself.
 */
export async function withChangeRule<T>(
  db: Queryable,
  work: (tx: Tx, askSite: AskSite | null) => Promise<Result<T, ServiceError>>,
): Promise<Result<T, ServiceError>> {
  if (signUpChanges === null) return db.transaction((tx) => work(tx, null));
  const { before, within } = signUpChanges;

  if (before && !isTransaction(db)) {
    let change: SignUpChange;
    try {
      return await db.transaction((tx) =>
        work(tx, async (_tx, asked) => {
          throw new ReachedTheSite(asked);
        }),
      );
    } catch (e) {
      if (!(e instanceof ReachedTheSite)) throw e;
      change = e.change;
    }
    const answer = await before(db, change);
    if (answer.kind === 'refuse') return err(siteRefusalError(answer));
  }

  try {
    return await db.transaction((tx) =>
      work(tx, async (innerTx, change) => {
        const answer = await within?.(innerTx, change);
        if (answer?.kind === 'refuse') throw new RefusedBySite(siteRefusalError(answer));
      }),
    );
  } catch (e) {
    if (e instanceof RefusedBySite) return err(e.refusal);
    throw e;
  }
}
