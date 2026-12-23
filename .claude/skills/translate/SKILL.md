---
name: translate
description: Translate OpenSignup's text into a language, or bring a language up to date after its English changed, then have a different model review the result from screenshots and rendered emails. Use when asked to translate OpenSignup, add a language, fill in or fix sv.json (or any src/messages catalog), review a translation, or update translations; and in any pull request that changes src/messages/en.json, since each shipped language has to be updated in the same pull request.
---

# Translate

OpenSignup has no human translators. A language is translated by a Claude
session following this skill, and checked by a different model, which reads
the result in context: screenshots of every participant screen, of the
organizer screens a change touches, and the rendered emails. The four steps
below are the same for a whole language and for one changed sentence.

A language has two audiences, translated alike: participants (a signup's
pages and emails, in the signup's language) and organizers (the organizer
app, the sign-in pages and email, and the screen that connects an AI
assistant, in the organizer's own language, stored on their account). It
launches for both at once, so both must be complete.

Read `docs/translating.md` before you write a word. It explains the catalogs,
how to write ICU messages (plurals, selects, tags, numbers), what the checks
catch and what they miss, and holds the glossary for each language. The
glossary decides the words; follow it, or change it in the same pull request
and say why.

## Get set up

Translating needs only the JSON, but steps 2 and 3 need the app: the checks,
a production build and the e2e specs. Follow the `run-opensignup` skill
(`.claude/skills/run-opensignup/SKILL.md`) for Postgres, `.env.local` and
migrations. In Claude's cloud container:

```bash
pg_isready -h localhost -p 5433 || service postgresql start
pnpm install --frozen-lockfile && pnpm db:migrate
```

## 1. Translate what's missing or stale

List what needs doing, namespace by namespace:

```bash
pnpm exec tsx .claude/skills/translate/scripts/to-translate.mjs <code>
```

`<code>` is the language's code, as its catalog is named (`sv` for Swedish).
It compares `src/messages/<code>.json` with `en.json` in the participant
namespaces (`participant`, `email`, `common`), using the language's record of
the English each message was translated from
(`src/i18n/translated-from/<code>.json`, "Stale translations" in the guide),
and lists each message as:

- **missing**: English has it and the translation doesn't;
- **stale**: its English has changed since it was translated, so it may still
  say the old thing. It shows the English it was translated from (`en was`)
  beside the English now: translate the difference;
- **unrecorded**: translated, but the record doesn't say from which English.
  Read it against the English now;
- **extra**: the translation has a key English doesn't; delete it;
- **unneeded**: the record has an entry for a message English or the
  translation no longer has; marking (below) drops it.

List the organizer namespaces (`organizer`, `auth`, `common`) the same way,
with `--audience organizer`:

```bash
pnpm exec tsx .claude/skills/translate/scripts/to-translate.mjs <code> --audience organizer
```

Then translate what both lists name in `src/messages/<code>.json`, one
namespace at a time, from `en.json`. A key with an `extensions` section
(`organizer.extensions.digest.subject`) is a site's own message, not
OpenSignup's: the list names its file, `src/messages/extensions/<code>.json`,
and you translate it there, from `src/messages/extensions/en.json`, by the
same rules. Marking it writes its record to
`src/i18n/translated-from/extensions/<code>.json`.

- Keep the keys in `en.json`'s order, and `pnpm format` the file after.
- Keep every placeholder, tag and select branch, with the same names. Move
  them to wherever the sentence reads naturally.
- Give each plural the branches the language's grammar needs (CLDR's plural
  categories), with the number in every branch that should show it. Move
  words into the branches when they agree with the number.
- Keep the spaces at the start of a select branch; they join two sentences.
- Write `{n, number}`, not English's `{n, number, ::group-off}`, unless the
  glossary says otherwise.
- Use the glossary's words, its tone and its punctuation. Translate the
  meaning, not the words: a calque that reads as English in disguise is a
  finding waiting to happen.
- Watch the length of buttons and labels. Some sit in fixed boxes 80 pixels
  wide (the row's Sign up button, the sheet's Spots box).
