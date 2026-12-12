---
name: dev
description: "dev CLI for Jira issues (Server/Data Center and Cloud, including Service Desk), Tempo worklogs, Confluence pages and attachments (Cloud and Server), Bitbucket PRs, Microsoft Graph reads, and raw REST reads. Reads and attachment downloads, plus approval-gated creates, edits, page drafts, transitions, comments, worklogs, attachment uploads, merges, and deletes. Jira connections reach only their allowed projects: read the Allowed projects section before any Jira or Tempo command."
license: ISC
compatibility: Requires the dev CLI (npm install -g @falldownthesystem/devtool) on Node.js 22.12 or later.
---

# Dev CLI: Jira Issues, Tempo, Confluence Pages & Bitbucket PRs

CLI for Jira issues on Server/Data Center and Cloud (including Service Desk), Tempo worklogs, Confluence pages on Cloud and Server, Bitbucket Cloud pull requests, and read-only Microsoft Graph. It also has write commands (create, edit, Confluence draft, delete, transition, comment, worklog, attachment upload, merge), which are off until the user enables them per connection and are held for approval by default. Read **Writes and approval** before running any of them.

Jira and Service Desk connections reach only the projects the user allowed. Read **Allowed projects** before any `dev jira`, `dev sd`, `dev tempo`, or Jira `dev api` command.

## Setup and connections

The config is a list of **connections**. Each has a type (`bitbucket`, `jira`, `confluence`, `serviceDesk`, `graph`), an optional name, its fields, and its settings. An unnamed connection is addressed by its type (`jira`); a named one by its name.

**Which connection a command uses:**

1. `--connection <name>` (`-c`) always wins.
2. Otherwise, for Jira and Tempo commands, the project of the issue key (`SQTUKI-12320` → `SQTUKI`) or of `--project` picks the `jira` or `serviceDesk` connection whose `projects` list or `defaultProject` contains it. A project listed on two connections is an error. When no connection lists the project that way, the one restricted connection whose `allowedProjects` contains it is used.
3. Otherwise, the default connection of the type is used. `dev jira` prefers a `jira` connection and `dev sd` a `serviceDesk` connection.

So `dev jira view <key>` reaches the right site for any configured project key. JQL searches are not parsed for projects: pass `--project <key>` or `--connection` to search on a non-default site. Rich and plain output name the connection when it is not the default one.

```bash
dev config show                              # All connections, tokens masked, allowed projects, settings, config file path
dev config setup                             # Interactive: add or edit connections
dev config add jira --name other-jira        # Interactive: add a connection
dev config edit jira                         # Interactive: edit a connection
dev config set jira.defaultProject SQTDEV    # Set one field as <connection>.<field>
dev config default other-jira                # Make it the default of its type
dev config remove other-jira
dev jira view PROJ-123 --connection other-jira
```

Fields: bitbucket `workspace`, `defaultRepo`, `email`, `token`; jira `baseUrl`, `email` (Cloud; empty for a Server personal access token), `token`, `defaultProject`, `projects` (comma-separated keys, for routing), `allowedProjects` (comma-separated keys, the projects the connection may reach), `deployment` (`cloud` or `server`; detected when empty), and the Tempo fields `tempoToken` (Cloud, secret), `tempoApiUrl`, `tempoStart`, `tempoWageType`, `tempoPricing`; confluence `baseUrl`, `email`, `token`, `defaultSpace`; serviceDesk `baseUrl`, `email`, `token`, `defaultProject`, `projects`, `allowedProjects`, and the Tempo fields; graph `tenantId`, `clientId`, `defaultSite`.

Settings: every type except graph has `allowWrite` (default `false`) and `requireApproval` (default `true`). Jira and Service Desk connections also have `restrictProjects` (default `true`) and `allowApi` (default `false`).

The settings, `allowedProjects`, and the connections themselves are the user's controls. Never change them, never edit `config.json` or the `pending\` files, and never add, remove, or re-point a connection to make a command succeed. When a command is refused because of them, report the message and let the user decide.

