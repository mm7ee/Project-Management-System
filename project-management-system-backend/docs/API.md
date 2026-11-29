# Project Management System (PMS) API reference

PMS's API is the one its own pages use. Other systems reach it with a **personal API token**.

## Tokens

- **Making one:** in PMS, go to **Settings → Security & privacy → API tokens**. Name the token after what will
  use it, choose **Read only** or **Read and write**, and choose when it expires (7 to 365 days).
- **Copy it at once.** PMS keeps only a hash, so the token is shown once.
- **Who may make them:** your role needs "Use personal API tokens". By default that's every role except Standard
  user.
- **Revoking:** you can revoke your own tokens, and an administrator can see and revoke anyone's. A revoked or
  expired token stops working at once.

Send the token in the `Authorization` header:

```
GET /api/items?system=<project id>&state=open
Authorization: Bearer pms_3f9c…
```

Tokens start with `pms_`. Tokens made before the rename start with `pulse_` and keep working until they expire.

- **Who it acts as:** a token acts as its owner, with the owner's permissions and visibility rules. A developer's
  token sees only their own items, and no token sees an item at a security level its owner isn't in.
- **Which workspace:** a token reaches **only the workspace it was made in**, with the owner's role there, even if
  the owner belongs to other workspaces too. It stops working if the owner leaves that workspace, or the workspace
  or organisation is archived or suspended. To work in two workspaces, make a token in each.
- **Read tokens** may only `GET`.
- **Rate limit:** up to **120 requests a minute** per token. Over that, PMS answers `429` with
  `{"error": …, "code": "rate_limited", "retryAfter": <seconds>}`.
- **Never with a token:** accounts and sign-in (`/api/me…`, `/api/logout…`, `/api/users…`), tokens
  (`/api/tokens…`), settings (`/api/settings/…`), view-only links, integrations and webhooks.
- **Activity log:** every change made with a token is logged as its owner, marked with the token's name.

Errors come back as JSON, `{"error": "…"}`, with a 4xx status:

| Status | Meaning |
| --- | --- |
| 400 | The request isn't valid |
| 401 | The token is missing, expired or revoked |
| 403 | Not allowed |
| 404 | Not found, not visible to the token's owner, or in another workspace or organisation (these look the same) |
| 429 | Over the rate limit |

## Organisations and workspaces

PMS holds several organisations, each with its own workspaces (for example Projects, HR, Finance). Everything the
API returns belongs to **one organisation and one workspace**: the one your session has open, or the one a token,
view-only link or portal link was made in. Nothing from another workspace or organisation is ever returned, counted
or changed, and asking for it by id or key gives `404`, the same as something that doesn't exist.

- **Keys:** project keys, and so item keys such as `INFRA-12`, are unique within an organisation. Another
  organisation may use the same key for its own project.
- **Signing in:** `POST /api/login` takes `{ organization, username, password }`, where `organization` is the
  organisation's code (`omnicontact`), in any capitals. Every refusal reads the same, whether the code is unknown,
  the organisation is suspended, the username isn't in it, or the password is wrong. A correct sign-in returns
  `{ ok, workspace, workspaces }`, your own workspaces only; with more than one, choose with `POST /api/me/workspace`.
  Someone in no workspace gets `403`, `code: "no_workspace"`, after the right password only.
  `POST /api/password/forgot` takes `organization` the same way. Without a code, a username used in only one active
  organisation still signs in (for older scripts).
- `GET /api/data` includes `tenant`: `{ organization: { id, name, code }, workspace: { id, name, key },
  workspaces: [{ id, name, key, role }], orgAdmin }`. `workspaces` lists the ones you belong to (empty for links).
- `GET /api/me/workspaces` returns the same `tenant` object (signed-in people only, not tokens or links).
- `POST /api/me/workspace` with `{ "workspaceId": "…" }` switches the open workspace without signing in again.
  Membership is checked on every switch: a workspace you don't belong to, in your organisation or another, is
  `404`. Signed-in people only.
- `PUT /api/settings/workspaces` (the old workspace list) is refused with `409`, `code: "workspaces_managed_by_org"`:
  workspaces are managed in Organisation settings.

## Work items

- **`GET /api/items`** returns a page of work items, `{ items, total, offset }`.
  - **Filters:** `system`, `type` (EPIC, STORY, TASK, BUG, SUBTASK; comma-separated), `status`, `priority`,
    `assignee` (a user id, `me` or `none`), `reporter`, `label`, `component`, `source` (`internal`,
    `client_request`, `service_desk`), `parent`, `state` (`open` or `done`), `due` (`overdue` or `week`), `q`
    (words).
  - **Sorting:** `sort` (`key`, `updated`, `created`, `priority`, `due`, `status`, `summary`, `type`) and `dir`
    (`asc` or `desc`).
  - **Paging:** `offset`, and `limit` up to 100.
- **`GET /api/items/{KEY-12}`** returns one work item, with its links, children, watchers, time logs, status
  history, custom fields, security level, the GitHub development links and, for a service desk request, the
  request.
- **`POST /api/items`** creates a work item.
  - **Required:** `systemId`, `summary`.
  - **Optional:** `type`, `description`, `priority`, `assignee`, `parent`, `labels`, `component`, `storyPoints`,
    `originalEstimate` (minutes), `startDate`, `dueDate`, `securityLevel` (a level id you belong to), and
    `customFields` (`{ "<field id>": value }`).
  - **Custom field values:** text, a number, `YYYY-MM-DD`, a user id, an option id, or a list of option ids for a
    multi select. Required custom fields must be given.
- **`PATCH /api/items/{KEY-12}`** changes any of the fields above. A status change is a workflow move, so it needs
  `status` and, where the move asks for one, `comment`.
- **`POST /api/items/{KEY-12}/transitions`** makes a workflow move: `{ transitionId }` or `{ to }`, plus
  `comment` and `fields`. **`GET /api/items/{KEY-12}/transitions`** lists the moves you may make.
- **`GET /api/items/{KEY-12}/comments`** reads the comments (`offset`, `limit`).
  **`POST /api/items/{KEY-12}/comments`** adds one: `{ body }`. On a service desk request, `"public": true` makes
  it a reply the customer sees.
- **`DELETE /api/items/{KEY-12}`** deletes an item, if your role may.

## Workflows, item types and templates

Changes need `manage_workflows` in the open workspace. A workflow belongs to a workspace (`workspaceId`), or it is
one of the organisation's templates (`workspaceId: null`, `template: true`).
- **Templates:** everyone can read and copy them. Only Organisation Administrators change them; anyone else gets `403`,
  `code: "template_read_only"`.
- **Another workspace's workflow:** `404`.

- `GET /api/workflows` → `{ workflows, statuses, workspace, projects, itemTypes, usage, canEditTemplates }`.
  - `workspace` is the id of the workflow this workspace uses.
  - Each workflow has `version` (the latest published) and `draftSavedAt` if there's a draft.
- `POST /api/workflows` `{ name, copyFrom?, template? }`: a copy for this workspace. With `template: true`
  (Organisation Administrators), a new organisation template.
- **Drafts:**
  - `GET /api/workflows/:id/draft` → `{ draft | null, published, savedBy?, savedAt? }`
  - `PUT /api/workflows/:id/draft` `{ name, description, statuses: [{ id, initial }], transitions: [{ name, from, to, rules }] }`:
    checked and kept; nothing changes yet.
  - `DELETE /api/workflows/:id/draft` discards it.
