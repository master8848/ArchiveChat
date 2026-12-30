# Architecture and Extendability Guide

Last audited: 2026-12-30. Scope: the maintained app in `server/`, `src/`, `shared/`, `bin/`, `tests/`, and build config. Generated output in `public/` is excluded from size metrics.

This document describes the current shape of the codebase and a low-risk path to make it easier to extend without breaking the existing API, read-only guarantees, or test suite.

## 1. Current Size and Health

Measured from the working tree, excluding `node_modules/` and `public/`:

| Area | Files | LOC |
| --- | ---: | ---: |
| Total TypeScript/TSX (including tests) | 151 | 50,074 |
| Non-test TypeScript/TSX | 128 | 43,196 |
| `server/` | 44 | 22,580 |
| `src/` (frontend and standalone) | 79 | 20,380 |
| `src/` excluding `src/standalone/` | 76 | 20,032 |
| `tests/` | 23 | 6,878 |
| `shared/` | 1 | 59 |
| `bin/` | 1 | 114 |
| App CSS (`src/index.css` + `src/standalone/standalone.css`) | 2 | 285 |

Largest maintained files:

- `server/library/store.ts` 3,877 lines
- `server/routes-extensions.ts` 2,333 lines
- `server/library/stream-import.ts` 1,461 lines
- `server/adapters/pi.ts` 1,213 lines
- `server/adapters/opencode-v1.ts` 1,201 lines
- `server/export/canonical.ts` 1,070 lines
- `server/core/types.ts` 993 lines
- `src/state/vault.ts` 1,288 lines
- `src/state/app-controller.tsx` 1,090 lines
- `src/components/layout/SidebarBrowser.tsx` 1,110 lines
- `src/components/ui/FilterToolbar.tsx` 929 lines

Baseline verification before starting a migration: `bun test` passes 112 tests across 21 files, and `bun run typecheck` is the expected type gate (`bun check` plus `tsc -p tsconfig.frontend.json --noEmit`). `bun run build` succeeds. `bun run lint` still reports the 47 `max-lines-per-function` errors over 150 lines plus warnings; the only remaining suppressions are `@ts-nocheck` in `src/transcript/renderer.ts` and one `react-hooks/exhaustive-deps` disable in `src/components/library/ArchiveImportPanel.tsx`.

## 2. Layer Map and Dependency Rules

```text
bin/cli.ts, server/launch.ts       Composition roots: flags/env -> startup -> startServer
server/startup.ts                  Default source discovery, Library, SourceHub assembly
server/app.ts                      Bun.serve router: core read routes, static fallback
server/routes-extensions.ts        Extension routes: archive/library/cleanup/move/jobs/etc
server/core/                       Canonical types, ports, registry, export, serializers, HTTP util
server/adapters/                   Vendor storage adapters + payload codecs
server/export/                     .mbsksacc manifest (Elysia t), codecs, importer, validation
server/cleanup/                    Cleanup rules engine
server/library/                    Drizzle schema/migrations, LibraryStore, source hub, services
server/jobs/                       Persistent jobs and SSE progress
server/standalone/                 Inlines the standalone Vite build into /standalone.html
shared/validation.ts               TypeBox schemas shared by server and frontend
src/api/                           Fetch wrappers and response normalization
src/state/                         TanStack Query hooks and app controller
src/routes/, src/components/       Router, screens, workspace, library panels, UI primitives
```

Dependency rules to preserve:

