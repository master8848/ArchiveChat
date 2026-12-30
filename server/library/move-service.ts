import { applyCleanupToPack, repackDecodedPack } from "../cleanup";
import type { DecodedPack, LibraryStore } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CleanupRules,
  CleanupTransformSummary,
  EvictionAuditRecord,
  JsonObject,
  MbsksaccProfile,
  Session,
  SessionStore,
} from "../core/types";
import { sha256Hex } from "../core/util";
import type { JobContext } from "../jobs/service";
import { ArchiveManager } from "./archive-service";

export type MovePreflightEntry = {
  rootId: string;
  treeIds: string[];
  updatedAt: number | null;
  createdAt?: number | null;
  title: string | null;
  active: boolean;
  eligible: boolean;
  reason?: string;
};

export type MovePreflight = {
  supported: boolean;
  sourceId: string;
  adapter: string;
  vendor: string;
  requestedCount: number;
  eligibleRoots: string[];
  entries: MovePreflightEntry[];
  skipped: Array<{ sessionId: string; reason: string }>;
  counts: { sessions: number; messages: number; events: number };
  updatedAtRange: { oldest: number | null; newest: number | null };
};

export type MoveEvictInput = {
  sourceStore: SessionStore;
  sourceId?: string;
  sessionIds?: string[];
  rules?: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  profile?: MbsksaccProfile;
  includeSubagents?: boolean;
  retentionDays?: number;
  skipBackup?: boolean;
  confirmIrreversible?: boolean;
  dryRun?: boolean;
  validationMode?: "tolerant" | "strict";
  job?: JobContext;
  now?: number;
};