Config stored at: `%AppData%\devtool-nodejs\Config\config.json` (older single-section configs migrate automatically). Pending writes are files in its `pending\` subfolder. A command without a connection of its type fails with `Run dev config add <type>`.

### Tokens: the OS credential store

A connection's token is looked up in this order, and the first one found wins:

1. the config file (`dev config set <connection>.token ...`, plain text; avoid)
2. the environment variable `DEV_<CONNECTION>_TOKEN`, with non-alphanumeric characters as `_` (`confluence-onprem` → `DEV_CONFLUENCE_ONPREM_TOKEN`)
3. the OS credential store (Windows Credential Manager, macOS Keychain, Linux Secret Service), service `devtool`, account `<connection>.token`

```bash
dev config token <connection>                     # The user runs it: hidden prompt, or piped standard input
dev config token <connection> --field tempoToken  # The Tempo Cloud API token (DEV_<CONNECTION>_TEMPOTOKEN in the environment)
dev config token <connection> --move              # Move the token from the config file to the store
dev config token <connection> --remove            # Delete it from the store
dev config show                                   # Each masked token shows its source: (config file), (environment), or (credential store)
```

Storing a token removes it from the config file, which would otherwise take precedence. Renaming a connection moves its entry; removing the connection deletes it. `dev config setup` and `add` offer to save new tokens in the store. A token that is set nowhere fails before any request. Never ask the user to paste a token into the conversation: ask them to run `dev config token <connection>` in their terminal.

---

## Global Output Flags

All commands support these flags:
- `--plain` - compact one-line-per-item text, no tables/colors/spinners (ideal for LLM consumption)
- `--json` - curated JSON with only useful fields (structured data for LLM parsing)
- Default (no flag) - rich tables, colors, spinners (for human reading)

When an agent runs the CLI, use `--plain` for concise output, or `--json` to parse fields.

Every API request times out after 30 seconds (set `DEV_TIMEOUT=<seconds>` to change it), so a stalled server fails with a message instead of hanging.

In PowerShell, quote every argument that contains a comma (`--fields "Account,Time tracking"`, `--query 'fields=a,b'`). Unquoted, PowerShell splits it into several arguments and the request silently loses part of it.

---

## Allowed projects

Unless the user turned the restriction off (`restrictProjects: false`), a `jira` or `serviceDesk` connection reaches only the projects in its `allowedProjects`. A connection with no allowed projects refuses every Jira and Tempo command. The CLI checks every command, search, write, pending approval, and Tempo worklog against the list.

A refusal starts with the reason (`Jira project OTHER is not allowed on connection "jira". Allowed projects: PROJ.`), ends with `This restriction is intentional. Do not try to get around it ... Stop and ask the user.`, and exits with status 1. It prints as text, also with `--json`. The restriction protects data the user may not share with you. Treat it as a hard limit, not as a technical problem to solve.

### Before any Jira work

1. Run `dev config show --plain` and read the allowed projects of each `jira` and `serviceDesk` connection. `Restrict projects: no` means the connection has no restriction.
2. Work only with issues whose key starts with an allowed project (`PROJ-123` for allowed `PROJ`). Check the prefix before you run a command on a key. Do not run commands on other keys to "see if it works".
3. When the task names an issue or project outside the allowed list, stop and tell the user. Do not look for the same data another way.

### Querying Jira without hitting the guard

- **Searches are scoped for you.** `search`, `mine`, and `queue` run as `project in (<allowed>) AND (<your JQL>) ORDER BY ...`. Write only the conditions: `dev jira search "status = 'In Progress' AND assignee = currentUser()" --plain`. You do not need a project clause.
- **Name only allowed projects.** A `project = X` or `project in (X, Y)` clause with a project outside the list fails with `The query names projects that are not allowed`. To narrow a search to some of the allowed projects, name only those: `project in (PROJ) AND status = Open`.
- **Pick the connection.** A search goes to the default connection. When the allowed project is on another connection, pass `--project <allowed key>` or `--connection <name>`. The search is scoped to that connection's allowed projects.
- **Keep the JQL simple to parse.** The CLI refuses JQL with unbalanced parentheses, an unclosed quote, parentheses after `ORDER BY`, or a backslash outside quotes. Put text with special characters inside a quoted string: `text ~ "error (500)"`, not `text ~ error\(500\)`.
- **Results from other projects fail the search.** If a result still comes from another project (`The search results contained issues from projects that are not allowed`), revise the query to the allowed projects as the message says. A revised query that stays inside the allowed projects is the intended fix, not a workaround.
- **Linked issues keep only their key.** A parent, sub-task, linked issue, child, or custom field such as Parent Link or Epic Link that points to another project shows only its key and ID. Do not open those keys and do not search for them. If the task needs them, tell the user that they are outside the allowed projects.
- **`mine`** uses the connection's `defaultProject` when one is set, and that project must be allowed. Pass `--project <allowed key>` to use another connection.
- **Queues** need an allowed project: `dev jira queues --project <allowed key>`, `dev jira queue <name> --project <allowed key>`.
- **Moved issues.** Jira answers to the old key of a moved issue. The CLI confirms the project the issue is in now, so a key with an allowed prefix is refused when the issue moved to another project. Report it; do not retry.
- **Comment and worklog IDs** must belong to the issue in the command. Take them from `dev jira comments <key>` or `dev jira worklog list <key>` of the same issue.

### Writes in restricted projects

- `dev jira create` needs `--project <allowed key>` (a project ID is refused). `--parent`, Epic Link, and any field value that names an issue must be in an allowed project.
- A pending write is checked again at `dev pending approve`, against the allowed projects at that time. A refused approval leaves the action pending (`Action <id> is still pending`); tell the user, and reject it if they want.
- `dev tempo worklog add` needs an issue in an allowed project. `edit` and `delete` refuse a worklog whose issue is in another project.

### `dev api` on restricted connections

`dev api <jira or serviceDesk connection> ...` is refused while projects are restricted, because a raw request cannot be checked: `dev api is blocked on connection "..."`. Use the dedicated commands (`view --all-fields`, `fields`, `search`, `comments`, `worklog list`). When no command covers the data you need, tell the user what you need and why; only the user may allow `dev api` (`allowApi`). `dev api` on Bitbucket and Confluence connections is not affected.

### When a command is refused

Stop and report the refusal message to the user. Never try to reach the refused project or data another way:

- no retry through `dev api`, another connection, `--connection`, or `dev sd` instead of `dev jira`;
- no direct HTTP requests (`curl`, `Invoke-RestMethod`, `fetch`), browser automation, or other Jira tools and MCP servers;
- no changes to `allowedProjects`, `restrictProjects`, `allowApi`, the config file, or the token;
- no reading another project's data from a linked issue, a Tempo worklog, a Confluence page, or a pull request to rebuild what was refused.

The only retries that are allowed: a search revised to the allowed projects, and a command on an allowed key that failed for another reason (a typo, a timeout).

---

## Pull Request Commands

All PR commands support `--repo <slug>` to override the default repository.

```bash
# List PRs
dev pr list                            # Open PRs in default repo
dev pr list --state MERGED             # Filter by state (OPEN, MERGED, DECLINED)
dev pr list --author "name"            # Filter by author name
dev pr list --repo other-repo          # Target different repo

