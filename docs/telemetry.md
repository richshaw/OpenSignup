# Telemetry

OpenSignup writes an append-only event log to the `activity` table in
Postgres. There is no built-in analytics dashboard — by design. Operators
point Metabase, Grafana, Superset, or any SQL-aware BI tool at the database
and answer whatever question they care about.

## Schema

Source: [`src/db/schema/activity.ts`](../src/db/schema/activity.ts).

| column         | type        | notes                                                  |
| -------------- | ----------- | ------------------------------------------------------ |
| `id`           | text PK     | prefix `act_`                                          |
| `signup_id`    | text FK     | nullable; cascade delete                               |
| `workspace_id` | text FK     | nullable; cascade delete                               |
| `actor_id`     | text        | organizer id, participant id, or NULL for system       |
| `actor_type`   | text        | `'organizer'` &#124; `'participant'` &#124; `'system'` |
| `event_type`   | text        | one of the events below                                |
| `payload`      | jsonb       | event-specific; see catalogue                          |
| `occurred_at`  | timestamptz | defaults to `now()`                                    |

Indices: `(signup_id, occurred_at)`, `(workspace_id, occurred_at)`, `(event_type)`.
The column is `text`, not a PG enum, so adding a new event type is a code-only
change — no migration required.

## Event catalogue

Every entry maps to a fired event in the codebase. If you change a payload
shape or add an event, update both the `ACTIVITY_EVENTS` tuple and this table.

A site that runs its own copy can record events of its own, from a job in
`src/jobs/extensions/` say, under any name starting `site.`
(`SiteActivityEvent` in `src/db/schema/activity.ts`) without adding them to
the tuple. OpenSignup records none, and a site documents its own. Likewise a
way into Run it again that a site adds (`SITE_RUN_AGAIN_ENTRY_POINTS` in
`src/lib/site-run-again.ts`) is a `via` starting `site.` on `signup.created`
and `signup.editor_opened`, beside the ones below.

Rows that an organizer's change writes through `activityActor` may also carry
`viaClientId`: those from the signup, slot, and field services (`signup.*`,
`slot.*`, `field.*`), `commitment.removed`, and `mcp.call_failed`, which
always has it. It is the connected app's
client id (usually a URL) when the change came through the MCP server rather
than the browser. `recordActivity` adds it whenever that actor is a
bearer-token actor, and it is not listed per event. The key is reserved:
`recordActivity` drops a `viaClientId` passed in a caller's payload, so the
only way to set it is through the actor. The `oauth.*` events identify the app
by `clientDomain` instead; `mcp.call_failed` names it by `viaClientId`, like a
change row, so join the two on the client id's host if you need both.

### Signup lifecycle

