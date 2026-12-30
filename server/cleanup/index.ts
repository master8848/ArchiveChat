import { encodeJsonl } from "../codecs/json";
import type { ContainerCodec, DecodedPack, DecodedSessionEntry } from "../core/ports";
import { ContainerRegistry, StoreError } from "../core/registry";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CleanupPresetRecord,
  CleanupRules,
  CleanupToolMode,
  CleanupTransformSummary,
  JsonObject,
  MbsksaccManifest,
  MbsksaccProfile,
  ValidationIssue,
} from "../core/types";
import { extFromMime, parseTimestamp, sha256Hex } from "../core/util";
import { buildManifest, MBSKSACC_EXT } from "../export/manifest";
import { TarXzContainerCodec } from "../export/tar-xz-codec";
import { ZipContainerCodec } from "../export/zip-codec";

export type CleanupContext = {
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  appliedAt?: string;
  tagMap?: Map<string, string[]>;
  now?: number;
};

export type CleanupPreviewStats = {
  before: { sessions: number; messages: number; events: number; assets: number; bytes: number };
  after: { sessions: number; messages: number; events: number; assets: number; bytes: number };
  removed: {
    toolCalls: number;
    reasoning: number;
    messages: number;
    events: number;
    assets: number;
    subagentMessages: number;
  };
  operations: string[];
};

export type CleanupResult = {
  pack: DecodedPack;
  summary: CleanupTransformSummary;
  preview: CleanupPreviewStats;
  warnings: ValidationIssue[];
};

export const BUILTIN_CLEANUP_PRESETS: Array<Omit<CleanupPresetRecord, "createdAt" | "updatedAt">> = [
  {
    id: "builtin-nothing",
    name: "Everything (no cleanup)",
    description: "Keep all reasoning, tool calls and subagent turns.",
    version: 1,
    rules: { toolCalls: "keep_full", reasoning: "keep", subagents: {} },
    builtin: true,
  },
  {
    id: "builtin-privacy",
    name: "Privacy / compact (no tool output)",
    description: "Drop tool outputs, drop reasoning, collapse subagent transcripts.",
    version: 1,
    rules: {
      toolCalls: "drop_output",
      reasoning: "drop",
      subagents: { reasoning: "drop", toolCalls: "drop_output", collapseTranscript: true, dropEvents: true },
      assets: { gcUnreferenced: true },
    },
    builtin: true,
  },
  {
    id: "builtin-tools-summary",
    name: "Tool summaries",
    description: "Keep small tool metadata only; drop reasoning and subagent tool calls.",
    version: 1,
    rules: {
      toolCalls: "summary_only",
      reasoning: "drop",
      subagents: { reasoning: "drop", toolCalls: "drop", collapseTranscript: false, dropEvents: true },
      assets: { gcUnreferenced: true },
    },
    builtin: true,
  },
];