1. `bin/` and `server/launch.ts` are the only process entry points. They compose services and call `startServer`, and they do not contain domain logic.
2. `server/core/` must not import vendor adapters, Drizzle schema, or Library services. It owns the canonical model and ports only.
3. `server/adapters/` owns storage and codecs. Adapters never import routes, frontend code, or Library internals. Live adapters always open read-only (`write: false`).
4. `server/library/` owns Library persistence and services. It may depend on `server/core/`, `server/export/`, and `server/cleanup/`. It must not import `server/routes-*` or `server/app.ts`.
5. `server/app.ts` and route modules depend on injected `SessionStore`, `LibraryStore`, `SourceHub`, `JobManager`, `ArchiveManager`, and `MoveEvictService`. No route may open SQLite or branch on vendor names.
6. `server/export/manifest.ts` is the only Elysia import. Keep the manual `createHandler` router and do not add a second HTTP framework.
7. `shared/` must remain runtime-neutral TypeScript usable by both Bun and the browser. No Node, Bun, or React imports.
8. `src/api/` is the only frontend layer that knows URL shapes. Screens use hooks/controllers instead of calling `fetch` directly.
9. `src/components/ui/` is presentation-only and has no API or domain imports.

## 3. Splitting `server/routes-extensions.ts`

The file already groups handlers by domain, so a mechanical split is available without changing route semantics.

| Current lines | Content | Proposed module |
| ---: | --- | --- |
| 48-157 | `readJson`, response and filename helpers, archive request parsing | `server/http/request.ts` |
| 158-643 | cleanup rule normalization, collection policy resolution, metadata helpers | `server/routes/policies.ts` and `server/routes/metadata.ts` |
| 644-767 | archive routes and asset download | `server/routes/archives.ts` |
| 768-790 | source list/open | `server/routes/sources.ts` |
| 791-970 | cleanup presets, transforms, preview/apply | `server/routes/cleanup.ts` |
| 971-1311 | jobs, SSE, retries, retention, collection policies, audits | split into `server/routes/jobs.ts` and `server/routes/policies.ts` |
| 1312-1619 | vendor import, Move/Evict, export | `server/routes/move.ts` and `server/routes/export.ts` |
| 1620-1665 | tags | `server/routes/tags.ts` |
| 1666-2118 | library prune/search/message/project mutations and imports | `server/routes/library.ts` and `server/routes/imports.ts` |
| 2119-2284 | saved lists and smart lists | `server/routes/lists.ts` |
| 2285-2333 | dispatcher and error boundary | `server/routes/index.ts` |

Recommended route module shape:

```ts
export type RouteContext = {
  library: LibraryStore;
  archive: ArchiveManager;
  jobs: JobManager;
  sourceHub: SourceHub;
  moveService: MoveEvictService;
  version: string;
};

export type RouteHandler = (
  req: Request,
  url: URL,
  ctx: RouteContext,
) => Promise<Response | null>;

export const archiveRoutes: RouteHandler = async (req, url, ctx) => {
  // return Response when matched, null otherwise
};
```

The dispatcher becomes an ordered array of `RouteHandler`s. Keep the current order and exact path matching during the move. Do not combine this with behavior changes or validation rewrites in the same step.

Immediate cleanup targets inside the split:

- Deduplicate `readJson` between `server/app.ts` and `server/routes-extensions.ts`.
- Move `bytesResponse`, `sanitizeAssetMime`, and `sanitizeDownloadName` into one HTTP helper.
- Keep `StoreError` as the single exit path for expected 4xx failures.

## 4. Splitting the Library Services

`server/library/store.ts` mixes row mapping, pack import, asset storage, catalog reads, metadata, lists, policies, jobs, imports, and mutations. Split by aggregate behind the existing `DrizzleLibraryStore` facade so all callers and tests keep working.

Suggested modules under `server/library/store/` or `server/library/repositories/`:

| Current lines | Concern | Proposed module |
| ---: | --- | --- |
| 100-530 | row mappers, JSON parsing, search snippets | `lib/store/mappers.ts` |
| 530-873 | pack/project/session/message/part row builders | `lib/store/pack-rows.ts` |
| 874-1016 | database setup, migrations, visibility/metadata decoration | `lib/store/database.ts` |
| 1017-1395 | packs, asset staging, asset lookup, pack deletion | `lib/store/packs.ts` |
| 1396-1600 | projects, sessions, transcripts, events, stats, settings | `lib/store/catalog.ts` |
| 1600-1817 | tags and session metadata | `lib/store/metadata.ts` |
| 1818-2109 | saved lists and smart lists | `lib/store/lists.ts` |
| 2110-2260 | cleanup presets and collection policies | `lib/store/presets.ts` |
| 2261-2488 | jobs, audits, retention | `lib/store/jobs-audits.ts` |
| 2489-3126 | streaming import begin/append/finalize/delete | `lib/store/imports.ts` |
| 3127-3877 | message/session/project mutations and pruning | `lib/store/mutations.ts` |

