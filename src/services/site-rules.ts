import type { Queryable } from '@/db/client';
import type { Signup } from '@/db/schema/signups';
import type { Slot } from '@/db/schema/slots';

/**
 * The types of a site's own answers, the files in `src/site/` (see the README
 * there). They live here, apart from those files, so OpenSignup can change
 * what they say without touching a file a site has filled in.
 */

/**
 * A site's answer to a question: go ahead, or refuse. A refusal reaches the
 * person as a `conflict` whose `details.reason` is `reason` and whose
 * `details.values` are `values`; screens word it from the site's own catalog
 * (`<audience>.extensions.errors.<name>`, where `<name>` follows `site.`),
 * never from `message`, which is English for API callers.
 */
export type SiteAnswer =
  | { kind: 'confirm' }
  | {
      kind: 'refuse';
      /** `site.` and a name of letters, digits and underscores, such as `site.members_only`. */
      reason: `site.${string}`;
      /** English, for API callers. No screen shows it. */
      message: string;
      /** What the site's words for the refusal may print, such as a count. */
      values?: Readonly<Record<string, string | number>>;
    };

/**
 * A site's answer about a new sign-up: any `SiteAnswer`, or `hold`, which
 * makes the sign-up but not final. Its spots are taken, no confirmation,
 * reminder or time-changed email goes out, and it stays that way until the
 * site calls `confirmHeldCommitment` or `releaseHeldCommitment`
 * (src/services/held-commitments.ts). OpenSignup never ends a hold by itself.
 * A move can't start held: answered `hold`, it is refused, and the old sign-up
 * stays.
 */
type NewSignUpAnswer = SiteAnswer | { kind: 'hold' };

/** What a site's rule is told about a sign-up OpenSignup is about to make. */
export interface NewSignUp {
  /** The signup, as read in the sign-up's transaction. */
  signup: Signup;
  /** The slot, locked for the rest of the transaction. */
  slot: Slot;
  /** The spots asked for. */
  quantity: number;
  /**
   * Who is signing up. `id` is null for someone new, who has no row yet.
   * `name` is the one they typed, or on a move that sends none, the one their
   * sign-up is under. `email` is null when they gave none, or, on a move, when
   * their participant has none.
   */
  participant: { id: string | null; name: string | null; email: string | null };
  /** The id of the commitment being moved to this slot, or null for a new sign-up. */
  from: string | null;
}

/**
 * Asked by `commitParticipantToSlot`, for a new sign-up and for a move to
 * another slot, after every check of OpenSignup's has passed and before
 * anything is written. `tx` is the sign-up's transaction, which holds the
 * slot's row lock: read what the rule needs through it, and call no service.
 * Asked a second time, now with an `id`, when someone new turns out to have a
 * row by the time theirs goes in, made by another sign-up with the same email.
 * An error it throws undoes the sign-up and answers 500.
 */
export type NewSignUpRule = (tx: Queryable, signUp: NewSignUp) => Promise<NewSignUpAnswer>;
