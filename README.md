<p align="center">
  <img src="docs/assets/logo.png" width="80" alt="OpenSignup logo" />
</p>

<h1 align="center">OpenSignup</h1>

<p align="center">
  <strong>Ad-free, open-source sign-up sheets. No accounts for participants — ever.</strong>
</p>

<p align="center">
  <a href="https://opensignup.org"><strong>Use it free at opensignup.org →</strong></a>
  <br />
  No credit card. Publish a signup in minutes.
</p>

<p align="center">
  <img src="docs/assets/example-signup.png" width="600" alt="A public OpenSignup sheet titled 'U9 Soccer Snack Duty' with six date slots, capacity counters, and Sign up buttons" />
</p>

Coordinate snack rotations, potlucks, volunteer shifts, and carpools. Made for school parents, coaches, and community organizers who are tired of ad-soaked signup tools.

## Why OpenSignup

- **No accounts for participants.** People click a link, pick a slot, and they're done.
- **Ad-free, structurally.** The code is AGPL-3.0 open source — "we won't bait-and-switch you" is enforced by the license, not a pricing page.
- **Slots, not forms.** Each signup has its own fields (text, date, time, number, or a list of choices). Slots stop taking people when they're full. Participants can get a reminder email the day before, and an email if the organizer moves their slot to a new date or time.
- **Self-hostable.** One Docker Compose file runs everything. The only outside service you need is email.
- **Works with AI assistants.** Organizers can connect Claude, ChatGPT, or any MCP client to create and manage signups. See [`docs/connect-ai-assistant.md`](docs/connect-ai-assistant.md).
- **In English and Swedish.** Each organizer picks their own language, and each signup has one, for its page and its emails. The home, help and legal pages are English. To add a language, see [`docs/translating.md`](docs/translating.md).

## Run it locally

You need Node 22.12 or later, pnpm (`corepack enable` installs it), and Docker.

```bash
git clone https://github.com/richshaw/OpenSignup.git && cd OpenSignup
cp .env.example .env.local
docker compose up -d   # Postgres on :5433
pnpm install
pnpm db:migrate
pnpm dev               # http://localhost:3000
```

Open `http://localhost:3000` and sign in with any email address. Nothing is sent: with `EMAIL_TRANSPORT=console`, the sign-in email is printed in the `pnpm dev` terminal.

Reminders and the emails about moved slots need the worker. Run it in a second terminal:

```bash
pnpm worker
```

## Self-host

The easiest way to run your own OpenSignup is Docker Compose. It runs the web app, a background worker and a Postgres database, and it prepares the database for you. There is no ready-made image yet, so Compose builds one from the source code. The first build takes a few minutes.

1. Copy the example settings:

   ```bash
   cp .env.example .env
   ```