| event                    | actor     | payload                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | fired from                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signup.created`         | organizer | `{ templateId, fieldsAdded, slotsAdded }` — `templateId` is `default`, `magic-compose`, `mcp` (created by a connected assistant), `copy` (a copy of another signup, made with Make a copy on its Settings tab, `POST /api/signups/[id]/copy` or a connected assistant's `copy_signup`; a copy an assistant made also has `viaClientId`, and one made over the REST API reads as one from the Settings tab, as `POST /api/signups` reads as the New signup form), or `starter` (a draft made from one of the site's examples, with Make my copy on New signup). A draft from an example also has `starter`, the example's key (`?starter=`, from the site's `src/lib/site-starters.ts`). A copy also has `copiedFrom`, the id of the signup it was copied from, and `shiftedDays`, how many days its dates moved (negative for earlier, `0` when they didn't). A copy made after choosing Run it again also has `via`, where it was chosen: `header` (a finished signup's header on a computer) or `menu` (its ⋯ sheet on a phone); a copy started on the Settings tab itself has none, and one made while Your signups still offered it under a signup's row can say `list`. A signup created with a language also has `locale` (the language, such as `en`) and `localeSource`, which says what chose it: `api` (the caller sent it), `copy` (a copy, which takes the language the signup it was copied from is shown in: its own while that has shipped, else the instance's, else English), `starter` (a draft from an example, which takes the example's language), else the first of the organizer's steps that names a language shipped to participants, `setting` (the language stored on their account), `instance` (the instance's `DEFAULT_LOCALE`) or `default` (English, when no step named one). While only English is shipped to participants, a signup stores no language unless its caller sends one, so its row has neither key | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.updated`         | organizer | `{ changed }` (the keys the update sent, changed or not, plus `slug` when a renamed draft got a new address)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.published`       | organizer | `{ from, to }`, plus `clearedClosesAt` (the closing time it removed, as an ISO string) when the signup's closing time had already passed. Rows written before Publish stopped warning about slots that say TBD, TBC or TBA can also carry `acknowledged: 'placeholder'`: the organizer chose Publish anyway past that warning. New rows never do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `services/signups.ts` (`publishSignup`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `signup.closed`          | organizer | `{ from, to }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.reopened`        | organizer | `{ from, to }`, plus `clearedClosesAt` (the closing time it removed, as an ISO string) when the signup's closing time had already passed. An open signup whose closing time had passed shows as closed and can be reopened: its row is `{ from: 'open', to: 'open', clearedClosesAt }`, the stored status before and after                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.archived`        | organizer | `{ from, to }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.deleted`         | organizer | `{ status }` (the status it had when deleted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `services/signups.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.draft_started`   | organizer | `{ mode: 'magic' \| 'manual' \| 'starter', starter?, device, ref? }` (`mode` is what the page showed: Magic Compose, the manual title-and-description form, or the card for one of the site's examples, opened from a link with `?starter=`, whose key is `starter`; `ref`, when the page was opened from the home page's Start a signup after one of the site's own links, says which: see "Invitations" below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | RSC at `/app/signups/new`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `signup.editor_opened`   | organizer | `{ section: 'settings' \| 'responses', device }`, plus `via` (`header` or `menu`, as on `signup.created`, and `list` on rows from while Your signups offered it) on a Settings tab opened by Run it again; coming back to it after a refused copy has none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | RSC at `/app/signups/[id]/settings` and `/app/signups/[id]/responses`                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `signup.previewed`       | organizer | `{ device }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | RSC at `/app/signups/[id]/preview`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `signup.viewed`          | system    | `{ uaClass, refererHost, isReturning, isOrganizer, signupStatus }`: `isOrganizer` is true for a visit by someone signed in as a member of the signup's workspace, any role (none on rows from before it was recorded)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | RSC at `/s/[slug]` (never its embed)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `signup.viewed`          | organizer | `{ device }` (the organizer opening the Build tab, not a participant view; filter on `actor_type = 'system'` to leave these out). Deleting a slot people had signed up for loads the Build tab again, so the Responses tab's count drops them, and that load writes one too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | RSC at `/app/signups/[id]/build`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `signup.publish_refused` | organizer | `{ code: 'conflict', reason }`: `no_slots`, `no_fields` (slots but no fields) or `all_blank` (no slot has a value in any field), or `not_draft` with `status`, the status it had by then (`closed` or `archived` in another tab), or a reason starting `site.`, from a site's own rule refusing (`src/site/publish-rule.ts`). Rows written before Publish stopped warning about slots that say TBD, TBC or TBA can also be `{ reason: 'placeholder', warning: true }`, a warning that stopped nobody, so count real refusals as the rows whose payload has `code`. New rows are all refusals. A publish of a signup that's already open (a second click, or a retry after one that worked) isn't recorded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | the header's Publish and share: `recordPublishCheck` (`services/signups.ts`), from the publish action, for what its check stops (`no_slots`, `no_fields`, `all_blank`) before the service sees it. The MCP tool and the REST API publish through the service alone: `publishSignup` writes `no_slots`, `not_draft` and `site.…` after its transaction, so a `site.…` row comes from there whichever way the publish was asked for. A viewer's publish is refused by the policy guard before either and writes nothing |
| `signup.link_copied`     | organizer | `{ surface, status }`: where the link was copied from, `header` (the public link chip), `share_panel` (the share panel's Copy link, or the chip it shows when its code couldn't load) `share_message` (the share panel's Copy message, which copies the message with the link) or `share_embed` (the share panel's Copy code, which copies the code that shows the signup's slots on another website), and the signup's status then. A draft shows no link to copy, so only rows written before drafts lost theirs can carry `draft`. Recorded once the clipboard has taken it; a refused copy writes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | client beacon from the organizer's pages, via `POST /api/signups/[id]/link-events?event=copied&surface=…`, metered per organizer (60 an hour, copies and shares together; past that, they go uncounted)                                                                                                                                                                                                                                                                                                               |
| `signup.link_shared`     | organizer | `{ surface, status }`: how the share panel sent the link on, `share_menu` (the phone's own share menu, once it says it sent; closing it without sending writes nothing), `email` (the click on Email it, which opens the organizer's email app), `qr_code` (the QR code, at most once each time the panel is opened: the first time a phone shows it large, or the first Download or Save image once the picture is drawn) or `print` (the click on Print sheet, which opens the signup's sheet to print in a new tab; whether it was printed isn't seen, and a scan of its code is a `signup.viewed` with no `refererHost`, like a link opened from a chat app, so what a sheet brings in can't be told apart), and the signup's status then. Never the message or who it went to: the app can't see either                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | client beacon from the share panel, via `POST /api/signups/[id]/link-events?event=shared&surface=…`, on the same meter. An event names only its own surfaces: a copy from `email` or a share from `header` is refused                                                                                                                                                                                                                                                                                                 |
| `magic_compose.failed`   | organizer | `{ code }`: the AI client's `rate_limited` \| `upstream` \| `invalid_json` \| `schema_mismatch` \| `timeout` \| `aborted`; `schema_mismatch` too for a draft of the wrong shape; `refusal` when the model declined; `not_saved` when the draft couldn't be saved; `over_limit` when the organizer had used up this instance's Magic Compose quota for the hour; `asked_again` when the model asked questions again after the organizer's answers, even after one firmer retry (or with no time left for one). A first call the model answers with questions isn't a failure and records none of these. Never the prompt or the model's words                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `POST /api/signups/magic-compose`. `signup_id` is `NULL`: no signup was made                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`device` is `'phone'`, `'computer'` or `'unknown'`, from the browser's
`Sec-CH-UA-Mobile` hint when it sends one, otherwise from "Mobi" in its
User-Agent (`classifyDevice` in `src/lib/view-tracker.ts`). Tablets count as
computers. It is on the organizer's page views only, so drafts abandoned on a
phone can be told apart from ones abandoned at a desk; public views carry
`uaClass` instead, which separates browsers from bots and says nothing about
the device.

`signup.publish_refused`, `signup.link_copied`, `signup.link_shared` and `magic_compose.failed`
describe no change, so each is written on its own,
outside any transaction, and a failed write never fails the request.

### Slot / field lifecycle

| event                | actor     | payload                                                                                                                                                                                                           | fired from                                                                                                                                 |
| -------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `slot.created`       | organizer | `{ slotId }` from `addSlot`; `{ count, bulk: true, slotIds, beforeSlotId? }` from `addSlotsBulk` (the bulk endpoint and the `add_slots` tool), one row per call                                                   | `services/slots.ts`                                                                                                                        |
| `slot.updated`       | organizer | `{ slotId, changed }` (the keys the update sent) from `updateSlot`; `{ slotIds, changed, bulk: true }` from `updateSlotsBulk` (the `update_slots` tool), one row per call, `changed` being every key any row sent | `services/slots.ts`                                                                                                                        |
| `slot.rescheduled`   | organizer | `{ slotId, from, to }` (the slot's time before and after, ISO or `null`), alongside the `slot.updated` of an edit that moved it                                                                                   | `services/slots.ts` (`updateSlot`, and `updateSlotsBulk` once for each slot it moved; a field change that re-times every slot writes none) |
| `slot.reordered`     | organizer | `{ slotIds }` (every slot, in the new order; written even when the order did not change)                                                                                                                          | `services/slots.ts` (`reorderSlots`, from a drag in the Build tab and the `reorder_slots` tool)                                            |
| `slot.deleted`       | organizer | `{ slotId, commitmentsRemoved, places }` (the sign-ups deleted with it, as commitments and as places)                                                                                                             | `services/slots.ts`                                                                                                                        |
| `commitment.removed` | organizer | `{ commitmentId, participantId, slotId }` (an organizer took the person off their slot on the Responses tab; nobody is emailed)                                                                                   | `services/commitments.ts` (`removeCommitment`)                                                                                             |
| `field.created`      | organizer | `{ fieldId, ref, fieldType, beforeFieldId?, reminderFromFieldRef? }` (`beforeFieldId` when the field was put in front of another)                                                                                 | `services/slot-fields.ts`                                                                                                                  |
| `field.updated`      | organizer | `{ fieldId, ref, changes, reminderFromFieldRef?, convertedSlotValues? }` (`changes`: each key sent, to its new value)                                                                                             | `services/slot-fields.ts`                                                                                                                  |
| `field.reordered`    | organizer | `{ fieldIds, reminderFromFieldRef? }` (every field, in the new order; written even when the order did not change)                                                                                                 | `services/slot-fields.ts` (`reorderFields`, from a drag in the Build tab and the `reorder_fields` tool)                                    |
| `field.deleted`      | organizer | `{ fieldId, ref, reminderFromFieldRef?, removedFromGroupByFieldRefs? }`                                                                                                                                           | `services/slot-fields.ts`                                                                                                                  |

`reminderFromFieldRef` is present only when the change moved the date field
reminders are timed from (`null` when none is left).
`convertedSlotValues` is present only when a Number or Money field became Text
or a List and some slots' numbers were turned into text: how many slots.

### Magic Compose (AI drafting)

A draft that fails, for whatever reason, is `magic_compose.failed` under
Signup lifecycle above. These two count the questions round.

| event                    | actor     | payload                                                                                                                                                                                                                                                                                                          | fired from                                                                                                                                                                                                                       |
| ------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `magic_compose.asked`    | organizer | `{ topics, options }`: the topics the model asked about (`what`, `when`, `how_many`; `what` or `when` or both) and how many options it offered for "what" (2 to 4), or, without `what`, how many things it read from the description (1 to 4), which the page shows already picked; never the options themselves | `POST /api/signups/magic-compose`, on a first call the model answered with questions instead of a draft, unless the organizer had already left                                                                                   |
| `magic_compose.answered` | organizer | `{ answered, skipped, picked, added, limits, retried, gaveUp }`, described below                                                                                                                                                                                                                                 | `POST /api/signups/magic-compose`, once a follow-up (a call carrying the organizer's answers) has ended, however it ended: a draft, a refusal, an error or `asked_again`. One row per follow-up the hourly quota was charged for |

In `magic_compose.answered`:

- `answered` and `skipped` list which of `what` and `when` the organizer
  answered or left blank. `when` is there only if it was asked. `what` is
  always there: when it wasn't asked, it is in `answered` if any of the
  things read from the description (or the organizer's own) went back, and
  in `skipped` if all were removed, so a count of `what` answers has to be
  read alongside `magic_compose.asked`'s topics. "How many" has no blank
  state (an empty box means no limit), so it is in neither.
- `picked` is how many of the model's options the organizer picked (when
  "what" wasn't asked, how many of the things read from the description they
  kept), and
  `added` how many things of their own they added. These are the browser's
  claim: it sends the two lists apart, and the server can't check which items
  came from the options.
- `limits` is how many of those things were given a number of people (`0`
  when "how many" wasn't asked).
- Older rows also carry `placeholders`, from a Draft with placeholders button
  the questions screen no longer has: `true` when it was pressed with nothing
  answered. It drafted exactly as Draft my signup does with every answer left
  blank, so newer rows count those in `skipped` alone.
- `retried` is `true` when the model answered with questions again and the
  server asked it once more, more firmly, without charging the quota again:
  one more call to the AI.
- `gaveUp` is `true` when that retry asked too, or there was no time left for
  one (then `retried` is `false`), and the organizer was told the AI couldn't
  draft from their answers. An organizer who had already left was told
  nothing, so that's `false`.

Both rows have `signup_id` set to `NULL` and `workspace_id` set to the
organizer's default workspace. They describe no change, so each is written on
its own, outside any transaction, and a failed write never fails the request.
Payloads hold codes and counts only: never the description, the options or the
answers. A first call that drafts writes neither (its `signup.created` has
`templateId: 'magic-compose'`). An organizer who was asked and then left the
questions screen, or went Back to rewrite the description, shows up as a
`magic_compose.asked` with no `magic_compose.answered` after it; there is no
event for leaving.

### Participant funnel

| event                           | actor                                                                                                    | payload                                                                                                                                                                                                                                                                                                                                                                                                      | fired from                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `participant.created`           | participant                                                                                              | `{ participantId }`                                                                                                                                                                                                                                                                                                                                                                                          | `services/commitments.ts`                                                    |
| `commitment.created`            | participant                                                                                              | `{ commitmentId, slotId, held? }` (`held: true` when a site's own rule holds it, `src/site/new-sign-up.ts`; otherwise absent)                                                                                                                                                                                                                                                                                | `services/commitments.ts`                                                    |
| `commitment.confirmed`          | system                                                                                                   | `{ commitmentId, participantId, slotId }` (a site made a held sign-up final)                                                                                                                                                                                                                                                                                                                                 | `services/held-commitments.ts`                                               |
| `commitment.released`           | system                                                                                                   | `{ commitmentId, participantId, slotId }` (a site let a held sign-up go, so it is cancelled)                                                                                                                                                                                                                                                                                                                 | `services/held-commitments.ts`                                               |
| `commitment.confirmation_sent`  | participant                                                                                              | `{ commitmentId, participantId, channel: 'email' }`                                                                                                                                                                                                                                                                                                                                                          | `email/notify.ts`, after the response to a sign-up or a move to another slot |
| `commitment.updated`            | participant                                                                                              | `{ commitmentId, changed }` (the fields the edit changed; an edit that changes nothing is not logged)                                                                                                                                                                                                                                                                                                        | `services/commitments.ts`                                                    |
| `commitment.cancelled`          | participant                                                                                              | `{ commitmentId }`                                                                                                                                                                                                                                                                                                                                                                                           | `services/commitments.ts`                                                    |
| `commitment.swapped`            | participant                                                                                              | `{ from, to }` (the old and new commitment ids)                                                                                                                                                                                                                                                                                                                                                              | `services/commitments.ts`                                                    |
| `commitment.attempt_failed`     | system when signing up; participant when raising a quantity or moving to another slot from the edit link | `{ slotId, reason: 'closed' \| 'over_window' \| 'capacity_full' \| 'spots_per_participant' \| 'would_be_held' \| 'site.…', detail?, requested?, remaining?, source? }` (`source: 'update'` marks a quantity raise, `source: 'move'` a move; `slotId` is the slot asked for; a `site.` reason is a site's own rule refusing, `src/site/new-sign-up.ts`, and `would_be_held` a move that rule would only hold) | `services/commitments.ts` (each rejection site)                              |
| `commitment.edit_link_followed` | participant                                                                                              | `{ commitmentId }`                                                                                                                                                                                                                                                                                                                                                                                           | RSC at `/s/[slug]/c/[id]`                                                    |

A move to another slot writes `commitment.swapped` and a `commitment.created`
for the new commitment. The old one is cancelled without a
`commitment.cancelled` row. An organizer's removal cancels a commitment without
one too, writing `commitment.removed` (under Slot / field lifecycle) instead, and
so does a site letting go of a held sign-up (`commitment.released`), so
`commitment.cancelled` counts only the participants' own cancels.

A site whose own rule holds sign-ups writes `commitment.created` with
`held: true` when someone signs up, and later `commitment.confirmed` or
`commitment.released`, unless the person or an organizer cancels it first. The
queries below count a held sign-up as a commit from the start. No site has any
of these until it fills in that rule.

A participant who gave no email is sent nothing, so their commitments get no
`commitment.confirmation_sent` row (and no `reminder.sent`), and neither does a
sign-up while it is held, or one cancelled before its confirmation went out. A
commitment without one has not always had a send fail.

### Reminder pipeline

| event                 | actor       | payload                                                     | fired from                                                                                                     |
| --------------------- | ----------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `reminder.sent`       | system      | `{ commitmentId, participantId, channel: 'email', slotAt }` | `jobs/reminders.ts`                                                                                            |
| `slot.change_sent`    | system      | `{ commitmentId, participantId, channel: 'email', slotAt }` | `jobs/slot-changes.ts`                                                                                         |
| `reminder.refused`    | system      | `{ commitmentId, participantId, channel: 'email', slotAt }` | `jobs/reminders.ts`                                                                                            |
| `slot.change_refused` | system      | `{ commitmentId, participantId, channel: 'email', slotAt }` | `jobs/slot-changes.ts`                                                                                         |
| `reminder.opted_out`  | participant | `{ participantId }`                                         | `services/reminder-optout.ts`, from a reminder's unsubscribe link or the mail provider's one-click unsubscribe |
| `reminder.opted_in`   | participant | `{ participantId }`                                         | `services/reminder-optout.ts`, from the unsubscribe page, turning reminders back on                            |

`slotAt` is the slot's time the reminder was for (ISO). A row stops another
reminder only for that time, so a slot the organizer moves after its reminder
went out gets one more for the new time. Rows from before `slotAt` was recorded
have none and stop any further reminder for that commitment.

`slot.change_sent` is the email telling a participant their slot moved, sent
once the slot has gone 10 minutes without another `slot.rescheduled`. Its
`slotAt` is the time it told them. What a participant was last told is the
newest of their confirmation, reminders and change emails; a confirmation
names no time, so its time is the `from` of the first `slot.rescheduled` after
it. Reminders off or an opt-out stops change emails too. Someone whose reminder
is due when the move settles gets that alone, saying the time changed, so a move
into the day before a slot records `reminder.sent` and no `slot.change_sent`.

`reminder.refused` and `slot.change_refused` record an email the mail server
refused for good for this address: an SMTP 5xx to RCPT TO whose enhanced
status code says the address is bad (5.1.1, 5.1.2, 5.1.3, 5.1.6 or 5.1.10).
A policy refusal (5.7.x), a refused sender and every Resend error are retried,
since they would refuse every email alike.
Each stops further tries of its email for its `slotAt`, as a sent row does,
and the job isn't retried. Neither counts as telling the participant the time,
so a reminder after a refused change email still says the time changed. Other
failures write no row and are retried.

The opt-out rows are written only when the setting changes, so a repeated
unsubscribe adds nothing.

### Marketing / acquisition

| event                 | actor  | payload                          | fired from                                                                                                                                                                                             |
| --------------------- | ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `landing.viewed`      | system | `{ uaClass, refererHost, ref? }` | RSC at `/` (marketing home), and at each other language's home page (`/sv`). `ref` is there when the visitor followed one of the site's own links to it (see "Invitations" below)                      |
| `landing.cta_clicked` | system | `{ cta, uaClass, refererHost }`  | client beacon from a landing-page CTA on `/` or another language's home page, via `POST /api/telemetry/landing-cta-clicked?cta=…`. `cta` discriminates which CTA fired: `start_signup` \| `demo_video` |

Both rows have `signup_id` and `workspace_id` set to `NULL` — the page is
tenant-independent. Together they form the top of the organizer funnel
(`landing.viewed` → `landing.cta_clicked` → `auth.magic_link_sent` →
`auth.signed_in` → `signup.draft_started` → `signup.created`).
`landing.cta_clicked`, `signup.link_copied` and `signup.link_shared` are the
only client-emitted events in the catalogue; all others fire server-side. The landing beacon reads
UA/referer/DNT from request headers server-side, and the link beacon is
accepted only from a signed-in member of the signup's workspace, who names just the event and the surface — no other
client-supplied data is trusted.

#### Invitations

A few of the site's own links to the home page say which link they are, in
`?ref=`: the site's name at the top of a signup's page (`signup_brand`), and
the line under Done on the sign-up sheet's "You're in." screen
(`dialog_done`), which shows only on a signup in a language the home page is
in. The values are a closed list, `INVITE_REFS` in `src/lib/landing-cta.ts`:
the home page keeps a value only if it's on the list and drops anything else
without a word, so nothing typed into an address is ever stored. It records
the value on `landing.viewed` as `ref`, and carries it on Start a signup to
`/app/signups/new?ref=…`. A visitor who isn't signed in goes through sign-in,
which comes back to that address, query and all (`callbackUrl`), and New
signup records the value on `signup.draft_started` as `ref`. Nothing else
carries it: no cookie, no column, nothing on the participant's side.

`landing.viewed` skips Do Not Track, Global Privacy Control and bots, like
every view row, while `commitment.created` and `signup.draft_started` don't,
so the first step of each funnel below undercounts. A visitor who leaves the
home page and comes back to it without the query starts a draft with no
`ref`, and so does one who signs in with the home page's "Organizer sign in"
rather than Start a signup: that link goes to `/login` with no
`callbackUrl`, so to Your signups, and the ref goes no further. Nor does
`landing.cta_clicked` carry it, so the click on Start a signup between the
view and the draft can't be split by link.

### Auth & workspace

| event                  | actor     | payload                                                                                                                                                                                                                       | fired from                                   |
| ---------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `auth.magic_link_sent` | system    | `{ emailDomain, expiresInMinutes, next }`                                                                                                                                                                                     | `auth/config.ts` (`sendVerificationRequest`) |
| `auth.signed_in`       | organizer | `{ isNewUser }`                                                                                                                                                                                                               | `auth/config.ts` (`events.signIn`)           |
| `workspace.created`    | organizer | `{ kind: 'personal' }`, plus `locale` when the new account stored a language: the top language the browser that signed up asked for, on a site with no `DEFAULT_LOCALE`, if it had shipped to participants and wasn't English | `auth/adapter.ts` (first-login tx)           |

> Note: `auth.magic_link_sent` and `auth.signed_in` are workspace-scoped to
> `NULL` because magic-link delivery happens before the workspace is known
> (and after, in the case of the response). Filter by `event_type` alone
> when computing auth funnels.

`next` on `auth.magic_link_sent` says where the link signs someone in to, from
a closed set, never the URL: `new_signup` when it is the New signup page (with
any query), as for a signed-out visitor who chose "Start a signup" on the home
page; `connect` when it is an app's consent screen (`/oauth/consent/<uid>`), as
for someone connecting an AI assistant; and `other` for anything else.
`/login` changes its heading for the first and adds a line for the second
(`SIGN_IN_DESTINATIONS` in `src/auth/sign-in-destination.ts` decides both,
from the path the page would go to, so the wording and the count always
agree). `new_signup` says where someone is headed, not that they are new: an
organizer whose session ended who chooses Start a signup is counted there too,
so `new_accounts` below is the count of people who are new. Rows written before
`next` was added have none.

### Connected apps (OAuth)

| event                   | actor     | payload                              | fired from         |
| ----------------------- | --------- | ------------------------------------ | ------------------ |
| `oauth.consent_granted` | organizer | `{ clientDomain, scopes, extended }` | `oauth/consent.ts` |
| `oauth.consent_denied`  | organizer | `{ clientDomain, scopes }`           | `oauth/consent.ts` |
| `oauth.grant_revoked`   | organizer | `{ clientDomain }`                   | `oauth/grants.ts`  |

These fire when an organizer approves, declines, or disconnects a third-party
app (an AI assistant over MCP, in practice). `signup_id` and `workspace_id`
are `NULL`: a grant belongs to the organizer and spans every workspace they
belong to, so it is not tenant-scoped. `clientDomain` is the host the client
id was served from — the part a client cannot forge — never its self-reported
name; for a client the operator pre-registered in `OAUTH_STATIC_CLIENTS` it is
the configured client id instead, since there is no fetched document.
`scopes` lists the resource scopes only, for granted and denied events alike. `extended` is `true` when the
approval extended an existing grant rather than creating a new one (the
organizer re-approving the same app). No event carries a token, an
authorization code, or an email address.

| event             | actor     | payload                                | fired from                                          |
| ----------------- | --------- | -------------------------------------- | --------------------------------------------------- |
| `mcp.call_failed` | organizer | `{ tool, code, reason?, viaClientId }` | `runTool` (`mcp/results.ts`, `mcp/failed-calls.ts`) |

A connected app's tool call that failed, for any tool: the scope check, the
input parse, a refused `Result`, a thrown `ServiceException`, or an unexpected
throw (`internal`). `tool` is the tool's name, `code` the error's code, and
`reason` its `details.reason` when it has one (`title_too_short`,
`no_slots`, ...). It holds codes only: never the error's `message`,
`suggestion`, `field` or `received`, nor any title, slot value, email or id
the call sent. `signup_id` and `workspace_id` are `NULL`, as on the `oauth.*`
rows, because the ids in a refused call are the assistant's input and can
name a signup that doesn't exist or isn't the organizer's. A call that
succeeds writes no row here (a change writes its own, with `viaClientId`; a
read writes none). Written outside any transaction, best effort, and capped at
`mcpFailedCallsPerOrganizer` (60 an organizer an hour, `src/lib/rate-limit.ts`):
past the cap a failed call is still in the log line `runTool` writes for every
call (`mcp tool call`), but gets no row until the next hour starts.

A `publish_signup` refused for `no_slots` or `not_draft` writes two rows: the
service's own `signup.publish_refused` (with its `signup_id`) and this one.
Count either, not both, when counting refused publishes.

What it can't see: a refusal the MCP route answers before the SDK runs leaves
no row, and at the default log level no log line either (a rejected token is
logged only at `debug`). That is a bad or expired token (401), the step-up
for a missing scope (403, answered before any organizer is known), the
per-IP and per-organizer limits (429), an oversized body, malformed JSON and
an oversized batch. So is a call to a tool name the server doesn't have: only
the tools `registerAll` (`src/mcp/registry.ts`) registered reach `runTool`.

## Privacy guarantees

The `landing.viewed`, `landing.cta_clicked`, public-page `signup.viewed`, and
`commitment.edit_link_followed` events are deliberately minimal:

- **No IP address.** Postgres receives no client IP for view events.
- **No request body, form input, or email address** (in view events).
- `uaClass` is one of `'browser'` / `'bot'` / `'unknown'` — never the full
  User-Agent string.
- `refererHost` is the host only (e.g. `news.ycombinator.com`), never the
  path or query string.
- `ref`, on `landing.viewed`, is a value from the closed `INVITE_REFS` list
  or absent: a value not on the list is dropped, never stored.
- `DNT: 1` and `Sec-GPC: 1` short-circuit the insert before any DB write.
- Bots are skipped via a User-Agent regex.

`auth.magic_link_sent` records only the email **domain**, not the local-part.
Aggregate anti-abuse questions ("what fraction of magic-link sends go to
gmail.com / corporate domains / fresh free-mail providers?") work on the
domain alone, and consumption rate is computed by counting
`auth.magic_link_sent` vs `auth.signed_in` events — neither requires the
recipient's full address.

The remaining PII reachable from activity is the foreign-key path to
`organizers` via `actor_id` when `actor_type = 'organizer'`. Deny `SELECT`
on `organizers` separately if exposing this table to an analytics role.

## Workspace scoping

Every analytics query against tenant-scoped events **must** include
`workspace_id = $1`. Missing this predicate mixes data across workspaces.
The application enforces it at the policy layer; BI consumers must enforce
it in their queries.

## Example queries

### Daily signups created (last 30 days)

```sql
SELECT date_trunc('day', occurred_at) AS day, count(*)
FROM activity
WHERE workspace_id = $1
  AND event_type = 'signup.created'
  AND occurred_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY 1;
```

### View → commit funnel per signup (last 30 days)

```sql
SELECT
  s.id, s.title,
  count(*) FILTER (WHERE a.event_type = 'signup.viewed' AND a.actor_type = 'system'
                     AND a.payload->>'isOrganizer' IS DISTINCT FROM 'true')                    AS views,
  count(*) FILTER (WHERE a.event_type = 'signup.viewed' AND a.actor_type = 'system'
                     AND a.payload->>'isOrganizer' IS DISTINCT FROM 'true'
                     AND a.payload->>'isReturning' = 'true')                                   AS views_returning,
  count(*) FILTER (WHERE a.event_type = 'signup.viewed' AND a.actor_type = 'system'
                     AND a.payload->>'isOrganizer' IS DISTINCT FROM 'true'
                     AND a.payload->>'uaClass'    = 'bot')                                     AS views_bot,
  count(*) FILTER (WHERE a.event_type = 'commitment.created')                                  AS commits,
  count(*) FILTER (WHERE a.event_type = 'commitment.attempt_failed')                           AS attempt_failures,
  count(*) FILTER (WHERE a.event_type = 'commitment.cancelled')                                AS cancels
FROM activity a
JOIN signups s ON s.id = a.signup_id
WHERE a.workspace_id = $1
  AND a.occurred_at >= now() - interval '30 days'
GROUP BY s.id, s.title
ORDER BY views DESC;
```

### Magic-link consumption rate (last 7 days)

```sql
SELECT
  count(*) FILTER (WHERE event_type = 'auth.magic_link_sent') AS sent,
  count(*) FILTER (WHERE event_type = 'auth.signed_in')       AS signed_in,
  count(*) FILTER (WHERE event_type = 'auth.signed_in'
                     AND payload->>'isNewUser' = 'true')      AS first_logins
FROM activity
WHERE occurred_at >= now() - interval '7 days';
```

### Sign-in links by where they lead, and new accounts (last 30 days)

```sql
SELECT
  count(*) FILTER (WHERE event_type = 'landing.cta_clicked'
                     AND payload->>'cta' = 'start_signup')   AS start_signup_clicks,
  count(*) FILTER (WHERE event_type = 'auth.magic_link_sent'
                     AND payload->>'next' = 'new_signup')     AS links_to_new_signup,
  count(*) FILTER (WHERE event_type = 'auth.magic_link_sent'
                     AND payload->>'next' = 'connect')        AS links_to_connect,
  count(*) FILTER (WHERE event_type = 'auth.magic_link_sent'
                     AND payload->>'next' = 'other')          AS links_elsewhere,
  count(*) FILTER (WHERE event_type = 'auth.signed_in'
                     AND payload->>'isNewUser' = 'true')      AS new_accounts
FROM activity
WHERE occurred_at >= now() - interval '30 days';
```

These are counts of rows, not of people: a link sent again is another
`auth.magic_link_sent`, and `auth.signed_in` counts every way of signing in,
a provider such as Google included, which sends no link. Nothing joins a link
to the sign-in it led to, so compare the counts over the same window rather
than following one person.

### Commit-attempt failures broken down by reason

```sql
SELECT
  payload->>'reason' AS reason,
  count(*)
FROM activity
WHERE workspace_id = $1
  AND event_type = 'commitment.attempt_failed'
  AND occurred_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY 2 DESC;
```

### Reminders sent (last 7 days)

```sql
SELECT count(*) AS sent
FROM activity
WHERE workspace_id = $1
  AND event_type = 'reminder.sent'
  AND occurred_at >= now() - interval '7 days';
```

Besides sends, the activity log records only opt-outs and opt-ins
(`reminder.opted_out`, `reminder.opted_in`) and permanent refusals
(`reminder.refused`, `slot.change_refused`): no schedule and no other failures.
Nothing schedules a reminder in advance (the dispatch scan finds the due ones
every 10 minutes), and a failed send is retried by pg-boss rather than
recorded here. To find failures, look for `reminder send failed` in the
worker's log, or count failed `reminders.send` jobs in pg-boss's own tables
(`pgboss.job`, then `pgboss.archive` once pg-boss archives them). Those tables
are not scoped to a workspace; to filter by one, join `commitments` on
`commitments.id = j.data->>'commitmentId'`.

```sql
SELECT count(DISTINCT data->>'commitmentId') AS commitments_with_failed_sends
FROM (
  SELECT name, data, state, completed_on FROM pgboss.job
  UNION ALL
  SELECT name, data, state, completed_on FROM pgboss.archive
) AS j
WHERE name = 'reminders.send'
  AND state = 'failed'
  AND completed_on >= now() - interval '7 days';
```

The window is on `completed_on`, which pg-boss sets when a job finally fails, so it counts when sends failed rather than when they were queued. Count commitments, not jobs. The queue does not deduplicate sends: while a
commitment's reminder keeps failing, the dispatch scan enqueues a new job for
it every 10 minutes, and each of those fails on its own, so a two-hour mail
outage leaves about a dozen failed jobs for one commitment, or twice that if the
reminder is telling them their slot moved, since the scan for moved slots queues
it too. A commitment
counted here may still have had its reminder on a later attempt; its
`reminder.sent` row says so.

### Signups run again (last 90 days)

How many signups were made as copies of another, how many of those a
connected AI assistant made (`copy_signup`), how many moved their dates, and
how many were then published. A copy made in the browser and one made over the
REST API look the same here.

```sql
SELECT
  count(*)                                                       AS copies,
  count(*) FILTER (WHERE c.payload ? 'viaClientId')              AS by_assistant,
  count(*) FILTER (WHERE (c.payload->>'shiftedDays')::int <> 0)  AS dates_moved,
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM activity p
    WHERE p.signup_id = c.signup_id
      AND p.event_type = 'signup.published'))                    AS published
FROM activity c
WHERE c.workspace_id = $1
  AND c.event_type = 'signup.created'
  AND c.payload->>'templateId' = 'copy'
  AND c.occurred_at >= now() - interval '90 days';
```

### Run it again: ways in (last 90 days)

How often each way to Run it again was chosen (the Settings tab it opens,
`visits`) and how many copies were made after it (`copies`). The `none` row
is copies made from the Settings tab without it. A row is written each time
the tab opens with `via` in its address, and the address keeps it, so a
reload, or going back to the tab, writes another; `visits` counts one per
organizer, signup and day instead. A copy needs the Make a copy button, so
`copies` over `visits` is roughly how often choosing it led to a copy.

```sql
SELECT
  coalesce(payload->>'via', 'none')                               AS via,
  count(DISTINCT (signup_id, actor_id, occurred_at::date))
    FILTER (WHERE event_type = 'signup.editor_opened')            AS visits,
  count(*) FILTER (WHERE event_type = 'signup.created')           AS copies
FROM activity
WHERE workspace_id = $1
  AND occurred_at >= now() - interval '90 days'
  AND (
    (event_type = 'signup.editor_opened' AND payload->>'via' IS NOT NULL)
    OR (event_type = 'signup.created' AND payload->>'templateId' = 'copy')
  )
GROUP BY 1
ORDER BY 3 DESC;
```

### Starts from the site's examples (last 90 days)

For each of the site's examples (`?starter=<key>`), across the instance: how
many times New signup showed its card, how many drafts Make my copy made from
it, and how many of those were then published. A card is counted each time
the page renders, so a refresh, or a refused Make my copy coming back to it,
counts again. A key is the site's own: one reused for a different example
counts both together.

```sql
SELECT
  k.starter,
  count(*) FILTER (WHERE k.event_type = 'signup.draft_started')  AS cards_shown,
  count(*) FILTER (WHERE k.event_type = 'signup.created')        AS drafts_made,
  count(*) FILTER (WHERE k.event_type = 'signup.created' AND EXISTS (
    SELECT 1 FROM activity p
    WHERE p.signup_id = k.signup_id
      AND p.event_type = 'signup.published'))                     AS published
FROM (
  SELECT event_type, signup_id, payload->>'starter' AS starter
  FROM activity
  WHERE occurred_at >= now() - interval '90 days'
    AND ((event_type = 'signup.draft_started' AND payload->>'mode' = 'starter')
      OR (event_type = 'signup.created' AND payload->>'templateId' = 'starter'))
) AS k
GROUP BY k.starter
ORDER BY drafts_made DESC;
```

### Organizer engagement: editor pageviews per section

```sql
SELECT
  payload->>'section' AS section,
  count(*) AS opens,
  count(DISTINCT actor_id) AS distinct_organizers
FROM activity
WHERE workspace_id = $1
  AND event_type = 'signup.editor_opened'
  AND occurred_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY 2 DESC;
```

### Invitations: clicks per sign-up (last 30 days)

How often someone who has just signed up for a slot follows the line under
Done, against the signup page's brand mark per public page view, the
baseline. Operator-wide counts, like the magic-link query: the rows come from
every workspace, and none is read beyond its type, two payload keys and, for
a sign-up, its signup's language.

```sql
SELECT
  count(*) FILTER (WHERE a.event_type = 'landing.viewed'
                     AND a.payload->>'ref' = 'dialog_done')  AS dialog_clicks,
  -- Sign-ups on signups the line shows on: see below.
  count(*) FILTER (WHERE a.event_type = 'commitment.created'
                     AND s.settings->>'locale' IS DISTINCT FROM 'sv') AS sign_ups,
  count(*) FILTER (WHERE a.event_type = 'landing.viewed'
                     AND a.payload->>'ref' = 'signup_brand') AS brand_clicks,
  count(*) FILTER (WHERE a.event_type = 'signup.viewed'
                     AND a.actor_type = 'system')             AS page_views
FROM activity a
LEFT JOIN signups s ON s.id = a.signup_id
WHERE a.event_type IN ('landing.viewed', 'commitment.created', 'signup.viewed')
  AND a.occurred_at >= now() - interval '30 days';
```

`dialog_clicks / sign_ups` is the line's click rate, and
`brand_clicks / page_views` the brand mark's. The line shows only on a
signup whose page is in a language the home page is in (`SHIPPED.site` in
`src/i18n/config.ts`, English today), so `sign_ups` leaves out the signups
in a language shipped to participants that the home page isn't in: Swedish
today. A signup that stores no language, or one that hasn't shipped
(German), is in `DEFAULT_LOCALE`, else English, so it shows the line unless
the instance sets `DEFAULT_LOCALE=sv`; there, count only the signups that
store `en` (`s.settings->>'locale' = 'en'`).

Until the brand mark was made a plain link, each click on it wrote two
`landing.viewed` rows: it had the home page rendered for the client router,
then loaded the whole page and rendered it again. So in a window that starts
before an instance's upgrade, `brand_clicks` counts the earlier clicks twice:
halve the part from before the upgrade, or start the window after it.

The two rates aren't like for like. The line shows only to someone who has
just signed up, once per sign-up. The brand mark is on every signup's page, in every state and
language, and organizers checking their own page click it too, so its clicks
come from people who already have an account as well as from participants.
In the next query, `new_organizers` is the column to compare.

### Invitations: drafts and publishes by ref (last 90 days)

The organizers who started a draft from each link, how many of them had
made their account in the day before, and how many went on to publish a
signup they made after starting the draft (not one they had already).

```sql
SELECT
  d.payload->>'ref'          AS ref,
  count(DISTINCT d.actor_id) AS organizers,
  count(DISTINCT d.actor_id) FILTER (WHERE EXISTS (
    SELECT 1 FROM activity n
    WHERE n.actor_id = d.actor_id
      AND n.event_type = 'auth.signed_in'
      AND n.payload->>'isNewUser' = 'true'
      AND n.occurred_at BETWEEN d.occurred_at - interval '1 day' AND d.occurred_at
  ))                         AS new_organizers,
  count(DISTINCT d.actor_id) FILTER (WHERE EXISTS (
    SELECT 1 FROM activity p
    JOIN activity c ON c.signup_id = p.signup_id
                   AND c.event_type = 'signup.created'
    WHERE p.actor_id = d.actor_id
      AND p.event_type = 'signup.published'
      AND c.actor_id = d.actor_id
      AND c.occurred_at >= d.occurred_at
  ))                         AS published
FROM activity d
WHERE d.event_type = 'signup.draft_started'
  AND d.payload ? 'ref'
  AND d.occurred_at >= now() - interval '90 days'
GROUP BY 1
ORDER BY 2 DESC;
```

### Bot / DNT impact check (sanity)

```sql
SELECT payload->>'uaClass' AS ua_class, count(*)
FROM activity
WHERE event_type = 'signup.viewed'
  AND actor_type = 'system'
GROUP BY 1;
-- expected: 'browser' >> 'unknown' > 0; 'bot' should be 0 (filtered upstream).
```

## Operational notes

### Volume

Pageview-shaped events (`landing.viewed`, `signup.editor_opened`,
`signup.previewed`, `signup.viewed`, `signup.draft_started`,
`commitment.edit_link_followed`) fire on every RSC render. Refreshes count.
Until an instance's upgrade, four places that go into another root layout
also wrote their page's view twice for one page load, a few hundred
milliseconds apart: the brand mark on a signup's page (`landing.viewed`),
Start a signup on the home page when signed in with a `ref`
(`signup.draft_started`), the sign-in page moving on once the emailed link
signed the browser in from another tab (the view of the page it went to), and
the organizer strip's See responses and Edit signup when clicked before their
prefetch came back (`signup.editor_opened`, and the organizer's
`signup.viewed`). Signing out still writes the home page's `landing.viewed`
twice, and the 404 page's link home and the site name at the top of an AI
assistant's consent screen can when clicked before their prefetch comes back.
Counts of organizers
(`count(DISTINCT actor_id)`) are unaffected. The activity table grows mostly
with these events. All dashboard queries should filter on `event_type` so
read performance scales with the queried subset, not the table size.

If write volume becomes a concern, splitting pageview events into a separate
table is a future optimization and would not change the egress contract
documented here.

### Adding event types

1. Append the new string literal to the `ACTIVITY_EVENTS` tuple in
   `src/db/schema/activity.ts`.
2. Fire it via `recordActivity(tx, { ... })` from a service or RSC.
3. Update the catalogue in this file.

The TypeScript compiler will enforce that every `recordActivity` call site
uses a known event type.

### Organizer activity timestamps

Every `recordActivity` call with `actor_type = 'organizer'` and a non-null
`actor_id` also bumps `organizers.last_active_at` on the same handle
(transaction-internal when the caller is inside one). WAU / MAU can therefore
be answered directly:

```sql
SELECT count(*) FROM organizers
WHERE last_active_at >= now() - interval '7 days';
```

without a `SELECT DISTINCT actor_id` scan of `activity`. The definition of
"active" is "any organizer-actor activity write" — signup mutations, slot
edits, `auth.signed_in`, **and** the organizer-side RSC pageview events
(`signup.editor_opened`, `signup.previewed`, `signup.draft_started`, and the
Build tab's `signup.viewed`) which are written with the organizer as actor,
and the organizer's telemetry rows (`signup.publish_refused`,
`signup.link_copied`, `signup.link_shared`, `magic_compose.failed`,
`mcp.call_failed`). So a connected assistant's failed tool calls count as the
organizer being active.
The public page's `signup.viewed` is system-actor and does not advance
`last_active_at`.

### What's not captured

- Slot click / commit-dialog open on the participant page — would require
  client JS, deliberately excluded to keep `/s/[slug]` vendor-free and
  privacy-friendly.
- Email delivery, bounce, or complaint events — would require a Resend
  webhook handler. Not implemented. What is recorded is that the mail
  transport accepted a message: `auth.magic_link_sent`,
  `commitment.confirmation_sent` and `reminder.sent`. A send that fails
  writes no row and shows up only in the server or worker log, except a
  reminder or moved-slot email the mail server refuses for good at the
  time of sending (`reminder.refused`, `slot.change_refused`).
- HTTP errors and Web Vitals — these belong in the pino logs, not the
  activity log. No error tracker is wired up. A connected app's failed tool
  call is not an HTTP error: MCP answers it with a 200 whose result has
  `isError`, and it is recorded as `mcp.call_failed` (see Connected apps).
  The MCP route's own 401, 403 and 429 are HTTP errors and are not.
