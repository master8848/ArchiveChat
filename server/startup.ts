import { existsSync } from "node:fs";

import {
  createDefaultRegistry,
  defaultOpenCodeDb,
  openDefaultSources,
  parseSourceString,
  type DefaultSourceOverrides,
} from "./adapters/index";
import type { LibraryStore } from "./core/ports";
import { StoreError, loadExternalAdapters } from "./core/registry";
import type { SessionStore, SourceRegistration } from "./core/types";
import { openLibrary } from "./library/index";
import { SourceHub, type SourceHubDefault } from "./library/source-hub";

export type StartupSourcesOptions = {
  vendor?: string;
  sourceString?: string;
  adaptersDir?: string;
  defaultOverrides?: DefaultSourceOverrides;
  library?: LibraryStore;
  libraryDir?: string;
  libraryDbPath?: string;
  activeSourceId?: string;
};

export type StartupSources = {
  hub: SourceHub;
  primaryStore: SessionStore;
  library: LibraryStore;
  activeSourceId: string;
};

function defaultMatchesVendor(registration: SourceRegistration, vendor: string): boolean {
  if (vendor === "opencode") {
    return (
      registration.vendor === "opencode" ||
      registration.vendor === "opencode-v1" ||
      registration.vendor === "opencode-v2"
    );
  }
  return registration.vendor === vendor;
}

export async function createStartupSources(
  options: StartupSourcesOptions = {},
): Promise<StartupSources> {
  const registry = createDefaultRegistry();
  if (options.adaptersDir) {
    await loadExternalAdapters(registry, options.adaptersDir);
  }
  if (options.vendor && !registry.find(options.vendor)) {
    throw new StoreError(
      `Unknown vendor "${options.vendor}". Available vendors: ${registry.vendors().join(", ")}`,
      400,
    );
  }

  const openedDefaults = await openDefaultSources(registry, options.defaultOverrides);
  const defaultEntries: SourceHubDefault[] = openedDefaults.registrations.map((registration) => ({
    registration,
    store: openedDefaults.stores.get(registration.id),
  }));

  let explicitStore: SessionStore | undefined;
  const sourceString = options.sourceString?.trim();
  if (sourceString) {
    const source = parseSourceString(sourceString, options.vendor);
    if (!source) throw new StoreError("No source resolved.", 400);
    explicitStore = await registry.open({
      vendor: options.vendor,
      source,
      write: false,
    });
  } else if (options.vendor === "opencode-v1" || options.vendor === "opencode-v2") {
    const dbPath = options.defaultOverrides?.opencodeDb ?? defaultOpenCodeDb();
    if (existsSync(dbPath)) {
      explicitStore = await registry.open({
        vendor: options.vendor,
        source: { kind: "sqlite", path: dbPath },
        write: false,
      });
    }
  }

  const library =
    options.library ??
    openLibrary({
      ...(options.libraryDir ? { dir: options.libraryDir } : {}),
      ...(options.libraryDbPath ? { dbPath: options.libraryDbPath } : {}),
    });

  const preferredDefault = (() => {
    const matching = options.vendor
      ? defaultEntries.find(
          (entry) =>
            entry.store && defaultMatchesVendor(entry.registration, options.vendor as string),
        )
      : undefined;
    return matching ?? defaultEntries.find((entry) => entry.store);
  })();

  const primaryStore =
    explicitStore ??
    preferredDefault?.store ??
    (library as unknown as SessionStore);
  const primaryId = explicitStore
    ? explicitStore.id
    : preferredDefault?.registration.id ?? "library";
  const activeSourceId =
    options.activeSourceId ?? (explicitStore ? explicitStore.id : preferredDefault?.registration.id ?? "library");

  const hub = new SourceHub({
    primaryStore,
    primaryId,
    library,
    defaultSources: defaultEntries,
    activeSourceId,
  });

  return {
    hub,
    primaryStore,
    library,
    activeSourceId: hub.activeSourceId,
  };
}
