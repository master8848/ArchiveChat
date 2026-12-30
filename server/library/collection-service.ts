import { applyCleanupToPack, repackDecodedPack } from "../cleanup";
import type { DecodedPack, LibraryStore } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CleanupRules,
  CleanupTransformSummary,
  JsonObject,
  MbsksaccProfile,
  Session,
  SessionStore,
} from "../core/types";
import { sha256Hex } from "../core/util";
import type { JobContext } from "../jobs/service";
import { ArchiveManager } from "./archive-service";
import type { MovePreflight, MovePreflightEntry } from "./move-service";

export type CopyCollectionInput = {
  sourceStore: SessionStore;
  sourceId?: string;
  sessionIds?: string[];
  rules?: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  profile?: MbsksaccProfile;
  includeSubagents?: boolean;
  dryRun?: boolean;
  validationMode?: "tolerant" | "strict";
  job?: JobContext;
  now?: number;
  policyId?: string;
  policyName?: string;
};

export type CopyCollectionResult = {
  status: "completed" | "failed" | "skipped" | "dry_run";
  ok: boolean;
  mode: "copy";
  sourceId: string;
  adapter: string;
  vendor: string;
  packId: string | null;
  manifestHash: string | null;
  imported: {
    packId: string;
    filename: string;
    profile: MbsksaccProfile;
    deduplicated: boolean;
    sessionCount: number;
    messageCount: number;
    eventCount: number;
    assetCount: number;
  } | null;
  copied: string[];
  failed: Array<{ sessionId: string; error: string }>;
  skipped: Array<{ sessionId: string; reason: string }>;
  preflight: MovePreflight;
  cleanup?: CleanupTransformSummary;
  error?: string;
};

async function sessionIsActive(sourceStore: SessionStore, session: Session): Promise<boolean> {
  const status = String(session.status ?? "").toLowerCase();
  if (["active", "running", "in_progress", "in-progress", "pending", "working"].includes(status)) {
    return true;
  }
  const meta = session.vendorMeta ?? {};
  for (const key of ["active", "inProgress", "in_progress", "running", "pending"]) {
    if (meta[key] === true || String(meta[key]).toLowerCase() === "true") return true;
  }
  if (typeof meta.status === "string") {
    const metaStatus = meta.status.toLowerCase();
    if (["active", "running", "in_progress", "pending"].includes(metaStatus)) return true;
  }
  try {
    const messages = await sourceStore.getTranscript(session.id);
    const last = messages[messages.length - 1];
    if (!last) return false;
    const lastStatus = String((last.vendorMeta as JsonObject | undefined)?.status ?? "").toLowerCase();
    if (["active", "running", "in_progress", "pending"].includes(lastStatus)) return true;
    for (const part of last.parts ?? []) {
      const rec = part as JsonObject;
      if (rec.type !== "tool") continue;
      const toolStatus = String(rec.status ?? rec.state ?? "").toLowerCase();
      if (["running", "pending", "in_progress", "in-progress", "active"].includes(toolStatus)) {
        return true;
      }
    }
  } catch {
    /* transcript unavailable: treat as not active */
  }
  return false;
}

async function collectTree(
  sourceStore: SessionStore,
  root: Session,
): Promise<{ treeIds: string[]; sessions: Session[] }> {
  const seen = new Set<string>();
  const treeIds: string[] = [];
  const sessions: Session[] = [];
  const queue: Session[] = [root];
  while (queue.length) {
    const current = queue.shift() as Session;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    treeIds.push(current.id);
    sessions.push(current);
    const children = sourceStore.listSubagents ? await sourceStore.listSubagents(current.id) : [];
    for (const child of children) {
      if (!seen.has(child.id)) queue.push(child);
    }
  }
  return { treeIds, sessions };
}

function parseUpdatedAt(session: Session): number | null {
  if (typeof session.updatedAt === "number" && Number.isFinite(session.updatedAt)) {
    return session.updatedAt;
  }
  return null;
}

