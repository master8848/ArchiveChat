import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";

import { StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  DbInfo,
  EventLogInfo,
  ImagePayload,
  JsonObject,
  Message,
  Part,
  Project,
  PurgeEventsResult,
  Scope,
  Session,
  SessionEvent,
  SessionPage,
  SessionQuery,
  SessionStore,
  SourceDescriptor,
  Transcript,
  VacuumResult,
} from "../core/types";
import {
  allowedPartTypes,
  dataUriToImage,
  extractPartImageDataUri,
  newId,
  parseJSON,
  parseJsonValue,
  sanitizePartData,
  toJsonText,
} from "../core/util";

type ProjectRow = {
  id: string;
  worktree: string | null;
  name: string | null;
  icon_color: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
};

type SessionRow = {
  id: string;
  project_id?: string | null;
  project_name?: string | null;
  project_worktree?: string | null;
  parent_id?: string | null;
  title: string | null;
  summary: string | null;
  directory: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
};

type SessionDetailRow = {
  id: string;
  project_id: string | null;
  parent_id: string | null;
  title: string | null;
  summary: string | null;
  directory: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
};

type MessagePartJoinRow = {
  id: string;
  time_created: number | string | null;
  time_updated: number | string | null;
  message_data: string | null;
  part_id: string | null;
  part_data: string | null;
  part_time: number | string | null;
};

type EventRow = {
  id: string;
  aggregate_id: string;
  seq: number | string | null;
  type: string;
  data: string | null;
  created: number | string | null;
};

type ScopedStatements = {
  list: ReturnType<typeof buildQuery>;
  count: ReturnType<typeof buildQuery>;
};

function buildQuery(db: Database, sql: string) {
  return db.query<Record<string, unknown>, SQLQueryBindings[]>(sql);
}

function rowNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function openV1Database(path: string, _legacyWrite = false): Database {
  if (!existsSync(path)) {
    throw new StoreError(`OpenCode database not found at: ${path}`, 400);
  }
  let db: Database;
  try {
    db = new Database(path, { readonly: true });
  } catch (error) {
    throw new StoreError(`Failed to open OpenCode database: ${String(error)}`, 500);
  }
  try {
    db.exec("PRAGMA busy_timeout = 5000");
  } catch {
    /* best effort */
  }
  return db;
}

export function hasTables(db: Database, names: string[]): boolean {
  const existing = new Set(
    db
      .query<{ name: string }, SQLQueryBindings[]>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .all()
      .map((row) => row.name),
  );
  return names.every((name) => existing.has(name));
}

export class OpenCodeV1Store implements SessionStore {
  readonly id = "opencode-v1";
  readonly label = "OpenCode (v1)";
  readonly kind = "sqlite" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities;

  private readonly db: Database;
  private readonly dbPath: string;
  private readonly writeEnabled: boolean;

  private readonly projectStmt;
  private readonly sessionsCountNoQueryStmt;
  private readonly projectSessionsNoQueryStmt;
  private readonly searchStmts: Record<Scope, ScopedStatements>;
  private readonly globalSearchStmts: Record<Scope, ScopedStatements>;
  private readonly sessionStmt;
  private readonly sessionMessagesStmt;
  private readonly subagentsStmt;
  private readonly partImageStmt;

  private readonly insertProjectStmt;
  private readonly insertSessionStmt;
  private readonly insertMessageStmt;
  private readonly insertPartStmt;
  private readonly deleteProjectStmt;
  private readonly deleteSessionStmt;
  private readonly deleteMessageStmt;
  private readonly deletePartStmt;
  private readonly projectExistsStmt;
  private readonly sessionExistsStmt;

