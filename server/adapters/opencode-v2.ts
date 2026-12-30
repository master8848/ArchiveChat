import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync } from "node:fs";

import { StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  JsonObject,
  Message,
  Part,
  Project,
  Scope,
  Session,
  SessionEvent,
  SessionPage,
  SessionQuery,
  SessionStore,
  SourceDescriptor,
  Transcript,
} from "../core/types";
import {
  extractToolOutput,
  isPlaceholderTitle,
  parseJSON,
  parseJsonValue,
  sanitizePartData,
  titleFromText,
} from "../core/util";
import { hasTables } from "./opencode-v1";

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
  summary?: string | null;
  directory: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
};

type SessionDetailRow = {
  id: string;
  project_id: string | null;
  parent_id: string | null;
  title: string | null;
  directory: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
  cost?: number | null;
  tokens_input?: number | null;
  tokens_output?: number | null;
  tokens_reasoning?: number | null;
  tokens_cache_read?: number | null;
  tokens_cache_write?: number | null;
  agent?: string | null;
  model?: string | null;
  metadata?: string | null;
};

type MessageRow = {
  id: string;
  session_id: string;
  type: string;
  seq: number;
  time_created: number | string | null;
  time_updated: number | string | null;
  data: string;
};

type PartRow = {
  message_id: string;
  session_id: string;
  ordinal: number;
  type: string;
  call_id: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
  data: string;
};

function rowNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function userTextFromData(data: JsonObject | null): string {
  if (!data) return "";
  if (typeof data.text === "string") return data.text;
  const metadata = data.metadata;
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const display = (metadata as JsonObject).displayText;
    if (typeof display === "string") return display;
  }
  return "";
}

function partFromRow(row: PartRow): Part | null {
  const parsed = parseJsonValue(row.data);
  const raw: JsonObject =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : { value: parsed };
  const type = String(row.type || raw.type || "");
  if (!type) return null;
  const sanitized = sanitizePartData(raw, type);
  const id = `${row.message_id}:${row.ordinal}`;
  const base = {
    ...sanitized,
    id,
    type,
    time_created: row.time_created,
    createdAt: rowNumber(row.time_created),
    updatedAt: rowNumber(row.time_updated),
    ordinal: row.ordinal,
    raw: sanitized,
  };

  if (type === "text" || type === "reasoning") {
    return {
      ...base,
      type,
      text: typeof raw.text === "string" ? raw.text : "",
    } as Part;
  }
  if (type === "tool") {
    const state =
      sanitized.state && typeof sanitized.state === "object" && !Array.isArray(sanitized.state)
        ? (sanitized.state as JsonObject)
        : {};
    const output = extractToolOutput(state) ?? raw.output;
    const status =
      typeof state.status === "string"
        ? state.status
        : typeof raw.status === "string"
          ? raw.status
          : null;
    const name =
      typeof raw.name === "string" ? raw.name : typeof raw.tool === "string" ? raw.tool : "unknown";
    return {
      ...base,
      type: "tool",
      callId: typeof raw.id === "string" ? raw.id : row.call_id,
      name,
      input: state.input ?? raw.input,
      output,
      status,
      content: state.content ?? raw.content,
      executed: typeof raw.executed === "boolean" ? raw.executed : undefined,
      state: output !== undefined && state.output === undefined ? { ...state, output } : state,
    } as Part;
  }
  if (type === "file" || type === "attachment") {
    return {
      ...base,
      type,
      filename: typeof raw.filename === "string" ? raw.filename : null,
      mime:
        typeof raw.mime === "string"
          ? raw.mime
          : typeof raw.mimeType === "string"
            ? raw.mimeType
            : null,
      url: typeof sanitized.url === "string" ? sanitized.url : null,
      hasImage: sanitized.hasImage === true,
    } as Part;
  }
  return base as Part;
}

