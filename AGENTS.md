# AGENTS.md

## Project Overview

Multi-vendor Session Viewer - a local web GUI for browsing, searching, archiving, and exporting AI coding sessions from OpenCode v1/v2 SQLite databases, Antigravity CLI storage, and Pi coding-agent JSONL trees. Live vendor sources are always opened read-only; an app-owned SQLite Library stores imported `.mbsksacc` archives, metadata, cleanup presets, collection policies, jobs, audits, and verified Move/Evict packs. It renders a three-panel interface (projects, sessions, and messages with tool calls) and uses a ports-and-adapters architecture for adding future vendors.

## Stack

- **Runtime**: [Bun](https://bun.sh) (required - uses `bun:sqlite`)
- **Server**: `server/` - `app.ts` (manual `Bun.serve` router + REST API), `routes-extensions.ts` (archive/library/cleanup/move/jobs/SSE/retention/collection-policy routes), `startup.ts` (default source discovery + Library + SourceHub), `core/` (canonical types, ports, registry, export, serializers), `adapters/` (vendor adapters), `export/` (`.mbsksacc` manifest/codecs/importer/validation), `cleanup/`, `library/` (Drizzle schema/migrations + services), `jobs/`, `standalone/`
- **Library storage**: SQLite via Drizzle ORM + checked-in migrations under `server/library/migrations/`; default path `~/.local/share/legacy-chats/library.sqlite` (`XDG_DATA_HOME` respected, `OCV_LIBRARY_PATH` / `--library-dir` override)
- **Frontend**: `src/` - React 19 + TypeScript SPA styled with Tailwind CSS v4 and server state via TanStack Query, built with Vite into `public/` (`public/index.html`, `public/assets/`); React standalone archive viewer in `src/standalone/` built by `vite.standalone.config.ts` and inlined server-side for `/standalone.html`; shared static assets in `public/` (`plugin-api.js`, `styles.css`, `plugins/`)
- **Validation schema**: `elysia` v2 (`2.0.0-rc.13`) is contained to `server/export/manifest.ts` for `t` schema definitions and JSON Schema export; `validateManifest` performs explicit fail-soft runtime checks and throws `StoreError(400)`. The HTTP router remains manual.
- **CLI**: `bin/cli.ts` - composition root / entry point for `bunx opencode-viewer-extender`

## Key Files

| Path                                         | Purpose                                                                                         |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `bin/cli.ts`                                 | Composition root: CLI/env flags, startup sources, Library, auto-open browser                     |
| `server/launch.ts`                           | Direct server entry: resolves env, warns on ignored `OCV_WRITE`, starts app                      |
| `server/startup.ts`                          | Discovers OpenCode/Pi/Antigravity defaults, opens Library, builds SourceHub                      |
| `server/app.ts`                              | Manual `Bun.serve`/`createHandler` router, static serving, read-only enforcement (writes 403)    |
| `server/routes-extensions.ts`                | Archive/import/library/cleanup/move/jobs/SSE/retention/collection-policy/tag routes              |
| `server/core/types.ts`                       | Canonical model (`Project`, `Session`, `Message`, `Part`) + port/domain types                     |
| `server/core/ports.ts`                       | `SessionStore`, `LibraryStore`, `Importer`, `ArchiveStore` ports                                 |
| `server/core/registry.ts`                    | Adapter registry, detection, external adapter loading, `StoreError`                              |
| `server/core/export.ts`                      | Unified canonical JSON doc + Markdown/HTML renderers                                              |
| `server/core/serialize.ts`                   | API compatibility aliases + subagent transcript refs                                              |
| `server/core/util.ts`                        | Shared helpers, HTTP helpers, pagination, static serving, safe paths                              |
| `server/adapters/opencode-v1.ts`             | OpenCode v1 SQLite read adapter (+ safe eviction, event purge, WAL checkpoint on evict)           |
| `server/adapters/opencode-v2.ts`             | OpenCode v2 SQLite read-only adapter                                                              |
| `server/adapters/antigravity.ts`             | Antigravity summaries DB + lazy per-conversation DB adapter                                       |
| `server/adapters/codecs/antigravity.ts`      | Versioned fail-soft protobuf `PayloadCodec`                                                       |
| `server/adapters/pi.ts`                      | Pi JSONL session-tree/index adapter (+ safe file eviction)                                        |
| `server/adapters/archive.ts`                 | Read-only archive/`.mbsksacc` adapter                                                             |
| `server/adapters/index.ts`                   | Built-in registry, default source discovery, source/vendor resolution helpers                    |
| `server/export/manifest.ts`                  | `.mbsksacc` manifest schema (Elysia `t`), `buildManifest`, `validateManifest`, path validation     |
| `server/export/`                             | ZIP/tar.xz codecs, importer, validation, canonical export helpers                                 |
| `server/cleanup/index.ts`                    | Versioned cleanup engine (tool calls, reasoning, subagents, asset GC, scope)                      |
| `server/library/schema.ts`                   | Drizzle Library schema (packs, sessions, messages, parts, assets, tags, presets, policies, jobs)  |
| `server/library/migrations/`                 | Checked-in Drizzle SQL migrations                                                                 |
| `server/library/index.ts`                    | Library default path resolution + `openLibrary`                                                    |
| `server/library/store.ts`                    | `DrizzleLibraryStore` implementing `LibraryStore`                                                 |
| `server/library/archive-service.ts`          | Archive import/preview/cleanup/export and pack management                                         |
| `server/library/collection-service.ts`       | Copy-mode collection preflight and import (`CopyCollectionService`)                               |
| `server/library/move-service.ts`             | Move/Evict preflight, backup, cleanup, import, verification, eviction, audit                      |
| `server/library/source-hub.ts`               | Active source resolution, source registration, library fallback                                   |
| `server/jobs/service.ts`                     | Persistent job manager + SSE progress                                                             |
| `server/standalone/`                         | Inlines Vite-built standalone JS/CSS into self-contained `/standalone.html`                       |
| `server/database.ts`                         | Compatibility re-export shim for shared utilities (no DB side effects)                            |
| `src/`                                       | React + TypeScript frontend source (`main.tsx`, `api/`, `state/vault.ts`, `components/`, `types/vault.ts`, `transcript/`, `standalone/`) |
| `vite.config.ts`, `vite.standalone.config.ts`, `tsconfig.frontend.json` | Main and standalone Vite builds (root `src`, output `public/`) and frontend TS config |
| `drizzle.config.ts`                          | Drizzle Kit config for Library migrations                                                         |
| `public/index.html`, `public/assets/`        | Built frontend output (from Vite)                                                                 |
| `public/plugin-api.js`                       | Plugin registry (`window.OCV`) + ZIP helper                                                       |
| `public/standalone/index.html`               | Built standalone viewer shell (Vite output, inlined by `/standalone.html`)                        |
| `public/styles.css`                          | Design system styles (light + dark tokens)                                                        |
| `public/plugins/*.js`                        | Drop-in plugins (discovered at startup)                                                           |
| `tests/`                                     | `bun:test` fixtures/tests for adapters, export/manifest, library, policies, app injection         |

## Architecture

```text
bin/cli.ts                    → Composition root (flags/env → startup sources → app)
server/launch.ts              → Direct env-based server entry
server/startup.ts             → Default source discovery, Library, SourceHub
server/app.ts                 → Manual Bun.serve/createHandler router with injected services
server/routes-extensions.ts   → Archive/library/cleanup/move/jobs/SSE/retention/collection-policy routes
server/core/                  → Canonical model, ports, registry, export, serializers
server/adapters/*.ts          → Vendor adapters + codecs (OpenCode v1/v2, Antigravity, Pi, archive)
server/export/                → .mbsksacc manifest (Elysia t schema), codecs, importer, validation
server/cleanup/               → Cleanup rules engine
server/library/               → Drizzle schema/migrations, LibraryStore, archive/source/move/collection services
server/jobs/                  → Persistent job manager + SSE
server/standalone/            → Inlines Vite-built standalone assets into `/standalone.html`
src/                          → React + TypeScript ChatVault UI source (Vite, Tailwind, TanStack Query)
src/standalone/               → React offline archive viewer (separate Vite build)
public/                       → Built UI output + shared static assets/plugins
```

Routes in `server/app.ts` and `server/routes-extensions.ts` must only call injected `SessionStore`/`LibraryStore`/services - never open SQLite or import vendor-specific code directly. New vendors are added by implementing `SessionStore`/`AdapterDefinition` in `server/adapters/` (or via `OCV_ADAPTERS_DIR`) without touching routes/frontend/core.

**Elysia decision:** keep the manual `createHandler`/`Bun.serve` router and contain Elysia to `t` schemas in `server/export/manifest.ts`. The manual router is already tested and handles streaming/SSE, raw asset bytes, capability gating, and custom route handlers; adding Elysia as a second HTTP framework would not add value. Elysia `t` defines `ManifestSchema` and `getManifestJsonSchema()`; `validateManifest` does explicit fail-soft runtime checks and produces safe `StoreError(400)` failures.

## Database Behavior

- **Live vendor sources are always read-only.** Adapters open vendor stores in read-only mode (`write: false`). `--write`/`OCV_WRITE=1` are accepted for backward compatibility but ignored with a warning in `bin/cli.ts`/`server/launch.ts`. Every non-GET vendor write/maintenance route returns `403` pointing to archive Move/Evict.
- **Vendor capabilities.** `GET /api/config` reports `write: false` and `capabilities.write/delete/vacuum/checkpoint: false`. `evict: true` is set only for OpenCode v1 and Pi, which implement safe `evictSessions`; OpenCode v2 and Antigravity are read-only with `evict: false`. The frontend gates actions on capabilities.
- **App Library.** A separate SQLite database managed through Drizzle ORM (`server/library/schema.ts` + checked-in migrations). Default path is `~/.local/share/legacy-chats/library.sqlite` (`XDG_DATA_HOME` respected, `OCV_LIBRARY_PATH` or `--library-dir` override), with an `assets/` directory beside it. Tables cover packs, projects, sessions, events, messages, parts, assets, settings, tags, session metadata, cleanup presets/transforms, collection policies, jobs, eviction audits, and pack retention.
- **Library mutations.** Imports, tags/metadata, trash/restore/purge, cleanup, collection policies, jobs, retention cleanup, and pack deletion operate only on the Library. Library sessions use stable logical IDs so pack-scoped IDs never break metadata. Imported archives and live vendor data are never mutated except by explicit Move/Evict on supporting adapters.
- **Safe Move/Evict.** OpenCode v1 and Pi implement `capabilities.evict` + `evictSessions`. Move/Evict runs preflight (skips active/in-progress session trees; age uses `updatedAt`), stages and verifies a cleaned Library copy, retains a raw backup pack by default, then evicts selected sessions from the vendor, writes an eviction audit, and honors retention. Projects are never deleted. Copy-only imports work for all sources and never delete vendor data.
- **WAL + event hygiene (v1).** Read paths open SQLite read-only. The explicit `evictSessions` path briefly opens the v1 database read-write with foreign keys, deletes selected sessions/messages/parts plus related `event`/`event_sequence` rows, and runs `PRAGMA wal_checkpoint(TRUNCATE)`. `POST /api/purge-events` and vacuum/checkpoint routes are not available on live sources (403).
- **OpenCode auto selection.** When both v1 and v2 tables exist, `--vendor opencode` / auto-detection prefers v2. Use `--vendor opencode-v1` or `--schema v1` to force v1, or `--vendor opencode-v2` to force v2. Default source discovery checks `~/.local/share/opencode/opencode.db`, `~/.pi/agent/sessions`, and `~/.gemini/antigravity-cli`; missing defaults are reported unavailable without failing startup.
- **Canonical export.** All vendors export the same versioned document (`schemaVersion: 1`, `vendor`, `source`, `exportedAt`, `project`, `session`, `messages`, `subagents`, `attachments`, `branches`, `vendorMeta`). Markdown and HTML render from that document. `.mbsksacc` packs use the Elysia-declared manifest schema (`format: "mbsksacc"`, `formatVersion: 1`, `schemaVersion: 1`) with tolerant/strict validation. Bulk export uses the same canonical JSON/HTML.

## API Surface

### Reads

- `GET /api/projects` - All projects
- `GET /api/projects/:id/sessions?page=&limit=&q=&scope=` - Paginated/searchable project sessions
- `GET /api/sessions/search?q=&scope=&page=&limit=` - Global session search
- `GET /api/sessions/:id` - Session detail (session + messages + parts)
- `GET /api/sessions/:id/subagents` - Subagent sessions
- `GET /api/sessions/:id/export?format=md|json|html|mbsksacc` - Export single session (canonical doc; `.mbsksacc` supports presets and Library `deleteFromLibrary=1`)
- `GET /api/parts/:id/image` - Base64 image extraction (capability-gated)
- `GET /api/events` - Event-log stats (v1; returns `available:false` when unsupported)
- `GET /api/plugins` - Discovered plugins
- `GET /api/config` - `{ write, vendor, label, capabilities, version, sourceId, theme, sources, library }`
- `GET /api/db` - DB size, free pages for SQLite-backed stores that expose it
- `GET /api/sources`, `POST /api/sources/open` - source selection / open archive or vendor source
- `GET /api/archives`, `POST /api/archives/preview`, `POST /api/archives/import`, `GET/DELETE /api/archives/:id` - Library packs / `.mbsksacc` import from file
- `POST /api/import/vendor/preview` - non-mutating vendor import preview (`{ ok, mode, preflight, resolved }`)
- `POST /api/import/vendor` - vendor import (defaults to sessions older than 7 days by last activity; `mode: "copy"` default for all sources, `mode: "clear"` for safe-eviction adapters; `async: true` returns `202` with a job)
- `GET /api/assets/:sha256` - content-addressed asset bytes (`nosniff`, sandbox CSP)
- `GET/PATCH /api/sessions/:id/metadata`, `GET/POST/PATCH/PUT /api/sessions/:id/tags`, `POST /api/sessions/:id/trash|restore|purge` - Library metadata lifecycle
- `GET/POST /api/tags`, `DELETE /api/tags/:id`
- `GET/POST /api/cleanup/presets`, `GET/PATCH/DELETE /api/cleanup/presets/:id`, `GET /api/cleanup/transforms`, `POST /api/cleanup/preview|apply`
- `POST /api/move/preflight`, `POST /api/move|/api/move/execute|/api/evict` - verified Move/Evict (`async: true` creates a job)
- `GET/POST /api/jobs`, `GET/DELETE /api/jobs/:id`, `POST /api/jobs/:id/retry` (recreates/starts a new job for failed/canceled `move-evict`, `collection-policy`, or `import-vendor` jobs; `202 { ok, job }`, `400` for active/unsupported jobs), SSE `GET /api/jobs/events` and `GET /api/jobs/:id/events`
- `GET/POST /api/collection-policies`, `GET/PATCH/PUT/DELETE /api/collection-policies/:id`, `POST /api/collection-policies/:id/preview`, `POST /api/collection-policies/:id/run` - saved import/Move/Evict policies; default copy mode, optional clear/evict mode, default 7-day age scope
- `GET /api/audits` (alias `/api/eviction-audits`)
- `GET/POST /api/retention`, `POST /api/retention/cleanup`
- `POST /api/export` - `{ format: "mbsksacc"|"json"|"md"|"html", profile?, presetId?, sessionIds?, projectIds?, includeSubagents?, deleteFromLibrary? }` (Library-only removal after successful export; vendor returns 403)
- `GET /standalone.html` - offline single-file archive viewer

All read endpoints accept `?source=<sourceId>` to scope to a selected vendor source, opened archive, or Library.

### Writes / read-only behavior

Legacy vendor write and maintenance routes are retained but always return `403`:

- **Projects**: `POST/PATCH/PUT/DELETE /api/projects` and `/api/projects/:id`
- **Sessions**: `POST/PATCH/PUT/DELETE /api/sessions` and `/api/sessions/:id`
- **Messages**: `POST /api/sessions/:id/messages`, `PATCH/PUT/DELETE /api/messages/:id`
- **Parts**: `POST /api/messages/:id/parts`, `PATCH/PUT/DELETE /api/parts/:id`
- **Maintenance**: `POST /api/vacuum`, `POST /api/checkpoint`, `POST /api/bulk-delete`, `POST /api/purge-events`

Mutable routes are the archive/library/Move/Evict endpoints listed above. They require a Library and capability checks; only Move/Evict on adapters with `evict: true` may delete vendor sessions.

## Frontend

- **Source**: `src/` - React 19 + TypeScript ChatVault-style SPA (`main.tsx`, `api/`, `state/vault.ts`, `components/{layout,screens,ui,library}/`, `types/vault.ts`, `transcript/`) plus the React offline viewer in `src/standalone/`. Tailwind CSS v4 provides styling from `src/index.css` design tokens. Vite (`vite.config.ts`, root `src`) builds production output into `public/` (`public/index.html`, `public/assets/`). `vite.standalone.config.ts` builds the standalone viewer into `public/standalone/index.html` and `public/assets/standalone-*`, which `server/standalone/` inlines for `/standalone.html`. Shared static assets stay in `public/`: `plugin-api.js`, `styles.css`, `plugins/`.
- **Scripts**: `bun run build` (main + standalone Vite builds), `bun run dev:web` (Vite dev server on port 5174, proxying `/api` and `/plugins` to `localhost:3456`).
- **ChatVault workspace**: collapsible source/project sidebar, chat list with filter toolbar, message reader with inspector, lists, import/library, storage, settings, trash, export, and command palette.
- **Server state** via TanStack Query hooks in `src/state/vault.ts` (config/sources, projects, sessions, session detail and metadata, server search, and mutation cache invalidation); UI-only state lives in React state.
- **Plugin-aware**: loads shared `plugin-api.js`; plugins extend rendering, exports, actions, and bulk operations. Plugins cannot write to live vendor sources.

## Design System

Uses the ChatVault design language from the reference React design:

- **Fonts**: Plus Jakarta Sans (display), DM Sans (body), JetBrains Mono (code)
- **Palette**: dark and light themes via `--cv-canvas`, `--cv-surface`, `--cv-surface-tonal`, `--cv-border`, `--cv-ink`, `--cv-accent`, `--cv-live`, `--cv-warn`, `--cv-danger`
- **Styling**: Tailwind CSS v4 utilities plus semantic `--cv-*` CSS variables in `src/index.css`

## Running & Commands

```bash
bun run dev            # Server dev mode with watch (server/launch.ts)
bun run start          # Production server (server/launch.ts)
bun run build          # Build React frontend and standalone viewer (src/ → public/)
bun run dev:web        # Vite frontend dev server (port 5174, proxies API)
bun run typecheck      # bun check + tsc -p tsconfig.frontend.json --noEmit
bun test               # bun:test suite
bunx @homescriptone/opencode-viewer-extender   # CLI (port 3456, auto-opens browser)
```

**Defaults:** CLI defaults to port `3456`. Running `server/launch.ts` directly picks a random port unless `OCV_PORT` is set. CLI and direct entry discover default OpenCode/Pi/Antigravity sources read-only plus the App Library. `--write`/`OCV_WRITE=1` are ignored with a warning. Override with `OCV_PORT`, `OCV_VENDOR`, `OCV_SOURCE`, `OCV_DB_PATH`, `OCV_ADAPTERS_DIR`, or `OCV_LIBRARY_PATH` (`--library-dir` for CLI).

**Vendors / flags:** `--vendor opencode|opencode-v1|opencode-v2|pi|antigravity` (plus custom adapters), `--schema v1|v2`, `--source <path|kind:path>`, `--db <path>`, `--library-dir <dir>`, `--adapters-dir <dir>`, `--no-open`.

**Tests:** `bun test` covers v1/v2/Pi/Antigravity adapters, unified export, `.mbsksacc` manifest validation, archive/library/move/evict, collection policies, Drizzle library schema, startup source discovery and read-only enforcement, and route capability gating with injected fake stores.

## Conventions

- **Dependencies**: avoid adding new dependencies; existing ones are Bun built-ins plus Drizzle ORM, Elysia schemas (manifest only), React 19 / TanStack Query / Tailwind CSS v4 / Vite (frontend), lucide-react icons, and small codec/rendering libraries already in `package.json`. Do not introduce a second HTTP framework or new vendor branches in routes/core.
- **Keep minimal** - avoid splitting files unless necessary or clearly beneficial.
- **Use prepared statements** for all SQL queries (never string-concatenate user input into SQL).
- **Separation of concerns**: adapters own storage access/codecs; `server/core/` owns canonical types/ports/export; `server/library/` owns Library schema/services; `server/app.ts` + `routes-extensions.ts` own HTTP routing/static serving with injected dependencies; `src/` owns the UI.
- **Adapters**: new vendors implement `SessionStore` + `AdapterDefinition` (optional `PayloadCodec`/`SessionIndex`) under `server/adapters/` and register in `server/adapters/index.ts`, or are loaded from `OCV_ADAPTERS_DIR`. Do not add vendor-specific branches to routes/frontend/core.
- **Follow existing code style** - mimic patterns, naming, and structure when editing.
- **Security-first**: Never log or expose secrets/keys. Never commit secrets to the repo.
- **No unnecessary comments** - do not add comments unless explicitly requested by the user.
- **Minimal, direct changes** - make the smallest correct change to satisfy the task.
- **Type correctness** - run `bun run typecheck` after non-trivial changes and before considering work complete when relevant.
- **Do not commit changes** unless the user explicitly asks you to. Never assume commit permission.
- **Prefer search/read first** - understand context (surrounding code, imports, conventions) before editing.

## Safety & Rules for Agents

- **Read before editing**: For existing files, read with sufficient context before making edits. Prefer editing existing files over creating new ones unless explicitly required.
- **Verify with typecheck**: If `bun run typecheck` exists/works, run it after changes that affect types or server code. If unsure of the correct verification command, ask the user.
- **No speculative docs**: Never proactively create `README.md`, `*.md`, or other docs unless explicitly requested.
- **Respect read-only default**: Live vendor sources must never be written. Do not add write routes to vendor adapters or reintroduce `--write` edit mode; library mutations and explicit Move/Evict are the only write paths.
- **Preserve behavior**: Avoid changing unrelated code. Keep changes focused and idiomatic to this codebase.
- **Tool use discipline**: Batch independent reads/searches in parallel when useful. Avoid redundant tool calls.

## Release Process

This project uses **npm Trusted Publishing (OIDC)** with [release-please](https://github.com/googleapis/release-please-action) for fully automated releases.

### Automated Flow

1. **Commit with Conventional Commits** - Use `feat:`, `fix:`, `chore:`, `refactor:`, `docs:`, `perf:`, `test:`, `build:`, `ci:`, or include `BREAKING CHANGE:` in the commit body for breaking changes.
2. **Merge to `main`** - release-please automatically opens or updates a **Release PR** that bumps `package.json`, updates `CHANGELOG.md`, and prepares the next semantic version.
3. **Merge the Release PR** - release-please creates a GitHub Release and pushes the version tag (`vX.Y.Z`).
4. **Auto-publish to npm** - `.github/workflows/publish.yml` triggers on `release: published`, runs `bun install --frozen-lockfile`, `bun check`, optional `build`/`test`, and `npm publish --provenance --access public`.

No manual tagging is required for normal releases.

### Release-Please Config

- **Workflow:** `.github/workflows/release-please.yml` - runs on pushes to `main`, uses `release-type: node`, package `@homescriptone/opencode-viewer-extender`.
- **Publish:** `.github/workflows/publish.yml` - runs on `release: published` (not tag pushes). Also supports `workflow_dispatch` for manual republishing if needed.
- **Trusted Publishing:** Requires npm Trusted Publisher configured for `homescriptone/opencode-viewer-extender` pointing to workflow `publish.yml` (OIDC, no `NPM_TOKEN` secret).

### Manual Fallback

If you need to cut a release manually, push a semantic version tag. The publish workflow will **not** trigger on tag pushes anymore (it now triggers on GitHub Release publication). Prefer the automated release-please flow. If you must force a manual npm publish, use `workflow_dispatch` on the Publish workflow after creating a release/tag.

```bash
git tag v1.4.0
git push origin v1.4.0
```

> Note: With the new setup, pushing tags alone does not auto-publish. Let release-please create the release from the Release PR, or create a GitHub Release from that tag to trigger publishing.

### Agent Rules for Releases

- **Do not guess versions.** Never manually bump versions - let release-please handle it based on Conventional Commits.
- **Enforce Conventional Commits.** When asked to "prepare a release" or "bump version", rewrite/organize commits to follow Conventional Commits, or instruct to merge conventional commits to `main` so release-please can generate the Release PR.
- **Prefer automated path.** If release-please workflows exist, always use the Release PR → merge flow. Only use manual tagging if explicitly requested and the user understands it won't auto-publish without a corresponding GitHub Release.
- **Check CI state.** After a Release PR merges, verify the Release was created and the Publish workflow succeeded. If publish fails, inspect logs and report the failure (do not retry by pushing duplicate tags).