Keep `DrizzleLibraryStore` as the composition point that owns the database handle and delegates methods. Prefer constructor-injected repositories over importing a singleton.

`server/library/stream-import.ts` (1,461 lines) should become an orchestrator over smaller modules:

- selection and scope matching (lines around 421-600)
- preflight result construction (481-600)
- session tree append (609-768)
- finalize and result assembly (769-938)
- eviction and audit recording (939-1071)
- execute and retry orchestration (1072-1460)

`move-service.ts`, `collection-service.ts`, and `archive-service.ts` overlap around pack staging, cleanup, backup, audit, and verification. Extract shared helpers after stream import is split, not before, so the existing tests can pin behavior.

## 5. Typed Route and Service Composition

Replace the ad hoc option bag and mutable context with a single explicit service container.

```ts
export type AppServices = {
  library: LibraryStore;
  archive: ArchiveManager;
  jobs: JobManager;
  sourceHub: SourceHub;
  moveService: MoveEvictService;
  exporterFor(store: SessionStore): CanonicalExporter;
  version: string;
};
```

Recommended changes to `server/app.ts` and `server/startup.ts`:

1. Make startup return a `StartupServices` object instead of scattered fields. It should construct the Library, adapters, `SourceHub`, `JobManager`, `ArchiveManager`, and `MoveEvictService` in one place.
2. Keep `createHandler({ store, ... })` as a test-friendly facade, but internally resolve a complete `AppServices` once. Tests in `tests/app.test.ts` and `tests/lists.test.ts` can keep injecting the same options.
3. Pass a narrow `RouteContext` to each route module. Routes never receive the whole process or startup object.
4. Use one route table for both core and extension routes. The table should make ordering explicit and allow tests to check that every route module is registered.
5. Keep `effectiveCapabilities` as the single read-only gate. Any capability-dependent route must check it before calling a store method.
6. Keep SSE and raw asset responses out of framework wrappers. The manual router already handles streaming and byte responses cleanly.

## 6. Shared Validation and API Contracts

The current starting point is `shared/validation.ts` using TypeBox schemas with `validateWithSchema`. It is already imported by `server/routes-extensions.ts`, `src/routes/search.ts`, `src/components/screens/ListsScreen.tsx`, and `src/components/screens/SettingsScreen.tsx`.

Extend it into domain contract files:

```text
shared/contracts/
  common.ts        ids, pagination, source scoping, JSON object
  cleanup.ts       CleanupRules, presets, apply/preview requests
  policies.ts      collection policy create/update/run requests
  imports.ts       vendor import preview/start/retry requests
  lists.ts         saved list and smart list requests
  library.ts       metadata, tags, prune, search requests
  index.ts         re-exports
```

Rules:

- Define request schemas in `shared/` and derive types with `Static<typeof schema>`.
- Parse at the route boundary with `validateWithSchema` and return a consistent 400 message.
- Keep response DTO types in `shared/` where the frontend consumes them directly. `src/api/normalize.ts` can still normalize vendor-shaped payloads, but response envelopes should be typed.
- Elysia v2 (`2.0.0-rc.13`) is the RPC direction for typed route contracts: it exposes `CreateEden` route typing, and the official Eden client uses Elysia route definitions to provide end-to-end types. Do not add a second RPC framework such as oRPC. Current streaming and raw-byte routes remain on the manual `Bun.serve` router until a focused Elysia route migration proves parity with tests.
- Keep `server/export/manifest.ts` as the existing Elysia schema consumer. When RPC is introduced, define routes in Elysia v2 and share the TypeBox schemas from `shared/` rather than duplicating validation. Prefer typed fetchers in `src/api/client.ts` and `src/api/library.ts` derived from shared static types until that route migration happens.
- Add contract tests that assert shared schemas accept current fixtures and reject known invalid payloads. Current route tests already assert status codes and JSON shapes, so they are the behavior oracle.

