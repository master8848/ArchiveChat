# Archive Chat

[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A local-first web GUI to **archive, browse, search, export, and clean** AI agent chats. It ships with adapters for [OpenCode](https://opencode.ai) SQLite databases (v1 and v2 schemas), Antigravity CLI storage, Pi coding-agent JSONL session trees, Claude Code project transcripts, and OpenAI Codex rollout JSONL sessions, and the adapter system is designed to grow to more sources, including web chat exports. Cleanup presets strip tool calls, reasoning traces, and other bulky payloads so transcripts stay small and portable. Live sources are always opened read-only; an app-owned Library stores imported archives, cleanup presets, collection policies, and verified Move/Evict packs. Everything stays entirely on your machine.

Runs with one command after cloning:

```bash
bun install && bun run start
```

## Features

- **Multi-vendor / multi-source** - OpenCode v1 schema, OpenCode v2 schema, Antigravity CLI, Pi coding agent, Jcode, Claude Code, and Codex, plus drop-in custom adapters. Default OpenCode, Pi, Antigravity, Jcode, Claude Code, and Codex sources are discovered automatically alongside the App Library.
- **Read-only live sources** - Live vendor stores are always opened read-only. Vendor write and maintenance endpoints return `403`; `--write`/`OCV_WRITE` is accepted for compatibility but ignored with a warning. Only archive/library Move/Evict may remove sessions from supporting adapters.
- **Unified canonical export** - Export any vendor as the same versioned JSON document, Markdown, or standalone HTML. Bulk ZIP export includes unified JSON/HTML plus XML.
- **Capability-aware UI** - Unsupported controls are hidden automatically and the active source is shown in the header.
- **Three-panel UI** - Browse projects, sessions, and the full message thread in one view.
- **Rich message rendering** - Renders text (Markdown), reasoning, tool calls (with inputs/outputs), patches, file attachments, images (click to expand), agent pills, step-finish costs, and compaction markers.
- **Subagents** - Subagent sessions are interleaved in the timeline. Click to drill into a subagent run, and use "Back" to return.
- **Powerful search** - Global cross-project session search with scope filters (all / user / assistant/model messages).
- **Flexible export** - Export a single session as Markdown or JSON, or select multiple projects/sessions and export everything as a single `.zip` (with JSON, XML, and HTML per item).
- **Extensible via plugins** - Drop `.js` files in `public/plugins/` to add custom part renderers, export formats, session actions, or bulk actions. Toggle plugins on/off in the UI.
- **Local-first** - No network requests leave your machine. All data comes directly from your local sources and the app-owned Library.
- **`.mbsksacc` archive format** - Export/import canonical versioned archives (readable ZIP or compact `tar.xz`) with manifest, projects, sessions, messages, events and assets. Includes a standalone offline viewer at `/standalone.html`.
- **App Library & archive management** - Import archives into the local SQLite library with tolerant/strict validation, previews and dedupe. Tag, star, pin, hide, trash/restore and purge sessions using stable logical IDs (pack-scoped IDs never break metadata).
- **Reusable cleanup presets** - Versioned filters for tool-call summaries/drops, reasoning removal, subagent transcript collapse and asset GC, with before/after size and count previews. Transforms are recorded in `manifest.json`.
- **Collection policies** - Save reusable rules (cleanup rules plus scope, profile, retention, and backup options) and run them on demand with preflight preview, dry run, or async jobs.
- **Safe Move / Evict** - Move selected session trees from a supporting vendor into the Library: preflight (activity + age-by-last-activity policies), raw backup pack, cleaned import, verification, commit, vendor eviction, audit log and retention. Projects are never deleted; partial failures are recorded per session. Adapters without safe eviction expose Import/Copy only.
- **Theme and accent** - Independent neutral surface themes (light/dark) and six poppy, low-glare accent colors, persisted locally and in App Library preferences.

## Requirements

- [Bun](https://bun.sh) runtime (`curl -fsSL https://bun.sh/install | bash`)
- At least one supported source: OpenCode SQLite DB, Antigravity CLI directory, Pi sessions directory, Claude Code projects directory, or Codex sessions directory. The App Library is created automatically and can be used on its own.

## Quick Start

```bash
# Run and auto-open in your browser
bun run start
```

The app will open at `http://localhost:3456` by default. With no flags it discovers the default OpenCode (`~/.local/share/opencode/opencode.db`), Pi (`~/.pi/agent/sessions`), Antigravity (`~/.gemini/antigravity-cli`), Jcode (`~/.jcode/sessions`), Claude Code (`~/.claude/projects`), and Codex (`~/.codex/sessions`) sources when present and opens them read-only alongside the App Library. The first available default source becomes active (the Library when none exist); pick another source in the header.

## Usage

```bash
# Custom port
bun run start -- -p 8080

# Custom OpenCode database path
bun run start -- --db /path/to/opencode.db

# Explicit OpenCode schema selection
bun run start -- --vendor opencode-v1 --db /path/to/opencode.db
bun run start -- --schema v2 --db /path/to/opencode.db

# Pi coding agent sessions
bun run start -- --vendor pi --source ~/.pi/agent/sessions

# Antigravity CLI conversations
bun run start -- --vendor antigravity --source ~/.gemini/antigravity-cli

# Claude Code project transcripts
bun run start -- --vendor claude-code --source ~/.claude/projects

# OpenAI Codex rollout sessions
bun run start -- --vendor codex --source ~/.codex/sessions

# Use a custom Library directory
bun run start -- --library-dir ~/.local/share/legacy-chats

# Don't auto-open the browser
bun run start -- --no-open
```

`--source` accepts a plain path or `kind:path` where kind is `sqlite`, `directory`, `jsonl-dir`, or `custom`. Without `--vendor`, the source shape is auto-detected. An explicit `--source`/`--vendor` selects the active source while discovered defaults remain available in the source switcher.

> `--write` and `OCV_WRITE=1` are accepted for backward compatibility but ignored with a warning: live vendor sources are always read-only.

### Environment Variables

You can also configure via environment variables instead of CLI flags:

| Variable           | Purpose                                                                                | Default                                          |
| ------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `OCV_PORT`         | Server port                                                                            | `3456` (CLI), random (direct `server/launch.ts`) |
| `OCV_VENDOR`       | Adapter/vendor (`opencode`, `opencode-v1`, `opencode-v2`, `pi`, `antigravity`, `jcode`, `claude-code`, `codex`, custom) | auto-detect                                      |
| `OCV_SOURCE`       | Explicit source path or `kind:path`                                                     | none (discover defaults)                         |
| `OCV_DB_PATH`      | Path to OpenCode SQLite DB                                                             | `~/.local/share/opencode/opencode.db`            |
| `OCV_ADAPTERS_DIR` | Directory of external adapter modules                                                  | -                                                |
| `OCV_LIBRARY_PATH` | SQLite path for the app-owned Library                                                  | `${XDG_DATA_HOME:-~/.local/share}/legacy-chats/library.sqlite` |

## Read-Only by Default

Every live vendor source (OpenCode v1/v2, Pi, Antigravity, Jcode, Claude Code, Codex, and custom adapters) is opened **read-only**. `GET /api/config` reports `write: false` and `capabilities.write`, `delete`, `vacuum`, and `checkpoint` as false. Non-GET vendor write and maintenance requests return `403` with a message pointing to archive/library Move/Evict.

`--write` and `OCV_WRITE=1` are parsed for compatibility but ignored with a console warning. There is no edit mode and no undo for vendor data.

The only way to remove sessions from a vendor is an explicit archive/library **Move/Evict** for adapters that implement safe eviction (currently OpenCode v1 and Pi). Move/Evict stages and verifies a cleaned pack, keeps a raw backup pack by default, evicts selected session trees, and records an audit entry. Projects are never deleted; active session trees are skipped. All Library operations (imports, metadata, tags, trash/restore/purge, cleanup, retention) touch only the app-owned Library.

## Reclaiming Space & Library Lifecycle

Live vendor databases are never vacuumed or checkpointed by the app, because they are opened read-only. `POST /api/vacuum`, `POST /api/checkpoint`, `POST /api/bulk-delete`, and `POST /api/purge-events` return `403` on live sources. Use the originating vendor tooling for live database maintenance.

Space is reclaimed through the Library lifecycle instead:

- **Move / Evict** copies selected session trees into the Library as a cleaned pack plus a raw backup pack (unless explicitly skipped with confirmation), then evicts the verified sessions from the supporting vendor.
- **Retention cleanup** (`POST /api/retention/cleanup`) removes expired backup packs while keeping packs referenced as Move/Evict targets.
- **Trash / Purge** and pack deletion remove Library records; content-addressed assets are garbage-collected when no longer referenced.
- `GET /api/db` reports size and free-page information for SQLite-backed stores that expose it. `GET /api/config` reports Library pack, session, and asset counts plus the resolved Library path.

The Library is a separate SQLite database under `~/.local/share/legacy-chats/` by default (`XDG_DATA_HOME` is respected; `OCV_LIBRARY_PATH` or `--library-dir` overrides it). It stores `library.sqlite` and an `assets/` directory.

## Archives, Library & Archive Management

### `.mbsksacc` format

Archives are canonical, versioned, self-describing packs:

- `manifest.json` - `format: "mbsksacc"`, format/schema version, profile/container, source info, counts, session/project/asset index, optional cleanup transform summary and provenance.
- `projects.jsonl` - canonical project records.
- `sessions/<stem>.jsonl` - canonical session header followed by events and messages/parts.
- `assets/<sha256>.<ext>` - content-addressed attachments.

Two profiles/containers are supported: **readable** (ZIP) and **compact** (`tar.xz`). Large or malformed packs are validated row-by-row by default in **tolerant** mode: otherwise fatal manifest/session-header failures still fail the pack/session, malformed JSONL lines are quarantined into inline "Record could not be parsed" placeholders, invalid parts are replaced without discarding their message, unknown record types warn, and missing assets render placeholders. Pass `validationMode: "strict"` to reject any issue. Imported archives and vendor sources are never mutated.

### Distinct operations

| Operation | What it does |
| --- | --- |
| **Open** | Opens a source/archive in place, read-only. |
| **Import from file** | Imports a `.mbsksacc` file into the app-owned Library (upload, base64, or path; dedupe by content hash; tolerant/strict validation; warnings recorded). |
| **Import from vendor** | Copies matching session trees from a vendor source into the Library without deleting vendor data. Defaults to sessions older than 7 days by last activity when no selection scope is given; works for all sources (copy-only, no eviction capability required); skips active session trees and copies subagent trees atomically. |
| **Export** | Exports a session or store as `.mbsksacc` (readable/compact), JSON, Markdown or HTML. |
| **Export and remove** | For a Library source, an export in any supported format can remove the exported session(s) from the Library when `deleteFromLibrary=1` (`removeAfterExport`/`deleteAfterExport` aliases) is requested; projects and session metadata are preserved. For vendor sources writes are forbidden (403), so removing requires Move/Evict on an adapter with safe eviction. |
| **Cleanup** | Applies versioned filter presets to an export copy, previews counts/bytes, records transforms in the manifest, optionally downloads or imports the cleaned copy. |
| **Move / Evict (import and clear)** | Destructive, explicit operation only when the adapter implements safe eviction (currently OpenCode v1 and Pi). Performs verified backup, cleanup, import, and eviction; projects are never deleted; active trees are skipped; raw backup retained (default 7 days); irreversible mode requires explicit confirmation. |
| **Hide** | Library-only visibility flag; never modifies vendor data. |
| **Trash / Restore / Purge** | Soft-delete to Trash, restore, or irreversibly mark purged; tags/metadata and projects are preserved. |

Subagent trees are moved/evicted or copied atomically; if any session in a tree is active/in-progress, the whole tree is skipped. Age policies use last activity (`updatedAt`), not creation time. Projects remain independent and zero-session projects are allowed. Every eviction writes an audit record (source, session IDs, counts, hashes, backup/target packs, adapter, timestamps, status, per-session results).

### Import routes

- **From a file** - `POST /api/archives/preview` previews and `POST /api/archives/import` imports a `.mbsksacc` file. Requests may be `multipart/form-data` (file field or path), JSON with `path` or `base64`, or a raw archive body with `x-filename` or `?filename=`. Optional `validationMode: "tolerant" | "strict"` controls validation.
- **From a vendor source** - `POST /api/import/vendor/preview` returns `{ ok, mode, preflight, resolved }` without mutating anything. `POST /api/import/vendor` imports matching session trees into the Library; `mode: "copy"` is the default and works for every source without deleting vendor data, while `mode: "clear"` (aliases `evict`, `move`) uses Move/Evict and requires an adapter with safe eviction. With no selection scope it defaults to sessions older than 7 days by last activity (`updatedAt`); active session trees are skipped and subagent trees are copied/moved atomically. Accepts `sourceId`, `sessionIds`, `rules`/`cleanup`/`scope`, `olderThanDays`/`ageDays`, `profile`, `retentionDays`, `includeSubagents`, `rootOnly`, `dryRun`, `async` (`async: true` returns `202` with a job), and the cleanup fields.
- **From a vendor source and clear (Move/Evict)** - `POST /api/move/preflight` checks eligibility, and `POST /api/move`, `/api/move/execute`, or `/api/evict` perform verified backup, cleanup, import, eviction, and audit. These require an adapter with safe eviction (OpenCode v1 and Pi); other adapters report `supported: false` and must use copy-only import.

### Export and remove

- Single-session export: `GET /api/sessions/:id/export?format=md|json|html|mbsksacc`. For a Library source, add `deleteFromLibrary=1` (aliases `removeAfterExport=1`, `deleteAfterExport=1`) to remove the exported session tree from the Library after a successful export. Projects and session metadata are preserved. On live vendor sources this parameter returns `403`.
- Store export: `POST /api/export` accepts `{ format, profile?, presetId?, sessionIds?, projectIds?, includeSubagents?, deleteFromLibrary?, removeAfterExport? }`. With `deleteFromLibrary: true` (or the alias) on a Library source, the exported session(s) (`sessionId`/`sessionIds` required) are removed from the Library after the export succeeds. On vendor sources it returns `403`.
- For live vendor sources, there is no export-and-remove path; use Move/Evict only when the adapter supports safe eviction.

### Collection policies

Collection policies are saved, reusable import/Move/Evict rule sets stored in the Library (`collection_policies`). A policy has an `id`, a `name`, and a `rules` object. Rules accept cleanup fields directly (or nested under `cleanup`) and match the cleanup/scope model:

- `mode`: `copy` (default, copies matching sessions into the Library and leaves vendor data in place) or `clear` (Move/Evict, removing verified sessions only for adapters with safe eviction)
- `toolCalls`: `keep_full`, `summary_only`, `drop_output`, or `drop`
- `reasoning`: `keep` or `drop`
- `subagents`: `{ reasoning, toolCalls, collapseTranscript, dropEvents, keepNested }`
- `assets`: `{ gcUnreferenced }`
- `scope`: `{ projectIds, vendors, sessionIds, tags, olderThanDays, rootOnly, includeSubagents }`; defaults to `olderThanDays: 7` when no selection scope or session IDs are provided
- `olderThanDays` / `ageDays` as top-level aliases, and `ageBased: true` to force the default age strategy
- `presetId` / `presetName` / `preset`: merge a stored cleanup preset, with explicit fields winning
- `profile`: `readable` or `compact`
- `retentionDays`: positive number of days to retain the raw backup pack
- `skipBackup`, `confirmIrreversible`, `includeSubagents`, `sourceId`, `sessionIds`

Create a policy:

```http
POST /api/collection-policies
Content-Type: application/json

{
  "name": "Old Pi sessions",
  "rules": {
    "mode": "copy",
    "toolCalls": "summary_only",
    "reasoning": "drop",
    "assets": { "gcUnreferenced": true },
    "scope": { "vendors": ["pi"], "olderThanDays": 30, "rootOnly": true },
    "profile": "compact",
    "retentionDays": 14
  }
}
```

A clear/evict example for an older-session sweep:

```json
{
  "name": "Clear stale OpenCode sessions",
  "rules": {
    "mode": "clear",
    "olderThanDays": 7,
    "toolCalls": "drop_output",
    "reasoning": "drop",
    "retentionDays": 7
  }
}
```

- `POST /api/collection-policies/:id/preview` evaluates the policy without changing anything. Optional body fields (`sourceId`, `sessionIds`, `now`, `mode`) or `?source=` override the policy scope. Returns the policy, the resolved rules/profile/retention, and a preflight report (`supported`, `eligibleRoots`, `entries`, `skipped`, `counts`, `updatedAtRange`). Preview never evicts or imports.
- `POST /api/collection-policies/:id/run` runs the policy. In `copy` mode (default) it copies eligible session trees into the Library (cleanup + import, no vendor deletion, works for all sources). In `clear` mode it executes the Move/Evict pipeline (preflight, staged backup pack, cleaned import, verification, vendor eviction, audit log) and requires an adapter with safe eviction. Optional body/query fields: `sourceId`, `sessionIds`, `dryRun`, `mode`, and `async` (`true` or `?async=1` returns `202` with a persistent job). `skipBackup` requires `confirmIrreversible: true` unless `dryRun` is set.
- Preview and run require a Library; copy-mode runs work for every source, while clear-mode preview/run requires an adapter with safe eviction (otherwise `403`).

### Standalone offline viewer

`GET /standalone.html` serves a single self-contained HTML page assembled from the Vite-built React standalone viewer (`src/standalone/`), `public/styles.css`, and its bundled runtime (ZIP/tar.xz with no CDN). Drop a `.mbsksacc` file to view it completely offline. Run `bun run build` after standalone source changes so the route has fresh assets to inline.

### Library, jobs, presets and retention APIs

- `GET /api/sources`, `POST /api/sources/open` - source selection / open archive or vendor source
- `GET /api/archives`, `POST /api/archives/preview`, `POST /api/archives/import` (`async=1` queues an import job), `GET/DELETE /api/archives/:id` (`?async=1` queues batch deletion)
- `POST /api/library/delete` (`{ scope: { provider|providers|vendors|sessionIds|listId }, deleteChats? }` queues provider/chat/list deletion), `DELETE /api/lists/:id` (list only) or `DELETE /api/lists/:id?deleteChats=1` (list and its chats)
- `POST /api/import/vendor/preview` - non-mutating vendor import preview (`{ ok, mode, preflight, resolved }`)
- `POST /api/import/vendor` - vendor import (defaults to sessions older than 7 days by last activity; `mode: "copy"` default for all sources, `mode: "clear"` for safe-eviction adapters; `async: true` returns `202` with a job)
- `GET /api/assets/:sha256` - safely served asset bytes (`nosniff`, sandbox CSP)
- `GET/PATCH /api/sessions/:id/metadata`, `GET/POST/PATCH/PUT /api/sessions/:id/tags`, `POST /api/sessions/:id/trash|restore|purge`
- `GET/POST /api/tags`, `DELETE /api/tags/:id`
- `GET/POST /api/cleanup/presets`, `GET/PATCH/DELETE /api/cleanup/presets/:id`, `GET /api/cleanup/transforms`, `POST /api/cleanup/preview|apply`
- `POST /api/move/preflight`, `POST /api/move|/api/move/execute|/api/evict` (`async: true` creates a job)
- `GET/POST /api/jobs`, `GET/DELETE /api/jobs/:id`, `POST /api/jobs/:id/retry`, `GET /api/jobs/:id/download` (downloads a completed `export-library`/`export-session` artifact), SSE `GET /api/jobs/events` and `GET /api/jobs/:id/events`
- Background jobs are persisted in the SQLite `jobs` table and executed one at a time from a FIFO queue with cooperative event-loop yielding. Supported job types: `prune-parts`, `cleanup-apply`, `delete-session`, `delete-sessions`, `delete-message`, `delete-provider`, `delete-list`, `delete-pack`, `delete-import`, `import-archive`, `export-library`, `export-session`, `import-vendor`, `move-evict`, `collection-policy`. Mutating apply routes return `202 { ok, job }` by default (`POST /api/library/prune`, `POST /api/library/prune` message scope, `DELETE /api/library/sessions/:id`, message delete, `DELETE /api/lists/:id?deleteChats=1`, `POST /api/library/providers/:provider`, `POST /api/library/delete`, `POST /api/archives/import?async=1`, `POST /api/export { async: true }`, `GET /api/sessions/:id/export?async=1`)
- `GET/POST /api/collection-policies`, `GET/PATCH/PUT/DELETE /api/collection-policies/:id`, `POST /api/collection-policies/:id/preview`, `POST /api/collection-policies/:id/run`
- `GET /api/audits` (alias `/api/eviction-audits`)
- `GET/POST /api/retention`, `POST /api/retention/cleanup`
- `POST /api/export` - `{ format: "mbsksacc"|"json"|"md"|"html", profile?, presetId?, sessionIds?, projectIds?, includeSubagents?, deleteFromLibrary? }` (Library-only removal after successful export)
- `GET /api/config` - includes `sourceId`, `sources`, `library`, capabilities and theme

All read endpoints accept `?source=<sourceId>` to scope to a selected vendor source, opened archive or the Library. Non-GET vendor write and maintenance routes return `403`; archive/library routes and Move/Evict operate only through their supporting services and capability checks.

## Export

### Single Session

In the message header, open the **Export** menu to download a session as:

- **Markdown** (`.md`) - Human-readable export
- **JSON** (`.json`) - Canonical versioned export document
- **HTML** (`.html`) - Standalone rendered export
- **Archive** (`.mbsksacc`) - Canonical archive pack (optional cleanup preset; Library sources can remove the exported session with `deleteFromLibrary=1`)

Served by `GET /api/sessions/:id/export?format=md|json|html|mbsksacc`.

The canonical JSON document is the source of truth for all vendors and renderers:

```json
{
  "schemaVersion": 1,
  "vendor": "opencode-v2",
  "source": { "kind": "sqlite", "path": "..." },
  "exportedAt": "...",
  "project": { "id": "...", "name": "...", "worktree": "..." },
  "session": { "id": "...", "title": "...", "parentId": null },
  "messages": [
    {
      "id": "...",
      "role": "assistant",
      "parts": [{ "type": "tool", "name": "shell", "input": {}, "output": "..." }]
    }
  ],
  "subagents": [{ "session": {}, "messages": [], "subagents": [] }],
  "attachments": [{ "partId": "...", "mime": "image/png", "dataUri": "data:image/png;base64,..." }],
  "branches": [],
  "vendorMeta": {}
}
```

Markdown and HTML are rendered from the same document. Raw vendor extras are retained on messages/parts under `raw`.

### Bulk Export (.zip)

Enable **Select** mode, choose projects/sessions (or **All projects** / **All sessions**), then select **Export selected (.zip)**. A progress indicator shows for larger exports.

The archive is organized as follows:

```text
manifest.json
projects/<project>/project.{json,xml,html}
projects/<project>/sessions/<session>/session.{json,xml,html}
sessions/<session>/session.{json,xml,html}    # directly-selected sessions
```

Each selected session is exported using the canonical document as `.json` and server-rendered `.html`, plus an `.xml` rendering of the canonical document for compatibility.

## Plugins

Plugins are plain ES modules discovered from `public/plugins/` at startup (`GET /api/plugins`). Enable/disable them from the **Plugins** button - disabled plugins are remembered in `localStorage`.

See [`public/plugins/example.js`](public/plugins/example.js) for a complete working example.

### Authoring Plugins

```js
OCV.define({
  id: "my-plugin",
  name: "My Plugin",
  description: "What it does",

  setup(api) {
    // Render a custom part type -> HTML string (return falsy to fall back)
    api.registerPartRenderer("snapshot", (part, helpers) => `...`);

    // Add an export format to the Export menu (runs in the browser)
    api.registerExportFormat({
      id: "txt",
      label: "Plain text (.txt)",
      extension: "txt",
      mime: "text/plain",
      build: ({ session, messages }) => "...",
    });

    // Add a button in the session header
    api.registerSessionAction({
      id: "copy",
      label: "Copy ID",
      handler: ({ session }) => {},
    });

    // Add a bulk action shown when items are selected
    api.registerBulkAction({
      id: "archive-copy",
      label: "Copy selected IDs",
      danger: false,
      handler: async ({ projectIds, sessionIds, host }) => {
        /* ... */
      },
    });
  },
});
```

Every `register*` call returns an `unregister()` function. Registrations are automatically removed when the plugin is disabled.

Plugins cannot write to live vendor sources. Legacy bulk/action helpers that target vendor data receive `403`; plugins should use archive/library endpoints or browser-side exports instead.

### Host Bridge

`api.host` (also `OCV.host`) exposes data and actions for plugins:

```js
host.getProjects(); // [{ id, name, worktree }]
host.getSessions(); // current session list
host.getSelection(); // { projectIds, sessionIds }
host.clearSelection();
host.api.getProjectSessions(projectId); // all sessions for a project
host.api.getSessionDetail(sessionId); // { session, messages }
host.download(name, content, mime); // download Blob/string
host.createZip([{ name, data }]); // -> Blob (no external deps)
host.refresh(); // reload projects/sessions
```

Legacy `host.api.deleteProject`/`deleteSession` calls are still present for compatibility but return `403` against read-only live sources.

## How It Works

```text
bin/cli.ts              → Composition root: flags/env, startup sources, library, server
server/launch.ts        → Direct server entry (resolves env and starts app; opens Library)
server/startup.ts       → Discovers default sources, opens Library, builds SourceHub
server/app.ts           → Manual Bun.serve router/static serving with injected store + exporter
server/routes-extensions.ts → Archive/library/cleanup/move/jobs/SSE/retention/collection-policy routes
server/core/types.ts    → Canonical vendor-neutral model + port/domain types
server/core/ports.ts    → SessionStore, LibraryStore, Importer, ArchiveStore ports
server/core/registry.ts → Adapter registry, auto-detection, external adapter loading
server/core/export.ts   → Canonical JSON/Markdown/HTML exporter
server/core/serialize.ts→ API compatibility serializers
server/adapters/opencode-v1.ts → OpenCode v1 SQLite read adapter (+ safe eviction)
server/adapters/opencode-v2.ts → OpenCode v2 SQLite read adapter
server/adapters/antigravity.ts → Antigravity summaries DB + conversation DBs
server/adapters/codecs/antigravity.ts → Versioned protobuf PayloadCodec
server/adapters/pi.ts   → Pi JSONL session-tree adapter (+ safe file eviction)
server/adapters/claude-code.ts → Claude Code project JSONL adapter (sidechains, subagents, branches)
server/adapters/codex.ts → OpenAI Codex rollout JSONL adapter
server/adapters/archive.ts → Read-only archive/`.mbsksacc` adapter
server/export/          → Canonical `.mbsksacc` manifest (Elysia t schema), codecs, importer, validation
server/cleanup/         → Versioned cleanup engine (tools/reasoning/subagents/assets/scope)
server/library/         → Drizzle schema/migrations, LibraryStore, archive/source/move/collection services
server/library/collection-service.ts → Copy-mode collection preflight/import
server/jobs/            → Persistent job manager + SSE progress
server/standalone/      → Inlines Vite-built standalone JS/CSS into self-contained /standalone.html
src/                    → React 19 + TanStack Query UI source (Vite + Tailwind CSS v4)
src/index.html          → UI source shell (Vite entry)
src/main.tsx            → React bootstrap with QueryClientProvider
src/standalone/         → React offline archive viewer entry, parser and styles (Vite standalone build)
src/api/                → Fetch client + response normalizers
src/state/vault.ts      → TanStack Query hooks, real-data mapping and mutations
src/components/         → Archive Chat shell, reader, library/settings screens, UI primitives
src/transcript/renderer.ts → Shared transcript rendering (main app + standalone viewer)
public/index.html       → Built UI shell (output of Vite build)
public/assets/          → Built UI assets (output of Vite build)
public/standalone/index.html → Built standalone shell (inlined by the server route)
public/plugin-api.js    → window.OCV plugin registry (+ ZIP helper)
public/plugins/*.js     → Drop-in plugins
public/styles.css       → Styles (light + dark semantic tokens)
```

1. `createStartupSources` discovers OpenCode, Pi, Antigravity, Jcode, Claude Code, and Codex defaults, opens each available source read-only, opens the App Library, and builds a SourceHub. An explicit `--source`/`--vendor` selects the active source.
2. Creates the canonical exporter, Library/archive/job/move services, and injects them into the HTTP app.
3. Starts a Bun HTTP server on `localhost:3456` (or configured port) using a manual `createHandler` router.
4. Serves the built static UI and a JSON REST API; live vendor writes and maintenance routes return `403`.
5. All data stays local - nothing leaves your machine.

Elysia v2 is intentionally contained to `server/export/manifest.ts`, where its `t` schema helpers define the canonical `.mbsksacc` manifest schema and JSON Schema export. The HTTP layer stays on the manual `Bun.serve`/`createHandler` router so streaming, SSE, raw asset bytes, and custom route handlers keep their tested contract without introducing a second router.

## REST API

### Reads (always available)

- `GET /api/projects` - List all projects
- `GET /api/projects/:id/sessions?page=&limit=&q=&scope=` - Paginated/searchable sessions for a project
- `GET /api/sessions/search?q=&scope=&page=&limit=` - Global session search
- `GET /api/sessions/:id` - Session detail (session + messages + parts)
- `GET /api/sessions/:id/subagents` - Subagent sessions for a parent session
- `GET /api/sessions/:id/export?format=md|json|html|mbsksacc` - Export a single session using the canonical document (`.mbsksacc` supports cleanup presets and Library `deleteFromLibrary=1`)
- `GET /api/parts/:id/image` - Extract base64 image from part data
- `GET /api/events` - OpenCode event-log stats (totals, orphaned events, aggregates)
- `GET /api/plugins` - List discovered plugins
- `GET /api/config` - `{ write, vendor, label, capabilities, version, sourceId, theme, sources, library }`
- `GET /api/db` - Database size and free pages for SQLite-backed stores that expose it

### Writes and read-only behavior

Live vendor write and maintenance routes are retained for compatibility but always return `403` with guidance to use archive/library Move/Evict:

- **Projects**: `POST /api/projects`, `PATCH/PUT/DELETE /api/projects/:id`
- **Sessions**: `POST /api/sessions`, `PATCH/PUT/DELETE /api/sessions/:id`
- **Messages**: `POST /api/sessions/:id/messages`, `PATCH/PUT/DELETE /api/messages/:id`
- **Parts**: `POST /api/messages/:id/parts`, `PATCH/PUT/DELETE /api/parts/:id`
- **Maintenance**: `POST /api/vacuum`, `POST /api/checkpoint`, `POST /api/bulk-delete`, `POST /api/purge-events`

Mutable operations live under the archive/library APIs: imports, tags/metadata, trash/restore/purge, cleanup presets, collection policies, jobs, retention cleanup, and Move/Evict (`POST /api/move*`, `POST /api/evict`) for adapters that support safe eviction. See [Library, jobs, presets and retention APIs](#library-jobs-presets-and-retention-apis).

## Frontend

The production UI is a React 19 + TypeScript single-page app under `src/`, styled with Tailwind CSS v4 and server state managed with TanStack Query. Vite (`vite.config.ts`, root `src`) outputs the main shell and assets into `public/` (`public/index.html` plus `public/assets/`). A second Vite config (`vite.standalone.config.ts`) builds the React offline standalone viewer (`src/standalone/`) into `public/standalone/index.html` and `public/assets/standalone-*`; the server inlines those assets for `/standalone.html`. Shared static assets stay in `public/`: `plugin-api.js`, `styles.css`, and `plugins/`.

```bash
bun run dev:web    # Vite dev server (port 5174; proxies /api, /plugins, /openapi to the Bun server)
bun run build      # Build main React UI and standalone viewer into public/
```

`bun run dev` starts both processes: the Bun API server on `localhost:3456` (or the next free port, written to `node_modules/.ocv-dev-port`) and the Vite dev server on `localhost:5174`. Open `http://localhost:5174` for the UI; the Vite proxy reads the backend port from `node_modules/.ocv-dev-port` and forwards `/api`, `/plugins`, and `/openapi` requests. The OpenAPI UI is at `http://localhost:5174/openapi` (or `http://localhost:3456/openapi`), with the spec JSON at `/openapi/json`. Aliases `/docs`, `/swagger`, `/api-docs`, and `/openapi.json` redirect there.

The UI is client-side rendered with React and TanStack Query; fetch calls and normalization live in `src/api/`, query hooks and real-data mapping in `src/state/vault.ts`, screens in `src/components/`, and transcript rendering in `src/transcript/renderer.ts`. `bun run typecheck` type-checks both the server and the frontend (`tsconfig.frontend.json`).

## Development

```bash
# Server watch mode (auto-reloads on changes)
bun run dev

# Vite frontend dev server (proxies API to :3456)
bun run dev:web

# Production server
bun run start

# Build the React frontend and standalone viewer into public/
bun run build

# Type check server + frontend
bun run typecheck

# Lint and format (not yet at a clean baseline)
bun run lint
bun run format:check

# Run tests
bun test
```

CI (`.github/workflows/ci.yml`) runs `bun run typecheck`, `bun test`, and `bun run build` on pushes to `main` and on pull requests.

## Releasing

This repo uses **npm Trusted Publishing (OIDC)** and is fully automated with [release-please](https://github.com/googleapis/release-please-action).

### How it works

1. **Commit with Conventional Commits** - Use `feat:`, `fix:`, `chore:`, `refactor:`, `docs:`, `perf:`, or `BREAKING CHANGE:` in your commit messages.
2. **Merge to `main`** - release-please automatically opens (or updates) a **Release PR** that bumps `package.json`, updates `CHANGELOG.md`, and prepares the next semantic version.
3. **Merge the Release PR** - release-please creates a GitHub Release and pushes the version tag (`vX.Y.Z`).
4. **Auto-publish to npm** - `.github/workflows/publish.yml` triggers on `release: published` and runs `bun run typecheck`, `bun run build`, `bun test`, and `npm publish --provenance --access public`.

No manual tag pushing is required for normal releases.

### One-time setup (npm)

**npm Trusted Publisher:** Go to [npmjs.com](https://www.npmjs.com) → Package → Settings → Trusted Publisher → GitHub Actions. Set repository `master8848/ArchiveChat` and workflow `publish.yml`. No `NPM_TOKEN` secret is needed.

### Manual fallback (if needed)

If you ever need to release manually, push a semantic version tag. The publish workflow also supports `workflow_dispatch`, but the automated path is preferred.

```bash
git tag v1.4.0
git push origin v1.4.0
```

## Adapters

Adapters implement the `SessionStore` port from `server/core/types.ts` and register an `AdapterDefinition` (vendor id, label, optional aliases, optional `detect(source)`, and `open(context)`). Built-in adapters live in `server/adapters/` and are registered in `server/adapters/index.ts`.

To add a vendor without touching routes, frontend, or core:

1. Create `server/adapters/my-vendor.ts` exporting an `AdapterDefinition`.
2. Implement a `SessionStore` with canonical `Project`/`Session`/`Message`/`Part` data and a `capabilities` object.
3. Register it in `createDefaultRegistry()` (built-in), or drop a `.js`/`.mjs` module default-exporting an `AdapterDefinition` into a directory passed via `--adapters-dir` / `OCV_ADAPTERS_DIR`.
4. Optionally isolate binary/encoded payloads behind a versioned `PayloadCodec`.

External adapters are loaded dynamically at startup. Capability flags automatically drive the UI and maintenance route gating.

## Contributing

**Pull requests are welcome and encouraged!** Bug fixes, features, documentation improvements, and new plugins are all appreciated.

1. Fork the repo and create a feature branch.
2. Run `bun run dev` while developing.
3. Run `bun run typecheck` and `bun test` before opening your PR.
4. Keep PRs focused and clearly describe what changed and why.

Questions, ideas, or bug reports are welcome - open an issue at [github.com/master8848/ArchiveChat/issues](https://github.com/master8848/ArchiveChat/issues).

## Credits

Maintained by [master8848](https://github.com/master8848). Based on [opencode-viewer-extended](https://github.com/homescriptone/opencode-viewer-extended) by homescriptone Solutions Ltd, built on [opencode-viewer](https://github.com/leeweisern/opencode-viewer) by [leeweisern](https://github.com/leeweisern) - thank you.

## License

MIT © 2026 master8848. See [LICENSE](LICENSE).