function blocksFromContent(content: unknown, messageId: string, createdAt: number | null): Part[] {
  if (!Array.isArray(content)) return [];
  const parts: Part[] = [];
  content.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const raw = item as JsonObject;
    const type = String(raw.type ?? "text");
    const id = `${messageId}:content:${index}`;
    if (type === "text" || type === "reasoning") {
      parts.push({
        ...raw,
        id,
        type,
        text: typeof raw.text === "string" ? raw.text : "",
        createdAt,
        updatedAt: createdAt,
        raw,
      } as Part);
      return;
    }
    if (type === "tool") {
      const state =
        raw.state && typeof raw.state === "object" && !Array.isArray(raw.state)
          ? (raw.state as JsonObject)
          : {};
      const output = extractToolOutput(state) ?? raw.output;
      parts.push({
        ...raw,
        id,
        type: "tool",
        callId: typeof raw.id === "string" ? raw.id : null,
        name: typeof raw.name === "string" ? raw.name : "unknown",
        input: state.input ?? raw.input,
        output,
        status: typeof state.status === "string" ? state.status : null,
        content: state.content ?? raw.content,
        executed: typeof raw.executed === "boolean" ? raw.executed : undefined,
        state,
        createdAt,
        updatedAt: createdAt,
        raw,
      } as Part);
      return;
    }
    parts.push({ ...raw, id, type, createdAt, updatedAt: createdAt, raw } as Part);
  });
  return parts;
}

function mapUserMessage(row: MessageRow, sessionId: string, ordinal: number): Message {
  const data = parseJSON(row.data);
  const createdAt = rowNumber(row.time_created);
  const updatedAt = rowNumber(row.time_updated);
  const text = userTextFromData(data);
  const parts: Part[] = [];
  if (text) {
    parts.push({ id: `${row.id}:user`, type: "text", text, createdAt, updatedAt });
  }
  const files = Array.isArray(data?.files) ? data.files : [];
  files.forEach((file, index) => {
    if (typeof file === "string") {
      parts.push({ id: `${row.id}:file:${index}`, type: "file", filename: file, raw: { url: file } });
    } else if (file && typeof file === "object" && !Array.isArray(file)) {
      const record = file as JsonObject;
      parts.push({
        ...record,
        id: `${row.id}:file:${index}`,
        type: "file",
        filename:
          typeof record.filename === "string"
            ? record.filename
            : typeof record.name === "string"
              ? record.name
              : "attachment",
        mime: typeof record.mime === "string" ? record.mime : null,
        raw: record,
      });
    }
  });
  if (!parts.length) {
    parts.push({ id: `${row.id}:user`, type: "text", text: "", createdAt, updatedAt });
  }
  return {
    id: row.id,
    sessionId,
    ordinal,
    createdAt,
    updatedAt,
    role: "user",
    kind: "message",
    parts,
    raw: data ?? undefined,
  };
}

function mapAssistantMessage(
  row: MessageRow,
  sessionId: string,
  ordinal: number,
  partsByMessage: Map<string, Part[]>,
): Message {
  const data = parseJSON(row.data);
  const createdAt = rowNumber(row.time_created);
  const updatedAt = rowNumber(row.time_updated);
  let parts = partsByMessage.get(row.id) ?? [];
  if (!parts.length && data && Array.isArray(data.content)) {
    parts = blocksFromContent(data.content, row.id, createdAt);
  }
  const modelObj =
    data?.model && typeof data.model === "object" && !Array.isArray(data.model)
      ? (data.model as JsonObject)
      : null;
  const modelId =
    typeof modelObj?.id === "string"
      ? modelObj.id
      : typeof data?.modelID === "string"
        ? data.modelID
        : typeof data?.model === "string"
          ? data.model
          : null;
  const providerId =
    typeof modelObj?.providerID === "string"
      ? modelObj.providerID
      : typeof data?.providerID === "string"
        ? data.providerID
        : null;
  const costValue = data?.cost;
  let rawAssistant: JsonObject | undefined;
  if (data) {
    rawAssistant = { ...data };
    delete rawAssistant.content;
  }
  return {
    id: row.id,
    sessionId,
    ordinal,
    createdAt,
    updatedAt,
    role: "assistant",
    kind: "message",
    modelId,
    providerId,
    agent: typeof data?.agent === "string" ? data.agent : null,
    cost: typeof costValue === "number" ? costValue : null,
    tokens: data?.tokens ?? null,
    parts,
    raw: rawAssistant,
  };
}

export class OpenCodeV2Store implements SessionStore {
  readonly id = "opencode-v2";
  readonly label = "OpenCode (v2)";
  readonly kind = "sqlite" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities = {
    read: true,
    write: false,
    delete: false,
    search: true,
    subagents: true,
    toolCalls: true,
    images: false,
    events: false,
    vacuum: false,
    checkpoint: false,
    live: true,
    evict: true,
  };

  private readonly db: Database;
  private readonly dbPath: string;

