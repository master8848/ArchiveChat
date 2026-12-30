import type { LibraryStore } from "../core/ports";
import type { JobRecord, JobStatus, JsonObject } from "../core/types";
import { newId } from "../core/util";

export type JobEvent = {
  type: "job";
  job: JobRecord;
};

export type JobListener = (event: JobEvent) => void;

export type JobProgressUpdate = Partial<{
  progress: number;
  total: number;
  message: string;
}>;

export type JobContext = {
  jobId: string;
  update: (patch: JobProgressUpdate) => Promise<void>;
  isCanceled: () => boolean;
  throwIfCanceled: () => void;
};

export type JobRunner = (context: JobContext) => Promise<JsonObject | null | undefined>;

function nowIso(): string {
  return new Date().toISOString();
}

export class JobManager {
  private readonly store?: LibraryStore;
  private readonly memory = new Map<string, JobRecord>();
  private readonly listeners = new Set<JobListener>();
  private readonly cancelRequests = new Set<string>();
  private readonly active = new Map<string, Promise<JobRecord | null>>();
  private readonly owned = new Set<string>();
  private readonly bootedAt = nowIso();
  private reconcilePromise: Promise<void> | null = null;

  constructor(store?: LibraryStore) {
    this.store = store;
  }

  subscribe(listener: JobListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(job: JobRecord): void {
    for (const listener of this.listeners) {
      try {
        listener({ type: "job", job });
      } catch {
        /* listener failure must not break jobs */
      }
    }
  }

  private async persistCreate(
    type: string,
    payload: JsonObject,
    options?: { id?: string; total?: number; message?: string },
  ): Promise<JobRecord> {
    if (this.store?.createJob) {
      const created = await this.store.createJob(type, payload, options);
      this.memory.set(created.id, created);
      this.owned.add(created.id);
      return created;
    }
    const now = nowIso();
    const job: JobRecord = {
      id: options?.id ?? newId("job"),
      type,
      status: "queued",
      progress: 0,
      total: options?.total ?? 0,
      message: options?.message ?? "",
      error: null,
      payload,
      result: null,
      createdAt: now,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
      canceledAt: null,
    };
    this.memory.set(job.id, job);
    this.owned.add(job.id);
    return job;
  }

  reconcileStalled(): Promise<void> {
    if (!this.reconcilePromise) {
      this.reconcilePromise = this.doReconcileStalled().catch((error) => {
        this.reconcilePromise = null;
        console.error("Failed to reconcile stalled jobs:", error);
      });
    }
    return this.reconcilePromise;
  }

  private async doReconcileStalled(): Promise<void> {
    const jobs = this.store?.listJobs
      ? await this.store.listJobs()
      : Array.from(this.memory.values());
    for (const job of jobs) {
      if (job.status !== "queued" && job.status !== "running") continue;
      if (this.active.has(job.id) || this.owned.has(job.id)) continue;
      const updated = await this.persistUpdate(job.id, {
        status: "stalled",
        message: "Stalled",
        error: job.error ?? "Process stopped before the job finished",
        completedAt: nowIso(),
      });
      if (updated) this.emit(updated);
    }
    await this.reconcileStalledImports();
  }

  private async reconcileStalledImports(): Promise<void> {
    if (!this.store?.listImports || !this.store?.updateImport) return;
    const imports = await this.store.listImports();
    for (const record of imports) {
      if (record.status !== "running") continue;
      if (record.jobId && (this.active.has(record.jobId) || this.owned.has(record.jobId))) {
        continue;
      }
      if ((record.updatedAt ?? record.createdAt) >= this.bootedAt) continue;
      await this.store.updateImport(record.id, {
        status: "stalled",
        completedAt: nowIso(),
        errorJson: { message: "Process stopped before the import finished" },
      });
    }
  }

  private async settleImportsForJob(
    jobId: string,
    status: "failed" | "canceled",
    error?: string,
  ): Promise<void> {
    if (!this.store?.listImports || !this.store?.updateImport) return;
    try {
      const imports = await this.store.listImports();
      for (const record of imports) {
        if (record.status !== "running" || record.jobId !== jobId) continue;
        await this.store.updateImport(record.id, {
          status,
          completedAt: nowIso(),
          ...(status === "failed" && error ? { errorJson: { message: error } } : {}),
        });
      }
    } catch {
      /* import reconciliation is best-effort */
    }
  }

  private async persistUpdate(
    id: string,
    patch: Partial<{
      status: JobStatus;
      progress: number;
      total: number;
      message: string;
      error: string | null;
      result: JsonObject | null;
      startedAt: string | null;
      completedAt: string | null;
      canceledAt: string | null;
    }>,
  ): Promise<JobRecord | null> {
    if (this.store?.updateJob) {
      const updated = await this.store.updateJob(id, patch);
      if (updated) this.memory.set(id, updated);
      return updated;
    }
    const existing = this.memory.get(id);
    if (!existing) return null;
    const updated: JobRecord = {
      ...existing,
      status: patch.status ?? existing.status,
      progress: patch.progress ?? existing.progress,
      total: patch.total ?? existing.total,
      message: patch.message ?? existing.message,
      error: patch.error === undefined ? existing.error : patch.error,
      result: patch.result === undefined ? existing.result : patch.result,
      startedAt: patch.startedAt === undefined ? existing.startedAt : patch.startedAt,
      completedAt: patch.completedAt === undefined ? existing.completedAt : patch.completedAt,
      canceledAt: patch.canceledAt === undefined ? existing.canceledAt : patch.canceledAt,
      updatedAt: nowIso(),
    };
    this.memory.set(id, updated);
    return updated;
  }

  async get(id: string): Promise<JobRecord | null> {
    await this.reconcileStalled();
    if (this.store?.getJob) {
      const job = await this.store.getJob(id);
      if (job) this.memory.set(id, job);
      return job;
    }
    return this.memory.get(id) ?? null;
  }

  async list(): Promise<JobRecord[]> {
    await this.reconcileStalled();
    if (this.store?.listJobs) {
      const jobs = await this.store.listJobs();
      for (const job of jobs) this.memory.set(job.id, job);
      return jobs;
    }
    return Array.from(this.memory.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  create(type: string, payload: JsonObject, options?: { id?: string; total?: number; message?: string }): Promise<JobRecord> {
    return this.persistCreate(type, payload, options).then((job) => {
      this.emit(job);
      return job;
    });
  }

  start(id: string, runner: JobRunner): Promise<JobRecord | null> {
    const existing = this.active.get(id);
    if (existing) return existing;
    const promise = this.execute(id, runner).finally(() => {
      this.active.delete(id);
      this.cancelRequests.delete(id);
    });
    this.active.set(id, promise);
    return promise;
  }

  private async execute(id: string, runner: JobRunner): Promise<JobRecord | null> {
    let job = await this.persistUpdate(id, {
      status: "running",
      startedAt: nowIso(),
      message: "Running",
    });
    if (job) this.emit(job);
    const context: JobContext = {
      jobId: id,
      update: async (patch) => {
        const updated = await this.persistUpdate(id, patch);
        if (updated) this.emit(updated);
      },
      isCanceled: () => this.cancelRequests.has(id),
      throwIfCanceled: () => {
        if (this.cancelRequests.has(id)) {
          const error = new Error("Job canceled");
          error.name = "JobCanceledError";
          throw error;
        }
      },
    };
    try {
      const result = await runner(context);
      context.throwIfCanceled();
      job = await this.persistUpdate(id, {
        status: "completed",
        progress: job?.total ?? 0,
        message: "Completed",
        result: result ?? null,
        completedAt: nowIso(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof Error && error.name === "JobCanceledError") {
        job = await this.persistUpdate(id, {
          status: "canceled",
          message: "Canceled",
          canceledAt: nowIso(),
          completedAt: nowIso(),
        });
        await this.settleImportsForJob(id, "canceled");
      } else {
        job = await this.persistUpdate(id, {
          status: "failed",
          message: "Failed",
          error: message,
          completedAt: nowIso(),
        });
        await this.settleImportsForJob(id, "failed", message);
      }
    }
    if (job) this.emit(job);
    return job;
  }

  async cancel(id: string): Promise<JobRecord | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    if (
      existing.status === "completed" ||
      existing.status === "failed" ||
      existing.status === "canceled" ||
      existing.status === "stalled"
    ) {
      return existing;
    }
    this.cancelRequests.add(id);
    if (existing.status === "queued") {
      const updated = await this.persistUpdate(id, {
        status: "canceled",
        message: "Canceled",
        canceledAt: nowIso(),
        completedAt: nowIso(),
      });
      if (updated) this.emit(updated);
      return updated;
    }
    const running = await this.get(id);
    if (running) this.emit(running);
    return running;
  }

  async wait(id: string): Promise<JobRecord | null> {
    const active = this.active.get(id);
    if (active) return active;
    return this.get(id);
  }

  sseStream(id?: string): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          } catch {
            closed = true;
          }
        };
        const sendJob = (job: JobRecord) => {
          if (id && job.id !== id) return;
          send("job", { job });
        };
        send("hello", { ok: true, jobId: id ?? null });
        if (id) {
          const current = await this.get(id);
          if (current) sendJob(current);
        } else {
          for (const job of await this.list()) sendJob(job);
        }
        unsubscribe = this.subscribe((event) => sendJob(event.job));
        heartbeat = setInterval(() => send("ping", { t: Date.now() }), 15000);
        const cleanup = () => {
          closed = true;
          if (unsubscribe) unsubscribe();
          if (heartbeat) clearInterval(heartbeat);
        };
        void cleanup;
      },
      cancel: () => {
        if (unsubscribe) unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
      },
    });
  }
}