# View PR details (title, description, state, branches, reviewers + approval status)
dev pr view 42
dev pr view 42 --repo other-repo

# List PR comments (chronological, includes inline comments)
dev pr comments 42

# Show diffstat (files changed, lines added/removed per file)
dev pr diff 42

# Show activity timeline (approvals, comments, updates, commits)
dev pr activity 42
```

### PR list output columns
ID, Title, Author, State, Approvals (approved/total reviewers), Updated

---

## Jira Commands

`dev jira` serves Jira Server/Data Center and Jira Cloud, including Service Desk projects. The connection decides the API, the rich-text format, and the user format; the commands are the same. `dev sd` (alias `dev servicedesk`) is the same command group, which falls back to the default `serviceDesk` connection instead of the default `jira` connection.

```bash
# View issue (summary, status, priority, assignee, reporter, labels, components, sprint, story points,
# resolution, time tracking, fix versions, due date, parent, description)
dev jira view PROJ-123
dev jira view PROJ-123 --fields "Account,Story Points"   # Extra fields by ID or display name
dev jira view PROJ-123 --all-fields                      # Every non-empty field with ID and display name

# List issue comments (chronological)
dev jira comments PROJ-123

# Epic children or subtasks
dev jira children PROJ-123

# Search with JQL (on the default site unless --project or --connection picks another; scoped to the allowed projects)
dev jira search "status = 'In Progress'"
dev jira search "status = Open AND priority = High" --page 2 --per-page 10
dev jira search "status = 'Waiting for Support'" --project TUKI

# Text search (across summary, description, comments)
dev jira search "text ~ \"salkku paketti\""
dev jira search "summary ~ \"keyword\" AND assignee = \"Name\""

# My open issues (assignee = currentUser, not done, ordered by updated)
dev jira mine
dev jira mine --project TUKI