  constructor(source: SourceDescriptor) {
    this.source = source;
    this.dbPath = source.path;
    if (!existsSync(source.path)) {
      throw new StoreError(`OpenCode database not found at: ${source.path}`, 400);
    }
    try {
      this.db = new Database(source.path, { readonly: true });
    } catch (error) {
      throw new StoreError(`Failed to open OpenCode database: ${String(error)}`, 500);
    }
    try {
      this.db.exec("PRAGMA busy_timeout = 5000");
    } catch {
      /* best effort */
    }
    if (!hasTables(this.db, ["project", "session_v2", "session_message", "session_part"])) {
      this.db.close();
      throw new StoreError(`OpenCode v2 schema not found in ${source.path}`, 400);
    }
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
    const title = isPlaceholderTitle(row.title)
      ? (this.fallbackTitle(row.id) ?? row.title)
      : row.title;
    const raw: JsonObject = {
      id: row.id,
      title,
      summary: row.summary ?? null,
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
      vendor: "opencode-v2",
      title,
      summary: row.summary ?? null,
      directory: row.directory,
      createdAt: rowNumber(row.time_created),
      updatedAt: rowNumber(row.time_updated),
      projectName: row.project_name ?? null,
      projectWorktree: row.project_worktree ?? null,
      raw,
    };
  }

  private mapSessionDetail(row: SessionDetailRow): Session {
    const title = isPlaceholderTitle(row.title)
      ? (this.fallbackTitle(row.id) ?? row.title)
      : row.title;
    const tokens = {
      input: row.tokens_input ?? 0,
      output: row.tokens_output ?? 0,
      reasoning: row.tokens_reasoning ?? 0,
      cache: {
        read: row.tokens_cache_read ?? 0,
        write: row.tokens_cache_write ?? 0,
      },
    };
    let model: unknown = row.model ?? null;
    if (typeof row.model === "string" && row.model.trim().startsWith("{")) {
      const parsed = parseJSON(row.model);
      if (parsed) model = parsed;
    }
    return {
      id: row.id,
      projectId: row.project_id,
      parentId: row.parent_id,
      vendor: "opencode-v2",
      title,
      summary: null,
      directory: row.directory,
      createdAt: rowNumber(row.time_created),
      updatedAt: rowNumber(row.time_updated),
      vendorMeta: {
        cost: row.cost ?? 0,
        tokens,
        agent: row.agent ?? null,
        model,
        metadata: row.metadata ? parseJsonValue(row.metadata) : null,
      },
      raw: {
        id: row.id,
        project_id: row.project_id,
        parent_id: row.parent_id,
        title,
        directory: row.directory,
        time_created: row.time_created,
        time_updated: row.time_updated,
        cost: row.cost ?? 0,
        agent: row.agent ?? null,
        model: row.model ?? null,
      },
    };
  }

  private fallbackTitle(sessionId: string): string | null {
    try {
      const row = this.db
        .query<{ text: string | null }, SQLQueryBindings[]>(
          `SELECT coalesce(
             json_extract(m.data, '$.text'),
             json_extract(m.data, '$.metadata.displayText')
           ) AS text
           FROM session_message m
           WHERE m.session_id = ?
             AND m.type = 'user'
             AND trim(coalesce(
               json_extract(m.data, '$.text'),
               json_extract(m.data, '$.metadata.displayText'),
               ''
             )) <> ''
           ORDER BY m.seq ASC
           LIMIT 1`,
        )
        .get(sessionId);
      return titleFromText(row?.text);
    } catch {
      return null;
    }
  }

  async listProjects(): Promise<Project[]> {
    const rows = this.db
      .query<ProjectRow, SQLQueryBindings[]>(
        "SELECT id, worktree, name, icon_color, time_created, time_updated FROM project ORDER BY time_updated DESC",
      )
      .all();
    return rows.map((row) => this.mapProject(row));
  }

  async getProject(id: string): Promise<Project | null> {
    const row = this.db
      .query<ProjectRow, SQLQueryBindings[]>(
        "SELECT id, worktree, name, icon_color, time_created, time_updated FROM project WHERE id = ?",
      )
      .get(id);
    return row ? this.mapProject(row) : null;
  }