- `POST /api/workflows/:id/publish` `{ moves?, note? }`: the draft becomes the workflow and is kept as a new version.
  - Work items in a status the draft takes out need a place to go: without `moves` (`{ "<status>": "<status>" }`), the
    reply is `409`, `code: "needs_moves"`, `statuses: [{ id, name, count }]`.
  - The first publish also keeps the workflow as it was, as version 1.
  - `PUT /api/workflows/:id` (the whole workflow, with `moves?` and `note?`) still publishes straight away.
- **Versions:**
  - `GET /api/workflows/:id/versions` → `{ versions: [{ version, note, publishedBy, publishedAt, statuses, moves }] }`
  - `GET /api/workflows/:id/versions/:n` → the version
  - `POST /api/workflows/:id/versions/:n/restore` `{ moves? }` publishes it again as a new version. Versions are never
    changed.
- `DELETE /api/workflows/:id`: only when no workspace, project or item type uses it.
- `PUT /api/workflow-assignments` `{ workspace?, projects?: { <id>: workflowId | null }, itemTypes?: { <typeId>: workflowId | null }, moves? }`:
  - Which workflow this workspace, each project and each item type uses.
  - An item follows its type's workflow, else its project's, else the workspace's.
  - Items whose workflow changes keep their status if the new workflow has it; otherwise `moves` applies, as for
    publishing.
- **Statuses:**
  - `POST /api/statuses` `{ name, category }` adds to the organisation's list.
  - `PATCH` and `DELETE /api/statuses/:id`: a status another workspace's workflow (or a template) uses can only be
    renamed or recategorised by an Organisation Administrator, and can't be deleted (`code: "status_shared"`).
- **Item types:**
  - `GET /api/item-types` → `[{ id, name, base, description, active, workflowId, builtIn, items }]`.
  - `base` is the kind (`EPIC`, `STORY`, `TASK`, `BUG`, `SUBTASK`): where the type sits in the hierarchy and on boards.
  - `POST /api/item-types` `{ name, base, description? }`.
  - `PATCH /api/item-types/:id` `{ name?, description?, active?, position? }`. `active: false` stops offering the type
    for new items.
  - `DELETE /api/item-types/:id` works only for a type of the workspace's own that no item uses. The five built-in
    types stay.
- **Work items:**
  - `POST /api/items` takes `itemType` (such as `CAMPAIGN`), or `type` (a kind) as before.
  - `PATCH /api/items/:key` `{ itemType }` changes it.
  - Items carry `itemType` and `itemTypeName`.
- **Custom fields** also have:
  - `kind`: `textarea`, `currency` (with `currency`, such as `USD`), `checkbox` or `url` (https:// or http:// only)
  - `defaultValue`: filled in on new items left empty. A date can be `+3d`; a choice is given by its label.
  - `itemTypes`: the item types it's for. `null` means every type; an item of another type can't be given it.
  - In PQL, a checkbox is `"Signed off" = yes`, and money compares as a number.
- **Workspace templates** (Organisation Administrators):
  - `GET /api/org/templates` → `{ builtIn, organisation }`, each with the statuses, item types and fields it sets up.
    The built-in ones are Software Development, Marketing, HR and Projects (general).
  - `POST /api/org/templates` `{ workspaceId, name, description? }` saves a workspace's set-up (not its work, people
    or automation).
  - `DELETE /api/org/templates/:id`.
  - `POST /api/org/workspaces` takes `template: "builtin:marketing"` or `"org:<id>"`.

## SLAs and approvals