## 7. Adapter and Plugin Extension Recipe

Vendor extension uses the types in `server/core/types.ts` (`AdapterDefinition`, `SessionStore`, `Capabilities`) and `server/core/ports.ts`.

Recipe for a new vendor:

1. Implement a read-only store with `id`, `label`, `source`, `capabilities`, and the required `SessionStore` methods: `listProjects`, `listProjectSessions`, `searchSessions`, `getSession`, `getTranscript`, `listSubagents`.
2. Implement optional capabilities only when real methods exist: images, events, subagents, search, evict. Set the capability flag to `false` otherwise.
3. Implement `AdapterDefinition` with `vendor`, `label`, optional `detect`, and `open`. Always open source storage read-only.
4. Register in `createDefaultRegistry()` in `server/adapters/index.ts`, or ship an external module loaded through `OCV_ADAPTERS_DIR` / `--adapters-dir` via `loadExternalAdapters` in `server/core/registry.ts`.
5. Use `PayloadCodec` for raw vendor payloads and `ContainerCodec` for archive formats. Keep vendor branch logic inside the adapter or codec.
6. Add a fixture-backed test under `tests/` following `tests/opencode-v1.test.ts`, `tests/pi.test.ts`, or `tests/antigravity.test.ts`.

Capability contract:

- `write`, `delete`, `vacuum`, and `checkpoint` are always false on live vendor sources. `effectiveCapabilities` in `server/app.ts` enforces this.
- `evict` is opt-in and only set by adapters that implement `evictSessions`. Current opt-in adapters are OpenCode v1 and Pi.
- `search`, `subagents`, `toolCalls`, `images`, and `events` gate behavior in routes and UI. Do not call an optional method without checking both capability and method presence.
- Library is a session store but never a live vendor source. Its mutations are separate Library endpoints.

Frontend plugin recipe uses `public/plugin-api.js`:

- Call `window.OCV.define({ id, name, setup(api) { ... } })`.
- Register part renderers, export formats, session actions, or bulk actions through the provided API.
- Clean up returned disposers in teardown. Plugins are display and export extensions and cannot write to live vendor sources.
- Static plugins live in `public/plugins/*.js` and are discovered by `listPlugins()` in `server/core/util.ts`.

## 8. Frontend Boundaries and UI Guidance

Feature boundaries:

- `src/router.tsx` and `src/routes/pages.tsx` own route mapping and URL search validation.
- `src/components/screens/` owns route-level composition: chats, lists, import, storage, settings.
- `src/components/workspace/` owns chat list, reader, inspector, message parts, and workspace state.
- `src/components/library/` owns import, pack, cleanup, move, policy, job, retention, and audit panels.
- `src/components/ui/` owns reusable presentation primitives. It should not import API modules or screens.
- `src/state/vault.ts` and `src/state/app-controller.tsx` own server state and cross-screen orchestration. Component-local UI state stays in React state.
- `src/api/` owns HTTP calls and response normalization. Screens currently call API helpers directly in a few places, which is acceptable for mutations, but new features should prefer controller or hook wrappers.

shadcn and Radix:

- Components live in `src/components/ui/` and import `cn` from the `cn` package. `components.json` points `aliases.utils` at `cn`, matching `tsconfig.json` path alias `@/*`.
- All application controls use shadcn primitives: `Button`, `Input`, `Textarea`, `Select` (Radix), `Checkbox`, `Label`, `Switch`, `ToggleGroup`, `Dialog`, and `AlertDialog`. Do not add bespoke button/input/select class strings in feature files.
- Intentional raw-element exceptions: hidden react-dropzone file inputs in `ArchiveImportPanel.tsx` and `VendorImportPanel.tsx`, the string-based `src/transcript/renderer.ts`, the standalone viewer (separate non-Tailwind build), and shadcn's own internals.
- `src/components/library/shared.tsx` no longer exports `btnPrimary`, `btnSecondary`, `btnDanger`, `inputClass`, or `selectClass`.
- Keep the existing `--cv-*` semantic tokens in `src/index.css` mapped to shadcn variables. Do not introduce a second theme token system.
- Button density: `size="sm"` maps to the app's compact `h-8 text-xs rounded-lg` control; use `icon-sm`, `icon-xs`, `xs`, and `default` deliberately.
- Use TanStack Form consistently for new forms, with shared TypeBox validators at submit and field boundaries.
- Use Sonner via `src/components/ui/sonner.tsx` and `src/components/ui/Primitives.tsx` instead of adding another toast system.
- `src/components/ui/FilterSearchInput.tsx` owns the Downshift combobox used by `FilterToolbar.tsx` for live filter suggestions derived from chats. Keep combobox behavior and `data-testid="github-filter-input"` stable, covered by `tests/ui/filter-search-input.test.tsx`.

Chat transcript:

- `ChatReader.tsx` renders the transcript with shadcn `MessageScrollerProvider`, `MessageScroller`, `MessageScrollerViewport`, `MessageScrollerContent`, `MessageScrollerItem`, `MessageScrollerButton`, and `useMessageScroller`. Keep each transcript row as a direct `MessageScrollerItem` child with a stable `messageId`; user rows set `scrollAnchor`.
- The scroller opens at `defaultScrollPosition="last-anchor"` and remounts per chat via `key={selectedChat.chat_id}`. `ReaderScrollToMessage` drives the primitive scroll command for `highlightMessageId` instead of DOM `scrollIntoView`.
- `MessageRow.tsx` uses `Message`, `MessageAvatar`, `MessageContent`, `MessageHeader`, `MessageFooter`, `Avatar`, and `Bubble`/`BubbleContent`. User messages use `Bubble variant="secondary"`; assistant messages use `Bubble variant="ghost"` so rich content remains open. Stubbed/tool/thinking rendering stays in `MessagePart.tsx`.
- `MessageScroller` replaces the old manual `cv-scroll` transcript container. Do not add a second custom scroll implementation or virtualization layer for the reader.
- `Marker` is used for the metadata divider and loading status. `@shadcn/react` supplies the unstyled `MessageScroller` behavior.
- The app shell uses `SidebarProvider` and `SidebarInset` in `AppShell.tsx`, with `SidebarBrowser.tsx` built on shadcn `Sidebar`, `SidebarHeader`, `SidebarContent`, `SidebarFooter`, `SidebarGroup`, `SidebarGroupLabel`, and `SidebarMenu`/`SidebarMenuButton`. Collapsed rail icons use `SidebarMenuButton` tooltips, and mobile uses the shadcn `Sheet` with `SidebarTrigger`. Inner source/project/tag/list rows keep their custom drag/drop, rename, and context-menu composition using shadcn `Button`/`Input` because those interactions are app-specific.
- Sidebar theme variables (`--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-accent`, `--sidebar-border`, `--sidebar-ring`) map to the existing `--cv-*` tokens in `src/index.css`, including dark mode.

Design-system lint:

- `.oxlintrc.json` registers `@shadcn/lint` through `jsPlugins`, which Bun's native linter reads and runs in JavaScript. `bun run lint` covers Bun's built-in rules and the plugin; `bun run lint:shadcn` runs the same setup over `src`.
- No `@shadcn/lint` rules are enabled yet. Choose and configure rules in `.oxlintrc.json`; see the plugin rules documentation.
- `components.json` provides the component directory and theme discovery used by the plugin. Resolve any future design-system findings in component variants or feature code instead of adding lint suppressions.

Streamdown and KaTeX:

- `src/components/workspace/MarkdownContent.tsx` wraps Streamdown with `@streamdown/code` and `@streamdown/math` (KaTeX), with single-dollar inline LaTeX enabled. Mermaid was intentionally removed to keep the lazy markdown chunk small.
- `src/components/workspace/MessagePart.tsx` lazy-loads `MarkdownContent` with `Suspense`. Keep that boundary. Do not import MarkdownContent eagerly from lists or screens.
- `src/index.css` imports Streamdown and KaTeX CSS and adds `@source` entries for the Streamdown packages. Any new Streamdown plugin needs corresponding CSS and `@source` entries.
- Tests in `tests/ui/markdown-content.test.tsx` assert headings, tables, KaTeX output, and Streamdown data attributes. Keep these as regression checks when changing the renderer.

Code splitting and Suspense:

- Today only `MarkdownContent` is lazy-loaded. Add route-level splitting for `ListsPage`, `ImportPage`, `StoragePage`, and `SettingsPage` in `src/router.tsx` or `src/routes/pages.tsx` using React `lazy` and `Suspense`, or TanStack Router lazy route components.
- Split heavy library panels inside `ImportScreen.tsx` (`CleanupTab`, `MoveTab`, `PoliciesTab`, `JobsTab`, `PacksTab`, `RetentionTab`, `AuditsTab`) behind lazy imports if the import screen bundle grows.
- Keep the standalone build in `vite.standalone.config.ts` separate and self-contained. Do not import app router or server-only modules from `src/standalone/`.
- Verify after each split with `bun run build` and check `public/assets/` output names and sizes in the build log.

## 9. Testing Strategy

Current setup:

- `bunfig.toml` preloads `tests/setup/dom.ts`, which registers Happy DOM and React Testing Library cleanup.
- Backend tests use real temporary directories and SQLite fixtures from `tests/helpers.ts` (`makeTempDir`, `createV1Db`).
- Route tests inject fake stores through `createHandler` (`tests/app.test.ts`) and real Library stores (`tests/lists.test.ts`, `tests/archive-management.test.ts`).
- UI tests cover shadcn primitives, Streamdown/KaTeX, and sample interaction patterns in `tests/ui/`.

Add tests at each new boundary:

- Route module tests: call a `RouteHandler` directly with a fake context or exercise it through `createHandler`.
- Contract tests: validate shared TypeBox schemas against fixture payloads and reject bad inputs.
- Store repository tests: use temporary SQLite plus migrations, matching `tests/library-schema.test.ts`.
- Import/move tests: keep focused cases for preflight, copy mode, clear/evict mode, backup retention, and audit creation.
- Adapter tests: one fixture DB or directory per adapter, covering read-only behavior, capability flags, search, and transcript mapping.
- Frontend tests: screen-level smoke tests with mocked API helpers, plus unit tests for lazy boundaries and fallbacks. Avoid snapshotting large DOM trees.

Commands for every migration checkpoint:

```bash
bun test
bun run typecheck
bun run build
```

Do not proceed to the next phase if tests, typecheck, or build fail.

## 10. Phased Migration Plan

Phase 0: baseline and guardrails

- Add this document and record current metrics and test baseline.
- Confirm `bun test` (104 passing) and `bun run typecheck`.
- Do not change runtime behavior.

Phase 1: split route modules mechanically

- Extract HTTP helpers from `server/routes-extensions.ts`.
- Move each `handle*Routes` function into `server/routes/*.ts` with the same logic and signatures.
- Reduce `routes-extensions.ts` to a dispatcher or replace its import in `server/app.ts` with the new route table.
- Checkpoint: `bun test`, `bun run typecheck`, `bun run build`. Existing route tests must pass unchanged.

Phase 2: split Library persistence

- Extract mappers, pack rows, catalog queries, metadata, lists, presets, jobs/audits, imports, and mutations from `server/library/store.ts`.
- Keep `DrizzleLibraryStore` as a facade with the same public methods.
- Split `stream-import.ts` by selection, preflight, append, finalize, evict, and audit.
- Checkpoint: all library, archive, stream import, and collection policy tests must pass unchanged.

Phase 3: typed composition and shared contracts