  async listSessions(projectId?: string): Promise<Session[]> {
    if (projectId !== undefined) {
      const rows = this.db
        .query<SessionRow, SQLQueryBindings[]>(
          `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
           FROM session_v2
           WHERE project_id = ? AND parent_id IS NULL
           ORDER BY time_updated DESC, id DESC`,
        )
        .all(projectId);
      return rows.map((row) => this.mapSession(row));
    }
    const rows = this.db
      .query<SessionRow, SQLQueryBindings[]>(
        `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
         FROM session_v2
         WHERE parent_id IS NULL
         ORDER BY time_updated DESC, id DESC`,
      )
      .all();
    return rows.map((row) => this.mapSession(row));
  }

  private buildSearchSql(scope: Scope, global: boolean) {
    const conditions: string[] = ["s.parent_id IS NULL"];
    if (!global) conditions.push("s.project_id = ?");
    const matches: string[] = ["instr(lower(coalesce(s.title, '')), ?) > 0"];
    if (scope !== "assistant") {
      matches.push(
        `EXISTS (
          SELECT 1 FROM session_message m
          WHERE m.session_id = s.id
            AND m.type = 'user'
            AND instr(lower(coalesce(json_extract(m.data, '$.text'), json_extract(m.data, '$.metadata.displayText'), '')), ?) > 0
        )`,
      );
    }
    if (scope !== "user") {
      matches.push(
        `EXISTS (
          SELECT 1 FROM session_part p
          WHERE p.session_id = s.id
            AND p.type IN ('text', 'reasoning')
            AND instr(lower(coalesce(json_extract(p.data, '$.text'), '')), ?) > 0
        )`,
      );
    }
    const where = `${conditions.join(" AND ")} AND (${matches.join(" OR ")})`;
    const select = global
      ? `SELECT s.id, s.project_id, project.name as project_name, project.worktree as project_worktree,
                s.parent_id, s.title, NULL as summary, s.directory, s.time_created, s.time_updated
         FROM session_v2 s
         LEFT JOIN project ON project.id = s.project_id`
      : `SELECT s.id, s.project_id, s.parent_id, s.title, NULL as summary, s.directory, s.time_created, s.time_updated
         FROM session_v2 s`;
    const paramCount = (global ? 0 : 1) + matches.length;
    return { where, select, paramCount };
  }