- **SLAs for work items:**
  - `GET /api/sla-policies` → `{ policies, calendar }`.
  - `POST /api/sla-policies` `{ name, firstResponseMinutes?, resolutionMinutes?, warnPercent?, itemTypes?, priorities? }`.
  - `PATCH` and `DELETE /api/sla-policies/:id`. Changes need `manage_workflows`.
  - Minutes are working minutes (the organisation's time zone, working days and hours, and holidays).
  - The first matching active policy applies. A work item's detail has
    `sla: { policy, response?, resolution? }`, each `{ state: running | warning | breached | met | missed, elapsedMinutes, targetMinutes, dueAt? }`.
  - The first response is the first comment or status change by someone other than the reporter.
  - Warnings and breaches are told once (the assignee; for breaches, the workspace's administrators too) and set
    off the automation triggers `sla_warning` and `sla_breached`. `triggerValue` (`response` or `resolution`) narrows
    them.
- **Approvals:**
  - **The rule:** a move whose rules include `{ kind: "validator", rule: "approval", value: "{\"who\": \"role:manager\" | \"user:<id>\" | \"users:<id,id>\", \"needed\": N}" }`
    isn't made at once.
  - **Asking:** `POST /api/items/:key/transitions` returns the item, unmoved, with
    `approval: { id, move, toStatus, status: "pending", approvers, needed, approvals, votes }`. While it's pending,
    other moves are refused (`409`, `code: "approval_pending"`). The person asking is never an approver.
  - **Deciding:**
    - `POST /api/approvals/:id/approve` `{ comment? }`. Enough approvals make the move, with what was sent with it.
    - `POST /api/approvals/:id/reject` `{ reason }`. A reason is required (`code: "reason_required"`).
    - `POST /api/approvals/:id/cancel`, by whoever asked or someone who may edit any work item.
    - To anyone who isn't an approver, an approval is `404`. Decisions can't be changed.
  - `GET /api/approvals` lists those waiting for you; `GET /api/items/:key/approvals` gives an item's history.
  - Automation triggers: `approval_granted`, `approval_rejected`.
- **Outgoing webhooks** (`/api/webhooks`) can have `payloadTemplate`: JSON with smart values (`{{event}}`,
  `{{item.key}}`, `{{item.title}}`, `{{item.status}}`, `{{item.url}}` …), escaped for JSON, sent instead of the
  standard payload and still signed.

## Automation

Needs `manage_automation`, except the item buttons and the webhook trigger.
- **A rule** (`/api/automation/rules`, GET, POST; `/api/automation/rules/:id`, PUT, DELETE):
  - `trigger`:
    - `item_created`, `item_transitioned` (`triggerValue`: a status), `field_changed` (`triggerValue`: a field)
    - `item_assigned`, `comment_added`, `subtasks_done`, `sprint_started`, `sprint_completed`
    - `due_soon` (`triggerConfig: { hours }`), `due_passed`
    - `schedule` (`triggerConfig: { every: "day" | "weekday" | "week" | "month", weekday?, day?, time: "08:00" }`, in the
      organisation's time zone)
    - `webhook`, `manual`
  - `conditions`: `{ op: "and" | "or", items: [{ field, op, value?, fieldId? } | group] }`, up to 3 levels and 25
    conditions.
    - Fields and operators are in `src/data/automation.js` (`CONDITION_FIELDS`).
    - `conditionPql` may be used as well.
  - `actions`, up to 10:
    - `transition`, `assign` (a user, `reporter`, `lead`, `role:<role>`, `round_robin:role:<role>`,
      `least_loaded:role:<role>`, or `…:people:<id,id>`)
    - `set_field` (a due date can be `+2wd`, working days), `add_label`, `clear_field`, `comment`, `notify`,
      `create_subtask`, `link`
    - `create_item`, `email`, `message`, `webhook` and `escalate`, whose settings are JSON in `value`:
      - `create_item`: `{ workspaceId?, systemId, itemType?, summary, description? }`. In another workspace, the
        rule's owner must be a member there who may create items.
      - `email`: `{ to: "assignee" | "reporter" | "watchers" | "role:<role>" | "emails:a@b,c@d", subject, body }`
      - `message`: `{ channel: "whatsapp" | "sms", to: "assignee" | "reporter" | "phone:+…", text }`
      - `webhook`: `{ url: "https://…", payload: "<JSON with smart values>" }`
      - `escalate`: `{ message }`
  - Text can use smart values such as `{{item.key}}`, `{{item.title}}`, `{{item.assignee.name}}`,
    `{{workspace.name}}` and `{{trigger.user.name}}` (the list is `PLACEHOLDERS` in `src/data/search.js`). Values
    are escaped for HTML in emails and for JSON in webhooks.
  - `ownerId`: told when the rule keeps failing.
  - `sharedScope: "organization" | "workspaces"` (with `sharedWorkspaces`), for Organisation Administrators only:
    the rule is copied to every workspace (or those named). Changing or deleting it changes every copy, and new
    workspaces get organisation-wide rules.
  - **Secrets, shown once:**
    - A new webhook action's signing secret: `secrets: [{ action, secret }]`. Each call carries
      `X-PMS-Signature: sha256=<hex HMAC-SHA256 of the body>` (also sent as `X-Pulse-Signature`, and the rule as
      `X-PMS-Rule` and `X-Pulse-Rule`, for receivers set up before the rename).
    - A webhook trigger's address: `webhookUrl`. `newWebhookAddress: true` on PUT makes a new one.
- `POST /api/automation/rules/:id/test` `{ itemKey? }`, or `POST /api/automation/test` `{ rule, itemKey? }` for a
  rule not saved yet → `{ wouldRun, checks: [{ label, result }], actions: ["Would …"] }`. Changes nothing.
- `POST /api/automation/rules/:id/run` `{ itemKey? }`: runs it now.
- `GET /api/automation/rules/:id/runs` → each run with `detail: { conditions, actions }`. The newest also has
  `retrying`, the number of runs waiting to be tried again.
- `GET /api/automation/presets`, `POST /api/automation/presets/:id` → `{ rule, warnings }`. The rule is added
  switched off, matched to this workspace by name; `warnings` lists what didn't match.
- `GET /api/automation/targets`: the workspaces (and their projects) where you may create work items, for
  `create_item`.
- **Buttons on an item:** `GET /api/automation/manual?item=KEY` lists the `manual` rules that apply, and
  `POST /api/automation/manual/:ruleId` `{ itemKey }` presses one. For anyone who can work on the item.
- **Webhook trigger:** `POST /api/hooks/automation/<secret>` with JSON. With `{ "itemKey": "DEV-12" }` it runs on
  that item; otherwise on what the rule's conditions pick. The body's top-level values are `{{webhook.<name>}}`.
  Answers `202`; a wrong address or a switched-off rule is `404`.
- **How it runs:**
  - Each run is a job.
  - A failure before anything changed is tried again after 1, 2, 4 and 8 minutes. After 5 tries it's failed and
    the owner is told (once a day).
  - Loops stop at 5 levels of rules setting off rules, at 10 runs an hour of one rule on one item, at the rule's runs
    a minute, and at 600 runs a minute across the organisation.
  - Time-based triggers fire once per item and due date, or once per schedule occasion. The cron runs every 5
    minutes.

## Search (PQL)

- **`POST /api/search`** runs a PQL query: `{ "pql": "project = INFRA AND status != Done", "offset": 0, "limit": 50 }`.
  It returns `{ items, total, offset }`, and each item carries its `customFields`.
  - A mistake in the query is a `400` with `code: "pql"` and the `start` and `end` of the problem.
  - Custom fields are searched by name, in quotes when the name has spaces: `"Customer tier" = Gold`.
- **`GET /api/search/fields`** returns the fields (built-in and custom), functions and known values.

## Reports: Projects

For people signed in with "Generate reports" (Admin, Manager, Team Leader, Projects Assistant). View-only links
and API tokens without that permission get `403`. Work items are counted with the caller's access rule, so
items under a security level they can't see are never counted.

All three take the same filters, any of which can be left out:

| Filter | Values | Default |
|---|---|---|
| `from`, `to` | `YYYY-MM-DD` | the last 90 days |
| `stage` | `NOT_STARTED`, `WIP`, `TESTING`, `TO_DEPLOY`, `LIVE`, `COMPLETED` | all |
| `schedule` | `ON_TRACK`, `AT_RISK`, `OVERDUE`, `DONE`, `UNSCHEDULED` | all |
| `rag` | `RED`, `AMBER`, `GREEN`, `NONE` (not rated) | all |
| `lead` | a user id | all |
| `workspace` | a workspace name | all |

Values that make no sense are ignored. The screen keeps the same filters in its address:
`#/reports/projects?from=2026-06-01&rag=RED`.

- **`GET /api/reports/projects/summary`** returns `{ generatedAt, filters, totals, rows, developers }`:
  - `totals`: projects by stage, schedule and health; average progress; open blockers; open and overdue update
    requests; needs attention; open and overdue work items; developers over the workload limit.
  - `rows`: one per project, worst health first, each with its `rag` and the `reasons` for it.
  - `developers`: everyone assigned to a project in the report, with `overloaded` and its `reasons`.
- **`GET /api/reports/projects/trends`** returns `{ weeks, throughput }`:
  - `weeks`: one per Monday in the period, with average progress, items created and resolved, hours logged
    and the burn-up (`scope`, `done`).
  - `throughput`: items resolved and hours logged per project.
- **`GET /api/reports/projects/export.xlsx`** downloads the same report as an Excel workbook, with sheets
  Summary, Projects, Resourcing, Trends by week, Throughput, Work items (one row per item) and Lifecycle. Each
  export is written to the activity log (`report_exported`).

## Project overview

A project's page in one call (`src/overview.js`): `GET /api/systems/:id/overview`. Anyone who can see the project,
view-only links included. Another workspace's project, or one that doesn't exist, is a `404`. Work items are counted
through the viewer's access rule (security levels, a developer's own items, view-only links), so an item the viewer
can't see is never counted, charted or listed.

- `project`: `{ id, key, name, status, workspace, startedAt, dueAt, lead: { id, name } | null, team: [{ id, name, role }] }`.
- `health`: `{ rag: "RED" | "AMBER" | "GREEN" | "NONE", label, reasons }`, the rule Reports → Projects uses
  (`src/data/projectHealth.js`), with the lifecycle stage over its target as a reason.
- `lifecycle` (null without one): `{ phases, stages: [{ code, name, phase, n, state, date, sentBack, targetDays }], stage:
  { code, name, n, total, phase, type }, closed, enteredAt, sla, targetDays, ready, canAdvance, missing }`. A stage's
  `state` is `done`, `skipped`, `migrated`, `current`, `overdue` or `upcoming`.
- `kpis`: `progress { value, stages, work }`; `forecast { items, lifecycle, target, finish, basis, varianceDays }`
  (`items`: the Monte Carlo forecast, `{ status: "ok" | "insufficient" | "done", p50, p85, history, explanation }`;
  `lifecycle`: `{ businessDays, date }`; `finish` is the later of the two); `openItems { value, change7, pql }`;
  `overdueItems { value, share, pql }`; `doneItems { value, pql }`; `blockers { value, oldestDays }`; `risks {
  highCritical, open, unowned }`; `security { criticalHigh, open, total, stage }`; `tests` (QAT, UAT and smoke pass
  rates, from the testing stage on).
- `attention`: `{ total, entries: [{ kind, id, since, title, detail, action: { kind, label, ref?, href?, pql? } }] }`,
  ranked (`src/data/attention.js`): blockers, sign-offs waiting, the stage over its target, the stage near it with its
  gate unmet, overdue work items, update requests, no progress update; the oldest first within each.
- `upcoming`: the next 14 days (work items and epics due, sprints ending, the stage's target, the project's due date).
- `series`: `weeks` (12 weeks: created, resolved, scope, done), `cumulative` (status category at the end of each
  week), `days` (30 days: open, overdue, blockers, High/Critical risks), `timeInStage` (business days against each
  target), `workload` (`capacityHours`, and per team member (with their `username`, for the PQL list) the hours logged this week and the remaining estimates
  due by Sunday).
- `pql`: the work-item lists behind the figures (`open`, `overdue`, `done`, `all`); `POST /api/search` with one
  gives the same count as its tile.
- `PUT /api/settings/limits` takes `capacityHours` (1 to 80, default 30): the weekly hours per person in the
  workload chart.

### The summary and stage comments

`src/projectPage.js`, migration 0028.

- `GET /api/systems/:id/summary` → `{ text, source: "ai" | "plain", generatedAt, upToDate }`: three plain sentences on where
  the project stands. Written from the overview as the viewer may see it and kept per viewer; written again when the
  figures change. Workers AI writes it; text that quotes a number the figures don't have, or writes one in words, is
  replaced by the plain summary (`src/data/projectSummary.js`). View-only links may read it.
- `POST /api/systems/:id/summary`: write it again now (Regenerate). Within 30 seconds of the last one, that one is
  returned. Not on a view-only link.
- `GET /api/systems/:id/stage-comments?stage=CODE` → `{ comments: [{ id, stage_code, author_id, author_name, body,
  created_at }] }`, oldest first.
- `POST /api/systems/:id/stage-comments` `{ stage, body }` (up to 2,000 characters) → `201` the comment. Anyone
  signed in to the workspace; not a view-only link. A stage the project's lifecycle doesn't have is a `400`. Comments
  are a record: never changed or deleted (except with the project).

### The team

- `GET /api/systems/:id/team` → `{ people: [{ id, name, title, role, lead, hoursRecent, hoursAll, openHere, openAll,
  doneRecent, share }] }`: the lead and the developers on the project, the hours they logged on it (the last 30 days
  and in all), their open work items here and in all, what they finished here in 30 days, and the share of their open
  work that is here (%). Counted through the viewer's access rule, so items the viewer can't see aren't in it.
  View-only links may read it. Another workspace's project is a `404`.
- The lifecycle view's test runs carry `bug_key`, the bug a failed run raised.

### Preferences the project page keeps

`PUT /api/me/prefs` also keeps `workViews` (`[{ id, systemId, name, filters }]`, at most 40), `workFilters`
(`{ [systemId]: filters }`, at most 40) and `lastTabs` (`{ [systemId]: section }`, at most 80); `filters` is
`{ state, type, status, priority, assignee, label, q, sort, dir }`. Anything else is dropped (`src/data/pagePrefs.js`).
`GET /api/documents/:id?preview` serves a PDF for the in-page preview (framed by PMS only).

## Ask AI: the assistant

`POST /api/assistant` with `{ question, history?: [{ q, a }], context?: { projectId?, section? } }` (`src/assistant.js`).
The model looks things up with read tools, each run as the person asking through the same code and checks as the API
(row-level security, `itemAccess`, permissions), so it sees no more than they could. Answers stream as server-sent
events:

- `{ type: "step", tool, label }` for each lookup, as it runs;
- then `{ type: "answer", text, sources: [{ id, label, href }], unverified, model, tools, ms }`. `text` cites sources
  as `[S1]`; a citation that names no source is removed. `unverified` lists figures in the answer that nothing looked
  up contains;
- or `{ type: "error", code: "agent_failed", message }`. The panel then answers the earlier way (`POST /api/ask`).

Tools: `find_projects`, `get_project_overview`, `get_lifecycle_status`, `list_signoffs_pending`, `get_risks`,
`get_security_findings`, `get_test_results`, `search_items` (PQL), `get_report` (`projects` needs "Generate reports";
`agile`; `service_desk`), `get_workload` (everyone for Administrators, Managers, Team Leaders and those who assign
developers; otherwise their own), `get_activity`, `search_chat` (only conversations they belong to). View-only links
aren't offered `get_report`, `get_workload` or `search_chat`. There are no write tools yet.

- **Limits:** 8 tool calls and 60 seconds a request; `question` up to 2,000 characters (`400`); 20 requests in 10 minutes
  a person, counted in the activity log (`429 assistant_limit`). Without Workers AI: `503 assistant_off`.
- **Logged:** each request is an `assistant_asked` activity entry, with the project if one was open, the model, the
  tools, the number of calls, the outcome (`answered`, `failed`, `timed_out`), the time, the unverified-figure count and
  the tokens. The question isn't kept.
- **Model:** `@cf/meta/llama-4-scout-17b-16e-instruct`.

### Documents (phase b)

The assistant also has `search_documents` (`query`, optional `projectId`: the closest passages, each with its
document, version, section, page and a match score) and `get_document` (`documentId`, optional `section`: one
document's text). Both follow the download rule: the workspace's projects, and an attachment only for those who may
see its work item. Not for view-only links.

- **What's read** (`src/docIndex.js`): uploaded files (project documents and work-item attachments) as text, Markdown,
  CSV or JSON as they are; PDF, Word, Excel, OpenDocument, HTML and XML through Workers AI `toMarkdown`; up to 10 MB.
  The BRS, BSS and release notes written in PMS are read from their own data when submitted. Images, links to other
  sites and other files are skipped. Text is split at headings, then paragraphs, into passages of about 800 tokens
  (at most 200 a document) and embedded with `@cf/baai/bge-m3` (1,024 dimensions) into `doc_passages` (pgvector, HNSW).
- **When:** right after an upload or a submit, in the background. A document deleted deletes its passages.
- `GET /api/assistant/documents` → `{ indexed, waiting, skipped, failed, passages, failures: [{ name, projectId,
  note }], available }`. `POST /api/assistant/documents/index` reads up to 8 waiting documents (about 20 seconds) and
  returns the same with `done: { indexed, skipped, failed }`; call it again while `waiting` > 0. A document that fails
  is tried 3 times. Administrators, Managers, Team Leaders and those who manage projects; others `403`.

### Extraction and skills (phase c)

More tools: `list_documents` (a project's documents with their ids, deliverable, version, whether signed off and
whether Ask AI has read them), `get_work_item` (one item with its description, last comments, children and, for a
service desk request, its type and customer name), `get_lifecycle_report` (time in each stage against its target,
bottlenecks), `extract_from_document` and `check_traceability`.

- **`extract_from_document`** (`documentId`, `kind`): `requirements`, `risks`, `actions`, `milestones`,
  `acceptance_criteria` or `defects` (`src/data/extraction.js` has each kind's columns and schema). A BRS or BSS
  written in PMS gives its requirements from its own data. Anything else is read by the model (up to 3 windows of
  16,000 characters); every row must pass the kind's schema and its main text must be found in the document (70% of
  its words), or it's left out and counted. At most 150 rows.
- **`check_traceability`** (`brsDocumentId`, `bssDocumentId`): each BRS requirement against the BSS's passages by
  meaning: `Covered` (75% or more, or 55% when the BSS names the requirement's id), `Probably covered` (60%) or
  `Gap`, with the BSS section. The BSS must have been read for search.
- **Tables:** the answer event gains `tables: [{ title, columns: [{ key, label }], rows, note, kind?, documentId? }]`,
  shown under the answer with Copy and Download CSV.
- **Page context:** `context` also takes `itemKey` (the open work item), `document` (the open PMS document, as
  `brs-2`) and `page` (outside a project, e.g. `service-desk`). Each is used only if the person may see it.

**Skills** (`src/skills.js`; built-in ones in `src/data/skills.js`):

- `POST /api/assistant { skill, context, history? }`: the skill's prompt, filled with what's open, is the question
  (unless `question` is given); its instructions join the rules; its tools narrow what's offered (never past what the
  person may use). The answer event carries `skill` (its label); the activity entry, its id. Unknown or switched-off
  skill: `404 skill_unknown`.
- `GET /api/assistant/skills?projectId&section&itemKey&document&page` → `{ contexts, skills: [{ id, label, context,
  custom, prompt }] }`: the skills for where the person is (a project, its documents, a work item, a service request,
  across projects, the service desk). A skill shows only to those offered its main tool. View-only links may read it.
- The workspace's own (organisation administrators; others `403 org_admin_only`):
  `GET /api/assistant/skills/custom` → `{ skills: [{ id, name, context, prompt, tools, enabled, updatedAt }],
  contexts, tools: [{ name, description }] }`; `POST` `{ name, context, prompt, tools }` → `201 { id }`; `PATCH /:id`
  (any of those, and `enabled`); `DELETE /:id`. In the prompt, `{project}`, `{document}` and `{item}` become the names
  of what's open. Up to 40 a workspace; unknown tools `400`. Their id in `skill` is `custom:<id>`.

### Changes, with confirmation (phase d)

Write tools (`src/actions.js`): `create_work_items` (up to 50), `update_work_items` (up to 50: status, priority,
assignee, due date, labels), `add_comment` (or a reply to the customer), `log_work`, `request_update`,
`create_risks`, `create_finding`, `draft_document` (text sections of a BRS, BSS or release notes draft: never
submitted), `schedule_report` (a saved filter and an email subscription), `create_automation_rule` (saved switched
off), `advance_stage` (only when the gate is met) and `send_notification`. None is offered to view-only links,
Readers or Viewers, and each only to those with its permission.

- **A write tool changes nothing.** It checks its arguments; the ids and keys it names must have come from a lookup
  in the same request (or the open page, or the question); people are named, not given by id. Then it stores a
  proposal and the answer event carries it in `actions: [{ id, tool, title, preview: { fields?, table?, warnings? },
  status: "proposed", expiresAt }]`. At most 3 a request. Never available: deleting, permissions, roles or users,
  deciding a sign-off, accepting a risk, changing signed or locked documents.
- `POST /api/assistant/actions/:id/confirm` (the proposer only, once, within 30 minutes) runs the proposal's ordinary
  API requests in order with the person's own session, through every check those requests have. → the card with
  `status` (`done`, `partly_done`, `failed`) and `results: [{ ok, label, message?, href? }]`. Already decided
  `409 action_decided`; expired `410 action_expired`; someone else's `404`. Logged as `assistant_action`.
- `POST /api/assistant/actions/:id/cancel` → the card, `cancelled`. `GET /api/assistant/actions/:id` → the card.
- `POST /api/assistant/actions { tool, args }`: a proposal straight from the panel (the button under an extracted
  table), for `create_work_items` and `create_risks` only (others `400`) → `201` with the card.
- `POST /api/systems/:id/notify { title, message }`: an in-app notification to the project's lead and developers
  (not the sender), by its lead, Team Leaders, Managers and Administrators → `{ ok, people }`. Logged as
  `project_notified`.
- Proposals are kept 90 days (`src/retention.js`).

### Models (phase e)

The registry (`ai_models`, migration 0032; `src/models.js`) lists the models Ask AI may use: Workers AI models on the
AI binding, and external ones (Anthropic, OpenAI, Google) through Cloudflare AI Gateway on the same binding (`env.AI_GATEWAY`,
default `default`; Unified Billing, no provider keys in PMS). External models are used only when a Platform
Administrator has turned them on **and** the organisation allows data to leave Cloudflare (off for every
organisation until phase f adds the setting).

- `POST /api/assistant` also takes `model`: `auto` (the default), a slot (`fast`, `balanced`, `reasoning`, `long`),
  or a model id from `GET /api/assistant/models`; and `compare: true` (the same question for a comparison: no write
  tools). Auto picks the slot from the request (`src/data/models.js` `routeSlot`: a skill, the page, the question);
  each slot has a chain of up to 3 models, and a model that fails or takes over 25 seconds hands over to the next
  (a `step` event says so). The answer event gains `modelId`, `modelLabel`, `route: { pick, slot, reason }`,
  `failed` (models that didn't answer) and `compare`. The activity entry records the pick, the slot, failed models
  and the cost, when the model has prices.
- `GET /api/assistant/models` → `{ picks: [{ id, label, hint }], models: [{ id, label, provider, onCloudflare,
  strengths, context, costIn, costOut }], externalAllowed }`: the models this person may use. View-only links may
  read it.
- Platform Administrators (their own session): `GET /api/platform/ai/models` → `{ models, slots, providers }`;
  `POST /api/platform/ai/models` `{ id, provider, model, label, strengths, context?, costIn?, costOut?, toolCalling?,
  position?, enabled?, note? }` → `201` (a Workers AI id starts `@cf/`; an external one is `provider/model`);
  `PATCH /api/platform/ai/models/:id` (any of those). Logged in the platform activity.

### Governance (phase f)

An organisation's control over Ask AI (`src/governance.js`, migration 0033), for its administrators (others
`403 org_admin_only`):

- `GET /api/assistant/settings` → `{ settings: { enabled, allowExternal, modelsOff, roleModels, orgTokens, orgCost,
  userTokens, userCost, rateLimit, rateMinutes }, roles, warnAt, models: [{ id, label, provider, onCloudflare,
  offeredByPlatform, note? }] }`. Without a saved row: on, Cloudflare only, every model, no budgets, 20 in 10
  minutes. `PUT` the same `settings` (checked: known models and roles, positive budgets, 1–1,000 questions in
  1–1,440 minutes; `400` with the reason). Logged as `ai_settings_changed`.
- `GET /api/assistant/usage?month=YYYY-MM` (this month by default) → `{ totals: { requests, people, tokensIn,
  tokensOut, tokens, cost, failed, avgSeconds }, budgets, byModel, topSkills, byPerson, byDay, satisfaction: { up,
  down, share, reasons } }`, across the organisation's workspaces.
- **Before every request:** switched off → `503 assistant_disabled` (also `/api/ask`, `/api/ask/pql` and reading
  documents); over the rate limit → `429 assistant_limit`; a budget used up (the organisation's, or the person's)
  → `429 budget_reached`; no model open to the person's role → `403 no_model`. From 80% of a budget the answer
  carries `budget: { who: "organisation" | "you", share }`, and the organisation's administrators are told once a
  month (an in-app notification, kind `ai`).
- **After every request:** a row in `ai_runs` (who, model, pick, slot, skill, tools, calls, tokens, cost, time,
  outcome; never the question). The answer event carries `runId`.
- `POST /api/assistant/feedback { runId, rating: 1 | -1, reason? }` on one's own answer (another's `404`; again
  replaces it).
- Tokens counted are the answering model's; extraction and document reading aren't counted yet.

### Conversations and memory (phase g)

Conversations (`src/threads.js`, migration 0034), a person's own in each workspace, not for view-only links:

- Every answer is saved: `POST /api/assistant` without `threadId` starts a conversation (titled with the question or
  skill); with the person's own `threadId` it continues it, and the model is given the saved turns (the browser's
  `history` is then ignored). The answer event carries `threadId`. Comparisons aren't saved.
- `GET /api/assistant/threads` → `{ threads: [{ id, title, pinned, updatedAt, own, sharedWith? | owner? }] }`: one's
  own (pinned first) and those shared with one. `GET /api/assistant/threads/:id` → `{ id, title, pinned, own, owner?,
  context, messages: [{ role, content, sources?, tables?, actions?, unverified?, modelLabel?, route?, runId?, at }] }`.
- `PATCH /api/assistant/threads/:id { title?, pinned? }` and `DELETE` (the owner; shared readers `403`).
- `POST /api/assistant/threads/:id/share { with: [userId] }` (`[]` stops sharing): workspace members only (`400`), and
  only those who can see every work item the answers drew on (`409 share_refused`, naming who). Someone it's shared
  with opens it only while that's still so (`403 thread_hidden`). Logged as `assistant_thread_shared`.
- Kept for 180 days after the last message (`src/data/retention.js`).

Memory, the person's own across the organisation, off until they turn it on (`aiMemory: "on"` in
`PUT /api/me/prefs`; turning it off deletes it):

