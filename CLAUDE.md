# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`devtool` — a Node.js CLI (`dev`) for interacting with Bitbucket pull requests and Jira tickets from the terminal. Uses ES modules, commander for CLI parsing, and the `conf` package for persistent config storage.

## Commands

```bash
# Run the CLI
node src/index.js <command>

# Install globally for `dev` command
npm link
```

```bash
# Run the tests
npm test
```

No build step, no linter configured yet.

## Architecture

```
src/
  index.js          # Entry point — commander program, global flags, registers subcommands
  config/store.js   # Connection types, persistence (via `conf`), legacy migration, connection lookup
  config/setup.js   # Interactive prompts for adding and editing connections
  config/secrets.js # Secret fields from the config file, then DEV_<LABEL>_<FIELD>, then the OS credential store (@napi-rs/keyring, service "devtool", account "<label>.<field>")
  config/pending.js # Pending write actions awaiting approval, one JSON file each under <config dir>/pending
  clients/          # API clients; every exported function takes the connection object as its first argument
  actions/          # Write actions (prepare/summary/details/run/report); index.js is the registry by action name
  commands/         # Commander subcommands (config, pr, jira, confluence, pending, api, tempo); jira.js builds `dev jira` and its alias `dev sd`, with issueWrites.js and issueFields.js
  formatters/       # Output formatting — each has three variants: rich (colored tables), plain (compact text), JSON (curated objects)
  utils/
    output.js       # Shared UI primitives: spinner, table (cli-table3), heading, field, divider, mask
    errors.js       # handleError — maps HTTP status codes and connection errors to user-friendly messages
    mode.js         # getOutputMode — reads --json/--plain global flags, returns 'json'|'plain'|'rich'
    connection.js   # connectionFor — resolves the --connection global flag for a command's type
    write.js        # runWrite — the gate every write command goes through; execute, text and --field helpers
    markup.js       # Conversions between plain text, ADF (Jira Cloud), and Confluence storage format
    http.js         # jsonInit, apiError, and the request timeout (DEV_TIMEOUT), shared by the clients
    api.js          # `dev api`: path validation, the --select projection, pagination across API styles
    jiraFields.js   # Jira field metadata, name resolution, schema-aware --field values, readable field values
    deployment.js   # Cloud or Server/Data Center detection of a Confluence site, per origin
    download.js     # Saves a download to a new local path through a temporary file; never overwrites
    worklogPlan.js  # CSV/JSON plan files of `dev tempo worklog add --file`
```

### Writes

Every write command calls `runWrite(cmd, action, buildInput)`. It refuses unless the connection has `allowWrite`; then `action.prepare` validates, resolves defaults, and reads what `run` needs (Confluence page version, transition ID). With `requireApproval` (the default) and no global `--approve`, `action.preview` reads display-only state (current comment text, PR head), the params are stored as a pending action with the connection's `writeTarget` site, and the command exits with status 2; `dev pending approve <id>` checks the site, runs `action.verify` (state that must not have changed, e.g. a PR head before merge), and then runs the stored params through `execute`, so what runs is exactly what was previewed. Summaries and details are derived from the stored params, never stored. Approval restores the pending action when the server answered with an error, and drops it when the outcome is unknown. A new write operation is a client function, an action registered through `actions/index.js`, and a command that calls `runWrite`. `dev api` is read-only: it sends GET, and POST only to the `READ_ONLY_POST` endpoints in `commands/api.js`; each client's `apiTarget` supplies its base URL and auth header.

### Output Mode Pattern

Every command supports three output modes via global flags `--json` and `--plain`:
- **rich** (default): colored output with tables (cli-table3) and spinners
- **plain**: no colors, no tables, compact text — suitable for piping
- **json**: curated JSON (not raw API responses) via `curate*Json` functions in formatters

Commands follow this pattern: check mode → conditionally show spinner → resolve the connection with `connectionFor(this, type)` → fetch data → format via mode-specific function.

### Config

Stored via `conf` package (projectName: `devtool`) as a `connections` array. Each entry has a `type` (`bitbucket`, `jira`, `confluence`, `serviceDesk`, `graph`), an optional `name`, an optional `default` flag, the boolean `settings` that apply to its type (`allowWrite` and `requireApproval` for types with a `writeTarget`; `restrictProjects` and `allowApi` for `jira` and `serviceDesk`), and the string fields that `types` in `config/store.js` defines for that type. A field may define `validate` (checked by setup prompts and `config set`) and `normalize` (applied on every save); a type may define a `note` shown before its setup prompts. No configuration is required up front; a command fails with a hint only when its type has no connection.

- A connection's label is its name, or its type when unnamed. Labels are unique, so only one unnamed connection per type is allowed and names cannot equal a type.
- A reference (`--connection`, `config set <ref>.<field>`) matches a label first; a bare type falls back to that type's default connection.
- The default connection of a type is the one with `default: true`, otherwise the first of that type.
- `getConnection` returns a copy with secret fields filled by `withSecrets`; a required secret set nowhere fails there. Renames move credential-store entries, removal deletes them. Tests replace `credentialStore` with an in-memory map (`test/helpers/config.js`).
- Legacy top-level sections (`bitbucket`, `jira`, …) are migrated to unnamed connections when the store loads.

### API Clients

Clients do not read config; commands pass the resolved connection in. Per-site caches are keyed by site, not held as module singletons.

