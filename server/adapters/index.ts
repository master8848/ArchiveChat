import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { AdapterRegistry, StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  SessionStore,
  SourceDescriptor,
  SourceKind,
  SourceRegistration,
} from "../core/types";
import { antigravityAdapter } from "./antigravity";
import { claudeCodeAdapter } from "./claude-code";
import { codexAdapter } from "./codex";
import { jcodeAdapter } from "./jcode";
import { opencodeV1Adapter, OpenCodeV1Store, openV1Database, hasTables } from "./opencode-v1";
import { opencodeV2Adapter } from "./opencode-v2";
import { piAdapter } from "./pi";

export type DefaultSourceOverrides = {
  opencodeDb?: string;
  piDir?: string;
  antigravityDir?: string;
  jcodeDir?: string;
  claudeDir?: string;
  codexDir?: string;
};

export type DiscoveredSource = {
  id: string;
  vendor: string;
  label: string;
  kind: SourceKind;
  path: string;
  exists: boolean;
};

const UNAVAILABLE_CAPABILITIES: Capabilities = {
  read: false,
  write: false,
  delete: false,
  search: false,
  subagents: false,
  toolCalls: false,
  images: false,
  events: false,
  vacuum: false,
  checkpoint: false,
  live: true,
};

function detectOpencodeVariant(path: string): "v2" | "v1" | null {
  if (!existsSync(path)) return null;
  let db: Database | null = null;
  try {
    db = new Database(path, { readonly: true });
    if (hasTables(db, ["project", "session_v2", "session_message", "session_part"])) return "v2";
    if (hasTables(db, ["project", "session", "message", "part"])) return "v1";
    return null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

const opencodeAutoAdapter: AdapterDefinition = {
  vendor: "opencode",
  label: "OpenCode (auto)",
  kind: "sqlite",
  description: "OpenCode SQLite database; prefers v2 schema when present, otherwise v1",
  aliases: ["opencode-auto", "opencode-db"],
  detect(source) {
    return source.kind === "sqlite" && detectOpencodeVariant(source.path) !== null;
  },
  open(context) {
    const variant = detectOpencodeVariant(context.source.path);
    if (!variant) {
      throw new StoreError(`No OpenCode v1 or v2 schema found in ${context.source.path}`, 400);
    }
    if (variant === "v2") {
      return opencodeV2Adapter.open({ ...context, write: false });
    }
    return new OpenCodeV1Store(context.source, false);
  },
};

export function createDefaultRegistry(): AdapterRegistry {
  const registry = new AdapterRegistry();
  registry.register(opencodeAutoAdapter);
  registry.register(opencodeV2Adapter);
  registry.register(opencodeV1Adapter);
  registry.register(antigravityAdapter);
  registry.register(piAdapter);
  registry.register(jcodeAdapter);
  registry.register(claudeCodeAdapter);
  registry.register(codexAdapter);
  return registry;
}

export function normalizeVendorName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (value === "v1" || value === "schema-v1" || value === "opencode-schema-v1" || value === "1") {
    return "opencode-v1";
  }
  if (value === "v2" || value === "schema-v2" || value === "opencode-schema-v2" || value === "2") {
    return "opencode-v2";
  }
  if (value === "auto" || value === "opencode-auto" || value === "opencode-db") return "opencode";
  if (value === "pi-agent" || value === "pi-coding-agent") return "pi";
  if (value === "agy" || value === "antigravity-cli") return "antigravity";
  if (value === "j-code" || value === "jcode-sessions") return "jcode";
  if (value === "claude_code" || value === "claudecode" || value === "claude-code-sessions") {
    return "claude-code";
  }
  if (value === "openai-codex" || value === "codex-cli" || value === "codex-sessions") {
    return "codex";
  }
  return value;
}

export function parseSourceString(
  raw: string | undefined,
  vendor: string | undefined,
): SourceDescriptor | undefined {
  if (!raw) {
    if (vendor === "pi" || vendor === "pi-agent") {
      return { kind: "jsonl-dir", path: defaultPiDir() };
    }
    if (vendor === "antigravity" || vendor === "agy" || vendor === "antigravity-cli") {
      return { kind: "directory", path: defaultAntigravityDir() };
    }
    if (vendor === "jcode" || vendor === "j-code" || vendor === "jcode-sessions") {
      return { kind: "directory", path: defaultJcodeDir() };
    }
    if (vendor === "claude-code" || vendor === "claude_code" || vendor === "claudecode") {
      return { kind: "directory", path: defaultClaudeDir() };
    }
    if (vendor === "codex" || vendor === "openai-codex" || vendor === "codex-cli") {
      return { kind: "directory", path: defaultCodexDir() };
    }
    return undefined;
  }
  const match = raw.match(/^(sqlite|directory|jsonl-dir|archive|library|custom):(.+)$/);
  if (match) {
    return { kind: match[1] as SourceDescriptor["kind"], path: match[2] };
  }
  const lower = raw.toLowerCase();
  const kind: SourceDescriptor["kind"] =
    lower.endsWith(".db") || lower.endsWith(".sqlite") || lower.endsWith(".sqlite3")
      ? "sqlite"
      : vendor === "pi" || vendor === "pi-agent"
        ? "jsonl-dir"
        : "directory";
  return { kind, path: raw };
}

export function defaultOpenCodeDb(): string {
  return join(homedir(), ".local", "share", "opencode", "opencode.db");
}

export function defaultPiDir(): string {
  return join(homedir(), ".pi", "agent", "sessions");
}

export function defaultAntigravityDir(): string {
  return join(homedir(), ".gemini", "antigravity-cli");
}

export function defaultJcodeDir(): string {
  return join(homedir(), ".jcode", "sessions");
}

export function defaultClaudeDir(): string {
  return join(homedir(), ".claude", "projects");
}

export function defaultCodexDir(): string {
  return join(homedir(), ".codex", "sessions");
}

export function discoverDefaultSources(overrides?: DefaultSourceOverrides): DiscoveredSource[] {
  const opencodePath = overrides?.opencodeDb ?? defaultOpenCodeDb();
  const piPath = overrides?.piDir ?? defaultPiDir();
  const antigravityPath = overrides?.antigravityDir ?? defaultAntigravityDir();
  const jcodePath = overrides?.jcodeDir ?? defaultJcodeDir();
  const claudePath = overrides?.claudeDir ?? defaultClaudeDir();
  const codexPath = overrides?.codexDir ?? defaultCodexDir();
  return [
    {
      id: "opencode",
      vendor: "opencode",
      label: "OpenCode",
      kind: "sqlite",
      path: opencodePath,
      exists: existsSync(opencodePath),
    },
    {
      id: "pi",
      vendor: "pi",
      label: "Pi coding agent",
      kind: "jsonl-dir",
      path: piPath,
      exists: existsSync(piPath),
    },
    {
      id: "antigravity",
      vendor: "antigravity",
      label: "Antigravity CLI",
      kind: "directory",
      path: antigravityPath,
      exists: existsSync(antigravityPath),
    },
    {
      id: "jcode",
      vendor: "jcode",
      label: "Jcode",
      kind: "directory",
      path: jcodePath,
      exists: existsSync(jcodePath),
    },
    {
      id: "claude-code",
      vendor: "claude-code",
      label: "Claude Code",
      kind: "directory",
      path: claudePath,
      exists: existsSync(claudePath),
    },
    {
      id: "codex",
      vendor: "codex",
      label: "Codex",
      kind: "directory",
      path: codexPath,
      exists: existsSync(codexPath),
    },
  ];
}

export async function openDefaultSources(
  registry: AdapterRegistry,
  overrides?: DefaultSourceOverrides,
): Promise<{ stores: Map<string, SessionStore>; registrations: SourceRegistration[] }> {
  const discovered = discoverDefaultSources(overrides);
  const stores = new Map<string, SessionStore>();
  const registrations: SourceRegistration[] = [];

  for (const item of discovered) {
    if (!item.exists) {
      registrations.push({
        id: item.id,
        vendor: item.vendor,
        label: item.label,
        kind: item.kind,
        path: item.path,
        available: false,
        isDefault: true,
        readOnly: true,
        capabilities: { ...UNAVAILABLE_CAPABILITIES },
      });
      continue;
    }
    try {
      const store = await registry.open({
        vendor: item.vendor,
        source: { kind: item.kind, path: item.path },
        write: false,
      });
      stores.set(store.id, store);
      registrations.push({
        id: store.id,
        vendor: store.id,
        label: store.label,
        kind: store.kind ?? item.kind,
        path: item.path,
        available: true,
        isDefault: true,
        readOnly: true,
        capabilities: {
          ...store.capabilities,
          write: false,
          delete: false,
          vacuum: false,
          checkpoint: false,
        },
      });
    } catch (error) {
      registrations.push({
        id: item.id,
        vendor: item.vendor,
        label: item.label,
        kind: item.kind,
        path: item.path,
        available: false,
        isDefault: true,
        readOnly: true,
        capabilities: { ...UNAVAILABLE_CAPABILITIES },
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { stores, registrations };
}

export async function openStore(options: {
  vendor?: string;
  source?: SourceDescriptor;
  write?: boolean;
  adaptersDir?: string;
}): Promise<SessionStore> {
  const registry = createDefaultRegistry();
  if (options.adaptersDir) {
    const { loadExternalAdapters } = await import("../core/registry");
    await loadExternalAdapters(registry, options.adaptersDir);
  }
  return registry.open({
    vendor: options.vendor,
    source: options.source,
    write: false,
  });
}

export { openV1Database };
