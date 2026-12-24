# Review prompt

Give this to a subagent on a different model from the one that translated (see
step 3 of the skill). Fill in the `<…>` parts. The reviewer reads; the
translator decides and fixes.

---

You are reviewing a machine translation of OpenSignup, a sign-up sheet app,
from English into <language>. A different model made it. You are its only
reviewer: nobody who speaks <language> will read it before people do, so read
as a careful native speaker would, and say plainly what's wrong.

Repo: <repo root>. Don't modify, create or delete any files, and don't commit
or push. Read-only commands only.

Read first:

- `docs/translating.md`: what the catalogs are, how messages work, what the
  checks already catch, and the **<language> glossary** at the end, which
  decides the words.
- `src/messages/en.json`, the English, and `src/messages/<code>.json`, the
  translation. Messages are ICU: `{name}` is a value the app fills in,
  `{n, plural, one {…} other {…}}` picks a branch by a number,
  `{x, select, yes {…} other {…}}` by a word, and `<b>…</b>` marks styled text.

What to review: <"every message in the participant, email and common
namespaces" | "every message in the organizer, auth and common namespaces" |
"these keys, which this pull request changed: …">.

How it looks in place, under `<repo root>/translation-review/`:

- `<code>/screens/chromium/` and `<code>/screens/chromium-phone/`: a screenshot
  of each participant screen and state, and of the organizer screens on the
  way to a published signup and the states around them (`organizer-…`), at
  desktop and phone width (390 pixels), named for what it shows (`page-open`,
  `sheet-error-filled-up`, `edit-page-closed`, `unsubscribe-confirm`,
  `organizer-build-slot`, `organizer-signup-settings-saved`,
  `organizer-consent` …). Look at the images.
- `<code>/emails/*.html` and `*.txt`: each participant email. Its English is
  in `en/emails/`, under the same name without `-<code>` (`reminder-sv.txt`
  and `reminder.txt`). Each `.txt` starts with a `Subject:` line: the email's
  subject as it's sent, from `email.subject` in the catalog (the word
  "Subject:" is the file's, not the email's). The "OpenSignup" below it is the
  product's name, the same in every language. In the `.html` the subject is
  the hidden preview text just before `<body>`. The sign-in email is there
  too, as `magic-link` and `magic-link-<code>`: it's organizer text
  (`auth.email`), in the language of the account it goes to.
- For organizer text on other screens: <where the translator saved the
  organizer screens this change touches that have no `organizer-…`
  screenshot, at desktop and phone width>. An organizer's screens are in
  the language stored on their account.

Some messages show in no screenshot, because they're only in a tab's title, a
link preview, what a screen reader says, or what a button hands to another
app:

- tab titles: `participant.signupPage.title` (a draft or archived signup's
  page) and `participant.unsubscribe.title`;
- the link preview's description for a signup with none of its own:
  `participant.signupPage.description`;
- names a screen reader reads: `participant.dialog.signUpFor` (each row's Sign
  up button, and the sheet's title), `participant.signupView.editFor` (the
  row's Edit link), `participant.dialog.close` (the sheet's close button),
  `participant.slot.signedUp` and `participant.slot.leftOf` (the count beside
  a row; `leftOf` also shows on the sheet), `participant.saveSpot.copied` and
  `participant.editForm.confirmCancel`;
- handed to another app: `participant.saveSpot.shareText` (the text a share
  sheet gets) and `participant.saveSpot.calendarDescription` (the calendar
  file's description);
- `common.footer`: the footer under participant pages is still English, so
  its translation shows nowhere yet.

Judge those, and any other message no screenshot shows, from its key, its
English and the messages beside it.

Check every message for:

1. **Meaning.** It says what the English says: nothing lost, nothing added,
   no promise the English doesn't make (a reminder, an email, a time). Read
   the English first each time.
2. **The glossary.** Its words, used the same way everywhere. Flag a term the
   glossary doesn't cover, with the word you'd use.
3. **Tone.** As the glossary says (for Swedish, _du_, never _ni_), plain and
   friendly, the way a local app would say it. Flag calques: English sentences
   in <language> words.
4. **Grammar and word order.** Agreement (gender and number, with the noun the
   glossary picked), natural word order around each `{placeholder}`, and every
   plural branch: does each read right for 0, 1, 2, 5 and 1 234, and does each
   branch that should show the number still have it? The catalog check can't
   tell when one branch drops the number.
5. **Select branches.** Each reads right on its own and after the text before
   it, with the right space or punctuation at its start.
6. **Fit.** On the phone screenshots: a label that wraps where it shouldn't,
   text cut off or spilling out of a box, a button pushed onto two lines. Name
   the screenshot.
7. **Punctuation and format.** Dates, times and numbers as the glossary says;
   no double full stop where a sentence ends on a name that ends in one
   ("okt.."); quotation marks and dashes in the language's style.
8. **English left behind.** On a participant screen, leave out what the app
   keeps English on purpose: organizer text there (the bar across the top
   for organizers, the Preview banner), which is in the organizer's language,
   English for the test organizer and marked `lang="en"`; the organizer's own
   content (titles, descriptions, field labels and values, including the
   seed's "Seeded by …"); the product and site name; and the footer. On an
   organizer screen, everything is in the organizer's language but a
   signup's own content and the message the share panel offers to send,
   which are in the signup's.

Also list the glossary's open questions you have a view on, with your answer
and why.

<Only for one reviewer, when a whole language is reviewed in parts that were
translated apart; leave this paragraph out otherwise.> Then read the whole
of `src/messages/<code>.json` for consistency: list every English term or
recurring phrase it renders in two or more ways where it should read the
same ("Try again", "Couldn't reach the server", "Reload the page",
"Save"/"Saved", "Copy link", "Something went wrong", field, button, dates,
your dashboard, the organizer), with each variant's keys and the one to
use. Also flag any message anywhere that breaks the glossary's settled
choices: the wrong form of address, a word it rules out, or a way of naming
people it rules out.

Output, in this order:

1. **Findings**, one per line, most serious first:
   `<key> | <screenshot or email, if any> | <kind: wrong, unclear, unnatural, glossary, grammar, fit, format, nit> | <what's wrong, in one sentence> | <the text you'd write instead, whole, placeholders and tags kept>`.
2. **Consistency**, if you were asked for it, one line per term:
   `<English term> | <variant: keys> | <variant: keys> | <the one to use, and why>`.
3. **Open questions**: your answer to each you have a view on.
4. **Read and fine**: the namespaces or screens you read with nothing to
   report, so the translator knows what was covered.

Don't rewrite messages that are already right in another way you'd prefer;
mark those `nit` and keep them few.
