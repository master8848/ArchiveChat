import type { LibraryStore } from "../core/ports";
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
import type { JobContext } from "../jobs/service";
import { ArchiveManager } from "./archive-service";
import { StreamImportService } from "./stream-import";

export type MovePreflightEntry = {
  rootId: string;
  treeIds: string[];
  updatedAt: number | null;
  createdAt?: number | null;
  title: string | null;
  sourcePath?: string | null;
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
    preflight: MovePreflight,
  ): Promise<{ ok: boolean; errors: string[] }> {
    const errors: string[] = [];
    const record = await this.library.getPack(packId);
    if (!record) return { ok: false, errors: ["Committed target pack not found"] };
    if (!record.hash) errors.push("Committed target pack is missing a manifest hash");
    if (record.sessionCount !== preflight.counts.sessions) {
      errors.push(
        `Session count mismatch: target=${record.sessionCount}, expected=${preflight.counts.sessions}`,
      );
    }
    const packSessions = this.library.listPackSessions
      ? await this.library.listPackSessions(packId)
      : [];
    const bySessionId = new Map(packSessions.map((session) => [session.id, session]));
    const eligibleIds = new Set(
      preflight.entries.filter((e) => e.eligible).flatMap((e) => e.treeIds),
    );
    for (const id of eligibleIds) {
      const directId = `${packId}:ses:${id}`;
      const found =
        bySessionId.get(directId) ??
        packSessions.find((session) => session.id === directId || session.id.endsWith(`:${id}`));
      if (!found) {
        errors.push(`Session missing from cleaned pack: ${id}`);
        continue;
      }
      const detail = await this.library.getSession(found.id);
      if (!detail) {
        errors.push(`Session unreadable after commit: ${id}`);
        continue;
      }
      try {
        await this.library.getTranscript(found.id);
      } catch {
        errors.push(`Transcript unreadable after commit: ${id}`);
      }
    }
    for (const rootId of preflight.eligibleRoots) {
      if (!eligibleIds.has(rootId)) {
        errors.push(`Root missing from cleaned pack: ${rootId}`);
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
    const streamer = new StreamImportService({ library: this.library });
    const includeSubagents = input.includeSubagents !== false;
    const profile = input.profile ?? "readable";
    const rules: CleanupRules = input.rules ?? {
      toolCalls: "keep_full",
      reasoning: "keep",
      assets: { gcUnreferenced: false },
    };
    const rulesForCleanup: CleanupRules = { ...rules, scope: undefined };
    let backupPackId: string | null = null;
    let targetPackId: string | null = null;
    let manifestHash: string | null = null;
    let cleanupSummary: CleanupTransformSummary | undefined;

    const failMove = async (
      error: string,
      extra: Partial<MoveEvictResult> = {},
    ): Promise<MoveEvictResult> => {
      audit = await this.updateAudit(audit, {
        status: "failed",
        error,
        backupPackId,
        targetPackId,
        manifestHash,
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
        failed: preflight.eligibleRoots.map((sessionId) => ({ sessionId, error })),
        ...(cleanupSummary ? { cleanup: cleanupSummary } : {}),
        retentionUntil: backupPackId ? retentionUntil : null,
        error,
        ...extra,
      };
    };

    try {
      if (!input.skipBackup) {
        await update({ progress: 2, total: 8, message: "Streaming raw backup pack" });
        const backup = await streamer.execute({
          sourceStore: source,
          sourceId: preflight.sourceId,
          library: this.library,
          mode: "copy",
          origin: "backup",
          profile,
          sessionIds: preflight.eligibleRoots,
          includeSubagents: true,
          filename: `${this.archive.newExportFilename("backup")}`,
          now: input.now,
          job: input.job,
        });
        if (!backup.ok || backup.status !== "completed" || !backup.packId) {
          return await failMove(backup.error ?? "Backup streaming import failed");
        }
        backupPackId = backup.packId;
        if (this.library.setPackRetention) {
          await this.library.setPackRetention(backupPackId, {
            kind: "backup",
            retainUntil: retentionUntil,
          });
        }
      }
      input.job?.throwIfCanceled();

      await update({ progress: 4, total: 8, message: "Streaming cleaned target pack" });
      const target = await streamer.execute({
        sourceStore: source,
        sourceId: preflight.sourceId,
        library: this.library,
        mode: "copy",
        origin: "move-evict",
        profile,
        sessionIds: preflight.eligibleRoots,
        includeSubagents: true,
        rules: rulesForCleanup,
        ...(input.presetId ? { presetId: input.presetId } : {}),
        ...(input.presetName ? { presetName: input.presetName } : {}),
        ...(input.presetVersion !== undefined ? { presetVersion: input.presetVersion } : {}),
        filename: `${this.archive.newExportFilename("evict")}`,
        now: input.now,
        job: input.job,
      });
      cleanupSummary = target.cleanup;
      if (!target.ok || target.status !== "completed" || !target.packId) {
        return await failMove(target.error ?? "Target streaming import failed");
      }
      targetPackId = target.packId;
      if (cleanupSummary && this.library.setPackCleanup) {
        await this.library.setPackCleanup(targetPackId, cleanupSummary);
      }
      const record = await this.library.getPack(targetPackId);
      if (!record) {
        return await failMove("Committed target pack not found");
      }
      manifestHash = record.hash || null;

      await update({ progress: 5, total: 8, message: "Verifying committed library copy" });
      const verification = await this.verifyTargetPack(targetPackId, preflight);
      if (!verification.ok) {
        const message = verification.errors.join("; ");
        audit = await this.updateAudit(audit, {
          status: "failed",
          error: message,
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
            error: message,
          })),
          ...(cleanupSummary ? { cleanup: cleanupSummary } : {}),
          retentionUntil: backupPackId ? retentionUntil : null,
          error: message,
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
      if (this.library.updateSessionFlags) {
        const packSessions = this.library.listPackSessions
          ? await this.library.listPackSessions(targetPackId)
          : [];
        const logicalIds = new Set<string>();
        for (const session of packSessions) {
          if (session.logicalId) logicalIds.add(session.logicalId);
          else {
            const marker = session.id.indexOf(":ses:");
            const bare = marker >= 0 ? session.id.slice(marker + 5) : session.id;
            logicalIds.add(`${preflight.vendor}:${bare}`);
          }
        }
        for (const entry of preflight.entries) {
          if (!entry.eligible) continue;
          for (const id of entry.treeIds) logicalIds.add(`${preflight.vendor}:${id}`);
        }
        for (const logicalId of logicalIds) {
          try {
            await this.library.updateSessionFlags(logicalId, {
              provenance: { ...provenanceBase },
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
          includeSubagents,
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
        ...(cleanupSummary ? { cleanup: cleanupSummary } : {}),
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
        backupPackId,
        targetPackId,
        manifestHash,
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