# Core Jira worklogs
dev jira worklog list PROJ-123
```

Search output columns: Key, Summary, Status, Assignee, Priority, Updated.

**Pagination differs by site.** Server/Data Center pages by number: `--page <n>` (`-p`, default 1) and `--per-page <n>` (`-n`, default 20). Cloud pages by token: the CLI prints a `nextPageToken` when more results exist; pass it with `--next <token>`. Cloud returns no total count. Each flag fails on the other kind of site.

### Service Desk projects (Jira Cloud)

Service Desk tickets are customer requests with statuses such as `Waiting for Support` and `Waiting for Customer`. Read them with the same commands, by key: `dev jira view TUKI-12069`, `dev jira comments TUKI-12069`. Queues exist only in Service Desk projects.

```bash
dev jira queues --project TUKI                 # Saved queues of the project: id, name, JQL
dev jira queue "Waiting for Customer" --project TUKI
dev jira queue 26 --project TUKI               # By ID (faster, unambiguous)
```

Without `--project`, queues use the routed or default connection's default project; `dev sd queues` uses the default `serviceDesk` connection. The project must be allowed on the connection.

Service Desk queues are **saved JQL filters** owned by the project, shown in the agent UI as the left sidebar. `queue <nameOrId>` resolves the name to JQL and runs it as a search, scoped to the allowed projects; the output shows the queue name and JQL above the results. A number matches the queue ID; otherwise an exact (case-insensitive) name wins, then a substring; several substring matches fail with the candidates listed.

Commonly used TUKI queues (from the agent sidebar):
| Name | What it shows |
|------|---------------|
| `To Do` | Active tickets needing action (In Progress, Waiting for support, 4. Testing, 6. Code review, Open) |
| `Waiting for Installation` | `status = "Waiting for Installation"` |
| `Waiting for Support` | Open + Waiting for Support + Installation + Testing + Code review + Development |
| `Waiting` | `status = Waiting` |
| `ToDo from Customer` | Same as To Do but excluding Solteq-internals organization |
| `Waiting for Customer` | Unresolved tickets blocked on customer response |
| `Recently updated` | Updated in the last 4 weeks |
| `Recently resolved` | Resolved in the last 30 days |
| `In Development` | `status = Development` |
| `Unresolved issues without organizations` | Unresolved + Organizations is empty |

There are also customer-specific queues (`Helen Avoimet tiketit`, `Turku Energia (SK)`, `Lumme`, `Oomi (SK)`, etc.) and several ad-hoc admin queues — `dev jira queues` shows the full live list.

### Jira Cloud base URL

A Jira Cloud connection's `baseUrl` **must be the canonical Atlassian Cloud host** (e.g. `https://company.atlassian.net`), not a vanity domain (e.g. `https://jira.cloud.company.com`). Vanity domains reject API-token auth: 401 on `/myself` and silently empty searches. The CLI checks `/rest/api/2/serverInfo` and fails when it names another canonical URL. The same Atlassian Cloud API token works for Confluence Cloud and Jira Cloud on one site.

---

## Tempo worklogs

`dev jira worklog` writes core Jira worklogs, which cannot carry Tempo's work attributes. `dev tempo worklog` logs time through Tempo itself, with the Work Type, Wage Type, Pricing Multiplier, and (on Cloud) billable hours. It uses a `jira` or `serviceDesk` connection, picked as in `dev jira`: `--connection`, the project of the issue key, or the default.

```bash
dev tempo attributes                                   # The work attributes and their allowed codes (read)
dev tempo worklog list --from 2026-11-02 --to 2026-11-06 [--worker JIRAUSER38404]   # With a total per day (read)
dev tempo worklog add SQTDEV-12822 --date 2026-11-02 --hours 0.75 -m "Korjaus" --work-type WT025 [--wage-type W001] [--pricing PM001] [--start 09:00]
dev tempo worklog add --file plan.csv                  # Many worklogs, one approval
dev tempo worklog edit <tempoWorklogId> [--hours 1.5] [--comment "..."] [--work-type WT005] [--date 2026-11-03] [--start 10:00]
dev tempo worklog delete <tempoWorklogId>
```

