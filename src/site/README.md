# A site's own answers

A site that runs its own copy of OpenSignup sometimes needs a rule OpenSignup doesn't have: only people on a club's member list may sign up, say. Or it needs a choice of its own on each signup, such as whether that rule applies to it. This folder is where it gives them, without editing OpenSignup's services or pages.

Each file here asks one question and exports one value, `null` in OpenSignup. A site replaces the value with its answer and keeps its code in files of its own (beside these, or in a folder of its own), so merging a new version of OpenSignup changes nothing it wrote. The types of the answers are in `src/services/site-rules.ts`, which OpenSignup can change without touching these files.

| File                 | Asked                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `new-sign-up.ts`     | Before a new sign-up, or a move to another slot, is made: once every check of OpenSignup's passed.           |
| `another-sign-up.ts` | When a sign-up asks for another spot on a slot its person already has one on: whether they may have it.      |
| `settings-cards.tsx` | When a signup's Settings tab is shown: cards of the site's own, after Reminders and before Run it again.     |
| `copied-signup.ts`   | When a signup is copied: once the copy, its fields and its slots are written, and before they are committed. |

## The rules

1. `null` means exactly today's behaviour, with no extra statement sent to the database.
2. A file here is asked after OpenSignup's permission and token checks, never in place of them.
3. While it holds OpenSignup's transaction, it may read what it needs through it, and `copied-signup.ts` writes the site's own rows through it. It never calls another service there, because a slot's row can be locked and nothing outside the transaction sees what it has written yet.
4. An error it throws undoes the change and is a 500, like any other.
5. OpenSignup changes a file here only on purpose, with a "Before upgrading" note in `CHANGELOG.md`.

## `new-sign-up.ts`