export type MoveEvictResult = {
  status: "completed" | "partial" | "failed" | "skipped" | "dry_run";
  ok: boolean;
  sourceId: string;
  adapter: string;
  vendor: string;
  auditId: string | null;
  audit: EvictionAuditRecord | null;
  backupPackId: string | null;
  targetPackId: string | null;
  manifestHash: string | null;
  evicted: string[];
  failed: Array<{ sessionId: string; error: string }>;
  skipped: Array<{ sessionId: string; reason: string }>;
  preflight?: MovePreflight;
  cleanup?: CleanupTransformSummary;
  retentionUntil?: string | null;
  irreversible: boolean;
  warning?: string;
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

export class MoveEvictService {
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

  async preflight(input: MoveEvictInput): Promise<MovePreflight> {
    const source = input.sourceStore;
    const supported =
      source.capabilities.evict === true && typeof source.evictSessions === "function";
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
      counts: { sessions: entries.filter((e) => e.eligible).reduce((sum, e) => sum + e.treeIds.length, 0), messages: totalMessages, events: totalEvents },
      updatedAtRange: { oldest, newest },
    };
  }

  private matchesScope(
    root: Session,
    treeIds: string[],
    sessions: Session[],
    scope: NonNullable<CleanupRules["scope"]>,
    tagMap: Map<string, string[]>,
  ): boolean {
    if (scope.projectIds?.length && (!root.projectId || !scope.projectIds.includes(root.projectId))) return false;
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

  private async verifyTargetPack(
    packId: string,
    targetPack: DecodedPack,
    treeRoots: string[],
    preflight: MovePreflight,
  ): Promise<{ ok: boolean; errors: string[] }> {
    const errors: string[] = [];
    const record = await this.library.getPack(packId);
    if (!record) return { ok: false, errors: ["Committed target pack not found"] };
    if (record.hash !== targetPack.rawHash) {
      errors.push(`Manifest hash mismatch: record=${record.hash}, expected=${targetPack.rawHash}`);
    }
    let expectedMessages = 0;
    let expectedEvents = 0;
    for (const entry of targetPack.sessions.values()) {
      expectedMessages += entry.messages.length;
      expectedEvents += entry.events.length;
    }
    if (record.sessionCount !== targetPack.sessions.size) {
      errors.push(`Session count mismatch: target=${record.sessionCount}, expected=${targetPack.sessions.size}`);
    }
    if (record.messageCount !== expectedMessages) {
      errors.push(`Message count mismatch: target=${record.messageCount}, expected=${expectedMessages}`);
    }
    if (record.eventCount !== expectedEvents) {
      errors.push(`Event count mismatch: target=${record.eventCount}, expected=${expectedEvents}`);
    }
    if (record.assetCount !== targetPack.assets.size) {
      errors.push(`Asset count mismatch: target=${record.assetCount}, expected=${targetPack.assets.size}`);
    }
    const eligibleSet = new Set(
      preflight.entries.filter((e) => e.eligible).flatMap((e) => e.treeIds),
    );
    for (const id of eligibleSet) {
      if (!targetPack.sessions.has(id)) {
        errors.push(`Session missing from cleaned pack: ${id}`);
        continue;
      }
      const detail = await this.library.getSession(`${packId}:ses:${id}`);
      if (!detail) {
        errors.push(`Session unreadable after commit: ${id}`);
        continue;
      }
      try {
        const transcript = await this.library.getTranscript(`${packId}:ses:${id}`);
        const expected = targetPack.sessions.get(id)?.messages.length ?? 0;
        if (transcript.length !== expected) {
          errors.push(`Transcript count mismatch for ${id}: ${transcript.length} vs ${expected}`);
        }
      } catch {
        errors.push(`Transcript unreadable after commit: ${id}`);
      }
    }
    for (const rootId of treeRoots) {
      if (!eligibleSet.has(rootId) && !targetPack.sessions.has(rootId)) {
        errors.push(`Root missing from cleaned pack: ${rootId}`);
      }
    }
    const getAsset = (this.library as unknown as { getAsset?: (sha: string) => Promise<{ data?: Uint8Array } | null> }).getAsset;
    if (typeof getAsset === "function") {
      for (const [sha, asset] of targetPack.assets.entries()) {
        const stored = await getAsset.call(this.library, sha);
        if (!stored || !stored.data || stored.data.byteLength !== asset.data.byteLength) {
          errors.push(`Asset not verifiable after commit: ${sha}`);
          break;
        }
        if (sha256Hex(stored.data) !== sha.toLowerCase()) {
          errors.push(`Asset hash mismatch after commit: ${sha}`);
          break;
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }

  private async updateAudit(
    audit: EvictionAuditRecord | null,
    patch: Partial<EvictionAuditRecord>,
  ): Promise<EvictionAuditRecord | null> {
    if (audit && this.library.updateEvictionAudit) {
      return this.library.updateEvictionAudit(audit.id, patch);
    }
    if (!audit) return null;
    return { ...audit, ...patch };
  }

  async execute(input: MoveEvictInput): Promise<MoveEvictResult> {
    const source = input.sourceStore;
    if (source.capabilities.evict !== true || typeof source.evictSessions !== "function") {
      throw new StoreError(
        `Adapter "${source.id}" does not support safe eviction; use Import/Copy instead.`,
        403,
      );
    }
    if (input.skipBackup && !input.confirmIrreversible && !input.dryRun) {
      throw new StoreError(
        "Skipping the raw backup requires explicit confirmIrreversible confirmation.",
        400,
      );
    }
    const preflight = await this.preflight(input);
    const base: Omit<MoveEvictResult, "status" | "ok" | "auditId" | "audit"> = {
      sourceId: preflight.sourceId,
      adapter: preflight.adapter,
      vendor: preflight.vendor,
      backupPackId: null,
      targetPackId: null,
      manifestHash: null,
      evicted: [],
      failed: [],
      skipped: preflight.skipped,
      preflight,
      irreversible: Boolean(input.skipBackup),
      ...(input.skipBackup
        ? { warning: "Irreversible mode: no raw backup pack will be retained." }
        : {}),
    };
    if (input.dryRun) {
      return { ...base, status: "dry_run", ok: true, auditId: null, audit: null };
    }
    if (preflight.eligibleRoots.length === 0) {
      const audit = await this.createAudit(preflight, "skipped", []);
      return { ...base, status: "skipped", ok: true, auditId: audit?.id ?? null, audit };
    }
    const startedAt = new Date().toISOString();
    let audit = await this.createAudit(preflight, "running", [], startedAt);
    if (!audit) audit = null;
    const auditId = audit?.id ?? null;
    const nowMs = input.now ?? Date.now();
    const retentionDays = input.retentionDays ?? 7;
    const retentionUntil = new Date(nowMs + retentionDays * 86400000).toISOString();
    const update = input.job?.update ?? (async () => {});

    try {
      await update({ progress: 1, total: 8, message: "Exporting canonical raw backup" });
      const rawExport = await this.archive.exporter.exportLibrary([source], {
        profile: input.profile ?? "readable",
        includeSubagents: true,
        sessionIds: preflight.eligibleRoots,
      });
      const rawDecoded = await this.archive.importer.decodeBytes(
        rawExport.bytes,
        undefined,
        { validationMode: input.validationMode ?? "tolerant" },
      );
      input.job?.throwIfCanceled();

      let backupPackId: string | null = null;
      if (!input.skipBackup) {
        await update({ progress: 2, total: 8, message: "Staging raw backup pack" });
        const backupImport = await this.library.importDecodedPack(
          rawDecoded,
          `${this.archive.newExportFilename("backup")}`,
          {
            origin: "backup",
            sourceId: preflight.sourceId,
            adapter: preflight.adapter,
            vendor: preflight.vendor,
            sessions: preflight.eligibleRoots,
          },
        );
        backupPackId = backupImport.pack.id;
        if (this.library.setPackRetention) {
          await this.library.setPackRetention(backupPackId, { kind: "backup", retainUntil: retentionUntil });
        }
      }

      await update({ progress: 3, total: 8, message: "Applying cleanup to staged copy" });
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
      if (cleaned.pack.sessions.size !== rawDecoded.sessions.size && !rules.scope) {
        // scope was stripped for move; all tree sessions must be present
      }
      const repacked = await repackDecodedPack(cleaned.pack, {
        profile: input.profile ?? rawExport.manifest.profile,
        filename: this.archive.newExportFilename("evict"),
      });
      const targetPackBytes = repacked.bytes;
      const targetDecoded: DecodedPack = {
        ...cleaned.pack,
        rawHash: sha256Hex(targetPackBytes),
        byteSize: targetPackBytes.byteLength,
        manifest: repacked.manifest,
      };

      await update({ progress: 4, total: 8, message: "Importing target pack into library" });
      const targetImport = await this.library.importDecodedPack(
        targetDecoded,
        repacked.filename,
        {
          origin: "move-evict",
          sourceId: preflight.sourceId,
          adapter: preflight.adapter,
          vendor: preflight.vendor,
          sessions: preflight.eligibleRoots,
          backupPackId,
        },
      );
      const targetPackId = targetImport.pack.id;
      const targetPack = targetImport.pack;
      const manifestHash = targetDecoded.rawHash;

      await update({ progress: 5, total: 8, message: "Verifying committed library copy" });
      const verification = await this.verifyTargetPack(
        targetPackId,
        targetDecoded,
        preflight.eligibleRoots,
        preflight,
      );
      if (!verification.ok) {
        audit = await this.updateAudit(audit, {
          status: "failed",
          error: verification.errors.join("; "),
          backupPackId,
          targetPackId,
          manifestHash,
          results: { verificationErrors: verification.errors },
          completedAt: new Date().toISOString(),
        });
        return {
          ...base,
          status: "failed",
          ok: false,
          auditId,
          audit,
          backupPackId,
          targetPackId,
          manifestHash,
          failed: preflight.eligibleRoots.map((sessionId) => ({
            sessionId,
            error: verification.errors.join("; "),
          })),
          cleanup: cleaned.summary,
          retentionUntil: backupPackId ? retentionUntil : null,
          error: verification.errors.join("; "),
        };
      }

      await update({ progress: 6, total: 8, message: "Committing provenance" });
      const provenanceBase: JsonObject = {
        origin: input.skipBackup ? "move-evict-irreversible" : "move-evict",
        sourceId: preflight.sourceId,
        adapter: preflight.adapter,
        vendor: preflight.vendor,
        ...(backupPackId ? { backupPackId } : {}),
        targetPackId,
        ...(auditId ? { evictionAuditId: auditId } : {}),
        importedAt: new Date().toISOString(),
        irreversible: Boolean(input.skipBackup),
      };
      for (const entry of targetDecoded.sessions.values()) {
        const logicalId =
          entry.session.logicalId ?? `${entry.session.vendor}:${entry.session.id}`;
        if (this.library.updateSessionFlags) {
          try {
            await this.library.updateSessionFlags(logicalId, {
              provenance: { ...(entry.session.provenance ?? {}), ...provenanceBase },
            });
          } catch {
            /* provenance metadata best effort; verification already done */
          }
        }
      }

      await update({ progress: 7, total: 8, message: "Evicting verified sessions from vendor source" });
      let evicted: string[] = [];
      let failed: Array<{ sessionId: string; error: string }> = [];
      try {
        const result = await source.evictSessions!(preflight.eligibleRoots, {
          includeSubagents: input.includeSubagents !== false,
        });
        evicted = result.evicted;
        failed = result.failed;
      } catch (error) {
        failed = preflight.eligibleRoots.map((sessionId) => ({
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        }));
      }
      for (const rootId of [...evicted]) {
        const entry = preflight.entries.find((item) => item.rootId === rootId);
        const idsToCheck = entry?.treeIds ?? [rootId];
        try {
          for (const id of idsToCheck) {
            const remaining = await source.getSession(id);
            if (remaining) {
              evicted = evicted.filter((item) => item !== rootId);
              failed.push({
                sessionId: rootId,
                error: `Session still present after eviction: ${id}`,
              });
              break;
            }
          }
        } catch {
          /* treat lookup error as unverified -> failed */
          evicted = evicted.filter((id) => id !== rootId);
          failed.push({ sessionId: rootId, error: "Unable to verify eviction" });
        }
      }
      const requestedEligible = new Set(preflight.eligibleRoots);
      for (const rootId of requestedEligible) {
        if (!evicted.includes(rootId) && !failed.some((f) => f.sessionId === rootId)) {
          failed.push({ sessionId: rootId, error: "Eviction was not confirmed" });
        }
      }
      const status: MoveEvictResult["status"] =
        evicted.length === preflight.eligibleRoots.length
          ? "completed"
          : evicted.length > 0
            ? "partial"
            : "failed";
      const results: JsonObject = {};
      for (const rootId of preflight.eligibleRoots) {
        results[rootId] = evicted.includes(rootId)
          ? { status: "evicted", completedAt: new Date().toISOString() }
          : {
              status: "failed",
              error: failed.find((f) => f.sessionId === rootId)?.error ?? "Unknown error",
            };
      }
      audit = await this.updateAudit(audit, {
        status,
        error: status === "completed" ? null : failed.map((f) => `${f.sessionId}: ${f.error}`).join("; "),
        backupPackId,
        targetPackId,
        manifestHash,
        results,
        completedAt: new Date().toISOString(),
      });
      if (status === "completed" && backupPackId && this.library.setPackRetention) {
        await this.library.setPackRetention(backupPackId, {
          kind: "backup",
          retainUntil: retentionUntil,
        });
      }
      return {
        ...base,
        status,
        ok: status === "completed",
        auditId,
        audit,
        backupPackId,
        targetPackId,
        manifestHash,
        evicted,
        failed,
        skipped: preflight.skipped,
        cleanup: cleaned.summary,
        retentionUntil: backupPackId ? retentionUntil : null,
        ...(status !== "completed"
          ? { error: failed.map((f) => `${f.sessionId}: ${f.error}`).join("; ") }
          : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      audit = await this.updateAudit(audit, {
        status: "failed",
        error: message,
        completedAt: new Date().toISOString(),
      });
      return {
        ...base,
        status: "failed",
        ok: false,
        auditId,
        audit,
        error: message,
        failed: preflight.eligibleRoots.map((sessionId) => ({ sessionId, error: message })),
      };
    }
  }

  move(input: MoveEvictInput): Promise<MoveEvictResult> {
    return this.execute(input);
  }

  private async createAudit(
    preflight: MovePreflight,
    status: string,
    sessionIds: string[],
    startedAt?: string,
  ): Promise<EvictionAuditRecord | null> {
    if (!this.library.createEvictionAudit) return null;
    try {
      return await this.library.createEvictionAudit({
        sourceId: preflight.sourceId,
        adapter: preflight.adapter,
        vendor: preflight.vendor,
        sessionIds: sessionIds.length
          ? sessionIds
          : preflight.eligibleRoots.length
            ? preflight.eligibleRoots
            : preflight.entries.map((entry) => entry.rootId),
        counts: preflight.counts as unknown as JsonObject,
        manifestHash: null,
        backupPackId: null,
        targetPackId: null,
        status,
        error: null,
        results: {},
        startedAt,
        completedAt: status === "skipped" ? new Date().toISOString() : null,
      });
    } catch {
      return null;
    }
  }
}