- `GET /api/me/ai-memory` → `{ on, memories: [{ id, text, updatedAt }] }`; `POST { text }` (memory on, or
  `409 memory_off`; up to 30, 300 characters), `PATCH /:id { text }`, `DELETE /:id`. Passwords, keys, email addresses
  and phone numbers are refused (`400 memory_refused`).
- What's remembered is given to the model as the person's preferences, within its rules. With memory on, the
  assistant has a `remember` tool: a proposal, saved only when confirmed.
- `POST /api/assistant/actions` also takes `add_comment` (an answer added to a work item as a comment, confirmed on a
  card).

## Project lifecycle

Each organisation has lifecycle templates (phases, stages and their gates); each project is on one version of one
(migrations 0025–0026, `src/lifecycle.js`, rules in `src/data/lifecycle.js`). Omnicontact's default is the 16-stage
lifecycle (`docs/design/omnicontact-lifecycle.json`). Everything is per workspace like the rest of the project, and
another organisation's template, project or sign-off is a `404`.

**Templates** (members read the published ones; Organisation Administrators change them, others get `403`):

- `GET /api/lifecycle/templates` → `{ templates: [{ id, familyId, version, status, isDefault, name, definition, projects }] }`
  (drafts and history only for administrators).
- `POST /api/lifecycle/templates` `{ name, definition? }`: a new draft; without `definition`, the standard 16 stages.
- `PUT /api/lifecycle/templates/:id` `{ name?, definition? }`: change a draft (`409` for a published version).
- `POST /api/lifecycle/templates/:id/publish` `{ default? }`: publish the draft as its version.
- `POST /api/lifecycle/templates/:id/draft`: start the next version from a published one.
- `POST /api/lifecycle/templates/:id/default`: the template new projects get.
- A definition that doesn't make a usable lifecycle is `400` with the reason (e.g. "BRS Sign Off can only send back
  to an earlier stage (not DEV)").