The rule is given the transaction and the sign-up about to be made (`NewSignUp`): the signup and slot rows, the spots asked for, the person (`id` is null for someone new, who has no row yet), and `from`, the commitment being moved here, or null for a new sign-up. It answers `{ kind: 'confirm' }` to let it through, `{ kind: 'hold' }` to keep the spot while something else is checked ([below](#holding-a-sign-up)), or refuses:

```ts
import type { NewSignUpRule } from '@/services/site-rules';

/** Only addresses at the club's own domain may sign up. */
export const newSignUp: NewSignUpRule | null = async (_tx, { participant }) =>
  participant.email?.toLowerCase().endsWith('@chess.example.org')
    ? { kind: 'confirm' }
    : {
        kind: 'refuse',
        reason: 'site.members_only',
        message: 'only members of the chess club can sign up',
        values: { club: 'the chess club' },
      };
```

A rule that needs to look something up reads it through `tx`. Only the slot being signed up for is locked, so a rule that counts across slots (one sign-up per person, say) has to lock what it counts, or two sign-ups sent at once on different slots both pass it. The person's row in `participants` will do: select it `for no key update` by `participant.id`, then count in a statement after that one. Someone new has no row to lock. If another sign-up by the same email makes one first, the rule is asked again, with its `id`, so it can be asked twice about one sign-up.

A refusal reaches the person as a `409` `conflict` whose `details.reason` is the `reason` and whose `details.values` are the `values`, and is recorded as a `commitment.attempt_failed` row with that reason, as OpenSignup's own refusals are. A retry of a sign-up already made, found by its idempotency key, isn't asked about, and neither is someone raising the quantity of a sign-up they already have.

- **`reason`** is `site.` and a name of letters, digits and underscores. Anything else is a mistake, and throws.
- **`message`** is English, for API callers. No screen shows it.
- **`values`** are strings or numbers the words can print.

## Holding a sign-up

A sign-up that isn't final until something else has happened (an organizer approves it, a member number is checked, another service answers) can be **held**. The rule answers `{ kind: 'hold' }`, and the sign-up goes in with the status `tentative`:

```ts
/** Everyone waits for approval. Someone already approved may move by themselves. */
export const newSignUp: NewSignUpRule | null = async (_tx, { from }) =>
  from === null ? { kind: 'hold' } : { kind: 'confirm' };
```

**OpenSignup never ends a hold by itself.** The spot stays taken until your code ends it, or someone cancels or removes the sign-up. A site that holds must also release, so decide how long a hold may last, and run a job (`src/jobs/extensions/`) that lets go of the ones that ran out. Your code ends one with a function from `@/services/held-commitments`:

|                                   | `confirmHeldCommitment` | `releaseHeldCommitment`         |
| --------------------------------- | ----------------------- | ------------------------------- |
| The sign-up is held               | It is final             | It is cancelled, its spot opens |
| That was already done             | `ok`, `repeated: true`  | `ok`, `repeated: true`          |
| It ended the other way            | `conflict`              | `conflict`: never released      |
| Its signup was deleted            | `not_found`             | It is still released            |
| It is gone (its slot was deleted) | `not_found`             | `not_found`                     |

A `conflict` has the status it has now in `details.status`. Neither function checks who is asking, because they act for your site, not for a person: check that first, and never pass one an id straight from a request. Call them from a job or a route of your own, never from the rule.

Both take a database handle or an open transaction, so a row of yours can stand or fall with the sign-up:

```ts
await db.transaction(async (tx) => {
  await tx
    .update(siteApprovals)
    .set({ approvedAt: new Date() })
    .where(eq(siteApprovals.commitmentId, commitmentId));
  const confirmed = await confirmHeldCommitment(tx, commitmentId);
  // Comes back as a result, so throw to undo the row above too.
  if (!confirmed.ok) throw new ServiceException(confirmed.error);
});
await notifyCommitmentCreated(db, commitmentId, editTokenFor(commitmentId));
```

Neither sends an email. `notifyCommitmentCreated` (`@/email/notify`), as here, with the token from `editTokenFor` (`@/lib/token`), sends OpenSignup's own confirmation, and nothing when that sign-up is held or cancelled, or has had one. That last check isn't a lock, so when two calls of yours can run at once (a service that sends the same news twice), send only when `repeated` is false. Or send an email of your own.

While a sign-up is held:

- Its spot counts as taken, and `POST /api/slots/[id]/commitments` answers with `held: true`. The rule isn't told the new commitment's id, so find held ones by their status, `tentative`, or by the `commitment.created` rows with `held: true`.
- No confirmation, reminder or time-changed email goes out. Reminders start once it is confirmed. If its slot moved in the meantime and no confirmation has gone out since, so does the time-changed email.
- The person can change its name and notes, and cancel it, and an organizer can remove it. A new quantity or a move is refused, as a `conflict` with `details.reason` `held`. Signing up again for the same slot is a `conflict` with that reason too, even where [`another-sign-up.ts`](#another-sign-upts) would allow it.
- A move can't start held, because it gives up the old spot at once and the new one might never become final. When the rule answers `hold` about one (`from` isn't null), it is refused with `details.reason` `would_be_held`, and the old sign-up stays.

OpenSignup's screens have no words of their own for a held sign-up yet (#1454). The sign-up sheet still says "You're in." and, to someone who gave an email, that their link was emailed, though no email went out. Responses shows the status "tentative". So don't hold real people's sign-ups until #1454 is in.

## `another-sign-up.ts`

One person (one email) has one sign-up on a slot. A second is refused, and someone who wants more spots raises the quantity on the first. Where that can't work, because each sign-up is approved on its own, say, this rule lets them sign up again. It is given the transaction and what it needs to decide (`AnotherSignUp`): the signup and slot rows, and `existing`, the person's sign-ups on that slot, oldest first. It answers true or false:

```ts
import type { AnotherSignUpRule } from '@/services/site-rules';

/** One more, never a third. */
export const anotherSignUp: AnotherSignUpRule | null = async (_tx, { existing }) =>
  existing.length < 2;
```

- **The request has to ask too.** `POST /api/slots/[id]/commitments` takes an optional `another: true`. Without it a second sign-up is refused as ever and the rule isn't asked, so sending the form twice by accident never makes two.
- **False reads as no rule at all:** the same `409` `conflict` as any second sign-up, with no reason of its own.
- **While one of theirs on the slot is held** ([above](#holding-a-sign-up)), another is refused with `details.reason` `held`, and the rule isn't asked.
- **Yes isn't the last word.** The slot's capacity and the per-person limit count every sign-up they have, and `new-sign-up.ts` is asked after them, as for a first one.
- **It isn't asked** about someone with no sign-up on the slot, about a move (moving onto a slot they already have is still refused), or about someone who gives no email, who is always someone new.

No screen here offers another sign-up, so link to it yourself, from a page or an email of yours. A signup's page opens the form for one at `?slot=<slot id>&another=1`:

```ts
import { ANOTHER_SIGN_UP_PARAM, signUpForSlotPath } from '@/lib/participant-paths';

const path = `${signUpForSlotPath(slug, slotId)}&${ANOTHER_SIGN_UP_PARAM}=1`;
```

In the browser they signed up in, that slot's row then has the form in place of **Edit**, with the name and email of their newest sign-up there, as long as the slot still takes sign-ups. In any other browser it opens as it would for anyone, and they type the same email. Anyone can write that address by hand, so the rule is what decides.

Each sign-up has its own link to change or cancel it, and its own emails. In the browser that made them, the row's **Edit** opens the newest, and that page links the others.

## Words for a refusal

Screens word a refusal from the site's catalog, `src/messages/extensions/<language>.json` (see [its README](../messages/extensions/README.md)), by the name after `site.`:

```json
{
  "participant": {
    "extensions": {
      "errors": {
        "members_only": "Only members of {club} can sign up here."
      }
    }
  }
}
```

The sign-up sheet and the page where people change their sign-up read `participant.extensions.errors.<name>`; organizer screens read `organizer.extensions.errors.<name>`. With no message for a reason, a screen shows its general line ("Something went wrong, so you're not signed up yet."). A page gives its forms these messages only when the site has some.

Some organizer actions come back to their page with the refusal in the address (`?error=conflict&reason=site.<name>`). Its `values` don't travel there, so words an organizer reads after such an action can't use any.

## `settings-cards.tsx`

A server component, for what an organizer chooses for each signup. It gets the signup with its fields and slots (`signup`), the organizer's `session`, and the language their screens are in (`locale`), which its words are in: `getServerTranslator(locale, 'organizer.extensions.<yours>')`. It can show more than one card, in a fragment. The tab's own cards are `rounded-xl border border-surface-sunk bg-white p-6`.

- **The card's form posts to a server action or a route of the site's own, which checks for itself.** Anyone can call either without opening the tab, so it calls `requireOrganizerSession` first, then `requireWorkspaceWrite` with the signup's own workspace before it writes. `withSignupWriteLock` (`src/services/locks.ts`) does the second, and skips a deleted signup.
- **A viewer sees the card too**, as they see the rest of the tab, and is refused when they press its button.
- **The card saves apart from the tab's own form.** Saving one can put an unsaved change in the other back to what is stored, and the organizer isn't told. The tab's own Save can do this to a card, and a site can't prevent it. A card's save can do it to the tab's form if it ends in a redirect, even one back to the tab, so don't redirect, saved or refused: once it has saved, call `revalidatePath` for the tab.
- **Say "Saved", or why it was refused, in the card**, from what the action returns (`useActionState`), not in the address: a refusal there would still show after the next save works. `refusalText(t, error)` (`src/lib/organizer-errors.ts`) words a refusal, with `t` from `getServerTranslator(locale, 'organizer.errors')`, and `FormError` shows it. For a `site.` reason, pass it [your own words](#words-for-a-refusal) too: `refusalText(t, error, {}, siteWords(locale, 'organizer'))`, with `siteWords` from `@/i18n/site-words`. An action gets `locale` from `localeOfOrganizer(session)` (`src/i18n/locale.ts`).
- **Keep the choice in a table of the site's own** ([how](../../docs/extending.md#a-table-of-your-own)). A signup's `settings` drops any key OpenSignup doesn't know.

## `copied-signup.ts`

Run it again makes a copy of a signup, and copies only what OpenSignup knows about. A site that keeps anything about a signup in a table of its own copies it here, or the copy opens without it and nobody is told. The function is given the copy's transaction, and the ids of the original (`originalId`), the copy (`copyId`) and the workspace both are in (`workspaceId`). It writes the site's rows for the copy through that transaction. If it throws, no copy is made.

- It is called for every copy: from the Settings tab, the REST API and an AI assistant's `copy_signup`. A new signup made any other way isn't a copy, so it isn't called.
- The copy's fields keep the original's `ref`s, so a setting that names a field by its `ref` still fits. Its fields and slots have new ids, so a row that names one by id has to be matched to the copy's.
- The copy's dates may have moved. Read them, and the new ids, from OpenSignup's `slots` and `slot_fields` tables through `tx`, by `copyId`.

[A setting of your own](../../docs/extending.md#a-setting-of-your-own-on-a-signup) in `docs/extending.md` uses both files together.

## Budgets

`budgets.json` caps the statements the sign-up request and a signup's page send to Postgres, and `pnpm test:db` fails when one sends more. A rule that reads a table of its own sends more, so give your numbers in `budgets.instance.json` beside it, under `queries` with the same names. Its numbers are used over OpenSignup's, as its `firstLoadJsKb` numbers are for page sizes.

## Tests

OpenSignup's database tests (`pnpm test:db`) run with every file here `null`, whatever you have filled in: `vitest.db.setup.ts` mocks each one. A test that wants an answer fills the file in itself:

```ts
const site = vi.hoisted(() => ({ rule: null as NewSignUpRule | null }));
vi.mock('@/site/new-sign-up', () => ({
  get newSignUp() {
    return site.rule;
  },
}));
```

`src/services/site-sign-up-rule.db.test.ts`, `src/services/another-sign-up.db.test.ts` and `src/services/site-copied-signup.db.test.ts` test OpenSignup's side this way, and the Settings tab's `page.test.tsx` does for its cards. A database test of your own rule calls `vi.unmock('@/site/new-sign-up')` first, or it gets the `null` too.

Two things do meet your real rule:

- `src/app/query-budget.db.test.ts`, because the numbers it checks are yours.
- The end-to-end tests (`pnpm test:e2e`), which run the app as built, and their seed (`tests/e2e/helpers/seed.ts`).

Both sign up made-up people at `example.test`, and the end-to-end tests at `example.com` too. A rule that turns those away fails them until it lets them through, under a setting of your own that is on only where the tests run.