- **Bitbucket** (`clients/bitbucket.js`): Raw fetch against `api.bitbucket.org/2.0`, Basic auth, manual pagination via `next` links
- **Jira** (`clients/jira.js`): `site(connection)` picks the client and value formats (`text`, `user`) for a `jira` or `serviceDesk` connection; the deployment comes from the `deployment` field, the host, the email, or `/rest/api/2/serverInfo`. Issue keys route to the connection whose `projects` or `defaultProject` lists them (`getConnection(types, ref, project)`); actions name the key with `route`.
- **Project restriction** (`clients/jiraGuard.js`): unless a connection sets `restrictProjects: false`, `site()` returns the client wrapped by `guardClient`, which allows only the projects in `allowedProjects` (none set means everything is refused). Every client export needs a rule there, and a test fails when one is missing. A client function that calls another client function skips the guard for that inner call, so its own rule must check everything the inner call touches first (`getIssueChildren`, `findQueue`, `addComment`); commands combine client functions where they can (`mine` searches with `myIssuesJql`, `queue` calls `findQueue` then `searchIssues`). Any object in an issue's fields that names an issue of another project keeps only its key and ID. Key-based calls confirm the issue's current project with `getIssueProject`; JQL is wrapped in `project in (...)` and results are checked; linked issues of other projects keep only their key and ID; `apiTarget` refuses unless `allowApi`. Refusals carry `beforeRequest`, so a pending write that meets one stays pending
- **Jira Server/Data Center** (`clients/jiraServer.js`): REST v2 over fetch; Bearer for a personal access token, Basic when the connection has an email
- **Jira Cloud** (`clients/jiraCloud.js`): REST v3 and the Service Desk API, Basic auth; comments are internal unless public
- **Confluence** (`clients/confluence.js`): Cloud or Server/Data Center, detected per origin. Attachment downloads keep the credentials on the site and follow a redirect elsewhere only to `*.media.atlassian.com`, without them; uploads use the v1 multipart POST, which only adds attachments, and report a returned version above 1 as a failure; drafts of published pages (`edit --draft`) are Cloud only
- **Service Desk** (`clients/serviceDesk.js`): the Jira Cloud client, with comments through the Service Desk API as before
- **Tempo** (`clients/tempo.js`): `tempo(connection)` picks the client by the site of a `jira` or `serviceDesk` connection. `tempoServer.js` calls the Timesheets plugin on the Jira site with the connection's credentials (through `jiraServer.request`); `tempoCloud.js` calls `TEMPO_CLOUD_HOSTS` with the `tempoToken` secret and uses Jira Cloud for account IDs, issue IDs, and issue keys. Both map worklogs to one shape (`{ id, issueKey, issueId, worker, date, start, seconds, billableSeconds, comment, attributes }`), which the actions in `actions/tempo.js` store and send. A batch add reports `failed` from `report`, so `execute` exits 1 without restoring the action whose other rows were sent. With restricted projects, `tempo()` returns the client wrapped by `guardTempo`, which confirms each worklog's issue through the guarded Jira client of the same connection and keeps only the issue, date, and time of a listed worklog in another project; every Tempo client export needs a rule there too.
- **Microsoft Graph** (`clients/graph.js`, `clients/graph-auth.js`, `clients/graph-cache.js`): delegated MSAL sign-in; the token cache is an AES-256-GCM file per tenant and client ID whose key lives in the OS credential store (`@napi-rs/keyring`), with a lock file spanning MSAL's read-modify-write; `commands/graph.js` builds the auth and client per invocation from the resolved connection

## Release & CI Automation

Releases are automated with [release-please](https://github.com/googleapis/release-please-action), set up like the converse repository. **Do not bump the version in `package.json`, run `npm publish`, edit the top of `CHANGELOG.md`, or create `vX.Y.Z` tags by hand**; the automation owns them, along with `.release-please-manifest.json`.

### Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `chore:`, `deps:` appear in the changelog; `ci:` and `build:` are hidden. A push whose commits are all hidden types releases nothing.

### How releases work

- `.github/workflows/release.yml` runs on every push to `master`. In one run, release-please opens or updates a `chore(master): release X.Y.Z` PR with the version bump and changelog entry, the workflow squash-merges it, release-please runs again to tag `vX.Y.Z` and create the GitHub release, and the workflow runs `npm ci` and `npm test` and publishes with `npm publish --access public`.
- The version follows the commit types since the last release: `feat:` bumps the minor version, a breaking change (`feat!:` or a `BREAKING CHANGE:` footer) bumps the major version, even before 1.0, and the other releasing types bump the patch version. To pick a version, add a `Release-As: X.Y.Z` footer to a commit body.
- Publishing uses npm Trusted Publishing (OIDC): no `NPM_TOKEN`; the `id-token: write` permission and a trusted publisher on npmjs.com (repository `FallDownTheSystem/devtool`, workflow `release.yml`) authenticate it. It needs npm >= 11.5.1, so the workflow installs npm 11.
- Running the workflow by hand with `publish_current` publishes the current `master` version, to recover a tagged but unpublished release.

### Dependabot

- `.github/dependabot.yml` checks npm and GitHub Actions daily at 06:00 UTC. Minor and patch updates are grouped into one PR per ecosystem; majors get their own PR. Commits use the `deps:` prefix.
- `.github/workflows/dependabot-auto-merge.yml` approves and auto-merges minor and patch PRs, then dispatches the release workflow, so each merged update publishes a patch release. Major updates get a `needs-review` label and a comment, and wait for a human.
- Do not run `npm update` or bump dependencies by hand unless something urgent cannot wait for Dependabot.

### CI

`.github/workflows/ci.yml` runs `npm test` on Node 22.12 (the engines floor) and 24 for every PR and push to `master`. The tests make no real API calls and never touch the OS credential store.