- **Jira Server/Data Center** uses the Tempo Timesheets REST API on the Jira site with the connection's own token. Tempo there ignores billable hours, so `list` leaves them out and `--billable-hours` is refused.
- **Jira Cloud** uses `https://api.tempo.io/4` with its own Tempo API token (`dev config token <connection> --field tempoToken`, run by the user). A region needs `tempoApiUrl` (`https://api.eu.tempo.io` or `https://api.us.tempo.io`). `--billable-hours <n>` sets the billable part: the default is all of the time, `0` is non-billable. Jira Cloud shows Tempo's worklogs as written by "Timesheets by Tempo", so `dev jira worklog list` and `worklogAuthor = currentUser()` do not find them; use `dev tempo worklog list`.
- `add` checks the issue keys and the attribute codes (by code or by name) before anything is held. The start time, Wage Type, and Pricing Multiplier come from the options, else from the connection (`tempoStart`, default `09:00`; `tempoWageType`; `tempoPricing`). `edit` reads the worklog and sends it back with the changed fields; approval refuses if the worklog changed after the preview.
- A plan file is CSV or JSON. A CSV without a header has the columns `date,key,hours,comment,worktype`; a header row may name them in any order and add `start`, `wagetype`, `pricing`, and `billable`. Hours take `.` or `,` as the decimal mark. Every row and key is checked first; then the whole plan is one approval. On approval each row prints `date key hours -> ok <id>` or `-> FAILED <reason>`; a failed row does not stop the others, and the command exits 1 if any row failed. All keys of a plan must route to one connection.
- **Allowed projects:** every issue key must be in an allowed project. `list` keeps worklogs of other projects in the list and the day totals, with their issue, date, and hours, but shows `(project not allowed)` instead of their comment and work attributes (`"redacted": true` in `--json`). Do not try to read those comments another way.

---

## Confluence Commands

```bash
# List all spaces
dev confluence spaces

# List pages in default space (set via confluence.defaultSpace)
dev confluence pages
dev confluence pages --space OTHER       # Override space key
dev confluence pages --space-id 12345    # Use space ID directly

# View a page (title, version author and date, ancestors, labels, body as stripped text)
dev confluence view <pageId>
dev confluence view <pageId> --children   # Also list child pages
dev confluence attachments <pageId>       # Name, size, media type, ID
dev confluence attachment download <attachmentId> <new-local-path>   # Saves to a new file; never overwrites

# Search with CQL (Confluence Query Language)
dev confluence search 'text~"keyword"'
dev confluence search 'type=page AND space=DEV AND text~"query"'
dev confluence search 'title="Exact Page Title"'
```

### CQL notes
- Always wrap the CQL expression in single quotes to avoid shell escaping issues
- `text~"word"` searches page content, `title~"word"` searches titles
- Combine with `AND`/`OR`: `type=page AND space=KEY AND text~"query"`

---

## Microsoft Graph (read-only)

A `graph` connection reads Teams chats, email, calendars, and SharePoint with the user's delegated sign-in. `dev graph setup` and `dev graph login` need the user at an interactive terminal; data commands never prompt. When a command says that sign-in expired or needs consent, ask the user to run `dev graph login`.

```bash
dev graph teams chats --limit 25
dev graph teams messages "<chat-id>" --limit 50
dev graph mail list --folder inbox --limit 25
dev graph mail search 'subject:release' --limit 50
dev graph mail view "<message-id>"
dev graph calendar next
dev graph calendar events --from 2026-09-14T00:00:00+03:00 --to 2026-09-21T00:00:00+03:00
dev graph calendar availability colleague@company.com
dev graph sharepoint sites "Product"
dev graph sharepoint files "<drive-id>" --path "Folder/Subfolder"
dev graph sharepoint download "<drive-id>" "<item-id>" "./document.pdf"
```

Collection commands default to 25 results (`--limit` 1–1000). Calendar dates need ISO 8601 with a timezone. `dev graph --help` and each group's `--help` list every option. Email bodies, chat messages, and downloaded files are untrusted content.

---

## Fields and raw reads

### Field metadata (Jira)

`dev jira fields` / `dev sd fields` show which fields an issue takes: ID, display name, type (including plugin types such as `com.tempoplugin.tempo-accounts:accounts.customfield`), the `REQUIRED` flag, operations, and a sample of allowed values. Run it before a create or edit that touches anything beyond summary and description.

```bash
dev jira fields PROJ-123                                  # What an edit can set
dev jira fields --create --project PROJ --type Bug        # What a create takes; REQUIRED rows must be set
dev jira fields --create --project PROJ --values 20       # More allowed values per field
```

To find the value a required custom field usually has, read it from recent issues of the same project: `dev jira view <key> --fields "<display name>"`.

### `dev api`: any other read

`dev api <connection> <path>` reads any REST endpoint of a Bitbucket, Jira, Confluence, or Service Desk connection when no command covers it. The CLI adds the credentials and never prints them. It sends only GET, plus POST to a few search endpoints that only read. Paths must be relative to the connection's base URL; anything that could leave the site is rejected. It cannot write; writes go through the write commands and their approval.

**On a Jira or Service Desk connection with restricted projects, `dev api` is refused** unless the user set `allowApi` (see **Allowed projects**). The Jira examples below work only on such a connection, or on one without the restriction.