export function logicalSessionKey(vendor: string | null | undefined, sessionId: string): string {
  return `${vendor || "unknown"}:${sessionId}`;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function clonePack(pack: DecodedPack): DecodedPack {
  const sessions = new Map<string, DecodedSessionEntry>();
  for (const [id, entry] of pack.sessions.entries()) {
    sessions.set(id, cloneJson(entry));
  }
  const assets = new Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>();
  for (const [sha, asset] of pack.assets.entries()) {
    assets.set(sha, { ...asset, data: new Uint8Array(asset.data) });
  }
  return {
    ...pack,
    manifest: cloneJson(pack.manifest),
    projects: cloneJson(pack.projects),
    sessions,
    assets,
    warnings: pack.warnings ? [...pack.warnings] : [],
  };
}

function countPackSizes(pack: DecodedPack): { sessions: number; messages: number; events: number; assets: number; bytes: number } {
  let messages = 0;
  let events = 0;
  let bytes = new TextEncoder().encode(JSON.stringify(pack.projects)).length;
  for (const entry of pack.sessions.values()) {
    messages += entry.messages.length;
    events += entry.events.length;
    bytes += new TextEncoder().encode(JSON.stringify(entry)).length;
  }
  for (const asset of pack.assets.values()) bytes += asset.data.byteLength;
  bytes += new TextEncoder().encode(JSON.stringify(pack.manifest)).length;
  return { sessions: pack.sessions.size, messages, events, assets: pack.assets.size, bytes };
}

function messageText(message: CanonicalMessage): string {
  const chunks: string[] = [];
  for (const part of message.parts ?? []) {
    const rec = part as JsonObject;
    if (typeof rec.text === "string" && rec.text.trim()) chunks.push(rec.text);
  }
  return chunks.join("\n").trim();
}

function filterTextParts(part: CanonicalPart): CanonicalPart | null {
  const type = String(part?.type ?? "");
  if (type === "text") return part;
  return null;
}

function roleOf(message: CanonicalMessage): string {
  return String(message.role ?? "").toLowerCase();
}

function collapseSubagentEntry(entry: DecodedSessionEntry): { entry: DecodedSessionEntry; removedMessages: number; removedEvents: number } {
  const messages = entry.messages;
  const firstUser = messages.find((m) => roleOf(m) === "user");
  let lastAssistant: CanonicalMessage | undefined;
  let lastAssistantWithText: CanonicalMessage | undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (roleOf(messages[i]) !== "assistant") continue;
    if (!lastAssistant) lastAssistant = messages[i];
    const hasText = messages[i].parts.some((part) => {
      if (String(part?.type ?? "") !== "text") return false;
      const text = (part as JsonObject).text;
      return typeof text === "string" && text.trim().length > 0;
    });
    if (hasText) {
      lastAssistantWithText = messages[i];
      break;
    }
  }
  lastAssistant = lastAssistantWithText ?? lastAssistant;
  const kept: CanonicalMessage[] = [];
  if (firstUser) {
    kept.push({
      ...firstUser,
      parts: firstUser.parts.filter(filterTextParts),
      vendorMeta: { ...(firstUser.vendorMeta ?? {}), cleanupCollapsed: true, role: "task_input" },
    });
  }
  if (lastAssistant && lastAssistant !== firstUser) {
    kept.push({
      ...lastAssistant,
      role: "assistant",
      parts: lastAssistant.parts.filter(filterTextParts),
      vendorMeta: { ...(lastAssistant.vendorMeta ?? {}), cleanupCollapsed: true, role: "final_result" },
    });
  } else if (!firstUser && (messages.length > 0 || entry.events.length > 0)) {
    const fallbackText = messages.map(messageText).filter(Boolean).join("\n");
    kept.push({
      type: "message",
      id: `${entry.session.id}:collapsed`,
      parentId: null,
      ordinal: 0,
      role: "assistant",
      kind: "message",
      modelId: null,
      providerId: null,
      agent: null,
      usage: null,
      createdAt: entry.session.updatedAt,
      updatedAt: entry.session.updatedAt,
      parts: [{ type: "text", id: "collapsed", text: fallbackText || "(no subagent output)" }],
      vendorMeta: { cleanupCollapsed: true, role: "final_result" },
    });
  }
  kept.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
  return {
    entry: { session: entry.session, messages: kept, events: [] },
    removedMessages: Math.max(0, messages.length - kept.length),
    removedEvents: entry.events.length,
  };
}

