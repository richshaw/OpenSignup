# A site's own messages

These catalogs are empty in OpenSignup. They're for a site that runs its own copy, a clone or a fork it updates from here, and adds things of its own that people read: an email its worker sends (see [`src/jobs/extensions/`](../../jobs/extensions/README.md)), say, or a page of its own. Files here are files OpenSignup never changes, so updating your copy never conflicts with your words. [Extending OpenSignup](../../../docs/extending.md) shows them in use, in an email a site's own job sends.

## Adding messages

Put each message under the `extensions` section of the namespace whose audience reads it, written out in full, in `en.json` first:

```json
{
  "organizer": {
    "extensions": {
      "digest": {
        "subject": "Your week: {count, plural, one {# sign-up} other {# sign-ups}}"
      }
    }
  }
}
```

Then translate it into each other language's file here (`sv.json`, `de.json`), with the `translate` skill, as for any message.

The translator lays these into the catalog of the same language, so in code a site's message is like any other:

```ts
const t = getServerTranslator(locale, 'organizer.extensions.digest');
t('subject', { count });
```

- **Where they go.** Under `<namespace>.extensions`, and nowhere else: OpenSignup's own catalogs never use that section name, so the two never meet. The namespace says who reads it and in what language, as it does for OpenSignup's messages (`AUDIENCE_NAMESPACES` in `src/i18n/config.ts`): `organizer` is in the organizer's language, `participant` and `email` in the signup's, `site` on the home and help pages.
- **Types.** `pnpm dev` and `pnpm build` write `en.d.json.ts` beside `en.json`, which types each message's arguments, as `src/messages/en.d.json.ts` does for OpenSignup's. Commit it.
- **Checks.** The catalog check (`pnpm test src/i18n`) checks them with the rest: placeholders, plurals, completeness in each language that has shipped, unused messages (the words for a refusal, under `extensions.errors` and `organizer.extensions.publish`, count as used: see [`src/site/`](../../site/README.md)), and the record of the English each was translated from, which for these is in `src/i18n/translated-from/extensions/`. It also fails a message here outside an `extensions` section.
- **Languages.** Every language with a catalog has a file here, even an empty one, because the translator imports each. A language added to OpenSignup brings its own empty file.