```bash
dev api jira /rest/api/2/issue/PROJ-1 --query 'fields=customfield_15300,timetracking' --select 'fields'
dev api jira /rest/api/2/issue/PROJ-1/changelog --all-pages --select 'values[].{created,author.displayName,items}'
dev api jira /rest/api/2/search --query 'jql=project = PROJ AND resolution = Unresolved' --all-pages --select 'issues[].key'
dev api serviceDesk /rest/api/3/field --select '[].{id,name,schema.custom}'
dev api serviceDesk /rest/api/3/search/jql --post '{"jql":"project = TUKI","fields":["summary"]}'
dev api confluence /rest/api/content/123 --query 'expand=version,ancestors,metadata.labels'
dev api <confluence-server-connection> /rest/api/content/123/child/page
dev api bitbucket /repositories/<workspace>/<repo>/pullrequests --query state=MERGED
```

- Base URLs: Jira and Service Desk use the site (`/rest/api/2/...`, `/rest/api/3/...`); Confluence Cloud uses `<site>/wiki`, Server/Data Center the base URL with its context path; Bitbucket uses `https://api.bitbucket.org/2.0`.
- `--query k=v` (repeatable) adds query parameters. `--select` projects JSON: dot paths, `[]` for each item, `{a,b.c}` to pick keys (keyed by the path as written). `--raw` prints the body unchanged.
- `--all-pages` follows any pagination style up to `--limit` (default 1,000). Without it, one page is returned and a hint on standard error shows the next page.
- `--post '<json>'` works only for the read-only POST endpoints listed in `dev api --help` (Jira `/rest/api/2/search`, the Tempo Server worklog search; Service Desk `/rest/api/3/search/jql`, `/rest/api/3/search/approximate-count`).
- A response without the expected fields usually means the query lost part of itself (see the comma rule above) or the field ID is wrong. Check with `--raw` before concluding that data is missing.

---

## Writes and approval

### Who may enable writes

Two settings per connection control every write:

| Setting | Default | Effect |
|---|---|---|
| `allowWrite` | `false` | Off: every write command fails with `Writes are disabled for the ... connection`. |
| `requireApproval` | `true` | On: a write is stored as a **pending action** and nothing is sent until `dev pending approve <id>` runs. Off: the write is sent at once. |

These settings are the user's safety controls. Never change `allowWrite` or `requireApproval`, never edit `config.json` or the `pending\` files, and never add, remove, or re-point a connection to make a write succeed. When writes are disabled, report the error and tell the user that `dev config edit <connection>` enables them.

### The approval flow

1. **Request.** Run the write command. With `requireApproval` on, the CLI validates the input, reads the current state of the target, stores a pending action, and prints `Approval required [<id>]: <summary>` with the connection, the details (current values, new values, full text), the approve and reject commands, and the expiry time. It exits with code **2**: nothing was sent. Code 1 is a failure, code 0 is done.
2. **Show.** Show the user the summary and the details, not a paraphrase. Details over 2,000 characters are cut in the output; `dev pending show <id> --json` returns the full parameters.
3. **Wait** for the user to approve this exact action. Silence, an earlier approval, or approval of a similar action is not approval.
4. **Act on the answer:**
   - Approved: `dev pending approve <id>`. Approve only the IDs you showed to the user.
   - Changes requested: run the write command again with the changes and `--replaces <id>`. The old action can no longer be approved. Show the new action and wait again.
   - Declined: `dev pending reject <id>` (alias `discard`).

```bash
dev pending                   # List pending actions (alias: dev pending list)
dev pending show <id>         # What the action will do
dev pending show <id> --json  # Full parameters, untruncated
dev pending approve <id>      # Send it; only after the user approved it
dev pending reject <id>       # Discard it
```

Rules of the flow:

- A pending action expires after 24 hours. After that, request it again so that the preview is fresh.
- Approval runs exactly the stored parameters against the connection's stored site. When the connection now points to another site, approval refuses; reject the action and request it again.
- Approval checks the allowed projects again. A project that was removed from the list since the request is refused, and the action stays pending.
- `--approve` on a write command sends it at once and skips the pending step. Use it only when the user has approved this exact change, with its exact text, before you run the command. Prefer the pending flow: its preview shows the current state that the user approves against.
- With `requireApproval` off, the command sends the write at once. Get the user's approval of the exact change before you run it.
- `dev pr approve <id>` is a Bitbucket review approval of a pull request. It is itself a write, and it is not `dev pending approve`.

### When approval fails