export class CopyCollectionService {
  readonly library: LibraryStore;
  readonly archive: ArchiveManager;

  constructor(options: { library: LibraryStore; archive?: ArchiveManager }) {
    this.library = options.library;
    this.archive = options.archive ?? new ArchiveManager({ store: options.library });
  }

  private async collectTagMap(): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!this.library.listSessionMetadata) return map;
    for (const meta of await this.library.listSessionMetadata()) {
      if (meta.tags.length) map.set(meta.logicalSessionId, meta.tags);
    }
    return map;
  }

  private matchesScope(
    root: Session,
    treeIds: string[],
    sessions: Session[],
    scope: NonNullable<CleanupRules["scope"]>,
    tagMap: Map<string, string[]>,
  ): boolean {
    if (scope.projectIds?.length && (!root.projectId || !scope.projectIds.includes(root.projectId))) {
      return false;
    }
    if (scope.vendors?.length && !scope.vendors.includes(root.vendor ?? "")) return false;
    if (scope.sessionIds?.length) {
      const candidates = new Set<string>(treeIds);
      for (const s of sessions) {
        if (s.logicalId) candidates.add(s.logicalId);
        const marker = s.id.indexOf(":ses:");
        if (marker >= 0) candidates.add(s.id.slice(marker + 5));
      }
      if (!scope.sessionIds.some((id) => candidates.has(id))) return false;
    }
    if (scope.tags?.length) {
      const tags = new Set<string>();
      for (const s of sessions) {
        for (const tag of tagMap.get(`${s.vendor}:${s.id}`) ?? []) tags.add(tag);
        for (const tag of tagMap.get(s.id) ?? []) tags.add(tag);
        if (s.logicalId) {
          for (const tag of tagMap.get(s.logicalId) ?? []) tags.add(tag);
        }
        const marker = s.id.indexOf(":ses:");
        if (marker >= 0) {
          for (const tag of tagMap.get(s.id.slice(marker + 5)) ?? []) tags.add(tag);
        }
      }
      if (!scope.tags.some((tag) => tags.has(tag))) return false;
    }
    return true;
  }

  async preflight(input: CopyCollectionInput): Promise<MovePreflight> {
    const source = input.sourceStore;
    const supported = source.capabilities.read !== false;
    const vendor = source.id;
    const sourceId = input.sourceId ?? source.id;
    let allSessions: Session[] = source.listSessions ? await source.listSessions() : [];
    if (!allSessions.length && source.listProjects && source.listProjectSessions) {
      for (const project of await source.listProjects()) {
        const page = await source.listProjectSessions(project.id, {
          page: 1,
          limit: 100000,
          offset: 0,
        });
        allSessions = allSessions.concat(page.sessions);
      }
    }
    const allRoots = allSessions.filter((s) => !s.parentId);
    const requestedRoots = input.sessionIds?.length
      ? Array.from(new Set(input.sessionIds))
      : allRoots.map((s) => s.id);
    const tagMap = await this.collectTagMap();
    const now = input.now ?? Date.now();
    const scope = input.rules?.scope;
    const entries: MovePreflightEntry[] = [];
    const skipped: Array<{ sessionId: string; reason: string }> = [];
    let totalMessages = 0;
    let totalEvents = 0;
    let oldest: number | null = null;
    let newest: number | null = null;

    for (const rootId of requestedRoots) {
      const root = await source.getSession(rootId);
      if (!root) {
        skipped.push({ sessionId: rootId, reason: "not_found" });
        continue;
      }
      const tree = await collectTree(source, root);
      const treeIds = tree.treeIds;
      const sessions = tree.sessions;
      const active = (await Promise.all(sessions.map((s) => sessionIsActive(source, s)))).some(Boolean);
      let maxUpdated: number | null = null;
      for (const s of sessions) {
        const updated = parseUpdatedAt(s);
        if (updated !== null && (maxUpdated === null || updated > maxUpdated)) maxUpdated = updated;
      }
      let reason: string | undefined;
      if (!supported) reason = "not_supported";
      else if (active) reason = "active";
      else if (scope && !this.matchesScope(root, treeIds, sessions, scope, tagMap)) {
        reason = "scope";
      } else if (scope?.olderThanDays !== undefined) {
        const cutoff = now - scope.olderThanDays * 86400000;
        if (maxUpdated === null || maxUpdated > cutoff) reason = "too_recent";
      }
      const eligible = reason === undefined;
      entries.push({
        rootId,
        treeIds,
        updatedAt: maxUpdated,
        title: root.title,
        active,
        eligible,
        ...(reason ? { reason } : {}),
      });
      if (!eligible) {
        skipped.push({ sessionId: rootId, reason: reason ?? "ineligible" });
        continue;
      }
      for (const s of sessions) {
        totalMessages += (await source.getTranscript(s.id)).length;
        if (source.listEvents) totalEvents += (await source.listEvents(s.id)).length;
      }
      if (maxUpdated !== null) {
        if (oldest === null || maxUpdated < oldest) oldest = maxUpdated;
        if (newest === null || maxUpdated > newest) newest = maxUpdated;
      }
    }
    return {
      supported,
      sourceId,
      adapter: source.id,
      vendor,
      requestedCount: requestedRoots.length,
      eligibleRoots: entries.filter((e) => e.eligible).map((e) => e.rootId),
      entries,
      skipped,
      counts: {
        sessions: entries.filter((e) => e.eligible).reduce((sum, e) => sum + e.treeIds.length, 0),
        messages: totalMessages,
        events: totalEvents,
      },
      updatedAtRange: { oldest, newest },
    };
  }

  async execute(input: CopyCollectionInput): Promise<CopyCollectionResult> {
    const preflight = await this.preflight(input);
    const base = {
      mode: "copy" as const,
      sourceId: preflight.sourceId,
      adapter: preflight.adapter,
      vendor: preflight.vendor,
      packId: null,
      manifestHash: null,
      imported: null,
      copied: [] as string[],
      failed: [] as Array<{ sessionId: string; error: string }>,
      skipped: preflight.skipped,
      preflight,
    };
    if (input.dryRun) {
      return { ...base, status: "dry_run", ok: true };
    }
    if (preflight.eligibleRoots.length === 0) {
      return { ...base, status: "skipped", ok: true };
    }
    const update = input.job?.update ?? (async () => {});
    try {
      await update({ progress: 1, total: 8, message: "Exporting selected sessions" });
      const rawExport = await this.archive.exporter.exportLibrary([input.sourceStore], {
        profile: input.profile ?? "readable",
        includeSubagents: true,
        sessionIds: preflight.eligibleRoots,
      });
      const rawDecoded = await this.archive.importer.decodeBytes(rawExport.bytes, undefined, {
        validationMode: input.validationMode ?? "tolerant",
      });
      input.job?.throwIfCanceled();

      await update({ progress: 2, total: 8, message: "Applying cleanup to copy" });
      const rules: CleanupRules = input.rules ?? {
        toolCalls: "keep_full",
        reasoning: "keep",
        assets: { gcUnreferenced: false },
      };
      const rulesForPack: CleanupRules = { ...rules, scope: undefined };
      const cleaned = applyCleanupToPack(rawDecoded, rulesForPack, {
        presetId: input.presetId,
        presetName: input.presetName,
        presetVersion: input.presetVersion,
      });

      await update({ progress: 3, total: 8, message: "Packaging library copy" });
      const repacked = await repackDecodedPack(cleaned.pack, {
        profile: input.profile ?? rawExport.manifest.profile,
        filename: this.archive.newExportFilename("collect"),
      });
      const targetDecoded: DecodedPack = {
        ...cleaned.pack,
        rawHash: sha256Hex(repacked.bytes),
        byteSize: repacked.bytes.byteLength,
        manifest: repacked.manifest,
      };
      input.job?.throwIfCanceled();

      await update({ progress: 4, total: 8, message: "Importing copy into library" });
      const importResult = await this.library.importDecodedPack(
        targetDecoded,
        repacked.filename,
        {
          origin: "collection-policy",
          sourceId: preflight.sourceId,
          adapter: preflight.adapter,
          vendor: preflight.vendor,
          mode: "copy",
          sessions: preflight.eligibleRoots,
          ...(input.policyId ? { policyId: input.policyId } : {}),
          ...(input.policyName ? { policyName: input.policyName } : {}),
          ...(input.presetId ? { presetId: input.presetId } : {}),
        },
      );
      const packId = importResult.pack.id;

      await update({ progress: 5, total: 8, message: "Verifying imported copy" });
      const record = await this.library.getPack(packId);
      const verifyErrors: string[] = [];
      if (!record) verifyErrors.push("Imported pack not found");
      else if (record.sessionCount !== targetDecoded.sessions.size) {
        verifyErrors.push(
          `Session count mismatch: imported=${record.sessionCount}, expected=${targetDecoded.sessions.size}`,
        );
      }
      if (record) {
        for (const sessionId of targetDecoded.sessions.keys()) {
          const detail = await this.library.getSession(`${packId}:ses:${sessionId}`);
          if (!detail) {
            verifyErrors.push(`Session missing after import: ${sessionId}`);
            break;
          }
        }
      }
      if (verifyErrors.length) {
        return {
          ...base,
          status: "failed",
          ok: false,
          packId,
          manifestHash: targetDecoded.rawHash,
          cleanup: cleaned.summary,
          error: verifyErrors.join("; "),
          failed: preflight.eligibleRoots.map((sessionId) => ({
            sessionId,
            error: verifyErrors.join("; "),
          })),
        };
      }

      await update({ progress: 6, total: 8, message: "Committing copy provenance" });
      const importedAt = new Date().toISOString();
      for (const entry of targetDecoded.sessions.values()) {
        const logicalId = entry.session.logicalId ?? `${entry.session.vendor}:${entry.session.id}`;
        if (!this.library.updateSessionFlags) break;
        try {
          await this.library.updateSessionFlags(logicalId, {
            provenance: {
              ...(entry.session.provenance ?? {}),
              origin: "collection-policy",
              mode: "copy",
              sourceId: preflight.sourceId,
              adapter: preflight.adapter,
              vendor: preflight.vendor,
              packId,
              importedAt,
              ...(input.policyId ? { policyId: input.policyId } : {}),
              ...(input.policyName ? { policyName: input.policyName } : {}),
              ...(input.presetId ? { presetId: input.presetId } : {}),
            },
          });
        } catch {
          /* provenance metadata best effort; pack verification already passed */
        }
      }

      await update({ progress: 7, total: 8, message: "Finalizing copy" });
      const imported = {
        packId,
        filename: repacked.filename,
        profile: record!.profile,
        deduplicated: importResult.deduplicated,
        sessionCount: record!.sessionCount,
        messageCount: record!.messageCount,
        eventCount: record!.eventCount,
        assetCount: record!.assetCount,
      };
      return {
        ...base,
        status: "completed",
        ok: true,
        packId,
        manifestHash: targetDecoded.rawHash,
        imported,
        copied: preflight.eligibleRoots,
        cleanup: cleaned.summary,
      };
    } catch (error) {
      if (error instanceof Error && error.name === "JobCanceledError") throw error;
      const message = error instanceof Error ? error.message : String(error);
      return {
        ...base,
        status: "failed",
        ok: false,
        error: message,
        failed: preflight.eligibleRoots.map((sessionId) => ({ sessionId, error: message })),
      };
    }
  }
}

export function assertCopySourceReadable(source: SessionStore): void {
  if (source.capabilities.read === false) {
    throw new StoreError(`Adapter "${source.id}" does not support reading for copy`, 403);
  }
}