function safeToolInput(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return typeof input === "string" && input.length <= 400 ? input : undefined;
  }
  const safeKeys = ["command", "cmd", "path", "file", "filePath", "file_path", "url", "pattern", "query", "exitCode", "cwd"];
  const out: JsonObject = {};
  for (const key of safeKeys) {
    if (!(key in (input as JsonObject))) continue;
    const value = (input as JsonObject)[key];
    if (typeof value === "string") out[key] = value.slice(0, 400);
    else if (typeof value === "number" || typeof value === "boolean") out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function transformToolPart(part: CanonicalPart, mode: CleanupToolMode | undefined, ops: Set<string>): { part: CanonicalPart; changed: boolean } {
  if (!mode || mode === "keep_full") return { part, changed: false };
  const rec = part as JsonObject;
  const name = typeof rec.name === "string" ? rec.name : "tool";
  if (mode === "drop") {
    ops.add("drop_tool_call");
    return {
      changed: true,
      part: {
        type: "text",
        id: part.id,
        text: `[tool call dropped: ${name}]`,
        vendorMeta: { cleanup: "drop_tool_call", originalType: "tool", toolName: name },
      },
    };
  }
  const vendorMeta = { ...(rec.vendorMeta && typeof rec.vendorMeta === "object" ? (rec.vendorMeta as JsonObject) : {}) };
  if (mode === "drop_output") {
    ops.add("drop_tool_output");
    const next = { ...rec, vendorMeta: { ...vendorMeta, cleanup: "drop_tool_output" } } as JsonObject;
    delete next.output;
    delete next.content;
    return { part: next as CanonicalPart, changed: true };
  }
  ops.add("summarize_tool_call");
  const summaryInput = safeToolInput(rec.input);
  const next: JsonObject = {
    ...rec,
    vendorMeta: { ...vendorMeta, cleanup: "summary_only", safeMetadata: summaryInput ?? {} },
  };
  if (summaryInput === undefined) delete next.input;
  else next.input = summaryInput;
  delete next.output;
  delete next.content;
  delete next.error;
  return { part: next as CanonicalPart, changed: true };
}

function dropReasoningPart(part: CanonicalPart, ops: Set<string>): CanonicalPart {
  ops.add("drop_reasoning");
  const rec = part as JsonObject;
  const originalBytes = new TextEncoder().encode(typeof rec.text === "string" ? rec.text : "").length;
  return {
    type: "text",
    id: part.id,
    text: "[reasoning omitted]",
    vendorMeta: { cleanup: "drop_reasoning", originalBytes },
  };
}

function transformParts(
  parts: CanonicalPart[],
  options: {
    reasoning: "keep" | "drop";
    toolCalls: CleanupToolMode | undefined;
    ops: Set<string>;
    counts: { toolCalls: number; reasoning: number };
  },
): CanonicalPart[] {
  const out: CanonicalPart[] = [];
  for (const part of parts) {
    const type = String(part?.type ?? "");
    if (type === "tool") {
      const transformed = transformToolPart(part, options.toolCalls, options.ops);
      if (transformed.changed) options.counts.toolCalls += 1;
      out.push(transformed.part);
      continue;
    }
    if (type === "reasoning") {
      if (options.reasoning === "drop") {
        options.counts.reasoning += 1;
        out.push(dropReasoningPart(part, options.ops));
      } else {
        out.push(part);
      }
      continue;
    }
    out.push(part);
  }
  return out;
}

function sessionMatchesScope(
  entry: DecodedSessionEntry,
  scope: NonNullable<CleanupRules["scope"]>,
  tagMap: Map<string, string[]>,
  now: number,
): boolean {
  const session = entry.session;
  if (scope.projectIds?.length && (!session.projectId || !scope.projectIds.includes(session.projectId))) return false;
  if (scope.vendors?.length && !scope.vendors.includes(session.vendor)) return false;
  if (scope.sessionIds?.length) {
    const candidates = new Set<string>([session.id]);
    if (session.logicalId) candidates.add(session.logicalId);
    const marker = session.id.indexOf(":ses:");
    if (marker >= 0) candidates.add(session.id.slice(marker + 5));
    if (!scope.sessionIds.some((id) => candidates.has(id))) return false;
  }
  if (scope.tags?.length) {
    const key = logicalSessionKey(session.vendor, session.id);
    const tags = new Set<string>([
      ...(tagMap.get(key) ?? []),
      ...(tagMap.get(session.id) ?? []),
      ...(session.logicalId ? (tagMap.get(session.logicalId) ?? []) : []),
      ...(session.tags ?? []),
    ]);
    const marker = session.id.indexOf(":ses:");
    if (marker >= 0) {
      for (const tag of tagMap.get(session.id.slice(marker + 5)) ?? []) tags.add(tag);
    }
    if (!scope.tags.some((tag) => tags.has(tag))) return false;
  }
  if (scope.olderThanDays !== undefined) {
    const updated = parseTimestamp(session.updatedAt);
    if (updated === null || updated > now - scope.olderThanDays * 86400000) return false;
  }
  return true;
}

function selectSessionIds(pack: DecodedPack, rules: CleanupRules, context: CleanupContext): Set<string> {
  const scope = rules.scope;
  if (!scope || Object.keys(scope).length === 0) return new Set(pack.sessions.keys());
  const tagMap = context.tagMap ?? new Map();
  const now = context.now ?? Date.now();
  const roots = new Set<string>();
  const scopeHasMatchers = Boolean(
    scope.projectIds?.length || scope.vendors?.length || scope.sessionIds?.length || scope.tags?.length || scope.olderThanDays !== undefined,
  );
  for (const [id, entry] of pack.sessions.entries()) {
    if (entry.session.parentId) continue;
    if (!scopeHasMatchers || sessionMatchesScope(entry, scope, tagMap, now)) roots.add(id);
  }
  const includeSubagents = scope.includeSubagents !== false && scope.rootOnly !== true;
  const selected = new Set(roots);
  if (includeSubagents) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, entry] of pack.sessions.entries()) {
        if (selected.has(id)) continue;
        if (entry.session.parentId && selected.has(entry.session.parentId)) {
          selected.add(id);
          changed = true;
        }
      }
    }
  }
  return selected;
}

