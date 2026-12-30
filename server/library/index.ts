import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { DrizzleLibraryStore } from "./store";

export { deletePackFtsEntries, ensureFtsTables, escapeFtsQuery } from "./fts";
export * as librarySchema from "./schema";
export { DrizzleLibraryStore } from "./store";

export function defaultLibraryDir(): string {
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim();
  const dataHome = xdgDataHome || join(homedir(), ".local", "share");
  return join(dataHome, "legacy-chats");
}

export function defaultLibraryPath(): string {
  const envPath = process.env.OCV_LIBRARY_PATH?.trim();
  return envPath || join(defaultLibraryDir(), "library.sqlite");
}

export function openLibrary(options?: { dir?: string; dbPath?: string }): DrizzleLibraryStore {
  const explicitDir = options?.dir?.trim();
  const explicitPath = options?.dbPath?.trim();
  const dbPath = explicitPath || (explicitDir ? join(explicitDir, "library.sqlite") : defaultLibraryPath());
  const assetsDir = explicitDir ? join(explicitDir, "assets") : join(dirname(dbPath), "assets");
  return new DrizzleLibraryStore(dbPath, { assetsDir });
}
