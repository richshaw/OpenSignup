# Writing help pages

Help pages live in the app at `/help`, so every OpenSignup site has them. They
are written once, here in the repository, and each site fills in its own name
and contact details.

This guide is for anyone writing or changing a help page, including an AI
assistant drafting one. Read the voice rules in the design system first
([Content fundamentals](../design-system/README.md#content-fundamentals)):
calm, plain, sentence case, "you", no hype, no emoji. Everything below adds to
those rules; nothing here replaces them.

## Who is reading

An organizer who has not used OpenSignup before. Picture a parent setting up
snack duty on their phone between other jobs. They want to finish a task, not
learn the product.

- Write so a 12-year-old could follow it.
- Use short sentences. One idea per sentence.
- Use everyday words: "choose", not "select"; "change", not "modify"; "show",
  not "display".

## One task per page

- The title is the task, in the reader's words: "Let more than one person take
  a slot", not "Capacity". Start it with a verb.
- The page's words are in the catalog, `site.help.articles.<key>` in
  `src/messages/en.json` (its `key` is beside its slug in
  `src/help/articles.ts`). The `summary` is one short sentence for the list
  on `/help`. The `description` is what search results and link previews show:
  110 to 160 characters, saying what the page helps with.
- The first paragraph says what the reader will have when they finish.
- Then the steps. Then anything they might want to know afterwards.
- Keep each numbered list to about seven steps. If a task needs more, break it
  into sections with their own headings, or split it into two pages and link
  them.

## Steps

- Number the steps. One action per step.
- Name each button, link, box or message exactly as it appears on screen, in
  bold, using the `Ui` component: `<Ui>{UI.publish}</Ui>`. The walkthrough test
  finds every one of these by name, so if the screen changes, the test fails
  and points at the page.
- Some buttons show only an icon. Describe the icon in plain words ("the three
  dots", "the copy button") and don't bold it. Put its hidden name in the `UI`
  list anyway, so the walkthrough can find it.
- Say where to find it when it is not obvious: "at the top of the page".
- When a phone shows it somewhere else, say so in the same step. For example,
  on a phone **Publish and share** is at the bottom of the screen, and
  **Preview** is behind the three dots.
- Don't write "click" or "tap". Write "choose": it works for a mouse and a
  finger.
- Steps inside another company's app, like an AI assistant, name its menus in
  plain text, not bold: the walkthrough can't check them. Say before those
  steps that the names can change.

## Words

Use these words, the same way every time, and give each one only this meaning.
Explain each one the first time a page uses it.

| Say                | Meaning                                                       | Don't say                               |
| ------------------ | ------------------------------------------------------------- | --------------------------------------- |
| signup             | the page people sign up on                                    | sheet, form, event, list                |
| slot               | one thing people can sign up for                              | row, item, entry, question              |
| spot               | one place in a slot; a person can take more than one          | place, seat, space, sign-up             |
| field              | a detail every slot has, like its date                        | column, attribute                       |
| draft              | a signup that isn't published yet; nobody else can see it     | (don't use it for an AI's first go)     |
| publish            | the one-time step that takes a draft to open                  | go live, launch, activate               |
| published          | no longer a draft, whether open or closed                     | (don't use it to mean open)             |
| open               | a signup people can sign up on now                            | live, published                         |
| closed             | a signup nobody new can sign up on; everyone keeps their spot | (don't use it for a full slot)          |
| people who sign up | anyone taking a slot                                          | users, customers, members, participants |
| your site          | the OpenSignup site the reader is on                          | the instance, the server                |

A signup starts as a draft. Publishing it makes it open, and from then on
closing and reopening take it between open and closed. So say **open** when
you mean people can sign up now, and **published** only when you mean it's no
longer a draft: a closed signup is published, but it isn't open. Don't call a
signup "live". The status beside its title says open, and open pairs with
closed and with **Close signup** and **Reopen signup**. **Publish and share**
and the green **Published** in the panel it opens keep the word, because they
are about the step itself.

Don't call what one person holds a "sign-up": beside "signup" it reads as the
same word spelt two ways. Say their spot, or say what they did ("they signed
up"). Write "sign-up" only directly before a noun ("sign-up sheet",
**Sign-up form**), never on its own. This goes for screens, emails and tool
descriptions as well as help pages.

The box for spots is called **Spots** on screen. Bold that name when you mean
the box, and say "spots" everywhere else. The design system allows
"participants" in the product; help pages say "people who sign up", which is
plainer.

Leave out technical words: slug, token, workspace ID, API, database. The page
about connecting an AI assistant is the one place terms like MCP are allowed,
and it explains them.

## Say what happens next

- Tell the reader what people who sign up will see.
- When a step sends an email or shows something to other people, say so in
  that step, before they do it.
- When something can't be undone, say so before the step, not after.

## Works on every site

Help pages ship with the code, so they run on every OpenSignup site, not just
opensignup.org.

- Never write a site address or a contact email into the text. Use
  `INSTANCE_NAME` and `SUPPORT_EMAIL` from `src/lib/site-config.ts`.
- When the reader has to copy an address on your site, like the one an AI
  assistant needs, put it in a `CopyText` block and build it from
  `APP_ORIGIN`, so each site shows its own.
- Some features are switched on by the person who runs the site (for example,
  drafting a signup from a description). Write "if your site offers…" and
  cover the path that always works.
- Describe what the product does now. No "coming soon".

## Facts come from the code

Any number or list that the code decides is imported, not typed. "Reminders go
out 24 hours before" reads `REMINDER_LEAD_HOURS`; a button name reads the
page's `UI` list. Then the page changes when the code does.

## Other languages

Help is translated like the rest of OpenSignup: by the `translate` skill,
from messages in the catalog, never from a copy of the page per language.
An article marked `translated` in `src/help/articles.ts` keeps its whole
text in the catalog, one message per sentence, so it reads in each language
at `/<code>/help/<slug>` once that language ships to the site's pages. Every
article is, but "Put a signup on your website", whose text is still English
only. A new article is translated from the start: its text goes in the
catalog, never typed into its `.tsx`, and the same pull request translates it
into every language with a catalog. `new-article.mjs` adds its `.tsx` to
`TRANSLATED` in `eslint.config.mjs`, beside the other translated articles, so
the lint fails on English typed there.

- Write the English in `src/messages/en.json`, and in the same pull request
  run the `translate` skill for every language (`--audience site`). The
  catalog check fails a translation whose English changed.
- On-screen names go into a message as values inside `<ui>` tags, never typed:
  each language's page prints its own screen's names (`uiNamesIn`).
- Names from another app's screen, like Claude's Connectors, stay as that app
  shows them, in English: keep them in the article's `.ui.ts` (as
  `OTHER_APPS` in `connect-an-ai-assistant.ui.ts`), not in the catalog, and
  pass them inside `<app>` tags, which render `OtherApp`. It marks them as
  English, and the no-English check on translated pages leaves them out.
- The style checks below read English. Other languages follow their glossary
  in `docs/translating.md` (its "Help pages" lines), and its review.
- Each language has its own screenshots, taken by the same walkthrough in
  that language, under `public/help/<code>/<slug>/`.

## Screenshots

- Only from the walkthrough test, which uses made-up data. Never from a real
  site, and never with a real name or email in it.
- Crop to the part that matters, not the whole page.
- Every screenshot needs alt text that says what it shows ("The New signup
  page with a title filled in"). Don't start it with "Screenshot", "Image" or
  "Picture".
- Where a screenshot would show this test server's address, the walkthrough
  swaps in a stand-in (`your-site.example`), since every site's address
  differs.
- Refresh them with `pnpm help:screenshots` after a change to the screens they
  show.

## What the checks catch

`pnpm test` (`src/help/articles.test.tsx`) reads every help page as a reader
sees it and fails on:

- "user", "simply", "just", "easy", "click", "tap", "please note", "note that",
  "instance", "go live", "launch", "is live", "coming soon" (and their other
  forms, like "launched", "easiest" or "live signup"), technical words (slug,
  token, API, database),
  exclamation marks and emoji, in the text or in alt text
- a sentence longer than 25 words
- a title or heading in Title Case. Words inside an on-screen name keep their
  capitals, and so do short acronyms like CSV.
- a site address, or any email other than the site's support email, in the
  text, alt text or a link. Text in a `CopyText` block isn't prose, so the
  other checks skip it, but any web address in it must start with the site's
  own address (`APP_ORIGIN`)
- bold text that isn't an on-screen name in `<Ui>`, or a `<Ui>` name that isn't
  in the page's `UI` list
- a screenshot with no alt text, alt text that starts with "Screenshot",
  "Image" or "Picture", a missing image file, or a width and height that aren't
  half the file's size

`pnpm test:e2e` runs each page's walkthrough, which follows the steps by the
same names. CI runs both on every pull request.

The checks can't tell whether a page is clear or true. Read it out loud, and
follow it once on a real screen, before you open the pull request.

## Adding a page

`node .claude/skills/help-pages/scripts/new-article.mjs <slug> "<Title>" "<Summary>"`
starts the files for steps 1, 2 and 4 and does step 3 for you, leaving a TODO
for the page's `description`. The files contain TODOs, which fail the checks until the page is finished. AI agents: the `help-pages` skill in `.claude/skills/` covers the
whole process, reviews included.

1. Put the page's on-screen names in `src/help/articles/<slug>.ui.ts`, and
   beside them, in `FROM_CATALOG`, the key of each one's message in
   `src/messages/en.json`: `src/help/ui-names.test.ts` fails when a message
   is reworded and the name isn't, and each other language's page prints
   the name from that message.
2. Write the page's text in `src/messages/en.json`, under
   `site.help.articles.<key>` beside its title, one message per sentence,
   with on-screen names as values in `<ui>` tags; and the page that prints
   it in `src/help/articles/<slug>.tsx`, following the existing ones.
3. Add it to `HELP_ARTICLES` in `src/help/articles.ts` (`translated: true`),
   its title, summary and description to `site.help.articles` in
   `src/messages/en.json`, and the page to `HELP_BODIES` in
   `src/help/bodies.tsx`, and add its addresses to the sitemap test in
   `src/lib/seo.test.ts`. Run the `translate` skill (`--audience site`) for
   every language with a catalog.
4. Write its walkthrough in `tests/e2e/help/`, clicking through the same steps
   by the names in the `UI` list, once in each language with a catalog.
5. If the page has pictures, run `pnpm help:screenshots` (it needs the same
   setup as `pnpm test:e2e`) and set each `Screenshot`'s width and height to
   half the file's size. They are taken at double size so text stays sharp.
6. Run `pnpm lint && pnpm typecheck && pnpm test` and the walkthrough.

When a pull request changes a screen that a help page describes, update the
page, its walkthrough and its screenshots in the same pull request.
`node .claude/skills/help-pages/scripts/affected-articles.mjs` lists the pages
your branch's changes might touch.