**A project** (`/api/systems/:id/lifecycle`):

- `GET` → `{ lifecycle: { template, stage, enteredAt, state, migrated, sla, gate, ready, next, progress, sentBackFrom,
  can, history, checklist, signoffs, requests, documents, records, risks, findings, tests, testSummary, environments,
  pcn } }`, or `{ lifecycle: null, defaultTemplate, canStart }`.
  - `gate`: each exit criterion `{ label, ok, missing? }`. `sla`: `{ dueAt, usedDays, state: running | warning | overdue }`
    in the organisation's business days.
- `POST …/start` `{ templateId?, stage?, reason? }` (manage_systems). New projects start automatically.
- `POST …/advance` `{ comment? }`: `409` `{ code: "gate_not_met", missing: [...] }` until the gate is met; `403` for anyone
  but the project lead, a Manager or an Administrator. From the last stage it closes the project: status Live,
  deliverables locked, SLAs stopped.
- `POST …/send-back` `{ to, reason }`: only to a stage the template names; a reason is required.
- `POST …/skip` `{ reason }`, `POST …/defer` `{ reason }`: requests; `POST …/requests/:rid` `{ decision: approve|reject, note? }`
  by a Manager or Administrator who didn't ask (`403` for the requester). An approved skip moves the project on.
- `POST …/signoffs` `{ documentId? }`: a new round of sign-offs (the version to sign; by default the latest of the
  stage's locked deliverable). `POST …/remind`.
- `POST …/signoffs/:sid` `{ decision: approve|decline, comment }`: only the signatory (anyone else gets `404`); a
  decline needs a comment and sends the project to the stage the template names; the last approval locks the signed
  version and moves the project on. Whoever submitted the document can't sign it (segregation of duties): their
  alternate is asked instead. A decision can't be changed (`409`).
- `PUT …/checklist/:key` `{ done, note? }`. `POST …/deliverables` `{ documentId, key, linkedTo? }`: a project document as
  the next version of a deliverable.
- Registers: `POST …/risks`, `PATCH|DELETE …/risks/:id`; `POST …/findings`, `PATCH|DELETE …/findings/:id`,
  `POST …/findings/:id/accept` `{ reason, until }` (Managers); `POST …/tests`, `DELETE …/tests/:id`,
  `POST …/tests/:id/runs` `{ result: pass|fail|blocked, notes? }` (a failure raises a bug work item);
  `POST …/environments`, `POST …/environments/:id/verify`, `DELETE …/environments/:id`.
- `PUT …/records/deployment|closure|discovery` `{ … }`: the stage's record (deployment plan, rollback plan, date and
  time, approver…).