function sessionDepth(pack: DecodedPack, id: string): number {
  let depth = 0;
  let current = pack.sessions.get(id)?.session;
  const seen = new Set<string>([id]);
  while (current?.parentId && !seen.has(current.parentId)) {
    seen.add(current.parentId);
    depth += 1;
    current = pack.sessions.get(current.parentId)?.session;
  }
  return depth;
}

function collectAssetRefs(value: unknown, refs: Set<string>, depth = 0): void {
  if (depth > 12) return;
  if (typeof value === "string") {
    const match = value.match(/([a-f0-9]{64})/i);
    if (match) refs.add(match[1].toLowerCase());
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAssetRefs(item, refs, depth + 1);
    return;
  }
  if (value && typeof value === "object") {
    for (const child of Object.values(value as JsonObject)) collectAssetRefs(child, refs, depth + 1);
  }
}

function gcAssets(pack: DecodedPack, ops: Set<string>): { count: number; bytes: number } {
  const refs = new Set<string>();
  for (const entry of pack.sessions.values()) {
    collectAssetRefs(entry.session, refs);
    collectAssetRefs(entry.messages, refs);
    collectAssetRefs(entry.events, refs);
  }
  let count = 0;
  let bytes = 0;
  for (const [sha, asset] of Array.from(pack.assets.entries())) {
    if (refs.has(sha.toLowerCase())) continue;
    count += 1;
    bytes += asset.data.byteLength;
    pack.assets.delete(sha);
  }
  if (count > 0) ops.add("gc_unreferenced_assets");
  return { count, bytes };
}

function countPartsInEntry(entry: DecodedSessionEntry): { toolCalls: number; reasoning: number } {
  let toolCalls = 0;
  let reasoning = 0;
  for (const msg of entry.messages) {
    for (const part of msg.parts ?? []) {
      if (part.type === "tool") toolCalls += 1;
      else if (part.type === "reasoning") reasoning += 1;
    }
  }
  return { toolCalls, reasoning };
}

