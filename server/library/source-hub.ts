import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { archiveAdapter } from "../adapters/archive";
import { createDefaultRegistry } from "../adapters/index";
import type { LibraryStore } from "../core/ports";
import { AdapterRegistry, StoreError } from "../core/registry";
import type {
  Capabilities,
  SessionStore,
  SourceDescriptor,
  SourceKind,
  SourceRegistration,
} from "../core/types";
import { sha256Hex } from "../core/util";

type HubEntry = {
  id: string;
  store?: SessionStore;
  registration: SourceRegistration;
};

export type SourceHubDefault = {
  registration: SourceRegistration;
  store?: SessionStore;
};

function readOnlyCapabilities(capabilities: Capabilities): Capabilities {
  return {
    ...capabilities,
    write: false,
    delete: false,
    vacuum: false,
    checkpoint: false,
  };
}

function isMbsksaccDir(path: string): boolean {
  const manifestPath = join(path, "manifest.json");
  if (!existsSync(manifestPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { format?: string };
    return parsed.format === "mbsksacc";
  } catch {
    return false;
  }
}

function makeRegistration(
  id: string,
  store: SessionStore,
  options: { isDefault?: boolean; path?: string; label?: string; kind?: SourceKind } = {},
): SourceRegistration {
  const source = store.source ?? ({ kind: "custom", path: options.path ?? "" } as SourceDescriptor);
  return {
    id,
    vendor: store.id,
    label: options.label ?? store.label,
    kind: options.kind ?? store.kind ?? source.kind ?? "custom",
    path: options.path ?? source.path ?? "",
    available: true,
    isDefault: options.isDefault === true,
    readOnly: true,
    capabilities: readOnlyCapabilities(store.capabilities),
  };
}

export class SourceHub {
  activeSourceId: string;
  private readonly entries = new Map<string, HubEntry>();
  private readonly pathIndex = new Map<string, string>();
  private readonly registry: AdapterRegistry;
  private readonly primaryId: string;
  private readonly libraryStore?: LibraryStore;

  constructor(options: {
    primaryStore: SessionStore;
    library?: LibraryStore;
    primaryId?: string;
    activeSourceId?: string;
    defaultSources?: SourceHubDefault[];
  }) {
    this.registry = createDefaultRegistry();
    this.libraryStore = options.library;
    const primaryId = options.primaryId ?? options.primaryStore.id ?? "primary";
    this.primaryId = primaryId;
    this.addEntry(
      primaryId,
      options.primaryStore,
      makeRegistration(primaryId, options.primaryStore, { isDefault: true }),
    );
    for (const item of options.defaultSources ?? []) {
      this.addDefaultSource(item);
    }
    if (options.library && options.library !== options.primaryStore) {
      const libAny = options.library as unknown as { dbPath?: string };
      const libPath = libAny.dbPath ?? "";
      const libRegistration: SourceRegistration = {
        id: "library",
        vendor: "library",
        label: options.library.label ?? "App Library",
        kind: "library",
        path: libPath,
        available: true,
        isDefault: true,
        readOnly: true,
        capabilities: {
          ...readOnlyCapabilities(options.library.capabilities),
          evict: false,
        },
      };
      const libId = this.entries.has("library")
        ? this.uniqueId(options.library as unknown as SessionStore, libPath || "library")
        : "library";
      this.addEntry(libId, options.library as unknown as SessionStore, {
        ...libRegistration,
        id: libId,
      });
    }
    const requested = options.activeSourceId;
    const requestedEntry = requested ? this.entries.get(requested) : undefined;
    if (requested && requestedEntry?.store) {
      this.activeSourceId = requested;
    } else if (this.entries.get(primaryId)?.store) {
      this.activeSourceId = primaryId;
    } else {
      const firstAvailable = Array.from(this.entries.values()).find((entry) => entry.store);
      this.activeSourceId = firstAvailable?.id ?? primaryId;
    }
  }

  private addDefaultSource(item: SourceHubDefault): void {
    const { registration, store } = item;
    const available = registration.available && Boolean(store);
    if (available && store) {
      const path = registration.path || store.source?.path || "";
      const existingId = path ? this.pathIndex.get(resolve(path)) : undefined;
      if (existingId) {
        const existing = this.entries.get(existingId);
        if (existing) {
          existing.registration = {
            ...existing.registration,
            isDefault: existing.registration.isDefault || registration.isDefault,
          };
        }
        return;
      }
      const baseId = registration.id || store.id || "source";
      const id = this.isDefaultIdAvailable(baseId, path) ? baseId : this.uniqueId(store, path || baseId);
      this.addEntry(id, store, {
        ...registration,
        id,
        vendor: registration.vendor || store.id,
        label: registration.label || store.label,
        kind: registration.kind || store.kind || "custom",
        path,
        available: true,
        readOnly: true,
        capabilities: readOnlyCapabilities(registration.capabilities ?? store.capabilities),
      });
      return;
    }
    const baseId = registration.id || "source";
    const id = this.isDefaultIdAvailable(baseId, registration.path) ? baseId : this.unsuffixedId(baseId);
    this.entries.set(id, {
      id,
      registration: {
        ...registration,
        id,
        available: false,
        readOnly: true,
        capabilities: readOnlyCapabilities(registration.capabilities),
      },
    });
  }

  private isDefaultIdAvailable(baseId: string, path: string): boolean {
    if (!this.entries.has(baseId)) return true;
    return Boolean(path && this.pathIndex.get(resolve(path)) === baseId);
  }

  private unsuffixedId(baseId: string): string {
    let counter = 2;
    let candidate = `${baseId}-${counter}`;
    while (this.entries.has(candidate)) {
      counter += 1;
      candidate = `${baseId}-${counter}`;
    }
    return candidate;
  }

  private addEntry(id: string, store: SessionStore, registration: SourceRegistration): void {
    this.entries.set(id, { id, store, registration });
    const path = registration.path;
    if (path) this.pathIndex.set(resolve(path), id);
  }

  list(): SourceRegistration[] {
    return Array.from(this.entries.values()).map((entry) => ({
      ...entry.registration,
      capabilities: { ...entry.registration.capabilities },
    }));
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  getRegistration(id: string): SourceRegistration | null {
    return this.entries.get(id)?.registration ?? null;
  }

  getStore(id?: string | null): SessionStore {
    const resolved = id && id.length ? id : this.activeSourceId;
    const entry = this.entries.get(resolved);
    if (!entry) throw new StoreError(`Unknown source "${resolved}"`, 404);
    if (!entry.store) {
      throw new StoreError(
        entry.registration.error
          ? `Source "${resolved}" is unavailable: ${entry.registration.error}`
          : `Source "${resolved}" is unavailable`,
        503,
      );
    }
    return entry.store;
  }

  getSourceId(id?: string | null): string {
    const resolved = id && id.length ? id : this.activeSourceId;
    const entry = this.entries.get(resolved);
    if (!entry) throw new StoreError(`Unknown source "${resolved}"`, 404);
    if (!entry.store) throw new StoreError(`Source "${resolved}" is unavailable`, 503);
    return resolved;
  }

  getLibraryStore(): LibraryStore | undefined {
    return this.libraryStore;
  }

  private uniqueId(store: SessionStore, path: string): string {
    const resolved = resolve(path);
    const existing = this.pathIndex.get(resolved);
    if (existing) return existing;
    const base = store.id || "source";
    if (!this.entries.has(base)) return base;
    const suffix = sha256Hex(resolved).slice(0, 8);
    let candidate = `${base}-${suffix}`;
    let counter = 1;
    while (this.entries.has(candidate)) {
      candidate = `${base}-${suffix}-${counter}`;
      counter += 1;
    }
    return candidate;
  }

  async openPath(rawPath: string, vendor?: string): Promise<SourceRegistration> {
    const path = resolve(String(rawPath ?? "").trim());
    if (!path) throw new StoreError("A source path is required", 400);
    if (!existsSync(path)) throw new StoreError(`Source path not found: ${path}`, 404);
    const existingId = this.pathIndex.get(path);
    if (existingId) {
      const existing = this.entries.get(existingId);
      if (existing) {
        this.activeSourceId = existingId;
        return { ...existing.registration, capabilities: { ...existing.registration.capabilities } };
      }
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new StoreError("Refusing to open symlink source", 400);
    let store: SessionStore;
    let registration: SourceRegistration;
    if (vendor === "archive" || (!vendor && (stat.isDirectory() ? isMbsksaccDir(path) : path.toLowerCase().endsWith(".mbsksacc")))) {
      const source: SourceDescriptor = { kind: "archive", path };
      store = await archiveAdapter.open({ source, write: false });
      const id = this.uniqueId(store, path);
      registration = makeRegistration(id, store, {
        kind: "archive",
        path,
        label: `Archive (${basename(path)})`,
      });
      this.addEntry(id, store, registration);
      this.activeSourceId = id;
      return registration;
    }
    if (!vendor && stat.isFile()) {
      try {
        const bytes = readFileSync(path);
        const header = new Uint8Array(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 16));
        if (header.length >= 4) {
          const source: SourceDescriptor = { kind: "archive", path };
          if (archiveAdapter.detect?.(source)) {
            store = await archiveAdapter.open({ source, write: false });
            const id = this.uniqueId(store, path);
            registration = makeRegistration(id, store, {
              kind: "archive",
              path,
              label: `Archive (${basename(path)})`,
            });
            this.addEntry(id, store, registration);
            this.activeSourceId = id;
            return registration;
          }
        }
      } catch {
        /* fall through to generic detection */
      }
    }
    const sourceKind: SourceKind = stat.isDirectory()
      ? vendor === "pi"
        ? "jsonl-dir"
        : "directory"
      : path.toLowerCase().endsWith(".db") ||
          path.toLowerCase().endsWith(".sqlite") ||
          path.toLowerCase().endsWith(".sqlite3")
        ? "sqlite"
        : "custom";
    const source: SourceDescriptor = { kind: sourceKind, path };
    if (vendor) {
      store = await this.registry.open({ vendor, source, write: false });
    } else {
      const detected = await this.registry.detect(source);
      if (!detected) {
        throw new StoreError(`Unable to detect a vendor for source: ${path}`, 400);
      }
      store = await this.registry.open({ vendor: detected.vendor, source, write: false });
    }
    const id = this.uniqueId(store, path);
    registration = makeRegistration(id, store, {
      path,
      kind: store.kind ?? sourceKind,
    });
    this.addEntry(id, store, registration);
    this.activeSourceId = id;
    return registration;
  }

  registerStore(id: string, store: SessionStore, registration?: SourceRegistration): SourceRegistration {
    const reg = registration ?? makeRegistration(id, store);
    this.addEntry(id, store, reg);
    return reg;
  }

  resolveRequestSource(url: URL): { sourceId: string; store: SessionStore; registration: SourceRegistration | null } {
    const requested = url.searchParams.get("source");
    const sourceId = requested && requested.length ? requested : this.activeSourceId;
    const entry = this.entries.get(sourceId);
    if (!entry) throw new StoreError(`Unknown source "${sourceId}"`, 404);
    if (!entry.store) {
      throw new StoreError(
        entry.registration.error
          ? `Source "${sourceId}" is unavailable: ${entry.registration.error}`
          : `Source "${sourceId}" is unavailable`,
        503,
      );
    }
    return { sourceId, store: entry.store, registration: entry.registration };
  }

  primary(): SessionStore {
    return this.getStore(this.primaryId);
  }

  primarySourceId(): string {
    return this.primaryId;
  }
}