2. Open `.env` and fill in:
   - `POSTGRES_PASSWORD`: a password for the database, for example the output of `openssl rand -hex 24`. Do not use the `$` character.
   - `AUTH_SECRET`: a random string of 32 characters or more, for example the output of `openssl rand -hex 32`.
   - `AUTH_URL` and `NEXT_PUBLIC_APP_URL`: the address people use to open your site, for example `https://signups.example.org`.
   - The branding values in [Branding your instance](#branding-your-instance).
   - The email settings. Organizers sign in with a link that we email to them, so you need working email to sign in. For most email providers, set `EMAIL_TRANSPORT=smtp`, fill in the `SMTP_` values, and set `EMAIL_FROM` to an address your provider lets you send from. To use Resend instead, set `EMAIL_TRANSPORT=resend` and `RESEND_API_KEY`.

   With Compose, you do not need to change `DATABASE_URL`. Compose connects the app to its own database. To use a Postgres database you already run instead, set `EXTERNAL_DATABASE_URL`. Compose still starts its own database, which the app then does not use, so you still need `POSTGRES_PASSWORD`.

3. Start OpenSignup:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```

   To show the commit you're running in the site footer, put `GIT_COMMIT_SHA` in front:

   ```bash
   GIT_COMMIT_SHA=$(git rev-parse HEAD) docker compose -f docker-compose.prod.yml up -d --build
   ```

The site runs on port 3000. To use a different port, set `PORT` in `.env`. If people open the site on that port, put the port in `AUTH_URL` and `NEXT_PUBLIC_APP_URL` too. Compose does not set up HTTPS, so for a public site put a reverse proxy (for example Caddy or nginx) in front of it. The app reads a visitor's address from the last entry of `X-Forwarded-For`, which Caddy, and nginx with `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`, add for you; behind another kind of proxy, set `CLIENT_IP_HEADER` (see `.env.example`). Without a proxy, a visitor can choose the address the per-IP limits on signing up and signing in see.

When you change `.env`, run the same command again. Values that start with `NEXT_PUBLIC_` are built into the app, and `--build` picks up the new ones.

Organizers can connect AI assistants with no extra setup, as long as `AUTH_URL` is your site's HTTPS address. See [For self-hosters](docs/connect-ai-assistant.md#for-self-hosters).

### Optional features

These are off until you set them:

- **Sign in with Google**, as well as by email link: set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. `.env.example` says how to get them.
- **AI drafting**: an organizer describes their signup in their own words and gets a draft to edit. Set `LLM_BASE_URL` and `LLM_MODEL`, and `LLM_API_KEY` if your provider needs one. Any OpenAI-compatible service works, including Ollama.

### If something goes wrong

- To see what happened, read the logs: `docker compose -f docker-compose.prod.yml logs migrate web worker`.
- If the logs say `password authentication failed`, the database still has the password it first started with. Put that password back in `POSTGRES_PASSWORD`. On a new install with no data to keep, you can instead start again with an empty database: `docker compose -f docker-compose.prod.yml down -v`. This deletes all data.

### Other ways to run it

You can run the image from the `Dockerfile` on any container host, or run the app directly with **Node 22.12 or later** and your own Postgres. Either way, set `DATABASE_URL` to your database, for example `postgres://signup:password@localhost:5432/signup`. A role that owns an empty database is enough. From the source code, run `pnpm install` first.

Then you run three parts:

- `pnpm db:migrate`, before the first start and after each update. It prepares the database.
- The web app: `node server.js` in the image, or `pnpm build` and then `pnpm start` from the source code. `pnpm start` doesn't read `PORT` from `.env`, so for a port other than 3000 run `PORT=8080 pnpm start`.
- `pnpm worker` (from the source code, `NODE_ENV=production pnpm worker`), which sends reminders and the emails about moved slots, and deletes expired data such as old sign-in codes. It runs next to the web app, as a second process. Run exactly one: two workers can send the same email twice. To give it background jobs of your own, see [`src/jobs/extensions/`](src/jobs/extensions/README.md).

All settings are environment variables, listed in `.env.example`. For Fly.io, start from `fly.example.toml`.

### Branding your instance

The footer and the privacy, terms and cookies pages show your details, not the OpenSignup project's. They come from these values:

- `NEXT_PUBLIC_INSTANCE_NAME`: the name of your site (required)
- `NEXT_PUBLIC_SUPPORT_EMAIL`: the email address people can contact (required)
- `NEXT_PUBLIC_SOURCE_URL`: where people can get the source code, as the AGPL-3.0 license (§13) requires (required, must be https). If you changed the code, point it at your fork. If not, leave it as it is.
- `NEXT_PUBLIC_GOVERNING_LAW`: the jurisdiction for your terms of service (required)
- `NEXT_PUBLIC_OPERATOR_NAME`: your name or organisation, shown as the data controller (optional; without it the pages say "the operator of this instance")

If a required value is missing, the build stops with an error. That is on purpose: a failed build is better than a site that shows someone else's contact email or jurisdiction. Local development (`pnpm dev`) is the exception: it shows placeholders such as "OpenSignup (dev)" instead, so you can [run it locally](#run-it-locally) before you fill these in.

These values are built into the app, so they must be set when you build it. Setting them only when the app starts (for example with `docker run -e`) is too late:

- **Docker Compose**: put them in `.env`. Compose passes them to the build.
- **`docker build`**: pass each one as `--build-arg NEXT_PUBLIC_INSTANCE_NAME=…`, and `NEXT_PUBLIC_APP_URL` the same way.
- **Fly.io**: copy the template (`cp fly.example.toml fly.toml`) and set your values under `[build.args]`. Git ignores `fly.toml`, so your settings stay out of the repository. `fly secrets` only apply when the app starts, so they do not work here.
- **Local development** (`pnpm dev`): put them in `.env.local`. Next.js reads it each time it starts.

`DEFAULT_LOCALE` sets your instance's language, for an instance that serves one language community. It accepts `en` and `sv`. It also accepts `de`, but that does nothing yet: German isn't finished, so the site stays in English. Any other value stops the app: the reminder worker exits at startup, and every page that needs the database fails with an "Invalid environment" error. Set to `sv`, it puts everything that has no language of its own in Swedish at once: every signup that stores none, which includes every signup made before signups had a language, and every organizer whose account stores none, with the sign-in pages and the sign-in email. So an instance that set `sv` before Swedish shipped turns Swedish with the upgrade that ships it. While it's set, a new account stores no language and follows it until its organizer chooses another in account Settings. Left unset, a new account stores its browser's top language if it has shipped and isn't English (so Swedish, today), and everything with none stored is in English. Each new signup stores the language it starts in, so a later change to `DEFAULT_LOCALE` moves only the signups made before that release. Give the web app and the reminder worker the same value, or a signup's pages and its reminders can be in different languages; Docker Compose gives both the same `.env`. The table in [docs/translating.md](docs/translating.md#an-organizers-language) shows each case.

Unlike the values above, `DEFAULT_LOCALE` is read when the app starts, so changing it needs a restart, not a rebuild:

- **Docker Compose**: put it in `.env`.
- **Fly.io**: put it under `[env]` in `fly.toml`, or set it with `fly secrets set DEFAULT_LOCALE=…`.
- **Other container hosts**: pass it when the container starts, for example with `docker run -e DEFAULT_LOCALE=…`.
- **Local development** (`pnpm dev`): put it in `.env.local`.

`EMBEDS_ENABLED` decides whether other websites may show a signup inside their own pages. Each signup has an address for that, `/s/<slug>/embed`, which is the only page on your instance another site may put in an `<iframe>`. It shows the slots and the places left, and its Sign up buttons open the signup's own page in a new tab, so nobody signs up inside the frame. It's on unless you set `EMBEDS_ENABLED=false`, which makes those addresses show "not found". Like `DEFAULT_LOCALE`, it's read when the app starts.

`SLUG_SUFFIX_LENGTH` sets how many random characters end a new signup's public link (`/s/<title>-<suffix>`), from 5 to 32. Each character adds 5 bits: unset, it's 5, enough to tell two signups with the same title apart, but not enough to keep a link from being guessed. An instance whose signups should be reachable only by people who were sent the link can set 26, for 130 bits. Links already made keep theirs. It's read when the app starts, too.

To link pages of your own from the footer of every page, list them in `src/lib/footer-links.ts`. This one is a code change, not an environment variable. The file holds only that list, so your copy merges cleanly when you update.

To offer example signups that organizers can start from, list them in `src/lib/site-starters.ts` (a `SignupStarter` each: a key, the language its words are in, a title, its fields and its slots), and link to `/app/signups/new?starter=<key>` from your own pages. That page then shows the example with **Make my copy**, which makes the organizer a draft of their own from it, with nobody signed up and its dates moved to at least a week ahead, on the same days of the week. OpenSignup lists none, so until you do, nothing changes. `pnpm test src/lib/site-starters.test.ts` checks each one makes a signup every check accepts. Like the footer list, the file holds only that list, so your copy merges cleanly.

If your site does more than the OpenSignup software does, such as sending an email of its own, say so on the privacy page by filling in `src/lib/privacy-additions.ts`: the date your sections last changed, written YYYY-MM-DD, and one or more sections, each with a heading, paragraphs of plain text saying what you collect or send, an item for "Why we use your data" (what it's for, and what allows it), and one for "How long we keep it". The page shows the sections under "Added on this site", lists each section's reason and retention with its own, points to the sections wherever it would otherwise read as the whole story, and shows the later of its own date and yours as "Last updated". A date that isn't a real day stops the build. Like the footer list, the file holds only that value, so your copy merges cleanly. It covers the privacy page only: the cookies page has no place for cookies of your own. Anything you add is something you, as the site's operator, decide to do and are responsible for. Like any change to the code, it also means pointing `NEXT_PUBLIC_SOURCE_URL` at where your copy's code can be read, if your site is open to other people.

To run background jobs of your own, such as an email your site sends, add them in `src/jobs/extensions/`, and put the words people read in `src/messages/extensions/`, translated like OpenSignup's. Neither folder holds anything of OpenSignup's, so your copy merges cleanly. [Extending OpenSignup](docs/extending.md) walks through one, an email to an organizer whose signup has filled up, from its words to its tests, and covers what else a site can add: activity events of your own, named `site.…`, ways into Run it again of your own in `src/lib/site-run-again.ts`, and the card a participant's unsubscribe link opens on. [The jobs folder's README](src/jobs/extensions/README.md) explains each field of a job.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). To report a security issue, see [`SECURITY.md`](SECURITY.md).

## License

[AGPL-3.0](LICENSE). Contributors keep the copyright on their contributions and license them under the same terms. If you run a modified version of OpenSignup as a network service, the AGPL requires you to offer its source code to your users. See the [AGPL FAQ](https://www.gnu.org/licenses/agpl-3.0.html) for details.