  constructor(source: SourceDescriptor, _legacyWrite = false) {
    this.source = source;
    this.dbPath = source.path;
    this.writeEnabled = false;
    this.db = openV1Database(source.path);

    if (!hasTables(this.db, ["project", "session", "message", "part"])) {
      this.db.close();
      throw new StoreError(`OpenCode v1 schema not found in ${source.path}`, 400);
    }

    this.capabilities = {
      read: true,
      write: false,
      delete: false,
      search: true,
      subagents: true,
      toolCalls: true,
      images: true,
      events: true,
      vacuum: false,
      checkpoint: false,
      live: true,
      evict: true,
    };

    this.projectStmt = this.db.query<ProjectRow, SQLQueryBindings[]>(
      "SELECT id, worktree, name, icon_color, time_created, time_updated FROM project ORDER BY time_updated DESC",
    );
    this.sessionsCountNoQueryStmt = this.db.query<{ total: number }, SQLQueryBindings[]>(
      `SELECT COUNT(*) as total
       FROM session
       WHERE project_id = ? AND parent_id IS NULL`,
    );
    this.projectSessionsNoQueryStmt = this.db.query<SessionRow, SQLQueryBindings[]>(
      `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
       FROM session
       WHERE project_id = ? AND parent_id IS NULL
       ORDER BY time_updated DESC, id DESC
       LIMIT ? OFFSET ?`,
    );

    this.searchStmts = {
      all: this.buildProjectSearchStatements("all"),
      user: this.buildProjectSearchStatements("user"),
      assistant: this.buildProjectSearchStatements("assistant"),
    };
    this.globalSearchStmts = {
      all: this.buildGlobalSearchStatements("all"),
      user: this.buildGlobalSearchStatements("user"),
      assistant: this.buildGlobalSearchStatements("assistant"),
    };

    this.sessionStmt = this.db.query<SessionDetailRow, SQLQueryBindings[]>(
      "SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated FROM session WHERE id = ?",
    );
    this.sessionMessagesStmt = this.db.query<MessagePartJoinRow, SQLQueryBindings[]>(
      `SELECT m.id, m.time_created, m.time_updated, m.data as message_data,
              p.id as part_id, p.data as part_data, p.time_created as part_time
       FROM message m
       LEFT JOIN part p ON p.message_id = m.id
       WHERE m.session_id = ?
       ORDER BY m.time_created ASC, p.time_created ASC`,
    );
    this.subagentsStmt = this.db.query<SessionRow, SQLQueryBindings[]>(
      `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
       FROM session
       WHERE parent_id = ?
       ORDER BY time_created ASC`,
    );
    this.partImageStmt = this.db.query<{ data: string }, SQLQueryBindings[]>(
      "SELECT data FROM part WHERE id = ?",
    );

    this.insertProjectStmt = this.db.query(
      `INSERT INTO project (id, worktree, name, icon_color, time_created, time_updated, sandboxes)
       VALUES (?, ?, ?, ?, ?, ?, '[]')`,
    );
    this.insertSessionStmt = this.db.query(
      `INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.insertMessageStmt = this.db.query(
      `INSERT INTO message (id, session_id, time_created, time_updated, data)
       VALUES (?, ?, ?, ?, ?)`,
    );
    this.insertPartStmt = this.db.query(
      `INSERT INTO part (id, message_id, session_id, time_created, time_updated, data)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    this.deleteProjectStmt = this.db.query("DELETE FROM project WHERE id = ?");
    this.deleteSessionStmt = this.db.query("DELETE FROM session WHERE id = ?");
    this.deleteMessageStmt = this.db.query("DELETE FROM message WHERE id = ?");
    this.deletePartStmt = this.db.query("DELETE FROM part WHERE id = ?");
    this.projectExistsStmt = this.db.query<{ id: string }, SQLQueryBindings[]>(
      "SELECT id FROM project WHERE id = ?",
    );
    this.sessionExistsStmt = this.db.query<{ id: string }, SQLQueryBindings[]>(
      "SELECT id FROM session WHERE id = ?",
    );
  }

  private buildProjectSearchStatements(scope: Scope): ScopedStatements {
    const roleClause = scope === "all" ? "" : `AND json_extract(m.data, '$.role') = '${scope}'`;
    const commonWhere = `
      WHERE s.project_id = ?
        AND s.parent_id IS NULL
        AND (
          instr(lower(s.title), ?) > 0
          OR EXISTS (
            SELECT 1
            FROM message m
            JOIN part p ON p.message_id = m.id
            WHERE m.session_id = s.id
              AND json_extract(p.data, '$.type') IN ('text','reasoning')
              AND instr(lower(json_extract(p.data, '$.text')), ?) > 0
              ${roleClause}
          )
        )
    `;
    return {
      list: buildQuery(
        this.db,
        `SELECT s.id, s.project_id, s.parent_id, s.title, NULL as summary, s.directory, s.time_created, s.time_updated
         FROM session s
         ${commonWhere}
         ORDER BY s.time_updated DESC, s.id DESC
         LIMIT ? OFFSET ?`,
      ),
      count: buildQuery(
        this.db,
        `SELECT COUNT(*) as total
         FROM session s
         ${commonWhere}`,
      ),
    };
  }

  private buildGlobalSearchStatements(scope: Scope): ScopedStatements {
    const roleClause = scope === "all" ? "" : `AND json_extract(m.data, '$.role') = '${scope}'`;
    const commonWhere = `
      WHERE s.parent_id IS NULL
        AND (
          instr(lower(s.title), ?) > 0
          OR EXISTS (
            SELECT 1
            FROM message m
            JOIN part p ON p.message_id = m.id
            WHERE m.session_id = s.id
              AND json_extract(p.data, '$.type') IN ('text','reasoning')
              AND instr(lower(json_extract(p.data, '$.text')), ?) > 0
              ${roleClause}
          )
        )
    `;
    return {
      list: buildQuery(
        this.db,
        `SELECT s.id, s.project_id, project.name as project_name, project.worktree as project_worktree,
                s.parent_id, s.title, NULL as summary, s.directory, s.time_created, s.time_updated
         FROM session s
         LEFT JOIN project ON project.id = s.project_id
         ${commonWhere}
         ORDER BY s.time_updated DESC, s.id DESC
         LIMIT ? OFFSET ?`,
      ),
      count: buildQuery(
        this.db,
        `SELECT COUNT(*) as total
         FROM session s
         ${commonWhere}`,
      ),
    };
  }

  private mapProject(row: ProjectRow): Project {
    return {
      id: row.id,
      name: row.name ?? row.worktree ?? row.id,
      worktree: row.worktree ?? "",
      iconColor: row.icon_color ?? null,
      createdAt: rowNumber(row.time_created),
      updatedAt: rowNumber(row.time_updated),
      raw: {
        id: row.id,
        worktree: row.worktree,
        name: row.name,
        icon_color: row.icon_color,
        time_created: row.time_created,
        time_updated: row.time_updated,
      },
    };
  }

  private mapSession(row: SessionRow, includeProject = false): Session {
    const raw: JsonObject = {
      id: row.id,
      title: row.title,
      summary: row.summary,
      directory: row.directory,
      time_created: row.time_created,
      time_updated: row.time_updated,
    };
    if (includeProject) {
      raw.project_id = row.project_id ?? null;
      raw.project_name = row.project_name ?? null;
      raw.project_worktree = row.project_worktree ?? null;
    }
    return {
      id: row.id,
      projectId: row.project_id ?? null,
      parentId: row.parent_id ?? null,
      vendor: "opencode-v1",
      title: row.title,
      summary: row.summary,
      directory: row.directory,
      createdAt: rowNumber(row.time_created),
      updatedAt: rowNumber(row.time_updated),
      projectName: row.project_name ?? null,
      projectWorktree: row.project_worktree ?? null,
      raw,
    };
  }

  private mapSessionDetail(row: SessionDetailRow): Session {
    return {
      id: row.id,
      projectId: row.project_id,
      parentId: row.parent_id,
      vendor: "opencode-v1",
      title: row.title,
      summary: row.summary,
      directory: row.directory,
      createdAt: rowNumber(row.time_created),
      updatedAt: rowNumber(row.time_updated),
      raw: {
        id: row.id,
        project_id: row.project_id,
        parent_id: row.parent_id,
        title: row.title,
        summary: row.summary,
        directory: row.directory,
        time_created: row.time_created,
        time_updated: row.time_updated,
      },
    };
  }

  async listProjects(): Promise<Project[]> {
    return this.projectStmt.all().map((row) => this.mapProject(row as ProjectRow));
  }

  async getProject(id: string): Promise<Project | null> {
    const row = this.db
      .query<ProjectRow, SQLQueryBindings[]>(
        "SELECT id, worktree, name, icon_color, time_created, time_updated FROM project WHERE id = ?",
      )
      .get(id) as ProjectRow | null;
    return row ? this.mapProject(row) : null;
  }

  async listSessions(projectId?: string): Promise<Session[]> {
    if (projectId !== undefined) {
      const rows = this.db
        .query<SessionRow, SQLQueryBindings[]>(
          `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
           FROM session
           WHERE project_id = ? AND parent_id IS NULL
           ORDER BY time_updated DESC, id DESC`,
        )
        .all(projectId);
      return rows.map((row) => this.mapSession(row));
    }
    const rows = this.db
      .query<SessionRow, SQLQueryBindings[]>(
        `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
         FROM session
         WHERE parent_id IS NULL
         ORDER BY time_updated DESC, id DESC`,
      )
      .all();
    return rows.map((row) => this.mapSession(row));
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) {
      const totalRow = this.sessionsCountNoQueryStmt.get(projectId) as { total: number } | null;
      const sessions = this.projectSessionsNoQueryStmt
        .all(projectId, query.limit, query.offset)
        .map((row) => this.mapSession(row as SessionRow));
      return { total: totalRow?.total ?? 0, sessions };
    }
    const needle = qRaw.toLowerCase();
    const stmts = this.searchStmts[query.scope ?? "all"];
    const totalRow = stmts.count.get(projectId, needle, needle) as { total: number } | null;
    const sessions = stmts.list
      .all(projectId, needle, needle, query.limit, query.offset)
      .map((row) => this.mapSession(row as SessionRow));
    return { total: totalRow?.total ?? 0, sessions };
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) return { total: 0, sessions: [] };
    const needle = qRaw.toLowerCase();
    const stmts = this.globalSearchStmts[query.scope ?? "all"];
    const totalRow = stmts.count.get(needle, needle) as { total: number } | null;
    const sessions = stmts.list
      .all(needle, needle, query.limit, query.offset)
      .map((row) => this.mapSession(row as SessionRow, true));
    return { total: totalRow?.total ?? 0, sessions };
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.sessionStmt.get(sessionId) as SessionDetailRow | null;
    return row ? this.mapSessionDetail(row) : null;
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const rows = this.sessionMessagesStmt.all(sessionId) as MessagePartJoinRow[];
    const messageMap = new Map<string, Message>();