- `GET /api/lifecycle/pipeline`: every project with a lifecycle, by stage. `GET /api/lifecycle/report`: the figures in
  Reports → Projects. `GET /api/lifecycle/signoffs/mine`: sign-offs waiting for me.
- A signed (locked) document can't be removed (`409`), and a project with signed documents can't be deleted (`409`).
- Activity log actions: `stage_changed`, `lifecycle_started`, `signoff_requested`, `signoff_approved`,
  `signoff_declined`, `stage_skip_requested`, `stage_deferral_requested`, `stage_request_approved|rejected`,
  `stage_checklist`, `deliverable_added`, `risk_added`, `security_finding_added|updated`, `security_risk_accepted`,
  `test_run`, `environment_verified`, `stage_record_saved`. Notifications: kinds `stage` and `signoff`.
- Automation: the trigger **A project moves to another lifecycle stage** (`stage_changed`, optional "stage is").

## Project documents

The organisation's templates written in PMS (migration 0027, `src/projectDocs.js`, kits in
`src/data/documentKits.js`): `brs`, `bss`, `release_notes`. People on the project write them; anyone who can see the
project reads them; another organisation's project is a `404`.

- `GET /api/systems/:id/docs` → `{ canEdit, kits: [{ kind, name, short, deliverable, draft, versions }] }`.
- `GET /api/systems/:id/docs/:kind` → the draft `{ saved, version, data, versions, signoffs }`; without one, a new draft
  prefilled from the project, the Concept Note and (release notes) the work resolved since the last release, not yet
  saved. `?version=n` → that submitted version, with the sign-offs on it.
