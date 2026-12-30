# AGENTS.md

## Project Overview

Multi-vendor Session Viewer — a local web GUI for browsing, searching, editing (where supported), and exporting AI coding sessions from OpenCode v1/v2 SQLite databases, Antigravity CLI storage, and Pi coding-agent JSONL trees. It renders a three-panel interface (projects, sessions, and messages with tool calls) and uses a lightweight ports-and-adapters architecture for adding future vendors.

## Stack

- **Runtime**: [Bun](https://bun.sh) (required — uses `bun:sqlite`)
- **Server**: `server/` — `app.ts` (HTTP + REST API), `core/` (canonical types, ports, registry, export, serializers), `adapters/` (vendor adapters), `launch.ts` (direct entry)
- **Frontend**: `public/` — `index.html`, `script.js`, `styles.css` (vanilla JS, no build step)
- **CLI**: `bin/cli.ts` — composition root / entry point for `bunx opencode-viewer-extender`

## Key Files

| Path                                    | Purpose                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `bin/cli.ts`                            | Composition root: CLI/env flags, store/exporter resolution, auto-open browser        |
| `server/launch.ts`                      | Direct server entry: resolves env and starts app                                     |
| `server/app.ts`                         | HTTP routing, static serving, capability-gated API; receives injected store/exporter |
| `server/core/types.ts`                  | Canonical model (`Project`, `Session`, `Message`, `Part`) + port types               |
| `server/core/registry.ts`               | Adapter registry, detection, external adapter loading                                |
| `server/core/export.ts`                 | Unified canonical JSON doc + Markdown/HTML renderers                                 |
| `server/core/serialize.ts`              | API compatibility aliases + subagent transcript refs                                 |
| `server/core/util.ts`                   | Shared helpers, HTTP helpers, pagination, static serving                             |
| `server/adapters/opencode-v1.ts`        | OpenCode v1 SQLite adapter (reads, writes, events, vacuum/checkpoint)                |
| `server/adapters/opencode-v2.ts`        | OpenCode v2 SQLite read-only adapter                                                 |
| `server/adapters/antigravity.ts`        | Antigravity summaries DB + lazy per-conversation DB adapter                          |
| `server/adapters/codecs/antigravity.ts` | Versioned fail-soft protobuf `PayloadCodec`                                          |
| `server/adapters/pi.ts`                 | Pi JSONL session-tree/index adapter                                                  |
| `server/adapters/index.ts`              | Built-in registry + source/vendor resolution helpers                                 |
| `server/database.ts`                    | Compatibility re-export shim for shared utilities (no DB side effects)               |
| `tests/`                                | `bun:test` fixtures/tests for adapters, export, app injection                        |
| `public/index.html`                     | Page shell (loads `plugin-api.js`, `script.js`, `styles.css`)                        |
| `public/script.js`                      | SPA logic (state, rendering, selection, export, capability-aware edit UI)            |
| `public/plugin-api.js`                  | Plugin registry (`window.OCV`) + ZIP helper                                          |
| `public/styles.css`                     | Design system styles (CSS variables)                                                 |
| `public/plugins/*.js`                   | Drop-in plugins (discovered at startup)                                              |

## Architecture

```text
bin/cli.ts                    → Composition root (flags/env → store → exporter → app)
server/launch.ts              → Direct env-based server entry
server/app.ts                 → Bun.serve/router with injected store/exporter
server/core/                  → Canonical model, ports, registry, export, serializers
server/adapters/*.ts          → Vendor adapters + codecs (OpenCode v1/v2, Antigravity, Pi)
public/index.html             → Page shell, loads styles.css + script.js
public/script.js              → Single-page app logic (vanilla JS, no framework)
public/plugin-api.js          → Plugin API + ZIP utilities
public/plugins/*.js           → User/drop-in plugins
public/styles.css             → Styles
```

Routes in `server/app.ts` must only call injected `SessionStore`/exporter methods — never open SQLite or import vendor-specific code directly. New vendors are added by implementing `SessionStore`/`AdapterDefinition` in `server/adapters/` (or via `OCV_ADAPTERS_DIR`) without touching routes/frontend/core.

## Database Behavior

- **Read-only by default.** Sources are opened read-only unless `--write` (`OCV_WRITE=1`) is set and the selected adapter supports writes.
- **Vendor capabilities.** `GET /api/config` returns `{ write, vendor, label, capabilities }`. OpenCode v1 is the only writable adapter today; OpenCode v2, Pi, and Antigravity are read-only (`write/delete/events/vacuum/checkpoint: false`). Routes and frontend gate actions on these capabilities.
- **Write mode (OpenCode v1).** With `--write`, the adapter opens read-write and enables foreign keys so deletions cascade. Write requests return `403` when edit mode is off or unsupported.
- **WAL + checkpoints.** The v1 adapter uses SQLite WAL. After bulk deletes/reclaims it runs `PRAGMA wal_checkpoint(TRUNCATE)` and sets `PRAGMA journal_size_limit` to avoid unbounded WAL growth.
- **Event log hygiene (v1 only).** OpenCode's append-only `event`/`event_sequence` tables are not FK-linked to `session`. Deleting sessions/projects also purges event rows; `POST /api/purge-events` and Reclaim remove orphaned aggregates so a subsequent VACUUM can shrink the DB file. This logic lives in `server/adapters/opencode-v1.ts`.
- **OpenCode auto selection.** When both v1 and v2 tables exist, `--vendor opencode` / auto-detection prefers v2. Use `--vendor opencode-v1` or `--schema v1` to force v1, or `--vendor opencode-v2` to force v2.
- **Safe updates.** All v1 updates only touch whitelisted columns and auto-bump `time_updated`. IDs use typed prefixes (`proj_`, `ses_`, `msg_`, `prt_`) when server-generated.
- **Canonical export.** All vendors export the same versioned document (`schemaVersion: 1`, `vendor`, `source`, `exportedAt`, `project`, `session`, `messages`, `subagents`, `attachments`, `branches`, `vendorMeta`). Markdown and HTML render from that document. Bulk export uses the same canonical JSON/HTML.

## API Surface

### Reads

- `GET /api/projects` — All projects
- `GET /api/projects/:id/sessions?page=&limit=&q=&scope=` — Paginated/searchable project sessions
- `GET /api/sessions/search?q=&scope=&page=&limit=` — Global session search
- `GET /api/sessions/:id` — Session detail (session + messages + parts)
- `GET /api/sessions/:id/subagents` — Subagent sessions
- `GET /api/sessions/:id/export?format=md|json|html` — Export single session (canonical doc)
- `GET /api/parts/:id/image` — Base64 image extraction (capability-gated)
- `GET /api/events` — Event-log stats (v1; returns `available:false` when unsupported)
- `GET /api/plugins` — Discovered plugins
- `GET /api/config` — `{ write, vendor, label, capabilities }`
- `GET /api/db` — DB size, free/reclaimable pages (SQLite writable vendors only)

### Writes (require `--write`)

- **Projects**: `POST/PATCH/PUT/DELETE /api/projects` and `/api/projects/:id`
- **Sessions**: `POST/PATCH/PUT/DELETE /api/sessions` and `/api/sessions/:id`
- **Messages**: `POST /api/sessions/:id/messages`, `PATCH/PUT/DELETE /api/messages/:id`
- **Parts**: `POST /api/messages/:id/parts`, `PATCH/PUT/DELETE /api/parts/:id`
- **Maintenance**: `POST /api/vacuum`, `POST /api/checkpoint`, `POST /api/bulk-delete`, `POST /api/purge-events`

## Frontend

- **Self-contained** in `public/` (vanilla JS, no framework, no build step).
- **Three-panel layout**: projects (left), sessions (middle), messages+tool calls (right).
- **Client-side state** for selection, search, edit mode, plugins.
- **Plugin-aware**: loads `plugin-api.js` before `script.js`; plugins can extend rendering, exports, actions, and bulk operations.

## Design System

Uses the Koomi KB Redesign design language:

- **Fonts**: Geist + Geist Mono (Google Fonts)
- **Palette**: Warm cream (`#fbfaf7` bg, `#f5f4f0` surfaces, `#e8e6df` borders)
- **Accent**: Teal via `oklch(0.62 0.11 185)`
- **CSS variables**: `--bg`, `--surface`, `--ink`, `--hair`, `--accent`, `--font-sans`, `--font-mono`

## Running & Commands

```bash
bun run dev            # Dev mode with watch (server/launch.ts)
bun run start          # Production (server/launch.ts)
bun run dev -- --write # Dev with edit mode enabled
bun run typecheck      # TypeScript type checking
bunx @homescriptone/opencode-viewer-extender   # CLI (port 3456, auto-opens browser)
```

**Defaults:** CLI defaults to port `3456`. Running `server/launch.ts` directly picks a random port unless `OCV_PORT` is set. Override with `OCV_PORT`, `OCV_VENDOR`, `OCV_SOURCE`, `OCV_DB_PATH`, `OCV_WRITE=1`, or `OCV_ADAPTERS_DIR`.

**Vendors / flags:** `--vendor opencode|opencode-v1|opencode-v2|pi|antigravity` (plus custom adapters), `--schema v1|v2`, `--source <path|kind:path>`, `--db <path>`, `--adapters-dir <dir>`.

**Tests:** `bun test` covers v1/v2/Pi/Antigravity adapters, unified export, registry/extensibility, and route capability gating with injected fake stores.

## Conventions

- **No external dependencies** beyond Bun built-ins.
- **Keep minimal** — avoid splitting files unless necessary or clearly beneficial.
- **Use prepared statements** for all SQL queries (never string-concatenate user input into SQL).
- **Separation of concerns**: adapters own storage access/codecs; `server/core/` owns canonical types/ports/export; `server/app.ts` owns HTTP routing/static serving with injected dependencies.
- **Adapters**: new vendors implement `SessionStore` + `AdapterDefinition` (optional `PayloadCodec`/`SessionIndex`) under `server/adapters/` and register in `server/adapters/index.ts`, or are loaded from `OCV_ADAPTERS_DIR`. Do not add vendor-specific branches to routes/frontend/core.
- **Follow existing code style** — mimic patterns, naming, and structure when editing.
- **Security-first**: Never log or expose secrets/keys. Never commit secrets to the repo.
- **No unnecessary comments** — do not add comments unless explicitly requested by the user.
- **Minimal, direct changes** — make the smallest correct change to satisfy the task.
- **Type correctness** — run `bun run typecheck` after non-trivial changes and before considering work complete when relevant.
- **Do not commit changes** unless the user explicitly asks you to. Never assume commit permission.
- **Prefer search/read first** — understand context (surrounding code, imports, conventions) before editing.

## Safety & Rules for Agents

- **Read before editing**: For existing files, read with sufficient context before making edits. Prefer editing existing files over creating new ones unless explicitly required.
- **Verify with typecheck**: If `bun run typecheck` exists/works, run it after changes that affect types or server code. If unsure of the correct verification command, ask the user.
- **No speculative docs**: Never proactively create `README.md`, `*.md`, or other docs unless explicitly requested.
- **Respect read-only default**: Never attempt writes unless edit mode is requested/justified by the task and explicitly enabled contextually.
- **Preserve behavior**: Avoid changing unrelated code. Keep changes focused and idiomatic to this codebase.
- **Tool use discipline**: Batch independent reads/searches in parallel when useful. Avoid redundant tool calls.

## Release Process

This project uses **npm Trusted Publishing (OIDC)** with [release-please](https://github.com/googleapis/release-please-action) for fully automated releases.

### Automated Flow

1. **Commit with Conventional Commits** — Use `feat:`, `fix:`, `chore:`, `refactor:`, `docs:`, `perf:`, `test:`, `build:`, `ci:`, or include `BREAKING CHANGE:` in the commit body for breaking changes.
2. **Merge to `main`** — release-please automatically opens or updates a **Release PR** that bumps `package.json`, updates `CHANGELOG.md`, and prepares the next semantic version.
3. **Merge the Release PR** — release-please creates a GitHub Release and pushes the version tag (`vX.Y.Z`).
4. **Auto-publish to npm** — `.github/workflows/publish.yml` triggers on `release: published`, runs `bun install --frozen-lockfile`, `bun check`, optional `build`/`test`, and `npm publish --provenance --access public`.

No manual tagging is required for normal releases.

### Release-Please Config

- **Workflow:** `.github/workflows/release-please.yml` — runs on pushes to `main`, uses `release-type: node`, package `@homescriptone/opencode-viewer-extender`.
- **Publish:** `.github/workflows/publish.yml` — runs on `release: published` (not tag pushes). Also supports `workflow_dispatch` for manual republishing if needed.
- **Trusted Publishing:** Requires npm Trusted Publisher configured for `homescriptone/opencode-viewer-extender` pointing to workflow `publish.yml` (OIDC, no `NPM_TOKEN` secret).

### Manual Fallback

If you need to cut a release manually, push a semantic version tag. The publish workflow will **not** trigger on tag pushes anymore (it now triggers on GitHub Release publication). Prefer the automated release-please flow. If you must force a manual npm publish, use `workflow_dispatch` on the Publish workflow after creating a release/tag.

```bash
git tag v1.4.0
git push origin v1.4.0
```

> Note: With the new setup, pushing tags alone does not auto-publish. Let release-please create the release from the Release PR, or create a GitHub Release from that tag to trigger publishing.

### Agent Rules for Releases

- **Do not guess versions.** Never manually bump versions — let release-please handle it based on Conventional Commits.
- **Enforce Conventional Commits.** When asked to "prepare a release" or "bump version", rewrite/organize commits to follow Conventional Commits, or instruct to merge conventional commits to `main` so release-please can generate the Release PR.
- **Prefer automated path.** If release-please workflows exist, always use the Release PR → merge flow. Only use manual tagging if explicitly requested and the user understands it won't auto-publish without a corresponding GitHub Release.
- **Check CI state.** After a Release PR merges, verify the Release was created and the Publish workflow succeeded. If publish fails, inspect logs and report the failure (do not retry by pushing duplicate tags).