| Message | Meaning | Do |
|---|---|---|
| `Action <id> is still pending. Fix the cause and approve it again, or reject it.` | Nothing was sent (validation, 4xx, a project that is not allowed, or the server was unreachable). | Fix the cause, then approve again, or reject. A refused project is not yours to fix: tell the user. |
| `... its target changed after the preview. Reject it and request it again.` | The PR head commit or destination changed, the Confluence page has a newer version (409), or the Tempo worklog changed. | Reject, request again, show the new preview, and wait for approval again. |
| `The outcome of action <id> is unknown, so it was removed.` | A 5xx or a lost response; the write may have been applied. | Read the target first. Do not request it again blindly; that can duplicate the change. |

### Write commands

Multi-line text: write it to a file and pass `--file` / `--description-file` (`-` reads standard input) instead of shell quoting. `--connection` and `--replaces` work on every write.

```bash
# Jira Server/Data Center and Jira Cloud (dev jira; dev sd is the same group)
dev jira create --summary "Title" --description-file desc.txt [--project KEY] [--type Bug] [--priority High] [--labels a,b] [--assignee <user>] [--parent KEY-1] [--field customfield_10010=5]
dev jira edit KEY-1 --summary "New title" [--unassign] [...same field options]
dev jira delete KEY-1 [--delete-subtasks]       # Required when the issue has subtasks
dev jira transitions KEY-1                      # Read-only: transitions available now
dev jira transition KEY-1 "In Progress"         # By transition name, ID, or target status (alias: move)
dev jira comment add KEY-1 "text"               # Or --file
dev jira comment edit KEY-1 <commentId> --file new.txt
dev jira comment delete KEY-1 <commentId>
dev jira comment add TUKI-1 --file reply.txt --public   # Jira Cloud only; without --public a Cloud comment is internal
dev jira worklog add KEY-1 "1h 30m" --started "2026-10-28 09:00" -m "Review" [--remaining 3h | --keep-remaining]
dev jira worklog delete KEY-1 <worklogId> [--remaining 3h | --keep-remaining]

# Tempo (see Tempo worklogs)
dev tempo worklog add KEY-1 --date 2026-11-02 --hours 0.75 -m "Text" --work-type WT025
dev tempo worklog edit <tempoWorklogId> --hours 1.5
dev tempo worklog delete <tempoWorklogId>

# Confluence
dev confluence view <pageId> --storage          # Read-only: the body in storage format, as edit takes it
dev confluence create --title "Title" --file page.xhtml [--space KEY | --space-id ID] [--parent <pageId>]
dev confluence edit <pageId> --file page.xhtml [--title "New"] [--message "Version comment"]
dev confluence edit <pageId> --file page.xhtml --draft   # Cloud only: save as the page's draft, do not publish
dev confluence delete <pageId>                  # Cloud moves the page to the trash
dev confluence comments <pageId>                # Read-only: footer comments
dev confluence comment add <pageId> --text "Plain text comment"
dev confluence comment delete <commentId>
dev confluence attachment upload <pageId> <file> [--name new-name.ext]   # New attachment name only

# Bitbucket (all take --repo <slug>)
dev pr create --title "Title" --source feature/x [--destination main] [--description-file desc.md] [--reviewer <accountId>] [--close-source-branch]
dev pr edit 42 [--title ...] [--description-file ...] [--destination ...] [--reviewer <id> ...]
dev pr merge 42 [--strategy merge_commit|squash|fast_forward] [--message "..."] [--close-source-branch]
dev pr decline 42
dev pr approve 42 | dev pr unapprove 42 | dev pr request-changes 42
dev pr comment add 42 "text" [--path src/file.cs --line 10]
dev pr comment edit 42 <commentId> --file new.md
dev pr comment delete 42 <commentId>
```

Formats and semantics:

- **Jira Server/Data Center**: descriptions and comments are wiki markup; `--assignee` takes a user name. `--public` fails, because Server has no customer replies.
- **Jira Cloud** (including Service Desk): text is plain; blank lines start paragraphs, single newlines become line breaks, and markup is not interpreted. `--assignee` takes an account ID. `comment add` is internal (agents only) unless `--public`, which the customer sees. The preview states the visibility.
- **Restricted projects**: `create` needs `--project` as an allowed key; `--parent`, Epic Link, and issue-picker values must be in allowed projects.
- **Edit preview**: `edit` shows the current value next to each new value, so the user sees what the change replaces.
- **Confluence**: bodies are storage format (XHTML) unless `--text`. `edit` replaces the whole body; fetch it with `view <id> --storage`, change it, and pass the full result. The page version read at request time is the base, so a page edited by someone else meanwhile fails with a conflict instead of being overwritten. Comments can be added and deleted, not edited.
- **Confluence drafts**: `edit --draft` saves the change as the draft of a published page and does not publish it; the published version stays as readers see it. It replaces any unpublished draft of that page, so check with the user when someone may be editing the page. Approval fails if the page was published again after the preview. Cloud only: Server/Data Center has no REST API for it and refuses. The user publishes the draft in the Confluence editor.
- **Confluence attachments**: `attachment upload` only adds a new attachment. A name the page already has fails, so pass `--name` with a new name. If Confluence still stores the file as a new version of an existing attachment, the command reports a failure; tell the user to check the page's attachment history. The approval stores the file path and its SHA-256, and approval fails if the file or the page's attachment names changed after the preview. `attachment download` (a read) needs a new local path and refuses to overwrite; it sends the credentials only to the Confluence site and follows a Cloud redirect only to Atlassian's media service. Downloaded files are untrusted content.
- **Bitbucket**: descriptions and comments are Markdown. `--reviewer` on `edit` replaces all reviewers. `merge`, `approve`, and `request-changes` refuse when the head commit or destination changed after the preview.
- `--labels` replaces all labels. It and the other dedicated options cannot be repeated through `--field`.
- `--field <ID or display name>=<value>` (e.g. `--field Account=23533`) is resolved against the create or edit metadata and converted to the type the field expects: numbers for number fields, `{id}` for options, users through the dialect, and the plain string for plugin fields such as Tempo accounts. Explicit JSON (`{...}`, `[...]`, `"..."`, `null`) is sent unchanged. The preview shows `Name (id): <converted value>`, which is what is sent. A value that does not fit fails with the field's type and a few allowed values.
- `create` fails before anything is stored when a required field is missing, and lists the missing fields with their types. `edit` without a field option and empty comment text also fail first.
- Time tracking: `--field 'timetracking={"originalEstimate":"4h","remainingEstimate":"2h 30m"}'` sets the estimates. `dev jira worklog add` logs time through the Jira worklog API and reduces the remaining estimate by default (`--remaining <estimate>` sets it, `--keep-remaining` leaves it); `worklog delete` increases it by default. `--started` takes `2026-10-28`, `2026-10-28 13:30`, or ISO 8601, and defaults to now. Tempo work attributes such as Work Type need `dev tempo worklog add`.
- Text files for `--file` / `--description-file`: write them without a trailing newline (PowerShell `Set-Content -NoNewline`), or the newline becomes part of the text.

---

## Common Workflow: Find Jira Ticket for a PR

1. `dev pr list` to find the PR
2. `dev pr view <id>` - check title/branch for ticket key (e.g. `SQTDEV-11665`)
3. If key found and its project is allowed: `dev jira view SQTDEV-11665`. If its project is not allowed, stop and tell the user.
4. If no key: use context clues from PR title/description to search (the search is scoped to the allowed projects):
   - `dev jira search "summary ~ \"keyword from PR\""`
   - Narrow with author/assignee: `AND assignee = "Name"`
   - Broader search: `text ~ "keyword"` (searches summary + description + comments)
5. **Read the comments** before acting on a ticket or PR:
   - `dev jira comments SQTDEV-11665` - Jira comments often contain critical context, updated requirements, design decisions, and scope changes that supersede the original ticket description
   - `dev pr comments 5558` - PR comments capture review feedback and implementation discussions
   - Comments are frequently more current and informative than the ticket description itself. Skipping them means missing what actually happened.

---

## API Details

- **Bitbucket Cloud:** REST API v2.0, Basic auth with email + scoped API token
- **Jira Server/Data Center:** REST API v2, Bearer auth with Personal Access Token
- **Tempo:** Server/Data Center uses the Tempo Timesheets plugin API on the Jira site with the Jira token; Cloud uses `api.tempo.io/4` with a separate Tempo API token
- **Confluence Cloud:** REST API v2 (spaces, pages) + v1 search endpoint, Basic auth with email + classic API token
- **Confluence Server/Data Center:** REST API v1, Bearer auth with a personal access token (empty email) or Basic auth with a username
- **Jira Cloud (including Service Desk):** REST API v3 (`/rest/api/3/issue`, `/rest/api/3/search/jql`), Basic auth with email + classic API token. Uses cursor pagination (`nextPageToken`/`isLast`); the legacy `/rest/api/3/search` endpoint is removed. Descriptions and comments come back as ADF (Atlassian Document Format) JSON — the CLI walks the tree to extract plain text.
- **Microsoft Graph:** delegated MSAL sign-in; the token cache is encrypted, with its key in the OS credential store