- `PUT /api/systems/:id/docs/:kind` `{ data }`: save the draft (only the kit's sections, as text, are kept).
- `POST /api/systems/:id/docs/:kind/submit`: freeze the draft as a version; it is added to the project's documents as
  that deliverable (`brs`, `bss`, `release_notes`), version n, for the stage's sign-off and locking. `409`
  `{ code: "doc_incomplete", missing }` until its required parts are filled in. A submitted version is never changed.
- `GET /api/systems/:id/docs/release_notes/changelog` → `{ entries: [{ version, date, summary, added, changed,
  deprecated, fixed, security }] }`, newest first.
- Test cases take `scenario` and `assigneeId` (`PATCH …/lifecycle/tests/:id` changes them), and a run may be `waived`
  (set aside from the pass rate). The Deployment record (`PUT …/lifecycle/records/deployment`) holds the whole Change
  Request form.

## Service desk

- **`GET /api/service-desk/queues?queue=…`** returns open requests, most urgent first, each with its two SLA
  clocks. The `queue` is `unassigned`, `mine`, `at_risk`, `breached` or `all_open`.
- **`GET /api/service-desk/reports?days=30`** returns:
  - first replies and resolutions, met against breached
  - the number of requests by type
  - the average time to resolve, in business minutes
- **`POST /api/service-desk/requests`** raises a request as the token's owner:
  `{ typeId, summary, description, priority, answers: { "<question id>": "…" } }`.
- **`GET /api/service-desk/config`** returns the request types and their questions.

## Webhooks PMS sends

An administrator adds them in **Settings → Administration → Integrations**.

**The request**
- Each event is a `POST` with a JSON body, sent to the webhook's https address.
- **Headers:**
  - `X-PMS-Event`: `work_item.created`, `work_item.updated`, `work_item.transitioned` or `work_item.commented`
  - `X-PMS-Delivery`: the delivery's number
  - `X-PMS-Signature`: `sha256=` and the HMAC-SHA256 of the raw body, keyed with the webhook's secret
  - The same three are also sent as `X-Pulse-Event`, `X-Pulse-Delivery` and `X-Pulse-Signature`, their names before
    the rename, so receivers set up then keep working. The user agent is `PMS-Webhooks/1`.
- Check the signature before trusting a delivery. The secret starts `whsec_` and is shown once, when the webhook
  is made.

**The body**
- `event` and `sentAt`.
- `item`, with these fields:
  - `key`, `url`, `project`, `type`, `summary`
  - `status`, `statusCategory`, `priority`
  - `assignee` and `reporter` (each `{ username, name }`)
  - `labels`, `dueDate`, `storyPoints`
  - `createdAt`, `updatedAt`, `resolvedAt`, `source`
- Depending on the event, also `changed` (field names), `from` and `to` (statuses), or `comment`.

**Answering and retries**
- Answer with any 2xx status within 10 seconds.
- A failed delivery is retried after 15 seconds, then after about 1, 2, 4 and 8 hours. After six tries it's marked
  failed; an administrator can retry it from the webhook's deliveries.
- Items with a security level are never sent.

## GitHub

GitHub calls `POST /api/integrations/github/webhook`, signed with the shared secret in `X-Hub-Signature-256`. PMS
reads pushes, branch creation and pull requests, and links each one that mentions a key (INFRA-12) to that item.
Each workspace connects GitHub with its own secret; a delivery belongs to the workspace whose secret signed it, and
links only to that workspace's items.
The setup steps are in **Settings → Administration → Integrations**.

## Organisation administration

For Organisation Administrators, signed in (not with a token or link). Others get `403`, `code: "org_admin_only"`.
Another organisation's workspace or person is `404`.

- `GET /api/org`:
  - the organisation
  - every workspace (`id, name, key, status, members, icon, colour?, description, visibility`)
  - every person with:
    - their workspaces and role in each (`workspaces: [{ workspaceId, role }]`)
    - `orgAdmin`
    - `deactivated?`
    - `invited?: "pending" | "expired"`
- `POST /api/org/workspaces` `{ name, key, icon?, colour?, description?, visibility?, cloneFrom? }`: a new workspace.
  - You become its administrator.
  - `visibility` is `"private"` (the default) or `"organization"`: anyone in the organisation may open it as a Viewer.
  - `cloneFrom`, another workspace's id, copies its configuration without its work: its workflow, custom fields,
    automation rules (switched off) and workload limits. The reply's `copied` says how much was copied.
  - `icon` is one of `src/data/orgAdmin.js` `WORKSPACE_ICONS`.
- `PATCH /api/org/workspaces/:id` `{ name?, key?, status?: "active" | "archived", icon?, colour?, description?, visibility? }`.
  The last active workspace, and the one you have open, can't be archived.
- `POST /api/org/people` `{ username, name, title?, email?, orgAdmin?, workspaces: [{ workspaceId, role }] }`:
  returns `{ id, temporaryPassword }`, shown once.
- `PUT /api/org/people/:id/workspaces` `{ workspaces: [{ workspaceId, role }] }`: replaces their memberships.
  Leaving a workspace ends their sessions in it.
- `PATCH /api/org/people/:id` `{ orgAdmin?, name?, title?, email? }`. `DELETE /api/org/people/:id` removes them from
  the organisation. There must always be one active Organisation Administrator.
- `POST /api/org/people/:id/deactivate`, `POST /api/org/people/:id/reactivate`:
  - A deactivated account can't sign in; its sessions, reset links and API tokens stop working.
  - Its memberships and history stay.
  - Sign-in treats it like an unknown username (the same message).
- `POST /api/org/invites` `{ email, name, username?, title?, orgAdmin?, workspaces: [{ workspaceId, role }] }` →
  `{ id, username, emailed, link? }`.
  - It makes the account and a one-time "choose your password" link, valid 72 hours. The link is emailed when email is
    set up; otherwise it is returned as `link`, shown once.
  - `role` is a role key or the name PMS shows ("Developer", "Viewer" …).
  - `username` comes from the email address when not given.
- `POST /api/org/people/import` `{ csv, check? }`: invitations from CSV.
  - Columns: `email, name, workspace, role`, and optionally `username, title, orgadmin`.
  - `workspace` is a key or name, several separated by `;`. Several rows with one email put that person in several
    workspaces.
  - Every row is checked first. Any problem → `400`, `code: "import_invalid"`, `problems: [{ line, problem }]`, and
    nobody is invited.
  - With `check: true` it only reports who would be invited. At most 200 people.
- `GET /api/org/profile`, `PUT /api/org/profile` `{ timeZone?, workDays?, workStart?, workEnd?, contactEmail? }`:
  - `workDays` are ISO weekdays (1 = Monday).
  - `timeZone` is an IANA name such as `Africa/Harare`.
  - The logo and colour moved to the branding (below); the old `GET /api/org/logo` is gone.
- `GET /api/org/branding` → `{ branding }`, `PUT /api/org/branding` `{ displayName?, accent?, tint?, sidebar?, highlight?, logo?, logoDark?, icon? }`
  → `{ branding }`: the organisation's branding (see [Branding](#branding)).
  - `accent` and `tint` are `#rrggbb` (`#rgb` is accepted); `tint: null` uses the accent.
  - `sidebar` and `highlight` (optional, `#rrggbb`, `null` to clear): the organisation's own sidebar colour and its
    highlight (the active page). Without them the sidebar is neutral graphite with the accent.
  - `logo`, `logoDark` and `icon` are PNG, WebP or JPEG `data:` URLs, or `null` to remove one. **SVG is refused.** The
    type is read from the bytes, not the label. At most 200 KB each; a logo fits in 480 × 160 pixels, the icon in
    256 × 256 (the settings page resizes them before sending).
  - Recorded in the audit log as `organization_branding_updated` (what changed; never the images).
- `GET /api/org/audit?workspace=&action=&before=` → `{ entries: [{ id, at, actor, actorId, action, targetType, targetId, workspace, before, after, ip }], more }`:
  - the administration audit log, newest first, 100 at a time
  - `before` is the last `id` seen
  - entries can't be changed or removed
- **Organisation-wide settings:** `PUT /api/settings/signin`, `/api/settings/mfa`, `/api/settings/delivery` and
  `/api/roles` also need an Organisation Administrator.

**A workspace's own audit log:** `GET /api/audit-log?before=` returns the open workspace's entries, for people with
the `audit_log` permission there.

**Viewers.** The `reader` role ("Viewer (read-only)") has no permissions, whatever Roles & permissions says. Any
request other than GET returns `403`, `code: "read_only"`, except:
- their own account (`/api/me…`, sign-out)
- notifications
- chat
- searching and Ask AI

Viewers can't be assigned work.

**Organisation-wide workspaces.** `GET /api/me/workspaces` also lists workspaces open to the organisation that you
aren't in, with `open: true`. `POST /api/me/workspace` to one makes you its Viewer.

## Branding

Each organisation has its own branding: a display name, an accent colour, an optional sign-in tint, a logo for light
backgrounds, a logo for dark backgrounds and a square icon. The platform itself is neutral. Organisation
Administrators change it with `/api/org/branding` (above), and Platform Administrators with
`/api/platform/organizations/:id/branding` (below).

A branding view, wherever it appears:

```json
{ "name": "Omnicontact", "code": "omnicontact", "accent": "#2c3280",
  "shades": { "light": "#2c3280", "dark": "#757cd0", "futuristic": "#757cd0" }, "tint": null,
  "sidebar": "#011f5b", "highlight": "#1ba9e1",
  "logo": "/api/public/org/omnicontact/logo?v=2", "logoDark": "/api/public/org/omnicontact/logo-dark?v=2", "icon": null }
```

- `shades` is the accent made safe for each theme: the colour itself where it passes WCAG AA (4.5:1 as text on that
  theme's surfaces, and with white or dark text on it), else the nearest shade of the same hue that does. Status
  colours never change with the brand.
- An image is `null` when there is none. The app then shows a monogram of the organisation's initials in its accent.

**Before sign-in** (no session), only for an organisation whose code someone already has:

- `GET /api/public/org/:code/branding` → the view above, nothing else (no workspaces, people or ids).
  `Cache-Control: public, max-age=60`.
- `GET /api/public/org/:code/logo`, `/logo-dark`, `/icon` → the image, with its real type and `nosniff`. With the
  current `?v=` it is cached for a year (`immutable`); a new upload changes `v`.
- An unknown, suspended or archived organisation, a malformed code and a missing image all get the same `404`
  `{ "error": "Not found" }`, with `Cache-Control: no-store`.
- **Rate-limited per address:**
  - After 30 lookups in 10 minutes that led nowhere (unknown codes, missing images), every lookup from that address
    gets `429` with `Retry-After: 600` until the window passes. Looking up a real code doesn't count.
  - Cloudflare's rate-limit binding (30 a minute) is a first line. It counts per Cloudflare location, so it isn't
    relied on.
  - These misses never count towards pausing sign-in.

**Signed in:** `/api/me/workspaces` and `/api/data` (`tenant.organization.branding`) carry the organisation's view.
So do the executive page (`/api/showcase`: `branding`) and the service desk portal (`/api/portal`: `branding`).
Emails carry the organisation's logo, name and accent, with "Powered by Project Management System" in small print.

### Themes (generated from the logo)

The branding view also carries `theme`: the organisation's published **ThemeSpec**, or `null` (the accent alone).
It is never CSS; the app builds the style sheet from it (`src/data/logoTheme.js`).

```json
{ "v": 1, "primary": [0.27, 0.12, 255.1], "secondary": [0.62, 0.12, 290.1], "variation": "balanced",
  "vibrancy": 1, "radius": "default", "font": "inter",
  "source": { "kind": "single-colour", "tone": "dark-on-transparent", "shape": "wide wordmark" }, "askAdmin": false }
```

- `primary`, `secondary`: OKLCH (L 0–1, C 0–0.37, h 0–360). `variation`: `subtle | balanced | immersive`.
  `vibrancy`: 0.5–1.5. `radius`: `sharp | default | round`. `font`: `inter | system | serif | rounded`.
- Anything else is refused with `400` `{ "error": "That theme isn't valid" }`; unknown keys are dropped.

Organisation Administrators (others get `403`); Platform Administrators use the same routes under
`/api/platform/organizations/:id/theme`. Each reply is `{ published, draft, history }`, where each version is
`{ version, status, spec, note, createdAt, createdBy, publishedAt }` and `history` is the last 30, newest first.

- `GET /api/org/theme`
- `PUT /api/org/theme/draft` `{ spec, note?, fromLogo? }`: saves the draft. With `fromLogo: true` and no theme ever
  published, it is published at once (the reply adds `autoPublished: true`); otherwise it stays a draft and the other
  administrators get a `theme` notification.
- `DELETE /api/org/theme/draft`: discards the draft (kept in history as archived).
- `POST /api/org/theme/publish` `{}` publishes the draft (keeping its version number; `409` if there is none), or
  `{ spec, note? }` publishes that spec as a new version.
- `POST /api/org/theme/rollback` `{ version }`: publishes a copy of that version. Another organisation's version, or
  one that doesn't exist, is `404`.
- `POST /api/org/theme/off`: no theme; the accent is used again.
- Audit actions: `organization_theme_published`, `_draft_saved`, `_draft_discarded`, `_rolled_back`, `_turned_off`.

## Platform administration

Platform Administrators only, at `/api/platform/…`, with their own session cookie (`pms_platform`; the old `pulse_platform` is still read; sent only to
`/api/platform`). The first one is made with `node scripts/platform-admin.mjs`.

- `POST /api/platform/login` `{ username, password }` → `{ ticket, setup? }`. `setup` (`{ secret, uri }`) comes the
  first time: an authenticator app must be set up. Then `POST /api/platform/login/code` `{ ticket, code }` signs
  in. Every refusal reads the same.
- `GET /api/platform/me`; `POST /api/platform/me/password` `{ current, password }` (required before anything else
  after a temporary password); `POST /api/platform/logout`.
- `GET /api/platform/organizations`: each organisation's `name, code, status, createdAt` and its counts of
  workspaces, people and administrators. Nothing inside an organisation.
- `POST /api/platform/organizations` `{ name, code, admin: { username, name, email? } }` → the organisation, the
  administrator's temporary password (shown once) and the sign-in link.
- `PATCH /api/platform/organizations/:id` `{ name?, status?: "active" | "suspended" | "archived" }`. Leaving active
  ends its sessions.
- `POST /api/platform/organizations/:id/admins` `{ username, name, email? }`: another Organisation Administrator.
- `GET /api/platform/organizations/:id/branding`, `PUT /api/platform/organizations/:id/branding` (the same body and
  checks as `/api/org/branding`): an organisation's branding. Recorded in the platform activity log.
- `POST /api/platform/organizations/:id/deletion` `{ code }`: deletes an **archived** organisation 30 days later.
  - `code` must be the organisation's code, typed to confirm.
  - Every row it holds is removed then, by the hourly job.
  - `DELETE` on the same address calls it off, and so does reactivating or suspending it.
  - `GET /api/platform/organizations` shows `deleteAfter`.

## Executive page links

The executive page (`/executive/<link>`) shows one workspace's portfolio as totals, with no names, to anyone
holding its link. People who manage users make the links, for the open workspace:

- `GET /api/showcase-links` lists this workspace's links.
- `POST /api/showcase-links` `{ label, days: 7 | 30 | 90 | 365 }` → `{ id, url, expiresAt }`. The `url` is shown
  once; only its hash is kept.
- `DELETE /api/showcase-links/:id` turns a link off.
- `GET /api/showcase` with the header `x-showcase-token: <the link's secret>` returns the totals plus the
  `organization` and `workspace` names. No link, a wrong, expired or revoked one, or a suspended organisation's all
  give the same `404` (`code: "showcase_invalid"`). The old public `/executive` without a link is gone.