export function applyCleanupToPack(
  sourcePack: DecodedPack,
  rulesInput: CleanupRules,
  contextInput: CleanupContext = {},
): CleanupResult {
  const rules = rulesInput ?? {};
  const context: CleanupContext = { ...contextInput };
  const pack = clonePack(sourcePack);
  const before = countPackSizes(sourcePack);
  const ops = new Set<string>();
  const counts = { toolCalls: 0, reasoning: 0, messages: 0, events: 0, assets: 0, subagentMessages: 0 };
  const selected = selectSessionIds(pack, rules, context);
  const warnings: ValidationIssue[] = [...(pack.warnings ?? [])];

  for (const id of Array.from(pack.sessions.keys())) {
    if (selected.has(id)) continue;
    const entry = pack.sessions.get(id)!;
    counts.messages += entry.messages.length;
    counts.events += entry.events.length;
    pack.sessions.delete(id);
    ops.add("exclude_scope_sessions");
  }

  const subagentRules = rules.subagents ?? {};
  const subagentReasoning = subagentRules.reasoning ?? rules.reasoning ?? "keep";
  const subagentTools = subagentRules.toolCalls ?? rules.toolCalls;
  const collapseSubagents = subagentRules.collapseTranscript === true;
  const nestedIds: string[] = [];
  for (const id of Array.from(pack.sessions.keys())) {
    const entry = pack.sessions.get(id)!;
    const depth = sessionDepth(pack, id);
    if (depth >= 2 && collapseSubagents && subagentRules.keepNested !== true) {
      nestedIds.push(id);
    }
  }
  for (const id of nestedIds) {
    const entry = pack.sessions.get(id)!;
    const partCounts = countPartsInEntry(entry);
    counts.toolCalls += partCounts.toolCalls;
    counts.reasoning += partCounts.reasoning;
    counts.messages += entry.messages.length;
    counts.events += entry.events.length;
    pack.sessions.delete(id);
    ops.add("drop_nested_subagent");
  }

  for (const [id, entry] of pack.sessions.entries()) {
    const isSubagent = Boolean(entry.session.parentId);
    if (isSubagent && collapseSubagents) {
      const partCounts = countPartsInEntry(entry);
      counts.toolCalls += partCounts.toolCalls;
      counts.reasoning += partCounts.reasoning;
      const collapsed = collapseSubagentEntry(entry);
      entry.messages = collapsed.entry.messages;
      entry.events = collapsed.entry.events;
      counts.subagentMessages += collapsed.removedMessages;
      counts.messages += collapsed.removedMessages;
      counts.events += collapsed.removedEvents;
      ops.add("collapse_subagent_transcript");
      const keepMeta = {
        ...(entry.session.vendorMeta ?? {}),
        cleanupCollapsed: true,
        originalMessageCount: entry.messages.length + collapsed.removedMessages,
        status: entry.session.status ?? null,
        updatedAt: entry.session.updatedAt ?? null,
      };
      entry.session.vendorMeta = keepMeta;
      continue;
    }
    const toolMode = isSubagent ? subagentTools : rules.toolCalls;
    const reasoningMode = isSubagent ? subagentReasoning : (rules.reasoning ?? "keep");
    for (const msg of entry.messages) {
      const beforeLen = new TextEncoder().encode(JSON.stringify(msg.parts)).length;
      const originalPartCount = msg.parts.length;
      const nextParts = transformParts(msg.parts, {
        reasoning: reasoningMode,
        toolCalls: toolMode,
        ops,
        counts,
      });
      msg.parts = nextParts;
      if (isSubagent) {
        const afterLen = new TextEncoder().encode(JSON.stringify(msg.parts)).length;
        if (afterLen !== beforeLen || nextParts.length !== originalPartCount) {
          counts.subagentMessages += 0;
        }
      }
    }
    if (isSubagent && (subagentRules.dropEvents === true || collapseSubagents)) {
      counts.events += entry.events.length;
      entry.events = [];
      ops.add("drop_subagent_events");
    }
  }

  const gcEnabled = rules.assets?.gcUnreferenced !== false;
  if (gcEnabled) {
    const gc = gcAssets(pack, ops);
    counts.assets += gc.count;
  }

  const after = countPackSizes(pack);
  const manifest = buildCleanedManifest(pack, sourcePack.manifest, profileOf(sourcePack.manifest));
  const summary: CleanupTransformSummary = {
    presetId: context.presetId ?? "custom",
    ...(context.presetName ? { presetName: context.presetName } : {}),
    presetVersion: context.presetVersion ?? 1,
    appliedAt: context.appliedAt ?? new Date().toISOString(),
    operations: Array.from(ops).sort(),
    counts,
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
    removedBytes: Math.max(0, before.bytes - after.bytes),
    sourceSnapshotHash: sourcePack.rawHash,
  };
  manifest.cleanup = summary;
  pack.manifest = manifest;
  pack.warnings = warnings;
  return {
    pack,
    summary,
    preview: {
      before,
      after,
      removed: counts,
      operations: summary.operations,
    },
    warnings,
  };
}

function profileOf(manifest: MbsksaccManifest): MbsksaccProfile {
  return manifest.profile === "compact" ? "compact" : "readable";
}

function mapKeyForSession(pack: DecodedPack, id: string): string {
  const base = id.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 80) || "ses";
  if (!pack.sessions.has(id)) return base;
  return `${base}_${sha256Hex(id).slice(0, 8)}`;
}

