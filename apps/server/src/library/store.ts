/**
 * store.ts
 *
 * What is in this file:
 * - `DrizzleLibraryStore`, the public entry point for the SQLite/Drizzle
 *   backed App Library store.
 *
 * The implementation is split across a chain of modules so no file grows past
 * the size budget. Each module adds one concern and extends the previous one:
 *   store-base.ts        -> connection, migrations, metadata/tag infrastructure
 *   store-packs.ts       -> pack import/lookup, assets, session deletion
 *   store-sessions.ts    -> session/project reads, transcripts, tags, metadata
 *   store-lists.ts       -> saved lists, smart lists, job records
 *   store-imports.ts     -> streaming import workflow and import teardown
 *   store-projects.ts    -> project/session/message mutations
 *   store-maintenance.ts -> prune operations, library search, close()
 * - store-helpers.ts holds pure row mappers, row builders and query helpers
 *   shared by all chunks.
 */
import type { LibraryStore } from "../core/ports";
import { LibraryStoreMaintenance } from "./store-maintenance";

export class DrizzleLibraryStore extends LibraryStoreMaintenance implements LibraryStore {}