- Keep the English's form. Where English uses a short form ("max", "e.g.",
  "etc."), use the language's usual short form, not the full word, so every
  language says the same kind of thing in the same place.
- A refusal is worded from its code and `details.reason` (`ErrorReason` in
  `src/lib/errors.ts`), each a message of its own (`organizer.errors.code.*`,
  a screen's `refusal.*`, `participant.errors.*`). The API's own `message`
  stays English for developers and is never translated.
- Never edit `en.json` to suit a translation in the same step. If the English
  is wrong or can't be translated well, change it on purpose, as English, and
  say so in the pull request.

Once every listed message is done, mark them as translated from today's
English. `to-translate.mjs` ends with the command, naming the sections it
listed:

```bash
pnpm exec tsx .claude/skills/translate/scripts/mark-translated.mjs <code> participant.dialog email.reminder
```

It writes the English `en.json` has now into
`src/i18n/translated-from/<code>.json` for each message in those sections
that `<code>.json` translates, leaves the
rest of the record alone, and drops entries nothing needs. Name a section
only once every message `to-translate.mjs` listed in it is done; name single
keys (`participant.dialog.done`) otherwise. A stale message whose translation
still fits its new English (an English typo fix, say) is marked without
changing it, once you've read the two together. Never mark a message you
haven't translated or read, and never edit the record by hand: the catalog
check believes it. Commit the record with the translation.

## 2. Run the checks

```bash
pnpm test src/i18n src/email
pnpm lint && pnpm format:check && pnpm typecheck && pnpm knip && pnpm test
```

The first line runs the catalog check, the two formatters' comparison and the
email tests; the second is what CI runs. A catalog check line reads
`<language> <key>: <what's wrong>`: fix the message it names. A message
"the same as English" is translated, unless it rightly reads as the English
does: then list it, with why, in `sameAsEnglish` in
`src/i18n/testing/language-rules.ts`. For a language
in `SHIPPED`, that includes every stale or unrecorded message: translate it
and mark it. For one that hasn't shipped, the catalog test only warns about
those, and the warning doesn't show in an agent's test output (vitest hides a
passing test's output from agents), so run `to-translate.mjs` again instead:
it should list nothing you meant to do. If you changed `en.json`, run
`pnpm build` (or `pnpm dev`) once so `src/messages/en.d.json.ts` is rewritten,
and commit it.

For labels in fixed boxes, also run the layout specs on the built app (below):
`tests/e2e/slot-row-layout.spec.ts` and `tests/e2e/translated-organizer.spec.ts`,
which measure every language with a catalog. The other e2e specs pick the
language up too; run `tests/e2e/translated-signup.spec.ts` once the
participant namespaces are done, and `translated-organizer.spec.ts` once the
organizer ones are, since both fail on English left on a page.

## 3. Have a different model review it in context

Make what the reviewer reads. With no dev server running:

```bash
pnpm build
pnpm translation:screenshots -c .claude/skills/run-opensignup/playwright.container.config.ts
```

Leave out the `-c …` part outside Claude's cloud container: it points
Playwright at the Chromium installed there. The command writes, under
`translation-review/` (gitignored):

- `<code>/screens/chromium/*.png` and `<code>/screens/chromium-phone/*.png`:
  each participant screen and state `tests/e2e/translated-signup.spec.ts`
  checks, and the organizer screens (`organizer-…`) that
  `tests/e2e/translated-organizer.spec.ts` and `organizer-language.spec.ts`
  go through, at desktop and phone width, for every language with a catalog;
- `en/emails/*.html` and `<code>/emails/*.html`, with a `.txt` of each
  that starts with the email's subject: every participant email and the
  sign-in email, from `scripts/lib/email-samples.ts`.

The organizer screens are the ones an organizer goes through to make a
signup (Your signups, New signup and Magic Compose's first screen, the Build
tab, its Fields dialog and a slot's editor, the share panel, Responses and
account Settings), and the screens and states around them: Publish's check,
the share chip, closing a signup and a closed one, the banner on a draft
Magic Compose made, its hourly-limit error (where `LLM_BASE_URL` is set), a
signup's Settings tab (saved, its delete question and a refusal), Responses'
remove question and the table after a removal, Connected apps (empty and
with an app), the consent screen, the Preview banner, the strip on the
signup's own page, the note on your own draft, and the card for a signup
that can't be found. For organizer text on other screens, take the screens
the batch changes by hand, at desktop and phone width, from an account that
stores the language (as `createOrganizerIn` in
`tests/e2e/helpers/organizer-language.ts` makes one), and tell the reviewer
where they are.

To take them with the `run-opensignup` driver, run it with `DRIVER_LOCALE`
set to the language (`DRIVER_LOCALE=sv-SE node .claude/skills/run-opensignup/driver.mjs`)
and sign in with an address that has no account yet: its first sign-in
stores that language. The native date and time boxes don't follow it: they
keep the browser's own language, so don't count them as checked.

Open a few of the images yourself first, to be sure they show what they say.
If a spec fails on `rate_limited` after several runs in an hour, empty the
`rate_limits` table in your own database and run it again.

Then start the reviewer as a subagent with the Agent tool, **on a model other
than your own** (set the tool's `model`; your system prompt names yours), so
the review isn't the translator marking its own work. Give it the prompt in
`references/review.md`, with its `<…>` parts filled in. If your Agent tool has
no `model` setting, start a separate cloud session for the review instead
(`create_session` with a `model`, on your pushed branch). `translation-review/`
isn't in git, so that session starts without it: have it follow "Get set up",
then run `pnpm build` and `pnpm translation:screenshots` as above, before it
reviews.

## 4. Fix what it finds, and list it in the pull request

Check each finding against the English and the glossary before you change
anything: reviewers are sometimes wrong. Then:

- fix the messages, and run step 2's checks again. A fix needs no marking:
  the record holds the English, which hasn't changed;
- re-take the screenshots if a fix could change how something fits;
- if a finding changes a glossary word, change the glossary in
  `docs/translating.md` and every message that uses the word, in the same pull
  request;
- don't change English to settle a translation finding without saying so.

In the pull request, add a section listing every finding: the key, what the
reviewer said, and what you did (fixed, with the new text; or not, and why).
Name the model that reviewed (or say "a different model" where your own
instructions keep model names out of pull requests). Matters of taste you
didn't take go in the glossary's open questions, so the next pass sees them.

## When English changes

A pull request that changes English text people read changes it in `en.json`,
and in the same pull request runs this skill for every language in `SHIPPED`
(`src/i18n/config.ts`), for the audience whose namespaces it changed: until
each changed message is translated again and
marked, the catalog check fails it as stale. For a language with a catalog
that hasn't shipped yet (German and French, today), do it too, so the language stays
ready to launch. A one-line change still gets the review; give the reviewer
just the changed keys and the screens they show on.

A pull request that deletes or renames an English message deletes or moves
its translations, as the catalog check asks, then runs `mark-translated.mjs
<language>` for each language, naming the new key for a rename, so the
record drops the old one.

## Adding a language

A whole language is a glossary and some 700 messages. "Adding a language" in
`docs/translating.md` says which files and tables it touches; this is the
order of the work, as German's first pass (#1060) taught it.

1. **Find out what the language's own sites say, then ask the owner.**
   Before any word, search the web, in that language, for its sites for
   helper lists, bring lists and shift sign-ups, and note what they call the
   list, a slot, signing up and cancelling, and whether they address people
   formally. Don't go from memory: German's first plan assumed schools and
   clubs say _Sie_, and all but two of twenty German sites say _du_. Then
   bring the owner the choices that are theirs, with that evidence: the form
   of address, the word for a signup and for a slot, how to word people whose
   gender the sentence doesn't know (German and French give nouns, and French
   participles, a gender), and any word that would mean something else on
   another screen (German's _Anmelden_ is signing in, so participants
   _eintragen_). Also ask them to settle what earlier languages left open for
   every language, in the other glossaries' "Open questions" (German's 3, a
   language's name inside a sentence).
2. **See what the app puts into its sentences.** Run

   ```bash
   pnpm exec tsx .claude/skills/translate/scripts/language-facts.mjs <code>
   ```

   It prints, in the language, what the app's own code formats and drops into
   a message: its plural categories (French has a third, `many`, so every
   plural needs a branch for it), a slot's date (if one ends in a full stop,
   no sentence may end on a slot's name), times, numbers, the durations
   behind `{duration}` and `{wait}`, the languages' names, and an organizer's
   field label inside a sentence. Then read the code behind each placeholder
   the glossary will wrap: German found that an organizer's field label was
   lowercased in two places, where the guide knew of one. A gap is a code
   change in the same pull request, with a row in a table every language has
   (as `CAPITALIZES_NOUNS` in `src/i18n/config.ts`), so the next language
   can't miss it.

3. **Write the glossary with a second opinion.** Draft it yourself while a
   subagent on a different model drafts its own, without seeing yours, from
   the same reading (the Swedish and German glossaries' English columns are
   the list of terms, and their notes are what review taught). Compare the
   two: take the better reasoned where the language decides, and bring the
   owner the rest. Check every row that wraps a value the app formats against
   step 2's output: German's "läuft in {duration} ab" broke on "7 Tage". Give
   the language its `LANGUAGE_RULES` entry for what a pattern can catch.
4. **Translate in batches by area.** The participant text first (it's what
   `translated-signup.spec.ts` walks), then the organizer text by screen: the
   Build tab, dashboard and sign-in; Magic Compose; a signup's tabs,
   Responses, sharing and Settings. Organizer batches can run at once as
   subagents, each told to read the glossary and the participant text already
   done, to write its sections to a file of its own, and to list every term it
   chose that the glossary doesn't cover. Merge them, make those terms agree,
   and add them to the glossary. Judge each batch by the catalog check
   (`pnpm test src/i18n`), which parses ICU properly, not by a script of your
   own.
5. **Run the layout specs after the first batch**, not at the end:
   `slot-row-layout.spec.ts` once the participant text is in,
   `translated-organizer.spec.ts` once the organizer text is. A language
   longer than English overflows fixed boxes (German's "Geschlossen" in a
   slot's row, "Wird gespeichert…" beside the Build tab's Fields button). The
   fix is a shorter word, recorded in the glossary with why, or a layout fix
   that helps every language (the header's crumbs now shorten with an
   ellipsis, because "Einstellungen" ran into "Hilfe").
6. **Review each batch** as step 3 says, with a reviewer per area, and give
   one of them the consistency read in `references/review.md` over the whole
   catalog: batches translated apart drift.
7. **Keep the pull request short-lived.** Every change to `en.json` that
   reaches `main` while it's open needs translating before it merges (German's
   met two in an hour). Merge `main` in, run `to-translate.mjs` for both
   audiences, translate and mark what it lists, and merge soon after the
   review.

The tests pick the language up from its catalog, with nothing written for
it: the e2e specs, the layout checks, the screenshots and the email samples
all run for every language with one. A table that keeps something per
language fails naming itself until you give it the new language's entry:
`KEEP_IT_PRIVATE` in `pnpm test`, and `inSentence` and `CAPITALIZES_NOUNS` in
`pnpm typecheck` ("Adding a language" in the guide). The e2e no-English check
fails on a page that shows one of its English words, naming the catalog's
messages that write it: translate each, and add the word to
`SHARED_WITH_ENGLISH` only if the language really says it, never for a
message left in English. Its launch (adding it to `SHIPPED.participant` and
`SHIPPED.organizer` together: a language launches for participants and
organizers at once) is a pull request of its own, for the owner to approve.

## Report

Say which namespaces you translated, how many messages, what the checks said,
which model reviewed, and each finding with what you did about it. Name
anything you couldn't check: a message no screenshot shows (judge it from its
key and its English), or a screen the e2e spec doesn't reach.