  private searchParams(scope: Scope, needle: string, projectId?: string): SQLQueryBindings[] {
    const params: SQLQueryBindings[] = [];
    if (projectId !== undefined) params.push(projectId);
    params.push(needle);
    if (scope !== "assistant") params.push(needle);
    if (scope !== "user") params.push(needle);
    return params;
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) {
      const totalRow = this.db
        .query<{ total: number }, SQLQueryBindings[]>(
          "SELECT COUNT(*) as total FROM session_v2 WHERE project_id = ? AND parent_id IS NULL",
        )
        .get(projectId);
      const rows = this.db
        .query<SessionRow, SQLQueryBindings[]>(
          `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
           FROM session_v2
           WHERE project_id = ? AND parent_id IS NULL
           ORDER BY time_updated DESC, id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(projectId, query.limit, query.offset);
      return {
        total: totalRow?.total ?? 0,
        sessions: rows.map((row) => this.mapSession(row)),
      };
    }
    const scope = query.scope ?? "all";
    const needle = qRaw.toLowerCase();
    const { where, select } = this.buildSearchSql(scope, false);
    const params = this.searchParams(scope, needle, projectId);
    const totalRow = this.db
      .query<{ total: number }, SQLQueryBindings[]>(
        `SELECT COUNT(*) as total FROM session_v2 s WHERE ${where}`,
      )
      .get(...params) as { total: number } | null;
    const rows = this.db
      .query<SessionRow, SQLQueryBindings[]>(
        `${select} WHERE ${where} ORDER BY s.time_updated DESC, s.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, query.limit, query.offset);
    return {
      total: totalRow?.total ?? 0,
      sessions: rows.map((row) => this.mapSession(row)),
    };
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) return { total: 0, sessions: [] };
    const scope = query.scope ?? "all";
    const needle = qRaw.toLowerCase();
    const { where, select } = this.buildSearchSql(scope, true);
    const params = this.searchParams(scope, needle);
    const totalRow = this.db
      .query<{ total: number }, SQLQueryBindings[]>(
        `SELECT COUNT(*) as total FROM session_v2 s WHERE ${where}`,
      )
      .get(...params) as { total: number } | null;
    const rows = this.db
      .query<SessionRow, SQLQueryBindings[]>(
        `${select} WHERE ${where} ORDER BY s.time_updated DESC, s.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, query.limit, query.offset);
    return {
      total: totalRow?.total ?? 0,
      sessions: rows.map((row) => this.mapSession(row, true)),
    };
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.db
      .query<SessionDetailRow, SQLQueryBindings[]>(
        `SELECT id, project_id, parent_id, title, directory, time_created, time_updated,
                cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write,
                agent, model, metadata
         FROM session_v2 WHERE id = ?`,
      )
      .get(sessionId);
    return row ? this.mapSessionDetail(row) : null;
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const rows = this.db
      .query<MessageRow, SQLQueryBindings[]>(
        `SELECT id, session_id, type, seq, time_created, time_updated, data
         FROM session_message
         WHERE session_id = ? AND type IN ('user', 'assistant')
         ORDER BY seq ASC, time_created ASC, id ASC`,
      )
      .all(sessionId);
    const partRows = this.db
      .query<PartRow, SQLQueryBindings[]>(
        `SELECT message_id, session_id, ordinal, type, call_id, time_created, time_updated, data
         FROM session_part
         WHERE session_id = ?
         ORDER BY message_id ASC, ordinal ASC`,
      )
      .all(sessionId);
    const partsByMessage = new Map<string, Part[]>();
    for (const row of partRows) {
      const part = partFromRow(row);
      if (!part) continue;
      const list = partsByMessage.get(row.message_id);
      if (list) list.push(part);
      else partsByMessage.set(row.message_id, [part]);
    }
    return rows.map((row, ordinal) =>
      row.type === "user"
        ? mapUserMessage(row, sessionId, ordinal)
        : mapAssistantMessage(row, sessionId, ordinal, partsByMessage),
    );
  }

  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    try {
      const rows = this.db
        .query<MessageRow, SQLQueryBindings[]>(
          `SELECT id, session_id, type, seq, time_created, time_updated, data
           FROM session_message
           WHERE session_id = ? AND type NOT IN ('user', 'assistant')
           ORDER BY seq ASC, time_created ASC, id ASC`,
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
          createdAt: rowNumber(row.time_created),
          data,
          vendorMeta: { seq: row.seq },
        };
      });
    } catch {
      return [];
    }
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    const rows = this.db
      .query<SessionRow, SQLQueryBindings[]>(
        `SELECT id, project_id, parent_id, title, NULL as summary, directory, time_created, time_updated
         FROM session_v2
         WHERE parent_id = ?
         ORDER BY time_created ASC`,
      )
      .all(sessionId);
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
      if (!hasTable("session_v2")) throw new StoreError("OpenCode v2 session table missing", 400);
      const hasMessage = hasTable("session_message");
      const hasPart = hasTable("session_part");
      const optionalSessionTables = ["session_inbox", "session_pending"].filter(hasTable);
      const childStmt = targetDb.query<{ id: string }, SQLQueryBindings[]>(
        "SELECT id FROM session_v2 WHERE parent_id = ?",
      );
      const sessionExists = targetDb.query<{ id: string }, SQLQueryBindings[]>(
        "SELECT id FROM session_v2 WHERE id = ?",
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
              if (hasPart) targetDb.query("DELETE FROM session_part WHERE session_id = ?").run(id);
              if (hasMessage) {
                targetDb.query("DELETE FROM session_message WHERE session_id = ?").run(id);
              }
              for (const table of optionalSessionTables) {
                targetDb.query(`DELETE FROM ${table} WHERE session_id = ?`).run(id);
              }
              targetDb.query("DELETE FROM session_v2 WHERE id = ?").run(id);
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

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}

function databaseHasV2(path: string): boolean {
  if (!existsSync(path)) return false;
  let db: Database | null = null;
  try {
    db = new Database(path, { readonly: true });
    return hasTables(db, ["project", "session_v2", "session_message", "session_part"]);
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

export const opencodeV2Adapter: AdapterDefinition = {
  vendor: "opencode-v2",
  label: "OpenCode (v2 schema)",
  kind: "sqlite",
  description: "OpenCode SQLite database v2 tables (session_v2, session_message, session_part)",
  aliases: ["opencode-schema-v2", "v2"],
  detect(source) {
    return source.kind === "sqlite" && databaseHasV2(source.path);
  },
  open(context) {
    return new OpenCodeV2Store(context.source);
  },
};