- Introduce `AppServices` and `StartupServices`.
- Convert core and extension routes to the shared route table.
- Move request validation into `shared/contracts/` domain schemas and remove duplicate parsing helpers.
- Add contract tests and keep existing status/JSON assertions.
- Checkpoint: route tests, contract tests, typecheck.

Phase 4: frontend boundaries and cleanup

- Keep Downshift inside `FilterSearchInput.tsx` used by the live `FilterToolbar` search input; `GitHubFilterBar.tsx` has been removed.
- Review the remaining shadcn inventory in section 11, either adopt in focused changes or delete unused files.
- Lazy-load route screens and heavy library tabs.
- Checkpoint: `bun test`, `bun run typecheck`, `bun run build`, manual smoke check of `/chats`, `/import`, `/lists`, `/storage`, `/settings`, `/standalone.html`.

Phase 5: extension hardening

- Split `LibraryStore` into narrower ports by domain to remove optional method checks where possible.
- Add an external adapter fixture test and a plugin API smoke test.
- Add performance checks for Library search and import streaming.
- Update AGENTS.md and this document with the final layer map.

## 11. Unused shadcn and UI Inventory

The UI kit is intentionally small. Active shadcn-generated components are:

- `alert-dialog.tsx`, `avatar.tsx`, `bubble.tsx`, `button.tsx`, `checkbox.tsx`, `command.tsx`, `dialog.tsx`, `field.tsx`, `input.tsx`, `label.tsx`, `marker.tsx`, `message.tsx`, `message-scroller.tsx`, `popover.tsx`, `select.tsx`, `separator.tsx`, `sheet.tsx`, `sidebar.tsx`, `skeleton.tsx`, `sonner.tsx`, `switch.tsx`, `textarea.tsx`, `toggle.tsx`, `toggle-group.tsx`, `tooltip.tsx`.
- `table.tsx` is kept as the approved shadcn table primitive for upcoming table views.

App-level components live beside them:

- `Primitives.tsx` wraps alert-dialog, switch, toggle-group, and sonner.
- `CommandPalette.tsx` uses shadcn `command.tsx` (cmdk) inside `dialog.tsx`.
- `FilterToolbar.tsx` uses shadcn `popover.tsx` and Downshift for live filter suggestions.
- `ChatReader.tsx`, `MessageRow.tsx`, and `MessagePart.tsx` use the new shadcn chat components with standard semantic tokens.
- `SidebarBrowser.tsx` uses the shadcn `Sidebar` layout primitives and `Sheet` mobile behavior. `AppShell.tsx` supplies the `SidebarProvider` shell.

Unused generated components already removed: badge, card, dropdown-menu, scroll-area, spinner, tabs. The old `GitHubFilterBar.tsx` was removed after Downshift moved into the live filter search. `components.json` now points `aliases.utils` at the installed `cn` package.

Rule going forward: add a shadcn component only in the same change that consumes it, or explicitly mark it as approved for an upcoming screen (`table.tsx` is the only current exception).

## Key Recommendations

1. Split `server/routes-extensions.ts` into `server/routes/*.ts` handlers and a shared route table first. It is mechanical and low risk.
2. Split `server/library/store.ts` and `server/library/stream-import.ts` into repositories and focused services behind the existing `DrizzleLibraryStore` facade.
3. Introduce an explicit `AppServices` container built in `server/startup.ts`, and keep routes dependent only on injected services.
4. Grow `shared/` into TypeBox contract modules for requests and responses. Use Elysia v2 route typing and the official Eden client when migrating to RPC, not a second RPC framework.
5. Keep adapter extension read-only by contract, gate every optional capability, and register new vendors through `createDefaultRegistry` or `OCV_ADAPTERS_DIR`.
6. Lazy-load route screens and heavy library tabs. Keep `MarkdownContent`/Streamdown inside its existing `Suspense` boundary.
7. Keep the shadcn inventory minimal; add generated components only with a consumer, and keep Downshift in the live filter search instead of dead UI files.
8. Move one phase at a time. After every phase run `bun test`, `bun run typecheck`, and `bun run build` while keeping existing route, Library, adapter, and UI tests green.