    for (const row of rows) {
      if (!messageMap.has(row.id)) {
        const messageData = parseJSON(row.message_data);
        const costValue = messageData?.cost;
        messageMap.set(row.id, {
          id: row.id,
          sessionId,
          ordinal: messageMap.size,
          createdAt: rowNumber(row.time_created),
          updatedAt: rowNumber(row.time_updated),
          role: typeof messageData?.role === "string" ? messageData.role : null,
          kind: "message",
          modelId: typeof messageData?.modelID === "string" ? messageData.modelID : null,
          providerId: typeof messageData?.providerID === "string" ? messageData.providerID : null,
          agent: typeof messageData?.agent === "string" ? messageData.agent : null,
          cost: typeof costValue === "number" ? costValue : null,
          tokens: messageData?.tokens ?? null,
          parts: [],
          raw: messageData ?? undefined,
        });
      }

      if (!row.part_id || !row.part_data) continue;
      const partData = parseJSON(row.part_data);
      const partType = typeof partData?.type === "string" ? partData.type : null;
      if (!partData || !partType || !allowedPartTypes.has(partType)) continue;
      const message = messageMap.get(row.id);
      if (!message) continue;

      const sanitized = sanitizePartData(partData, partType);
      const canonical = this.mapPart(row.part_id, row.part_time, partType, sanitized, partData);
      message.parts.push(canonical);
    }

