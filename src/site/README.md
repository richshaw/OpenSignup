# A site's own answers

A site that runs its own copy of OpenSignup sometimes needs a rule OpenSignup doesn't have: only people on a club's member list may sign up, say, or nobody may cancel once a course has begun, or a signup can't open until something is set up. Or it needs a choice of its own on each signup, such as whether that rule applies to it, or to show the organizer something it knows about each person who signed up. This folder is where it gives them, without editing OpenSignup's services or pages.

Each file here asks one question and exports one value, `null` in OpenSignup. A site replaces the value with its answer and keeps its code in files of its own (beside these, or in a folder of its own), so merging a new version of OpenSignup changes nothing it wrote. The types of the answers are in `src/services/site-rules.ts`, which OpenSignup can change without touching these files.

| File                  | Asked                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `new-sign-up.ts`      | Before a new sign-up, or a move to another slot, is made: once every check of OpenSignup's passed.           |
| `another-sign-up.ts`  | When a sign-up asks for another spot on a slot its person already has one on: whether they may have it.      |
| `sign-up-changes.ts`  | Before a sign-up is cancelled, removed, changed or moved, or its slot or its signup is deleted.              |
| `edit-page.tsx`       | When someone opens the page to change or cancel their sign-up: what the site adds there.                     |
| `publish-rule.ts`     | Before a signup is published or reopened: once every check of the service's passed.                          |
| `publish-answers.ts`  | When the organizer answers a question of the site's in Publish's panel, before the signup is published.      |
| `signup-notice.tsx`   | When an organizer opens a signup or its preview: a notice of the site's own over it.                         |
| `build-tab.tsx`       | When a signup's Build tab is shown: what the site's own lines there need from the server.                    |
| `build-lines.tsx`     | While the tab is open: those lines, under a slot's cells and in a field's form.                              |
| `settings-cards.tsx`  | When a signup's Settings tab is shown: cards of the site's own, after Reminders and before Run it again.     |
| `account-sections.ts` | When the account Settings page is shown: links to pages of the site's own, after Connected apps.             |
| `responses.tsx`       | When a signup's Responses tab is shown, or its CSV downloaded: what the site adds to the table and the file. |
| `copied-signup.ts`    | When a signup is copied: once the copy, its fields and its slots are written, and before they are committed. |
| `held-next.ts`        | Once a sign-up is held, and each time one is shown to its person: which page of yours it goes on to.         |
| `signup-page.tsx`     | When a signup's page, preview or embed is shown: the site's lines, the sheet's data, slots needing an email. |
| `sheet-extras.tsx`    | While the sign-up sheet is open: the site's own lines above its buttons, and the button's words.             |
| `assistant-notice.ts` | After a connected AI assistant reads or changes a signup: what the site tells the assistant about it.        |

## The rules