function buildCleanedManifest(
  pack: DecodedPack,
  template: MbsksaccManifest,
  profile: MbsksaccProfile,
): MbsksaccManifest {
  const sessionIds = Array.from(pack.sessions.keys()).sort();
  const usedPaths = new Set<string>();
  const pathBySession = new Map<string, string>();
  for (const id of sessionIds) {
    let stem = id.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 80) || "ses";
    if (usedPaths.has(`sessions/${stem}.jsonl`)) stem = mapKeyForSession(pack, id);
    const path = `sessions/${stem}.jsonl`;
    usedPaths.add(path);
    pathBySession.set(id, path);
  }
  const sessionCounts = new Map<string, number>();
  const sessionIndices = sessionIds.map((id) => {
    const entry = pack.sessions.get(id)!;
    if (entry.session.projectId) {
      sessionCounts.set(entry.session.projectId, (sessionCounts.get(entry.session.projectId) ?? 0) + 1);
    }
    return {
      id: entry.session.id,
      projectId: entry.session.projectId ?? null,
      parentId: entry.session.parentId ?? null,
      title: entry.session.title ?? null,
      vendor: entry.session.vendor,
      path: pathBySession.get(id)!,
      messageCount: entry.messages.length,
      eventCount: entry.events.length,
      createdAt: entry.session.createdAt ?? null,
      updatedAt: entry.session.updatedAt ?? null,
    };
  });
  const projectIndices = [...pack.projects]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((project) => ({
      id: project.id,
      name: project.name,
      worktree: project.worktree,
      sessionCount: sessionCounts.get(project.id) ?? 0,
    }));
  const assetIndices = Array.from(pack.assets.entries())
    .map(([sha, asset]) => ({
      sha256: sha,
      path: `assets/${sha}.${asset.ext || extFromMime(asset.mime, asset.name)}`,
      mime: asset.mime,
      size: asset.data.byteLength,
      name: asset.name,
    }))
    .sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  const manifest = buildManifest({
    profile,
    container: profile === "compact" ? "tar.xz" : "zip",
    scope: template.scope,
    vendors: manifestVendors(pack, template),
    sourceKind: template.source.kind,
    projects: projectIndices,
    sessions: sessionIndices,
    assets: assetIndices,
    exporterName: template.exporter.name,
    exporterVersion: template.exporter.version,
    exportedAt: template.exportedAt,
    provenance: template.provenance,
  });
  return { ...manifest, ...(template.cleanup ? { cleanup: template.cleanup } : {}) };
}

function manifestVendors(pack: DecodedPack, template: MbsksaccManifest): string[] {
  const vendors = new Set<string>(template.source.vendors ?? []);
  for (const entry of pack.sessions.values()) {
    if (entry.session.vendor) vendors.add(entry.session.vendor);
  }
  return Array.from(vendors);
}

export async function repackDecodedPack(
  pack: DecodedPack,
  options: { profile?: MbsksaccProfile; filename?: string } = {},
): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }> {
  const profile = options.profile ?? pack.manifest.profile ?? "readable";
  const manifest = buildCleanedManifest(pack, pack.manifest, profile);
  if (pack.manifest.cleanup) manifest.cleanup = pack.manifest.cleanup;
  const registry = new ContainerRegistry();
  registry.register(new ZipContainerCodec());
  registry.register(new TarXzContainerCodec());
  const codec = registry.findByProfile(profile) as ContainerCodec | undefined;
  if (!codec) throw new StoreError(`No container codec for profile ${profile}`, 500);
  const entries: Array<{ path: string; data: Uint8Array; compress?: boolean }> = [];
  entries.push({
    path: "projects.jsonl",
    data: encodeJsonl(pack.projects),
    compress: true,
  });
  const sortedIds = Array.from(pack.sessions.keys()).sort();
  for (const id of sortedIds) {
    const entry = pack.sessions.get(id)!;
    const idx = manifest.index.sessions.find((item) => item.id === entry.session.id);
    if (!idx) continue;
    entries.push({
      path: idx.path,
      data: encodeJsonl([entry.session, ...entry.events, ...entry.messages]),
      compress: true,
    });
  }
  for (const idx of manifest.index.assets) {
    const asset = pack.assets.get(idx.sha256);
    if (!asset) continue;
    entries.push({ path: idx.path, data: asset.data, compress: false });
  }
  entries.push({
    path: "manifest.json",
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
    compress: true,
  });
  const bytes = await codec.pack(entries);
  const requested = options.filename ?? "library-clean-export";
  const filename = requested.toLowerCase().endsWith(MBSKSACC_EXT)
    ? requested
    : `${requested}${MBSKSACC_EXT}`;
  return { bytes, manifest, filename };
}

export function findPresetRules(
  presets: Array<Pick<CleanupPresetRecord, "id" | "rules"> & { name?: string }>,
  idOrName: string | undefined,
): CleanupRules | null {
  if (!idOrName) return null;
  const needle = idOrName.trim().toLowerCase();
  const found =
    presets.find((preset) => preset.id.toLowerCase() === needle) ||
    presets.find((preset) => (preset.name ?? "").toLowerCase() === needle);
  return found ? cloneJson(found.rules) : null;
}
