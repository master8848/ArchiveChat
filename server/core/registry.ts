import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { ContainerCodec } from "./ports";
import type {
  AdapterDefinition,
  MbsksaccContainer,
  MbsksaccProfile,
  PayloadCodec,
  SessionStore,
  SourceDescriptor,
} from "./types";

export class StoreError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "StoreError";
    this.status = status;
  }
}

export class AdapterRegistry {
  private adapters = new Map<string, AdapterDefinition>();
  private aliases = new Map<string, string>();

  register(definition: AdapterDefinition): void {
    const vendor = definition.vendor.toLowerCase();
    this.adapters.set(vendor, definition);
    for (const alias of definition.aliases ?? []) {
      this.aliases.set(alias.toLowerCase(), vendor);
    }
  }

  list(): AdapterDefinition[] {
    return Array.from(this.adapters.values());
  }

  vendors(): string[] {
    return [...Array.from(this.adapters.keys()), ...Array.from(this.aliases.keys())];
  }

  find(vendor: string): AdapterDefinition | undefined {
    const key = vendor.toLowerCase();
    const canonical = this.aliases.get(key) ?? key;
    return this.adapters.get(canonical);
  }

  async detect(source: SourceDescriptor): Promise<AdapterDefinition | null> {
    for (const def of this.adapters.values()) {
      if (!def.detect) continue;
      try {
        if (await def.detect(source)) return def;
      } catch {
        // detection failures are non-fatal
      }
    }
    return null;
  }

  async open(options: {
    vendor?: string;
    source?: SourceDescriptor;
    write?: boolean;
    options?: Record<string, unknown>;
  }): Promise<SessionStore> {
    const { vendor, source, options: adapterOptions } = options;

    if (!source) {
      throw new StoreError("A source is required", 400);
    }

    let definition: AdapterDefinition | undefined;
    if (vendor) {
      definition = this.find(vendor);
      if (!definition) {
        throw new StoreError(
          `Unknown vendor "${vendor}". Available vendors: ${this.vendors().join(", ")}`,
          400,
        );
      }
    } else if (source.kind === "custom" && typeof source.adapter === "string") {
      definition = this.find(source.adapter);
      if (!definition) {
        throw new StoreError(
          `Unknown custom adapter "${source.adapter}". Available vendors: ${this.vendors().join(", ")}`,
          400,
        );
      }
    } else {
      definition = (await this.detect(source)) ?? undefined;
      if (!definition) {
        throw new StoreError(
          `Unable to detect a vendor for source ${source.kind}:${source.path}. Available vendors: ${this.vendors().join(", ")}`,
          400,
        );
      }
    }

    // Live vendor adapters are strictly read-only.
    return await definition.open({
      source,
      write: false,
      options: adapterOptions,
    });
  }
}

export class CodecRegistry {
  private codecs = new Map<string, PayloadCodec<unknown, unknown>>();

  register<Raw, Decoded>(codec: PayloadCodec<Raw, Decoded>): void {
    this.codecs.set(codec.id.toLowerCase(), codec as PayloadCodec<unknown, unknown>);
  }

  get<Raw = unknown, Decoded = unknown>(id: string): PayloadCodec<Raw, Decoded> | undefined {
    return this.codecs.get(id.toLowerCase()) as PayloadCodec<Raw, Decoded> | undefined;
  }

  list(): PayloadCodec<unknown, unknown>[] {
    return Array.from(this.codecs.values());
  }
}

export class ContainerRegistry {
  private codecs: ContainerCodec[] = [];

  register(codec: ContainerCodec): void {
    this.codecs = this.codecs.filter((c) => c.id !== codec.id);
    this.codecs.push(codec);
  }

  list(): ContainerCodec[] {
    return [...this.codecs];
  }

  findByProfile(profile: MbsksaccProfile): ContainerCodec | undefined {
    return this.codecs.find((c) => c.profile === profile);
  }

  findByContainer(container: MbsksaccContainer): ContainerCodec | undefined {
    return this.codecs.find((c) => c.container === container);
  }

  detectByMagic(header: Uint8Array): ContainerCodec | undefined {
    return this.codecs.find((c) => c.detect(header));
  }
}

export async function loadExternalAdapters(
  registry: AdapterRegistry,
  directory: string | undefined,
): Promise<void> {
  if (!directory) return;
  const absolute = resolve(directory);
  if (!existsSync(absolute)) return;
  let entries: string[];
  try {
    entries = readdirSync(absolute).sort();
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!/\.(ts|js|mjs|cjs)$/.test(entry)) continue;
    try {
      const moduleUrl = pathToFileURL(join(absolute, entry)).href;
      const imported = (await import(moduleUrl)) as Record<string, unknown>;
      const exported = imported.default ?? imported.adapter ?? imported.definition;
      if (
        exported &&
        typeof exported === "object" &&
        typeof (exported as AdapterDefinition).vendor === "string" &&
        typeof (exported as AdapterDefinition).open === "function"
      ) {
        registry.register(exported as AdapterDefinition);
      } else if (typeof imported.register === "function") {
        (imported.register as (registry: AdapterRegistry) => void)(registry);
      }
    } catch (error) {
      console.warn(`Failed to load external adapter ${entry}:`, error);
    }
  }
}