    const messages = Array.from(messageMap.values());
    messages.forEach((message, index) => {
      message.ordinal = index;
    });
    return messages;
  }

  private mapPart(
    partId: string,
    partTime: number | string | null,
    partType: string,
    sanitized: JsonObject,
    raw: JsonObject,
  ): Part {
    const createdAt = rowNumber(partTime);
    const base = {
      ...sanitized,
      id: partId,
      type: partType,
      time_created: partTime,
      createdAt,
      updatedAt: createdAt,
      raw: sanitized,
    };
    if (partType === "text" || partType === "reasoning") {
      return {
        ...base,
        type: partType,
        text: typeof raw.text === "string" ? raw.text : "",
      } as Part;
    }
    if (partType === "tool") {
      const state =
        sanitized.state && typeof sanitized.state === "object" && !Array.isArray(sanitized.state)
          ? (sanitized.state as JsonObject)
          : undefined;
      const output = state?.output;
      return {
        ...base,
        type: "tool",
        callId:
          typeof raw.callID === "string" ? raw.callID : typeof raw.id === "string" ? raw.id : null,
        name: typeof raw.tool === "string" ? raw.tool : "unknown",
        input: state?.input,
        output,
        status: typeof state?.status === "string" ? state.status : null,
        content: state?.content,
        executed: typeof raw.executed === "boolean" ? raw.executed : undefined,
        state: state as JsonObject | undefined,
      } as Part;
    }
    if (partType === "file") {
      return {
        ...base,
        type: "file",
        filename: typeof raw.filename === "string" ? raw.filename : null,
        mime: typeof raw.mime === "string" ? raw.mime : null,
        url: typeof sanitized.url === "string" ? sanitized.url : null,
        hasImage: sanitized.hasImage === true,
      } as Part;
    }
    return base as Part;
  }

  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    try {
      const rows = this.db
        .query<EventRow, SQLQueryBindings[]>(
          `SELECT id, aggregate_id, seq, type, data, created
           FROM event
           WHERE aggregate_id = ?
           ORDER BY seq ASC, created ASC, id ASC`,
        )
        .all(sessionId);
      return rows.map((row, index) => {
        const parsedObj = parseJSON(row.data);
        const data: JsonObject = parsedObj ?? { value: parseJsonValue(row.data) };
        return {
          id: row.id,
          sessionId,
          ordinal: rowNumber(row.seq) ?? index,
          kind: row.type,
          createdAt: rowNumber(row.created),
          data,
          vendorMeta: { seq: row.seq },
        };
      });
    } catch {
      return [];
    }
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    const rows = this.subagentsStmt.all(sessionId) as SessionRow[];
    return rows.map((row) => this.mapSession(row));
  }

  async getSubagents(sessionId: string): Promise<Session[]> {
    return this.listSubagents(sessionId);
  }

  async getFullTranscript(sessionId: string): Promise<Transcript | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    const [events, messages, subagents] = await Promise.all([
      this.listEvents(sessionId),
      this.getTranscript(sessionId),
      this.listSubagents(sessionId),
    ]);
    return {
      session,
      events,
      messages,
      branches: session.branches ?? [],
      subagents,
    };
  }


  async evictSessions(
    sessionIds: string[],
    options?: { includeSubagents?: boolean },
  ): Promise<{ evicted: string[]; failed: Array<{ sessionId: string; error: string }> }> {
    const targetDb = new Database(this.dbPath);
    targetDb.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    const evicted: string[] = [];
    const failed: Array<{ sessionId: string; error: string }> = [];
    try {
      const hasTable = (name: string) =>
        Boolean(
          targetDb
            .query<{ name: string }, SQLQueryBindings[]>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .get(name),
        );
      const hasSession = hasTable("session");
      const hasMessage = hasTable("message");
      const hasPart = hasTable("part");
      const hasEvent = hasTable("event");
      const hasEventSequence = hasTable("event_sequence");
      if (!hasSession) throw new StoreError("OpenCode v1 session table missing", 400);
      const childStmt = targetDb.query<{ id: string }, SQLQueryBindings[]>(
        "SELECT id FROM session WHERE parent_id = ?",
      );
      const sessionExists = targetDb.query<{ id: string }, SQLQueryBindings[]>(
        "SELECT id FROM session WHERE id = ?",
      );
      const includeSubagents = options?.includeSubagents !== false;
      for (const rootId of sessionIds) {
        try {
          if (!sessionExists.get(rootId)) {
            failed.push({ sessionId: rootId, error: "Session not found" });
            continue;
          }
          const tree = new Set<string>([rootId]);
          if (includeSubagents) {
            const queue = [rootId];
            while (queue.length) {
              const current = queue.shift() as string;
              for (const child of childStmt.all(current)) {
                if (tree.has(child.id)) continue;
                tree.add(child.id);
                queue.push(child.id);
              }
            }
          }
          const run = targetDb.transaction((ids: string[]) => {
            for (const id of ids) {
              if (hasPart) targetDb.query("DELETE FROM part WHERE session_id = ?").run(id);
              if (hasMessage) targetDb.query("DELETE FROM message WHERE session_id = ?").run(id);
              if (hasEvent) targetDb.query("DELETE FROM event WHERE aggregate_id = ?").run(id);
              if (hasEventSequence) {
                targetDb.query("DELETE FROM event_sequence WHERE aggregate_id = ?").run(id);
              }
              targetDb.query("DELETE FROM session WHERE id = ?").run(id);
            }
          });
          run(Array.from(tree));
          evicted.push(rootId);
        } catch (error) {
          failed.push({
            sessionId: rootId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      try {
        targetDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch {
        /* best effort */
      }
    } finally {
      targetDb.close();
    }
    return { evicted, failed };
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const row = this.partImageStmt.get(partId) as { data: string } | null;
    if (!row?.data) return null;
    const partData = parseJSON(row.data);
    if (!partData) return null;
    const dataUri = extractPartImageDataUri(partData);
    if (!dataUri) return null;
    return dataUriToImage(dataUri);
  }


  private requireWrite(): void {
    if (!this.writeEnabled) {
      throw new StoreError(
        "Live vendor sources are read-only. Use Move/Evict to remove selected sessions after archive backup.",
        403,
      );
    }
  }

  async createProject(fields: JsonObject): Promise<{ id: string }> {
    this.requireWrite();
    const worktree = typeof fields.worktree === "string" ? fields.worktree : null;
    if (!worktree) throw new StoreError("worktree is required", 400);
    const id = typeof fields.id === "string" ? fields.id : newId("proj");
    const name = typeof fields.name === "string" ? fields.name : null;
    const iconColor = typeof fields.icon_color === "string" ? fields.icon_color : null;
    const now = Date.now();
    this.insertProjectStmt.run(id, worktree, name, iconColor, now, now);
    return { id };
  }

  async createSession(fields: JsonObject): Promise<{ id: string }> {
    this.requireWrite();
    const projectId = typeof fields.project_id === "string" ? fields.project_id : null;
    if (!projectId) throw new StoreError("project_id is required", 400);
    const id = typeof fields.id === "string" ? fields.id : newId("ses");
    const parentId = typeof fields.parent_id === "string" ? fields.parent_id : null;
    const slug = typeof fields.slug === "string" ? fields.slug : newId("ses");
    const directory = typeof fields.directory === "string" ? fields.directory : "";
    const title = typeof fields.title === "string" ? fields.title : "Untitled session";
    const version = typeof fields.version === "string" ? fields.version : "0.0.0";
    const now = Date.now();
    try {
      this.insertSessionStmt.run(id, projectId, parentId, slug, directory, title, version, now, now);
    } catch (error) {
      throw new StoreError(`Failed to create session: ${String(error)}`, 400);
    }
    return { id };
  }

  async createMessage(sessionId: string, fields: JsonObject): Promise<{ id: string }> {
    this.requireWrite();
    const id = typeof fields.id === "string" ? fields.id : newId("msg");
    const data = toJsonText(fields.data) ?? "{}";
    const now = Date.now();
    try {
      this.insertMessageStmt.run(id, sessionId, now, now, data);
    } catch (error) {
      throw new StoreError(`Failed to create message: ${String(error)}`, 400);
    }
    return { id };
  }

  async createPart(messageId: string, fields: JsonObject): Promise<{ id: string }> {
    this.requireWrite();
    const sessionId = typeof fields.session_id === "string" ? fields.session_id : null;
    if (!sessionId) throw new StoreError("session_id is required", 400);
    const id = typeof fields.id === "string" ? fields.id : newId("prt");
    const data = toJsonText(fields.data) ?? "{}";
    const now = Date.now();
    try {
      this.insertPartStmt.run(id, messageId, sessionId, now, now, data);
    } catch (error) {
      throw new StoreError(`Failed to create part: ${String(error)}`, 400);
    }
    return { id };
  }

  private updateRow(table: string, id: string, fields: JsonObject): number {
    const allowed = UPDATABLE_COLUMNS[table];
    if (!allowed) return 0;
    const keys = Object.keys(fields).filter((key) => allowed.includes(key));
    const values = keys.map((key) => fields[key] as string | number | null);
    keys.push("time_updated");
    values.push(Date.now());
    const setClause = keys.map((key) => `${key} = ?`).join(", ");
    const statement = this.db.query(`UPDATE ${table} SET ${setClause} WHERE id = ?`);
    const result = statement.run(...values, id);
    return Number(result.changes ?? 0);
  }

  async updateProject(id: string, fields: JsonObject): Promise<number> {
    this.requireWrite();
    return this.updateRow("project", id, fields);
  }

  async updateSession(id: string, fields: JsonObject): Promise<number> {
    this.requireWrite();
    return this.updateRow("session", id, fields);
  }

  async updateMessage(id: string, fields: JsonObject): Promise<number> {
    this.requireWrite();
    return this.updateRow("message", id, fields);
  }

  async updatePart(id: string, fields: JsonObject): Promise<number> {
    this.requireWrite();
    return this.updateRow("part", id, fields);
  }

  private deleteAndPurge(
    kind: "project" | "session",
    id: string,
  ): { deleted: number; purged: PurgeEventsResult } {
    const statement = kind === "project" ? this.deleteProjectStmt : this.deleteSessionStmt;
    const result = statement.run(id);
    return {
      deleted: Number(result.changes ?? 0),
      purged: this.purgeOrphanedEventsSync(),
    };
  }

  async deleteProject(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }> {
    this.requireWrite();
    return this.deleteAndPurge("project", id);
  }

  async deleteSession(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }> {
    this.requireWrite();
    return this.deleteAndPurge("session", id);
  }

  async deleteMessage(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }> {
    this.requireWrite();
    const result = this.deleteMessageStmt.run(id);
    return { deleted: Number(result.changes ?? 0), purged: { aggregates: 0, events: 0 } };
  }

  async deletePart(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }> {
    this.requireWrite();
    const result = this.deletePartStmt.run(id);
    return { deleted: Number(result.changes ?? 0), purged: { aggregates: 0, events: 0 } };
  }

  async bulkDelete(projectIds: string[], sessionIds: string[]) {
    this.requireWrite();
    const deletedProjects = projectIds.length ? this.deleteByIds("project", projectIds) : 0;
    const deletedSessions = sessionIds.length ? this.deleteByIds("session", sessionIds) : 0;
    const purged =
      deletedProjects || deletedSessions
        ? this.purgeOrphanedEventsSync()
        : { aggregates: 0, events: 0 };
    return { deletedProjects, deletedSessions, purged };
  }

  private deleteByIds(table: "project" | "session", ids: string[], chunkSize = 250): number {
    const statement = table === "project" ? this.deleteProjectStmt : this.deleteSessionStmt;
    const exists = table === "project" ? this.projectExistsStmt : this.sessionExistsStmt;
    let deleted = 0;
    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize);
      const runChunk = this.db.transaction((batch: string[]) => {
        let count = 0;
        for (const id of batch) {
          if (exists.get(id)) {
            statement.run(id);
            count += 1;
          }
        }
        return count;
      });
      deleted += Number(runChunk(chunk) ?? 0);
    }
    this.checkpointWalSync();
    return deleted;
  }

  private databaseSize(): number {
    try {
      return statSync(this.dbPath).size;
    } catch {
      return 0;
    }
  }

  private walSize(): number {
    try {
      return statSync(`${this.dbPath}-wal`).size;
    } catch {
      return 0;
    }
  }

  private pragmaNumber(name: string, fallback: number): number {
    try {
      const row = this.db.query<Record<string, number>, SQLQueryBindings[]>(`PRAGMA ${name}`).get();
      if (!row) return fallback;
      const value = Object.values(row)[0];
      return typeof value === "number" ? value : fallback;
    } catch {
      return fallback;
    }
  }

  private journalMode(): string {
    try {
      const row = this.db
        .query<Record<string, unknown>, SQLQueryBindings[]>("PRAGMA journal_mode")
        .get();
      const value = row ? Object.values(row)[0] : undefined;
      return typeof value === "string" ? value : "unknown";
    } catch {
      return "unknown";
    }
  }

  private dbInfoSync(): DbInfo {
    const pageSize = this.pragmaNumber("page_size", 4096);
    const pageCount = this.pragmaNumber("page_count", 0);
    const freelistPages = this.pragmaNumber("freelist_count", 0);
    const autoVacuum = this.pragmaNumber("auto_vacuum", 0);
    return {
      size: this.databaseSize(),
      pageSize,
      pageCount,
      freelistPages,
      reclaimableBytes: freelistPages * pageSize,
      autoVacuum,
      journalMode: this.journalMode(),
      walSize: this.walSize(),
    };
  }

  async getDbInfo(): Promise<DbInfo> {
    return this.dbInfoSync();
  }


  private checkpointWalSync(): {
    busy: number;
    logPages: number;
    checkpointedPages: number;
    walSize: number;
  } {
    let busy = -1;
    let logPages = 0;
    let checkpointedPages = 0;
    try {
      const row = this.db
        .query<Record<string, number>, SQLQueryBindings[]>("PRAGMA wal_checkpoint(TRUNCATE)")
        .get();
      if (row) {
        const values = Object.values(row).map(Number);
        busy = values[0] ?? -1;
        logPages = values[1] ?? 0;
        checkpointedPages = values[2] ?? 0;
      }
    } catch {
      /* not in WAL mode or unsupported */
    }
    return { busy, logPages, checkpointedPages, walSize: this.walSize() };
  }

  async checkpoint(): Promise<{
    ok: boolean;
    busy: number;
    logPages: number;
    checkpointedPages: number;
    walSize: number;
  }> {
    this.requireWrite();
    return { ok: true, ...this.checkpointWalSync() };
  }

  private limitMemory(): void {
    try {
      this.db.exec("PRAGMA cache_size = -65536");
      this.db.exec("PRAGMA temp_store = FILE");
      this.db.exec("PRAGMA mmap_size = 0");
    } catch {
      /* best effort */
    }
  }

  private vacuumDatabaseSync(): { sizeBefore: number; sizeAfter: number } {
    this.limitMemory();
    const sizeBefore = this.databaseSize();
    this.db.exec("VACUUM");
    this.db.exec("PRAGMA optimize");
    this.checkpointWalSync();
    return { sizeBefore, sizeAfter: this.databaseSize() };
  }

  private convertToIncrementalSync(): DbInfo {
    this.limitMemory();
    this.db.exec("PRAGMA auto_vacuum = INCREMENTAL");
    this.db.exec("VACUUM");
    this.db.exec("PRAGMA optimize");
    this.checkpointWalSync();
    return this.dbInfoSync();
  }

  private incrementalVacuumStepSync(maxPages: number): DbInfo {
    this.limitMemory();
    this.db.exec(`PRAGMA incremental_vacuum(${Math.max(1, Math.floor(maxPages))})`);
    this.checkpointWalSync();
    return this.dbInfoSync();
  }

  async vacuum(mode: string, mb = 200): Promise<VacuumResult> {
    this.requireWrite();
    try {
      if (mode === "convert") {
        return { ok: true, mode, info: this.convertToIncrementalSync() };
      }
      if (mode === "step") {
        const pageSize = this.dbInfoSync().pageSize || 4096;
        const safeMb = mb > 0 ? mb : 200;
        const pages = Math.ceil((safeMb * 1024 * 1024) / pageSize);
        return { ok: true, mode, info: this.incrementalVacuumStepSync(pages) };
      }
      const result = this.vacuumDatabaseSync();
      return { ok: true, mode: "full", ...result, info: this.dbInfoSync() };
    } catch (error) {
      throw new StoreError(`VACUUM failed: ${String(error)}`, 400);
    }
  }

  private purgeOrphanedEventsSync(): PurgeEventsResult {
    let orphans: string[] = [];
    try {
      orphans = this.db
        .query<{ aggregate_id: string }, SQLQueryBindings[]>(
          `SELECT aggregate_id FROM event_sequence
           WHERE aggregate_id NOT IN (SELECT id FROM session)`,
        )
        .all()
        .map((row) => row.aggregate_id);
    } catch {
      return { aggregates: 0, events: 0 };
    }
    if (!orphans.length) return { aggregates: 0, events: 0 };
    const deleteEvents = this.db.query("DELETE FROM event WHERE aggregate_id = ?");
    const deleteSequence = this.db.query("DELETE FROM event_sequence WHERE aggregate_id = ?");
    const chunkSize = 25;
    let events = 0;
    let aggregates = 0;
    for (let offset = 0; offset < orphans.length; offset += chunkSize) {
      const batch = orphans.slice(offset, offset + chunkSize);
      const runBatch = this.db.transaction((ids: string[]) => {
        let removed = 0;
        for (const id of ids) {
          const result = deleteEvents.run(id);
          removed += Number(result.changes ?? 0);
          deleteSequence.run(id);
        }
        return removed;
      });
      events += Number(runBatch(batch) ?? 0);
      aggregates += batch.length;
    }
    this.checkpointWalSync();
    return { aggregates, events };
  }

  async purgeEvents(): Promise<PurgeEventsResult> {
    this.requireWrite();
    return this.purgeOrphanedEventsSync();
  }

  async eventLogInfo(): Promise<EventLogInfo> {
    try {
      const events =
        this.db
          .query<{ total: number }, SQLQueryBindings[]>("SELECT COUNT(*) as total FROM event")
          .get()?.total ?? 0;
      const aggregates =
        this.db
          .query<{ total: number }, SQLQueryBindings[]>(
            "SELECT COUNT(*) as total FROM event_sequence",
          )
          .get()?.total ?? 0;
      const orphanedAggregates =
        this.db
          .query<{ total: number }, SQLQueryBindings[]>(
            `SELECT COUNT(*) as total FROM event_sequence
             WHERE aggregate_id NOT IN (SELECT id FROM session)`,
          )
          .get()?.total ?? 0;
      const liveEvents =
        this.db
          .query<{ total: number }, SQLQueryBindings[]>(
            `SELECT COUNT(*) as total FROM event
             WHERE aggregate_id IN (SELECT id FROM session)`,
          )
          .get()?.total ?? 0;
      return {
        available: true,
        events,
        aggregates,
        orphanedAggregates,
        orphanedEvents: Math.max(0, events - liveEvents),
      };
    } catch {
      return {
        available: false,
        events: 0,
        aggregates: 0,
        orphanedAggregates: 0,
        orphanedEvents: 0,
      };
    }
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}

const UPDATABLE_COLUMNS: Record<string, string[]> = {
  project: ["worktree", "name", "icon_color", "icon_url", "icon_url_override", "vcs"],
  session: [
    "project_id",
    "parent_id",
    "title",
    "slug",
    "directory",
    "version",
    "share_url",
    "agent",
    "model",
    "summary_additions",
    "summary_deletions",
    "summary_files",
    "time_archived",
    "time_compacting",
  ],
  message: ["session_id", "data"],
  part: ["message_id", "session_id", "data"],
};

function databaseHasV1(path: string): boolean {
  if (!existsSync(path)) return false;
  let db: Database | null = null;
  try {
    db = new Database(path, { readonly: true });
    return hasTables(db, ["project", "session", "message", "part"]);
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
  }
}

export const opencodeV1Adapter: AdapterDefinition = {
  vendor: "opencode-v1",
  label: "OpenCode (v1 schema)",
  kind: "sqlite",
  description: "OpenCode SQLite database v1 tables (project, session, message, part)",
  aliases: ["opencode-schema-v1", "v1"],
  detect(source) {
    return source.kind === "sqlite" && databaseHasV1(source.path);
  },
  open(context) {
    return new OpenCodeV1Store(context.source);
  },
};

export function parseJsonField(value: string | null): unknown {
  return parseJsonValue(value);
}