1. `null` means exactly today's behaviour, with no extra statement sent to the database.
2. A file here is asked after OpenSignup's permission and token checks, never in place of them.
3. While it holds OpenSignup's transaction, it may read what it needs through it, and `copied-signup.ts` and `sign-up-changes.ts` write the site's own rows through it. It never calls another service there, nor another site over the network, because rows can be locked (the slot's, or on a publish the signup's and all its slots') and people signing up wait for them, and nothing outside the transaction sees what it has written yet. Only the `before` part of `sign-up-changes.ts` may, because it is asked with no transaction open.
4. An error it throws undoes the change and is a 500, like any other. Seven files differ, and their errors are logged: `account-sections.ts`, whose page then shows without the site's rows, `signup-notice.tsx`, whose signup then shows without the notice, `build-tab.tsx`, whose tab then shows without the site's lines, `signup-page.tsx`, whose `load` failing leaves the page without them, `edit-page.tsx`, whose page then shows without anything of the site's, so people can always cancel, `held-next.ts`, which is asked once the sign-up is made, so its link is left out, and `assistant-notice.ts`, which is asked once the assistant's change is made, so its result goes without the notice.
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

Both take a database handle or an open transaction, so a row of yours can stand or fall with the sign-up. Write yours after the call, never before it ([why](#what-is-locked-in-within)):

```ts
await db.transaction(async (tx) => {
  const confirmed = await confirmHeldCommitment(tx, commitmentId);
  // Comes back as a result, so throw, or the row below says approved anyway.
  if (!confirmed.ok) throw new ServiceException(confirmed.error);
  await tx
    .update(siteApprovals)
    .set({ approvedAt: new Date() })
    .where(eq(siteApprovals.commitmentId, commitmentId));
});
await notifyCommitmentCreated(db, commitmentId, editTokenFor(commitmentId));
```

Neither sends an email. `notifyCommitmentCreated` (`@/email/notify`), as here, with the token from `editTokenFor` (`@/lib/token`), sends OpenSignup's own confirmation, and nothing when that sign-up is held or cancelled, or has had one. That last check isn't a lock, so when two calls of yours can run at once (a service that sends the same news twice), send only when `repeated` is false. Or send an email of your own.

While a sign-up is held:

- Its spot counts as taken, and `POST /api/slots/[id]/commitments` answers with `held: true`. The rule isn't told the new commitment's id, so find held ones by their status, `tentative`, or by the `commitment.created` rows with `held: true`.
- No confirmation, reminder or time-changed email goes out. Reminders start once it is confirmed. If its slot moved in the meantime and no confirmation has gone out since, so does the time-changed email. Someone confirmed less than about a day before their slot gets no reminder, just as someone who signs up that late gets none, so make sure they get a confirmation.
- The person can change its name and notes, and cancel it, and an organizer can remove it. A new quantity or a move is refused, as a `conflict` with `details.reason` `held`. Signing up again for the same slot is a `conflict` with that reason too, even where [`another-sign-up.ts`](#another-sign-upts) would allow it.
- A move can't start held, because it gives up the old spot at once and the new one might never become final. When the rule answers `hold` about one (`from` isn't null), it is refused with `details.reason` `would_be_held`, and the old sign-up stays.

Everyone sees that it isn't final yet:

- **The person** gets "We're holding your spot" on the sign-up sheet, with their link to copy, since no email went out. The signup's page shows a bar of its own for each held one, and the edit page a notice over its form, which leaves out how many spots. Once you release it, that link says "We're no longer holding this spot". With a page of yours in [`held-next.ts`](#held-nextts), the sheet goes there instead, and the bar and the notice link to it.
- **Everyone else** sees "Held" and "It may open again." in place of "Full", on a slot with no spots left where at least one is only held.
- **The organizer** sees the status "held" on Responses and in its CSV, and "released" once you let it go. Neither is in the count of sign-ups on the tab, and the summary line counts each apart ("5 sign-ups · 1 held"). A slot's editor on the Build tab doesn't promise the people held there an email about a new date or time.

## `held-next.ts`

When the person has something left to do before their sign-up is final (read a waiver, enter a member number), this takes them to the page where they do it. It is a plain function: given the signup's `slug`, the held commitment's `commitmentId` and its `editToken`, it returns the path of a page of yours.

```ts
import type { HeldNext } from '@/services/site-rules';

/** The venue holds a spot until the person has accepted its waiver. */
export const heldNext: HeldNext | null = ({ slug, commitmentId, editToken }) =>
  `/s/${slug}/waiver/${commitmentId}?token=${encodeURIComponent(editToken)}`;
```

- **The sign-up sheet** goes there as soon as the sign-up is made, with its button busy until the page changes, in place of "We're holding your spot".
- **The bar** on the signup's page links to it as "Finish", for each held sign-up the visitor has (unless your [`bar`](#signup-pagetsx-and-sheet-extrastsx) words it), and so does **the notice** on the edit page, until the sign-up is confirmed or let go.
- **`POST /api/slots/[id]/commitments`** carries it as `_links.next`, beside `held: true`.

It is called outside any transaction, each time one of those is made, so it reads nothing and returns the path at once, not a promise. The path starts with one `/`. Any other answer, or an error, is logged and ignored, so a mistake can't send people to another site: they then see what they would with no page of yours.

**The path has the edit token in it,** and whoever has that can change or cancel the sign-up. Treat it like an edit link: never log it, and never send it to another site. OpenSignup's `Referrer-Policy` header (`next.config.mjs`) already keeps it out of what other sites are told when your page links to them.

Your page checks the token itself, with `getOwnCommitment(db, commitmentId, token)` (`@/services/commitments`), and says something sensible for each status: the link may be opened after the sign-up is confirmed (`confirmed`) or gone (`cancelled`). Put it under `src/app/s/[slug]/`, as here, and it gets what a signup's pages share, such as staying out of search engines.

Once the sign-up is final, show the sheet's own two buttons there, Add to calendar and Save your link, with `SaveSpot` (`@/components/save-spot`):

```tsx
<ClientMessages locale={locale} messages={messagesFor(locale, ['participant.saveSpot'])}>
  <SaveSpot commitmentId={commitmentId} editUrl={editUrl} emailed={emailed} {...slot} />
</ClientMessages>
```

`ClientMessages` is in `@/i18n/ClientMessages` and `messagesFor` in `@/i18n/translator`. `locale` is `localeOfSignup` of the `signupLocale` that `getOwnCommitment` gives, `editUrl` comes from `commitmentEditUrl` (`@/lib/links`), and the types of the props say what the rest are. With `emailed` false, its button copies the link, so show the link above it too, for a browser that won't copy.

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

In the browser they signed up in, that slot's row then has the form in place of **Edit**, with the name and email of their newest sign-up there, as long as the slot still takes sign-ups and that one isn't held. In any other browser it opens as it would for anyone, and they type the same email. Anyone can write that address by hand, so the rule is what decides.

Each sign-up has its own link to change or cancel it, and its own emails. In the browser that made them, the row's **Edit** opens the newest, and that page links the others.

## `sign-up-changes.ts`

A site that keeps something beside a sign-up (a locker, a place on a course, a venue booked for the day) needs to know when that sign-up is about to end or change, and sometimes to say no. The value has two parts, and a site fills in either or both:

```ts
import { eq } from 'drizzle-orm';
import { siteLockers } from '@/db/site-schema';
import type { SignUpChanges } from '@/services/site-rules';
import { venueIsBooked } from './venue/booking';

export const signUpChanges: SignUpChanges | null = {
  /** Ask the venue's own service, while nobody is waiting for a lock. */
  before: async (_db, change) =>
    change.kind === 'delete_signup' && (await venueIsBooked(change.signupId))
      ? { kind: 'refuse', reason: 'site.venue_booked', message: 'cancel the venue booking first' }
      : { kind: 'confirm' },
  /** Free the person's locker, or leave it theirs if the cancellation fails. */
  within: async (tx, change) => {
    if (change.kind === 'cancel' || change.kind === 'remove') {
      await tx.delete(siteLockers).where(eq(siteLockers.commitmentId, change.commitment.id));
    }
    return { kind: 'confirm' };
  },
};
```

|                    | `before(db, change)`                                 | `within(tx, change)`                                   |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------ |
| Asked              | First, once, with no transaction open, no row locked | In the change's transaction, just before it is written |
| May call a service | Yes                                                  | No                                                     |
| What it writes     | Stays, whatever happens next                         | Stands or falls with the change                        |
| When it refuses    | Nothing has been written yet                         | Everything is undone, its own rows too                 |

Both are told what is about to happen (`SignUpChange`):

| `kind`          | When                                            | With                                                      |
| --------------- | ----------------------------------------------- | --------------------------------------------------------- |
| `cancel`        | The person cancels, from their edit link        | `commitment`                                              |
| `remove`        | An organizer removes them, on the Responses tab | `commitment`, `organizer`                                 |
| `quantity`      | The person takes more or fewer spots            | `commitment`, and the new `quantity`                      |
| `move`          | The person moves to another slot (the API only) | `commitment`, `toSlotId`, and the `quantity` it will have |
| `delete_slot`   | An organizer deletes a slot, and its sign-ups   | `slotId`, `signupId`, `organizer`                         |
| `delete_signup` | An organizer deletes a signup, and its sign-ups | `signupId`, `organizer`                                   |

`commitment` is the sign-up as it stands before the change, whose `status` is `tentative` while it is [held](#holding-a-sign-up). `organizer` is who is asking, already checked. When a slot or a signup goes, look up its sign-ups yourself: none are listed, and there may be none.

**A site is asked only about a change OpenSignup would make.** So not about a sign-up already cancelled, a signup already deleted, a quantity that stays the same, a slot with sign-ups that the organizer hasn't yet said to delete as well, or anything OpenSignup refuses itself. It isn't asked either when someone changes only their name or notes, when your own code ends a hold, or when an organizer edits a slot or a field, even one that moves the slot to another day.

A refusal is `{ kind: 'refuse', … }`, as for [a new sign-up](#new-sign-upts): a `409` `conflict` with its `details.reason` and `details.values`, in [the site's words](#words-for-a-refusal) on the page where people change their sign-up, the Responses tab, the Build tab and the Settings tab. An AI assistant that deletes a slot or a signup reads the `message`, so say there what to do. OpenSignup doesn't record a refusal, except one an AI assistant gets: that is an `mcp.call_failed` row with the reason, which doesn't say what the change was to. Rows that `within` wrote go with the refusal, so a site that wants a record of one refuses in `before` and writes it there.

### What can happen after `before` says yes

Other people carry on while `before` waits for an answer, and OpenSignup checks everything again afterwards, by how things stand then. Nobody tells `before` how it ended, and it isn't asked again. So one of two things can happen instead of the change it said yes to:

- **The change doesn't happen.** By then the last spot may have gone, or the sign-up may have been cancelled in another tab, and the change is refused or has nothing left to do. The database can fail too. So what `before` does has to be safe to have done for nothing. If it isn't, write down what was started in a table of your own, mark it finished in `within`, and let a job (`src/jobs/extensions/`) undo what was never finished.
- **The change happens, but not as `before` was told about it.** By then a held sign-up may have become final, one that `before` was told takes 2 spots may take 5, and a slot that had no sign-ups may have one, which is deleted with it. `within` is told how the sign-up stands by then, and for a slot or a signup it can look again at who is on it. **So a refusal that has to hold belongs in `within`**, whether or not `before` makes it too. And when `before` booked something, write down what it booked in that table of yours, compare it in `within`, and refuse if it no longer fits, which leaves the booking for the same job to undo.

When there is a `before`, OpenSignup first runs the change up to the point where it would ask, to know that it would go through, and undoes that. Once you have answered it starts again. So your rule in `new-sign-up.ts` is asked twice about one move.

### What is locked in `within`

| `kind`             | Locked                                                    | What can still happen meanwhile                                                                                                           |
| ------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel`, `remove` | The sign-up                                               | People sign up for the slot, and other sign-ups on it change                                                                              |
| `quantity`         | The slot, then the sign-up                                | Other sign-ups on the slot are cancelled, removed or moved away                                                                           |
| `move`             | The sign-up, already cancelled in `tx`, then the new slot | People sign up for the old slot, move there or change a quantity on it, and other sign-ups on either are cancelled, removed or moved away |
| `delete_slot`      | The slot, not its sign-ups                                | Those sign-ups are cancelled, removed or moved away. Nobody signs up for it, moves in or changes a quantity                               |
| `delete_signup`    | The signup, then all its slots, not its sign-ups          | Its sign-ups are cancelled or removed. Nobody signs up, moves or changes a quantity                                                       |

A signup with a limit on spots per person locks the person's row too, last, for a move or a raised quantity. And a change an organizer makes (`remove`, `delete_slot`, `delete_signup`) locks their own row in `organizers` at its very end, after `within`, when it records what it did.

Two changes that lock the same rows in a different order stop each other, and the database fails one of them. To stay clear of that:

- **For `delete_slot`, lock the slot's sign-ups before any row of your own**: select them from `commitments` by `slot_id`, ordered by `id`, `for update`. A cancel holds its sign-up and then waits for your row, and the delete would hold your row and then wait for that sign-up. Read under the lock, they are also sure to be the ones that go.
- **For `delete_signup`, never lock its sign-ups.** Someone moving holds theirs and is waiting for a slot. Lock only your own rows, and expect a sign-up you read to be cancelled at the same moment: your `within` for that cancel takes the same row of yours, so have the second one see that it was already dealt with.
- **Take your own rows after the sign-up**, and in one order everywhere. That goes for a transaction you open yourself too. To [end a hold](#holding-a-sign-up), call OpenSignup's function first, then lock or write your rows. To [remove someone](#removing-someone-in-a-transaction-of-your-own), lock the sign-up first (select it from `commitments` by `id`, `for update`), then your rows, then call `removeCommitment`, because it ends by locking the organizer's row. Taking your row before the sign-up, you would wait for the sign-up while a cancel, which holds the sign-up, waits for your row. Calling `removeCommitment` before your row, you would hold the organizer's row and wait for yours while the same organizer's `delete_signup`, whose `within` holds your row, waits for theirs.
- **Lock no signup or slot once a sign-up is locked**, in `within` or in a transaction of your own that has ended a hold or removed someone. So change neither there, and sign nobody up. OpenSignup locks a slot before the sign-ups on it, so an organizer deleting that slot at the same moment would deadlock with you.
- **A foreign key locks what it names.** Adding a row, or changing its foreign key, makes Postgres lock the row it refers to until the transaction ends, and wait for anyone who holds that row. So in `cancel` and `remove`, and in a transaction of your own that has ended a hold or removed someone, add no row that names a slot: an organizer deleting that slot holds it and waits for the sign-up you hold. In a `move`, add none that names the old slot, for the same reason. In `delete_signup`, add none that names a sign-up: someone moving holds theirs and waits for a slot the delete holds. Keep the id in a column with no foreign key, or let a job (`src/jobs/extensions/`) add the row afterwards. Changing the other columns of a row that is already there, or deleting it, locks nothing more. A foreign key to the signup itself is safe: OpenSignup locks a signup in a way that doesn't stop it.

In a move, the sign-up at `commitment.id` ends and a new one begins, with an id of its own that `within` is too early to know. A row of yours that names a sign-up finds the new one later from the `commitment.swapped` activity row, whose payload is `{ from, to }`.

### Removing someone in a transaction of your own

`removeCommitment` (`@/services/commitments`) takes a database handle or an open transaction, so your code can take someone off along with a row of its own, when their waiver is turned down, say. Take the sign-up first, then your row, and call it last ([why](#what-is-locked-in-within)):

```ts
await db.transaction(async (tx) => {
  // The sign-up first, then your row, then the removal.
  await tx
    .select({ id: commitments.id })
    .from(commitments)
    .where(eq(commitments.id, commitmentId))
    .for('update');
  await tx
    .update(siteWaivers)
    .set({ turnedDownAt: new Date() })
    .where(eq(siteWaivers.commitmentId, commitmentId));
  const removed = await removeCommitment(tx, actor, commitmentId, signupId);
  // Comes back as a result, so throw, or the waiver says turned down without the removal.
  if (!removed.ok) throw new ServiceException(removed.error);
});
```

Only `within` is asked then, because rows are already locked. Whatever `before` would have done is yours to do before you open the transaction. The sign-up and the organizer's row stay locked until the transaction ends, so nothing comes after the removal in it. Before it, take only the sign-up and your own rows, and nothing that locks a signup or a slot.

## `edit-page.tsx`

The page an edit link opens, where people change or cancel their sign-up, can say something of yours first: what they give up by cancelling, say, or why they can't take more spots. It is a function, server code, that answers with any of these, or null for nothing:

| Part           | Type      | What it does                                                                                                        |
| -------------- | --------- | ------------------------------------------------------------------------------------------------------------------- |
| `above`        | Content   | Shows above the form. For a [held](#holding-a-sign-up) sign-up, in place of "This spot is held for you"             |
| `beforeCancel` | Content   | Shows as a line beside the Cancel button (under it on a phone), which stays while the page asks if they're sure     |
| `cancelLabel`  | Text      | Replaces the Cancel button's words. The question after it ("Cancel this signup?") and its buttons stay OpenSignup's |
| `lockQuantity` | `boolean` | True leaves out the box for how many spots, and the Closed notice, which says spots can be given back               |
| `below`        | Content   | Shows under the form, such as a link                                                                                |
| `cancelled`    | Content   | Shows on the page they see once the sign-up is cancelled, removed by an organizer, or no longer held                |

It is given a database handle and what the page is about (`EditPageOpening`): the sign-up (`commitment`, with `participantName` and `participantEmail`), its `editToken`, its `slot` and `signup` rows, and the page's language (`locale`), which your words are in: `getServerTranslator(locale, 'participant.extensions.<yours>')`. [Something of your own on the edit page](../../docs/extending.md#something-of-your-own-on-the-edit-page) in `docs/extending.md` has an example.

- **It is asked each time the page is shown**, once the edit token has been checked, for a sign-up that stands, one that is held (`status` `tentative`) and one that is `cancelled`. The page with the form shows every part but `cancelled`, and the cancelled page shows only that one. It isn't asked about a sign-up that moved to another slot, whose old link only leads to the new one, until the new one is cancelled too. It is then given the one the link was for, with the slot that one was on.
- **`status` doesn't say who cancelled.** If your words depend on that, write it down in a table of yours when [`sign-up-changes.ts`](#sign-up-changests) is told of a `cancel` or a `remove`.
- **Keep `cancelLabel` short, with no full stop.** The form also says it in a sentence: when a cancel gets no clear answer, it asks them to press the button again, by your words for it.
- **`lockQuantity` only hides the box.** The API still takes a new quantity, so refuse it in [`sign-up-changes.ts`](#sign-up-changests) too (`quantity`). In the same way, what the page says about cancelling stops nobody: a refusal belongs there.
- **Read everything in the function.** The page waits for it, so keep it quick. If it throws, the error is logged, unless it has the edit token in it, and the page shows without any of the parts. That can't be done for an error in a component among them, which takes the whole page down, and with it the way to cancel. So answer with finished content rather than a component that reads something itself.
- **Leave a part out when there is nothing to show.** A component that shows nothing still counts as `above`, and takes the held notice away.
- **The held notice goes with its "Finish" link** when there is an `above`. If you have a page in [`held-next.ts`](#held-nextts), link to it from your own words: `heldNextPath({ slug: signup.slug, commitmentId: commitment.id, editToken })` (`@/lib/held-next`) gives its path.
- **The edit token lets whoever has it change or cancel the sign-up.** Use it in a link to a page of your own, never in one to another site, and never log it.

## `publish-rule.ts`

The rule is given the transaction and the signup about to open (`OpeningSignup`): its row, its fields and its slots. It is asked about a publish and about a reopen, wherever they come from: the web app, the REST API and the AI connector's `publish_signup` and `reopen_signup` all get the same answer. It is asked too when the REST API or `update_signup` removes a closing time that has passed, or moves it later, since that opens the signup again; it's then given the signup as it was before the change, and that signup may have no slots. The signup's `status` is `draft` for a publish. Anything else is a reopen. The rule answers null to let it go ahead, or refuses:

```ts
import type { PublishRule } from '@/services/site-rules';

/** A signup with a "Host" field needs a name in it on every slot. */
export const publishRule: PublishRule | null = async (_tx, { fields, slots }) => {
  const host = fields.find((field) => field.label === 'Host');
  const without = host ? slots.filter((slot) => !slot.values[host.ref]).length : 0;
  if (without === 0) return null;
  return {
    kind: 'refuse',
    reason: 'site.hosts_missing',
    message: 'Every slot needs a host. Set them at /app/hosts, then publish again.',
    values: { count: without },
    href: '/app/hosts',
  };
};
```

A refusal is a `409` `conflict` with the same `details.reason` and `details.values` as a refused sign-up's, and `details.href` when the rule gives an `href`. A refused publish is recorded as a `signup.publish_refused` row with its reason. A refused reopen isn't recorded, as none is.

- **`reason`** and **`values`** are as for a sign-up.
- **`message`** is English, for API callers. An AI assistant reads it and acts on it, so say what to do and where: "Set this up at …, then publish again."
- **`href`** is the path of a page on your site where the organizer can put it right, starting with one `/`. Anything else is a mistake, and throws.

In the web app the refusal opens the panel OpenSignup's own checks use, beside Publish and share. Its words are a section of your catalog, named by what follows `site.`, under `organizer.extensions.publish`:

```json
{
  "organizer": {
    "extensions": {
      "publish": {
        "hosts_missing": {
          "title": "Some slots have no host",
          "body": "{count, plural, one {# slot needs} other {# slots need}} a host before people can sign up.",
          "action": "Choose hosts",
          "dismiss": "Not now"
        }
      }
    }
  }
}
```

`action` is the words of the link to `href`: with either one missing, there's no link, unless the button [answers a question](#publish-answersts). Without `dismiss`, the other button says "Not now" in the organizer's language. Reopen signup has no panel, so there the `title`, the `body` and the link show under the button, where its other refusals do. All four can print the refusal's `values`. With no `title` and `body` for a reason, the screen says its general line ("Couldn't publish. Try again."), which tells the organizer nothing useful, so write them.

The Publish button makes a few checks of its own first (no slots, no fields, every slot empty), so your rule isn't asked about a draft those stop. The API and the AI connector check only that there is a slot, so your rule can be asked there about a signup whose slots are all empty.

## `publish-answers.ts`

A refusal can be a question: "Two slots have no host. Publish anyway?" This file says which buttons of the panel answer it, and stores the answer. The rule in `publish-rule.ts` still decides, so it has to read what this stores:

```ts
import { ok } from '@/lib/result';
import type { PublishAnswers } from '@/services/site-rules';
import { goWithoutHosts } from '../hosts/hosts';

/** "Publish anyway", the panel's `dismiss`, for a signup whose slots have no host. */
export const publishAnswers: PublishAnswers | null = {
  buttons: { hosts_missing: ['dismiss'] },
  give: async (db, { signupId, organizer }) => {
    const done = await goWithoutHosts(db, organizer, signupId);
    return done.ok ? ok({}) : done;
  },
};
```

- **`buttons`** is by the refusal's name, what follows `site.` in its `reason`, and says `'action'`, `'dismiss'` or both. Each needs its words in the catalog, or it doesn't answer. An `action` whose refusal has an `href` stays a link. Any other button does what it did: closes the panel. So do Escape and ✕, so never take them for an answer.
- **`give`** stores the answer, with no transaction open. The organizer may change the signup by then, but it calls a service that checks for itself (`withSignupWriteLock`), as any write does. Then the signup is published, and your rule is asked again.
- **The panel can have been open a while.** Somebody else may have answered, or changed what the question was about, so check that it still stands before you store the answer, or an old answer replaces a newer one. Returning `ok({})` instead has your rule asked again, and a `conflict` with the reason `status_changed` says that the signup has changed.
- **`goTo`**, in what it returns (`ok({ goTo: '/app/hosts' })`), takes the organizer to a page of yours instead, and the signup stays a draft. It starts with one `/`. Anything else is a mistake, and throws.
- **An error it returns** shows where Publish's own refusals do, in the words your catalog has for its reason as a refused publish, or else in Publish's general line.
- **Only the web app's Publish asks.** Reopen has no panel, and the REST API and the AI connector get the refusal alone, which doesn't say that it's a question. Say in its `message` where the organizer can answer.

## `signup-notice.tsx`

A notice over a signup, for its organizer: above the tabs, so on every one of them, and under the Preview banner on its preview. Participants never see it. It has two parts, both on the server:

```tsx
import { Banner } from '@/components/banner';
import { getServerTranslator } from '@/i18n/server';
import type { SignupNotice } from '@/services/site-rules';

/** Says how many slots have nobody to host them. */
export const signupNotice: SignupNotice<{ title: string; body: string }> | null = {
  load: async (_db, { signup, locale }) => {
    const host = signup.fields.find((field) => field.label === 'Host');
    const without = host ? signup.slots.filter((slot) => !slot.values[host.ref]).length : 0;
    if (without === 0) return null;
    const t = getServerTranslator(locale, 'organizer.extensions.hosts');
    return { title: t('title', { count: without }), body: t('body') };
  },
  show: ({ title, body }) => <Banner kind="held" live={false} title={title} body={body} />,
};
```

- **`load`** reads what the notice needs, and returns null when there is nothing to say. It is given a database handle, the signup with its fields and slots, the organizer's `session`, whether they may change the signup (`canWrite`), and the language their screens are in (`locale`). It is asked only once the organizer has been let in to the signup.
- **`show`** returns the notice, from what `load` returned and `place`, `'tabs'` or `'preview'`. An error in a component it returns isn't caught, and takes every tab of the signup down with it, so do anything that can fail in `load`.
- **`load` isn't run again as the organizer moves between the tabs, or as the Build tab saves.** For a notice that follows their edits, have `show` return a client component that listens with `onSaved` from `useBuildBridge()` (`@/components/signup/BuildBridge`): it is called each time the tab's saves have all been answered, and the component reads again from a route of yours, which checks for itself. Have it read again when it is shown again too: with the browser's Back the page comes back as it was first loaded. `openSlot` there opens a slot on the Build tab, and on a draft its Done then moves the focus to Publish and share. On the preview neither does anything.
- **`router.refresh()` runs `load` again**, and so does Publish. Call it after a control in the notice has saved something.
- A client component's words have to be sent to it: put it in `ClientMessages` (`@/i18n/ClientMessages`), or word it in `load`, as above.

## Words for a refusal

These are the words for every refusal but a publish's or a reopen's, which are [above](#publish-rulets).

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

Some organizer actions, deleting a signup among them, come back to their page with the refusal in the address (`?error=conflict&reason=site.<name>`). Its `values` don't travel there, so words an organizer reads after such an action can't use any.

## `build-tab.tsx` and `build-lines.tsx`

Lines of your own on a signup's Build tab: `CellLine`, under each cell of the slot being edited, `FieldLine`, at the end of a saved field's form in the Fields dialog, and `NewFieldLine`, in the form for a new one. It takes two files, because one runs on the server and the other in the browser. Fill in both: with `buildTab` `null`, no line shows. [Lines of your own on the Build tab](../../docs/extending.md#lines-of-your-own-on-the-build-tab) in `docs/extending.md` has an example.

**`build-tab.tsx`** has two parts:

- **`load`** reads what the lines need. It is given a database handle and the signup, its fields, whether the organizer may change the signup (`canWrite`, false for a viewer) and the language their screens are in (`locale`). It is asked only once the organizer has been let in to the signup, but everything it returns goes to their browser, so return plain data, for this signup and its workspace only.
- **`messages`** names the sections of your catalog the lines read with `useTranslations`, such as `['organizer.extensions.rooms']`. The browser gets no others.

**`build-lines.tsx`** has the lines, as client components, any or all of them. Each gets the `data` that `load` returned, and returns null when it has nothing to say. `CellLine` and `FieldLine` also get the `field` and `canWrite`.

- **`CellLine`** also gets the `value` as typed so far, so it can change with each key. The tab saves by itself as the organizer types, whatever the line says. To stop a signup opening with a value you don't want, use [`publish-rule.ts`](#publish-rulets) as well. Keep it to words, or a link. A box or a button belongs in `FieldLine`.
- **`FieldLine`** shows only for a field that is saved already, not in the form for a new one, and gets the field as the tab's list has it, not as it's being changed in the form. While a save of it is on its way, that is the field as last sent. It is below the form's own buttons, because Save there doesn't save anything of yours.
- **`NewFieldLine`** asks something about a field as it's added, above the form's buttons. It gets the `config` picked so far (the type, and a list's choices or an amount's currency), not a field, because there isn't one yet, and the `answer` so far with `onAnswer` to change it, a string of your own choosing. The form forgets the answer when another type or currency is picked. Nobody has to answer, so have a sensible default and somewhere else to change it.
- **`saveAnswer`**, a function beside the lines, sends that answer to a route of your own once the field is saved: `(field, answer, data) => fetch(…)`. It is part of the field's own save, so the tab says "Saved" once both are, or words your route's refusal [from your catalog](#words-for-a-refusal), with the field added all the same. Then `load` runs again. It isn't called for a field added without an answer.
- **A control in `FieldLine` saves through a route of your own**, which checks for itself, as [a card's](#settings-cardstsx) action does. Once it has saved, call `router.refresh()` (`useRouter` from `next/navigation`): that runs `load` again, and every line shows the new data. Nothing the organizer was halfway through typing is lost. Hide the control when `canWrite` is false, though the route still has to refuse a viewer.
- **`load` isn't run again when the organizer adds, renames or removes a field.** Decide from the `field` a line is given, not from the fields `load` saw.
- **A screen reader isn't told when a line changes.** If it should be, put `role="status"` on an element that is always there, and change the words in it.
- **Import only types from `build-tab.tsx`**, or from any other server code. The lines are part of the tab's JavaScript, which has [a limit](#budgets).

## `settings-cards.tsx`

A server component, for what an organizer chooses for each signup. It gets the signup with its fields and slots (`signup`), the organizer's `session`, and the language their screens are in (`locale`), which its words are in: `getServerTranslator(locale, 'organizer.extensions.<yours>')`. It can show more than one card, in a fragment. The tab's own cards are `rounded-xl border border-surface-sunk bg-white p-6`.

- **The card's form posts to a server action or a route of the site's own, which checks for itself.** Anyone can call either without opening the tab, so it calls `requireOrganizerSession` first, then `requireWorkspaceWrite` with the signup's own workspace before it writes. `withSignupWriteLock` (`src/services/locks.ts`) does the second, and skips a deleted signup.
- **A viewer sees the card too**, as they see the rest of the tab, and is refused when they press its button.
- **The card saves apart from the tab's own form.** Saving one can put an unsaved change in the other back to what is stored, and the organizer isn't told. The tab's own Save can do this to a card, and a site can't prevent it. A card's save can do it to the tab's form if it ends in a redirect, even one back to the tab, so don't redirect, saved or refused: once it has saved, call `revalidatePath` for the tab.
- **Say "Saved", or why it was refused, in the card**, from what the action returns (`useActionState`), not in the address: a refusal there would still show after the next save works. `refusalText(t, error)` (`src/lib/organizer-errors.ts`) words a refusal, with `t` from `getServerTranslator(locale, 'organizer.errors')`, and `FormError` shows it. For a `site.` reason, pass it [your own words](#words-for-a-refusal) too: `refusalText(t, error, {}, siteWords(locale, 'organizer'))`, with `siteWords` from `@/i18n/site-words`. An action gets `locale` from `localeOfOrganizer(session)` (`src/i18n/locale.ts`).
- **Keep the choice in a table of the site's own** ([how](../../docs/extending.md#a-table-of-your-own)). A signup's `settings` drops any key OpenSignup doesn't know.

## `account-sections.ts`

For a page of your own that is about the organizer's account, not one signup: their membership, say. It gives the account Settings page rows that link there, listed after Connected apps:

```ts
import { getServerTranslator } from '@/i18n/server';
import type { AccountSections } from '@/services/site-rules';

export const accountSections: AccountSections | null = (_db, { locale }) => {
  const t = getServerTranslator(locale, 'organizer.extensions.membership');
  return [{ href: '/app/membership', title: t('title'), description: t('description') }];
};
```

- It is given a database handle, and the organizer's `session` and language (`locale`). Return an empty list for someone with nothing to see there.
- **The page checks for itself.** Anyone can open its address without the row, so it calls `requireOrganizerSession` and a policy guard, as any organizer page does.
- **Give your page a trail in the header too**, one that leads back to Settings as Connected apps has: a page in `src/app/(organizer)/app/(chrome)/@crumbs/` at the same path as yours. Without one, the header goes on showing Settings' own trail to someone who came from the row, as if they were still there. `@crumbs/settings/connected-apps/page.tsx` shows how. Its words come from `crumbTranslator`, which has only OpenSignup's, so get your page's name with `getServerTranslator(locale, 'organizer.extensions.<yours>')`.

## `responses.tsx`

For something your site knows about each sign-up: whether a waiver has come in, a member number, who approved it. It adds to the table on a signup's Responses tab, and to the CSV downloaded there. All of it is server code. Only `load` has to be there, and the rest is optional:

| Part         | Given                      | Adds                                                                                        |
| ------------ | -------------------------- | ------------------------------------------------------------------------------------------- |
| `load`       | A database handle and more | Nothing itself: it reads what the rest needs, and returns it as `data`, or null for nothing |
| `above`      | `data, locale`             | Something above the table, under the line that counts the sign-ups                          |
| `columns`    | `data, locale`             | Columns between Notes and Status, each a `header` and a `cell(commitment)`                  |
| `status`     | `data, commitment, locale` | What Status shows for a sign-up, or null for OpenSignup's own                               |
| `action`     | `data, commitment, locale` | What Actions shows for a sign-up, or null for what OpenSignup shows                         |
| `csvColumns` | `data, locale`             | Columns at the end of the CSV, each a `header` and a `value(commitment)`                    |

- **`load(db, { signup, commitments, canWrite })`** runs once each time the tab is shown or the file is made, after the check that the organizer may see the signup. `signup` has its fields and slots. `commitments` are its sign-ups, cancelled ones too, each with its `id`, `slotId`, `status`, `quantity`, `notes`, `createdAt`, `participantName` and `participantEmail`. Read what you keep about them there, in one go: the rest can't wait for anything.
- **When `load` returns null**, none of the rest is asked, and the tab and the file are as they were. Do that for a signup your site has nothing to say about.
- **`canWrite` is false for a viewer.** They see the tab too, so keep it in `data` and don't offer them an action they'd be refused.
- **`locale`** is the language the organizer's screens are in, which your words are in: `getServerTranslator(locale, 'organizer.extensions.<yours>')`.
- **`status` can be more than words**, such as a link to what is missing. OpenSignup's own is a `StatusPill` (`@/components/status-pill`). The CSV keeps OpenSignup's words for it, so put yours in a column there.
- **`action` takes the place of Remove.** It is asked for every row, cancelled ones too, where OpenSignup shows nothing. To show nothing in place of Remove, answer an empty fragment, `<></>`. That only hides the button: the REST API and the page's own action still remove people.
- **What an action links or posts to checks for itself**, as [a card's](#settings-cardstsx) does: `requireOrganizerSession`, then `requireWorkspaceWrite` with the signup's workspace. Once it has saved, call `revalidatePath` for the tab.
- **On a phone** each row is a card. A column of yours goes at the end of it, under its heading, and a cell that is null is left out, so answer null rather than a component that shows nothing. `status` is in the card's corner beside the name, so keep it short.
- **`above` is asked while nobody has signed up too.** There is no table then, and it shows above the line that says so.
- **CSV values are text, numbers or null.** Text is escaped as OpenSignup's own is, so a spreadsheet doesn't run it as a formula. A heading that is taken already gets " (2)" after it.
- **An error in any of it fails the tab, or the download**, rather than leaving out what you add without saying so. If the tab can do without something, catch its error yourself.

[Something of your own on Responses](../../docs/extending.md#something-of-your-own-on-responses) in `docs/extending.md` has an example.

## `signup-page.tsx` and `sheet-extras.tsx`

Lines of your own where people sign up, so they know a rule before it turns them down: "Members of the chess club sign up first" under the title, "Members only" under a slot, "We'll check your member number next" in the sign-up sheet. It takes two files, because one runs on the server and the other in the browser. Fill in `signup-page.tsx` alone for lines on the page, and both for lines in the sheet too: with `signupPage` `null`, nothing shows.

**`signup-page.tsx`** is server code. Only `load` has to be there:

| Part         | Given                         | Adds                                                                                                          |
| ------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `load`       | A database handle and more    | Nothing itself: it reads what the rest needs, once each time the page is made, as `data`                      |
| `underTitle` | `data, locale, embed`         | A line under the signup's title, or null                                                                      |
| `bar`        | `data, commitmentId, locale`  | `{ text, link }` for a held sign-up's bar, in place of OpenSignup's words and of "Finish", or null for ours   |
| `onSlot`     | `data, slotId, locale, embed` | A line under a slot's details, or null. On a slot shown as "Held", it takes the place of "It may open again." |
| `needsEmail` | `data, slotId`                | Nothing itself: true makes the sheet ask for an email on this slot, whatever the signup's setting says        |
| `messages`   |                               | The sections of your catalog read in the browser, such as `['participant.extensions.members']`                |

- **`load(db, { signup, fields, slots, own, now })`** is given the signup's row, its fields and slots, and `own`, the visitor's sign-ups here (the ones their browser remembers, held ones included, each with its `id`, `slotId`, `status`, `quantity`, `participantName` and `participantEmail`). `own` is empty on the organizer's preview and in the embed.
- **It runs for everyone who opens the page**, signed in or not, and what it returns goes to their browser with the sheet. Return plain data, and nothing a stranger shouldn't see: whether a slot is for members, not who the members are.
- **An error in `load` is logged**, and the page shows without your lines. Anyone can still sign up then, so the rule that decides who may is [`new-sign-up.ts`](#new-sign-upts), never these lines.
- **`needsEmail` is for a rule that can't do without an email address.** Where the organizer left the email optional, the sheet otherwise says "Email (optional)" until your rule turns the person down. Answer true for a slot, and its box is "Email" and has to be filled in: `needsEmail: (data, slotId) => data.membersOnly.includes(slotId)`. It can only add the need: false leaves the signup's own setting to decide. It changes the sheet alone, not what the server accepts, so the rule in [`new-sign-up.ts`](#new-sign-upts) still has to refuse a blank email itself: `load` can fail, and someone using the public API never sees the sheet.
- **An error in `underTitle`, `bar`, `onSlot`, `needsEmail` or a component they return isn't caught.** The page is then a 500 and nobody can sign up, so do anything that can fail in `load`.
- **`locale`** is the signup's language, which the page is in: `getServerTranslator(locale, 'participant.extensions.<yours>')`.
- **They show** on the signup's page, the organizer's preview and the embed. Not on the printed sheet, in the public API or on the home page's example.
- **`text` and the lines can be more than words**, such as a link. A `link` on the bar is a plain `<a>`, and "Edit or cancel" stays beside it.
- **A link in a line has to open a new tab in the embed**, where `embed` is true: no other page of your site may show inside another website's frame. Spread `NEW_TAB` (`@/app/s/[slug]/new-tab`) on it there: `<a href="/membership" {...(embed ? NEW_TAB : {})}>`. It also tells a screen reader that the link does.
- **The server doesn't know the visitor's time zone.** A line that shows a time of day needs a small client component of your own that formats it in the browser. If it reads its words with `useTranslations`, name their section in `messages`, as for the sheet's lines.

**`sheet-extras.tsx`** has the sheet's parts, as client components, either or both. Each gets the `data` that `load` returned and the `slotId` the sheet is for:

- **`Lines`** shows above the sheet's buttons, and also gets the `quantity` typed so far (1 until it's changed, or where the sheet doesn't ask), so it can change as the person types. Return null for nothing. A screen reader isn't told when it changes: put `role="status"` on an element that is always there, and change the words in it, if it should be.
- **`ButtonLabel`** is the words of the sheet's sign-up button. It also gets ours as `children`: return them for a slot you have nothing to say about. While the sign-up is being sent, the button says ours ("Signing up…").
- **Import only types from `signup-page.tsx`**, or from any other server code. The sheet is part of the JavaScript of every page that has it, each with [a limit](#budgets).

```tsx
// src/site/signup-page.tsx
import { getServerTranslator } from '@/i18n/server';
import type { SignupPage } from '@/services/site-rules';
import { membersOnlySlots } from './members/slots';

/** What the lines are given: the slots kept for members. */
export type Members = { membersOnly: string[] };

export const signupPage: SignupPage<Members> | null = {
  load: async (db, { signup }) => ({ membersOnly: await membersOnlySlots(db, signup.id) }),
  onSlot: (data, slotId, locale) =>
    data.membersOnly.includes(slotId)
      ? getServerTranslator(locale, 'participant.extensions.members')('onlyMembers')
      : null,
  messages: ['participant.extensions.members'],
};
```

```tsx
// src/site/sheet-extras.tsx
'use client';

import { useTranslations } from 'next-intl';
import type { SheetExtras } from '@/services/site-rules';
import type { Members } from './signup-page';

export const sheetExtras: SheetExtras<Members> | null = {
  Lines: function MemberCheck({ data, slotId }) {
    const t = useTranslations('participant.extensions.members');
    return data.membersOnly.includes(slotId) ? t('checkNext') : null;
  },
};
```

## `copied-signup.ts`

Run it again makes a copy of a signup, and copies only what OpenSignup knows about. A site that keeps anything about a signup in a table of its own copies it here, or the copy opens without it and nobody is told. The function is given the copy's transaction, and the ids of the original (`originalId`), the copy (`copyId`) and the workspace both are in (`workspaceId`). It writes the site's rows for the copy through that transaction. If it throws, no copy is made.

- It is called for every copy: from the Settings tab, the REST API and an AI assistant's `copy_signup`. A new signup made any other way isn't a copy, so it isn't called.
- The copy's fields keep the original's `ref`s, so a setting that names a field by its `ref` still fits. Its fields and slots have new ids, so a row that names one by id has to be matched to the copy's.
- The copy's dates may have moved. Read them, and the new ids, from OpenSignup's `slots` and `slot_fields` tables through `tx`, by `copyId`.

[A setting of your own](../../docs/extending.md#a-setting-of-your-own-on-a-signup) in `docs/extending.md` uses both files together.

## `assistant-notice.ts`

An organizer can work on a signup through a connected AI assistant, and never see what your files put on OpenSignup's screens. This tells the assistant, in the result of each tool that read or changed one signup:

```ts
import { buildPageUrl } from '@/lib/links';
import type { AssistantNotice } from '@/services/site-rules';
import { slotsWithoutHosts } from '../hosts/hosts';

/** Says how many slots have nobody to host them, and where to choose. */
export const assistantNotice: AssistantNotice | null = async (db, { signupId, organizer }) => {
  const without = await slotsWithoutHosts(db, organizer, signupId);
  if (without === 0) return null;
  return `${without} slots have no host yet, and this signup can't be published until each has one. The organizer chooses them at ${buildPageUrl(signupId)}.`;
};
```

- What it returns goes in the tool's result as `notice`, in English, which the assistant puts in its own words. Null adds nothing.
- It is given a database handle, the signup's id, the `tool` that was called, such as `update_slot`, and the `organizer` the assistant acts for. The tool's own service has checked that the signup is theirs, but a service of yours that reads checks again.
- **Say how things stand and where the organizer changes them, not what the assistant should do.** Directories of AI connectors turn down one whose tools give the assistant orders.
- It is asked after every such tool, and the assistant waits for it, so keep it quick, and to what the organizer needs to hear about now. It isn't asked when the tool was refused, for `list_signups` and the like, or about a signup just deleted.
- It is asked once the change is made, with no transaction open, so it can't refuse anything. To stop a signup opening, use [`publish-rule.ts`](#publish-rulets).

## Budgets

`budgets.json` caps the statements the sign-up request and a signup's page send to Postgres, and `pnpm test:db` fails when one sends more. A rule that reads a table of its own sends more, so give your numbers in `budgets.instance.json` beside it, under `queries` with the same names. Its numbers are used over OpenSignup's.

What `load` in `signup-page.tsx` reads counts there, against `GET /s/[slug]`, `GET /s/[slug], signed in as its organizer` and `GET /s/[slug]/embed`.

`budgets.json` also has limits on how much JavaScript a page loads, which `pnpm budgets` checks after a build. The lines in `build-lines.tsx` add to the Build tab's, and the sheet's lines in `sheet-extras.tsx` to the one page that has the sign-up sheet, a signup's own page. Its embed, the organizer's preview and the home page's example signup show no sheet, and don't load it. The limits leave room for lines like these, and a page of your own needs no line there. If a page does go over, look first for a library that came with an import. If it needs all it loads, give it a limit of its own in `budgets.instance.json`, under `firstLoadJsKb`; `pnpm budgets` says which number.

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

`src/services/site-sign-up-rule.db.test.ts`, `src/services/another-sign-up.db.test.ts`, `src/services/site-sign-up-changes.db.test.ts`, `src/services/site-publish-rule.db.test.ts` (with `publish-answers.ts`), `src/services/site-copied-signup.db.test.ts` and `src/mcp/site-notice.db.test.ts` (for `assistant-notice.ts`) test OpenSignup's side this way, `src/lib/site-notice.test.ts` does for `signup-notice.tsx`, and the Settings tab's `page.test.tsx` does for its cards, and the account Settings page's for `account-sections.ts`. For the lines on the Build tab, that tab's `page.test.tsx` and `src/components/build-wysiwyg/site-lines.test.tsx` do, and for those where people sign up, `src/app/s/[slug]/site-page.test.tsx`. The Responses tab's `page.test.tsx`, and `route.db.test.ts` beside the CSV's route, do for `responses.tsx`. The edit page's `page.test.tsx` and `src/lib/site-edit-page.db.test.ts` do for `edit-page.tsx`. A database test of your own rule calls `vi.unmock('@/site/new-sign-up')` first (or the path of the file it tests), or it gets the `null` too.

Two things do meet your real rules:

- `src/app/query-budget.db.test.ts`, which meets your sign-up rule and your `signup-page.tsx`, because the numbers it checks are yours.
- The end-to-end tests (`pnpm test:e2e`), which run the app as built, and their seed (`tests/e2e/helpers/seed.ts`).

Both sign up made-up people at `example.test`, and the end-to-end tests at `example.com` too. A rule that turns those away fails them until it lets them through, under a setting of your own that is on only where the tests run. The end-to-end tests also cancel, remove, change and delete, so the same goes for `sign-up-changes.ts`, and they publish signups, their own and the seed's, so it goes for a publish rule too. They look for the Cancel button and the box for how many spots on the edit page, so the same goes for a `cancelLabel` or a `lockQuantity` in `edit-page.tsx`.
