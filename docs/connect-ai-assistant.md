# Connect an AI assistant

OpenSignup speaks OAuth 2.1, so any MCP client — the Claude app, Claude Code,
ChatGPT, or something you wrote yourself — can ask for access to your
organizer account. You approve the request in your browser, and you can take
the access away again at any time.

The same steps, for organizers, are in the app's help at
`/help/connect-an-ai-assistant`.

The address of the MCP endpoint is always your instance's URL with
`/api/mcp` on the end:

```
https://<your-instance>/api/mcp
```

On the public instance that is `https://opensignup.org/api/mcp`.

## What an assistant can do

Once connected, an assistant can work on your signups the way you would in
the browser:

- **See** your workspaces, your signups, and each signup's fields and slots,
  including how many places are taken.
- **Create** a signup with its fields and slots in one go. It starts as a
  draft: participants cannot see it until you publish it, though other people
  in the same workspace can. It starts in your language for new signups, as
  one you make in the browser does, unless the assistant names a language
  OpenSignup offers for signups (English or Swedish). Your language is the
  one stored on your account (the one you chose in Settings, or, on a site
  with no default language, your browser's language when you created the
  account, if OpenSignup offers it and it isn't English), else your site's
  default, else English.
- **Copy** a signup to run it again, as **Make a copy** on its Settings tab
  does: a new draft in the same workspace with the same description, tags,
  fields, slots and settings, under the title the assistant gives, else the
  original's. Given a first date, which can be today or later but not a day
  that has passed, every date in the slots moves by the same number of days,
  so the earliest falls on it; times, and dates typed into a text field, stay
  as they are. Nobody who signed up comes along, nor the
  closing time, and the signup copied doesn't change. Its participants get the
  language the original's participants get, whatever your own language. A copy
  counts against the same hourly limit as a new signup.
- **Change** a signup: title, description, tags, closing time, fields, slots,
  and its settings: whether people must give an email address, whether
  reminders go out, how slots are grouped, how many hours before its start a
  slot stops taking sign-ups, which date field reminders are timed from, and
  the signup's language. An assistant sees the language as saved, and can
  set it to one OpenSignup offers for signups (English or Swedish) or clear
  it, so the signup follows your site's default language.
- **Publish, close, reopen, archive, or delete** a signup, and close or reopen
  one slot.

Try: "Build me a snack rota for six Saturday games starting the first
Saturday in October, two families per game." Then: "Publish it and give me the
link to share." Next season: "Copy the snack rota for the spring games,
starting the first Saturday in March."

An assistant cannot see who has signed up. Names and email addresses sit behind
a separate permission that no assistant receives by default (see below), and
even with it there is no tool that returns them yet.

Your role in each workspace still decides what it can do there. In a workspace
where you are a viewer, an assistant can read your signups but cannot create or
change anything, exactly as you cannot.

Every change an assistant makes is recorded with the app that made it, so the
record can always tell your own edits from the assistant's. A call that fails
is recorded too, with the app, the tool and the error's code, and none of what
the call sent (up to 60 an hour for each organizer; past that, only the server
log has them). There is no page that shows you that history yet.

## Connecting

Menu names change between releases; if the wording below does not match what
you see, look for whatever the app calls a custom connector or MCP server and
give it the URL above.

**Claude app** — Customize → Connectors → **Add** → **Add custom connector**,
then name it and paste the MCP endpoint URL. Keep the sign-in settings Claude
detects. Under **OAuth client**, _Use Claude's published identity_ is the one
that works here (it is a client ID metadata document); _Register automatically_
needs dynamic registration, which this server does not offer. On Team and
Enterprise plans an Owner adds the connector under Organization settings →
Connectors, and each member then chooses **Connect** next to it under
Customize → Connectors. Claude opens a browser window for you to sign in and
approve, either when you add it or the first time it is needed, depending on
the sign-in setting.

**Claude Code** — add the server, then authenticate:

```bash
claude mcp add --transport http opensignup https://<your-instance>/api/mcp
```

Then run `/mcp` inside Claude Code and pick the OpenSignup server to start the
sign-in. A browser window opens for approval.

**ChatGPT** — on the web, go to Plugins, choose the plus button, then **Add
custom MCP server**. Name it, paste the URL, set authentication to OAuth, tick
the risk acknowledgement and choose **Create as a plugin**. OpenAI's help
centre says the current Plugins experience needs no developer mode, while its
Apps SDK and developer-mode guides still say to turn it on; if **Add custom MCP
server** is missing, turn on developer mode in ChatGPT's settings. Under
**Advanced OAuth settings** the registration method should read Client ID
Metadata Document (CIMD); this server offers no dynamic registration, so if it
reads anything else, pick CIMD. `/api/mcp` answers 401 to any request without a
token, so expect the consent screen as soon as ChatGPT tries to list the tools. Then
install the plugin, and type `@` and choose it in each message that should use
it. On a Business workspace only an admin or owner can create it; on Enterprise
or Edu an admin can, or can give members the **Create plugins with MCPs**
permission.

Whatever the client, the flow is the same: you land on OpenSignup, sign in if
you are not signed in already, and see a consent screen.

## What you are approving

The consent screen leads with the website the app comes from, such as
`claude.ai`. OpenSignup checks that part for you. The app picks its own name,
so the name is shown next to the website, never instead of it. Only allow an
app if you trust the website. (If whoever runs your OpenSignup site set an app
up for you with `OAUTH_STATIC_CLIENTS`, there is no website to check, and the
screen shows the name they gave it.)

A connected app acts as _you_, so it can only see and change what you can. If
you belong to more than one workspace, it can reach all of them, with the same
role you have in each.

An app can ask for these permissions. You allow everything it asks for, or
nothing:

| Permission                                                       | What it unlocks                                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- |
| See your signups and their slots                                 | Reading: workspaces, signups, fields, slots, and how full each slot is |
| Create and edit signups                                          | Everything that changes a signup, including publishing and deleting    |
| See who has signed up, including their names and email addresses | Participant contact details (no tool returns them yet)                 |

The third one is deliberately harder to get. It is not advertised to clients,
so an app does not receive it by default — it has to ask for it explicitly,
and when it does, the consent screen flags it in amber and says: _participants
gave these details to you, not to this app. Only approve if you are
comfortable with that domain handling them._ Take that at face value. An app
you did not grant it to cannot read participant details at all.

Allow and Don't allow carry equal weight on the screen. Declining sends the
app an `access_denied` answer and connects nothing.

## How long access lasts

- The token an app actually uses expires **15 minutes** after it is issued and
  is then renewed automatically.
- A renewal is good for **30 days** of inactivity before it lapses.
- Nothing survives past **90 days from the moment you approved it**. After
  that the app has to ask again.

Approving an app you already connected keeps the connection you have, with any
new permissions added. It doesn't restart the 90 days. Renewing never gives
an app a permission you did not approve.

## Disconnecting

Click your email address in the organizer header to open **Settings**, then **Connected apps** (`/app/settings/connected-apps`).
Each connection shows the domain, the name the app reports, the permissions
you approved, when you approved it, when it was last used, and when it
expires.

Disconnect deletes the approval and every renewal token under it straight
away, so the app can get no new access. A token it was already holding keeps
working until it expires, which is at most 15 minutes — tokens are verified
without a database lookup, so there is no way to cut one short. The page says
the same thing where you click the button.

## For self-hosters

There is nothing to configure. The authorization server is always on and
derives everything from `AUTH_URL`:

- **`AUTH_URL` must be correct**, and in production it must be **HTTPS**. The
  OAuth issuer, the discovery documents, and the resource the tokens are bound
  to are all built from its origin, so a wrong value breaks every client.
  Plain HTTP is accepted only on loopback, for local development.
- **Node 22.12 or later** (the floor in `package.json`). The `oidc-provider`
  library needs it, and the `Dockerfile` and CI moved to Node 22 for this reason.
- Signing keys generate themselves on first use and live in the database, so
  every instance behind a load balancer verifies the others' tokens and a
  redeploy does not disconnect anyone.
- To rotate the signing key (say, because a database backup that holds it
  leaked):
  1. Run `pnpm oauth:keys rotate` (in the Docker setup,
     `docker compose exec web pnpm oauth:keys rotate`). It adds a key and
     lists the active ones, newest first, with each one's id.
  2. Restart every web instance. An instance signs with the newest key there
     was when it first handled an OAuth request (a sign-in, a token refresh
     or discovery) after it started. One that handled any before the rotate
     keeps signing with the old key until it restarts.
  3. Wait 16 minutes (the access-token lifetime, plus the 15 seconds of
     clock skew the verifier allows), so every token the old key signed has
     expired.
  4. Run `pnpm oauth:keys retire <kid>` with the old key's id. It refuses
     while no newer key has been signing for that long, which catches a
     forgotten restart, though it can only see that one instance has moved
     to the new key, not that every one has. An instance you didn't restart
     would go on issuing tokens with the retired key, and they would fail.
     Every instance stops trusting the retired key within 5 minutes, when it
     next re-reads the keys, with no restart.

  If the old key leaked, don't wait: after steps 1 and 2, run
  `pnpm oauth:keys retire --force <kid>`. Whoever holds a leaked key can sign
  tokens of their own, so the cost of retiring it at once is worth paying:
  real tokens it signed in the last 15 minutes fail, and each connected
  assistant refreshes once to get a new one. `--force` still refuses the
  newest key.

  Nobody is disconnected: assistants refresh their tokens on their own. The
  provider's own JWKS endpoint keeps listing the retired public key until the
  instance restarts; nothing here reads it to verify tokens.

Discovery is served at `/.well-known/oauth-authorization-server` (and the
identical `/.well-known/openid-configuration`) plus
`/.well-known/oauth-protected-resource`. Endpoints live under `/api/oauth/`.

Clients identify themselves with a Client ID Metadata Document: the
`client_id` is an HTTPS URL that OpenSignup fetches. Dynamic client
registration is off. A document that lists `none` in
`token_endpoint_auth_methods_supported` (as ChatGPT's does) is treated as a
public client, even when its `token_endpoint_auth_method` names another
method such as `private_key_jwt`. A document that names or lists a
shared-secret method (`client_secret_basic`, `client_secret_post` or
`client_secret_jwt`) is refused, even when it lists `none` too.

### Clients that cannot use a metadata document

Set `OAUTH_STATIC_CLIENTS` to a JSON array to pre-register them. This is what
you want for the MCP Inspector, or for a client with a fixed `client_id` and
no document to serve:

```bash
OAUTH_STATIC_CLIENTS='[{"client_id":"mcp-inspector","client_name":"MCP Inspector","redirect_uris":["http://localhost:6274/oauth/callback"]}]'
```

Static clients are public clients: no secret, PKCE required, and redirect URIs
matched exactly — except loopback addresses, where any port matches, as RFC
8252 requires for native apps.

Each static client may also set `"application_type": "web"` for a hosted client. The default, `native`, matches loopback redirect URIs on any port, which desktop MCP clients rely on.
