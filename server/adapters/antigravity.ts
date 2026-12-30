import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  JsonObject,
  Message,
  Part,
  Project,
  Session,
  SessionPage,
  SessionQuery,
  SessionStore,
  SourceDescriptor,
  ToolPart,
} from "../core/types";
import { parseTimestamp, pathBasename } from "../core/util";
import { antigravityPayloadCodec } from "./codecs/antigravity";

type SummaryRow = {
  conversation_id: string;
  title: string | null;
  preview: string | null;
  step_count: number | null;
  last_modified_time: string | null;
  workspace_uris: string | null;
  status: string | null;
  source: string | null;
  project_id: string | null;
  agent_name: string | null;
  parent_conversation_id: string | null;
  nesting_depth: number | null;
  battle_id: string | null;
  winning_conversation_id: string | null;
  not_fully_idle: number | null;
  killed: number | null;
  last_user_input_time: string | null;
  app_data_dir: string | null;
  spawner_conversation_id: string | null;
  pinned: number | null;
  coordinator: number | null;
};

const SUMMARY_COLUMNS = `conversation_id, title, preview, step_count, last_modified_time, workspace_uris,
  status, source, project_id, agent_name, parent_conversation_id, nesting_depth, battle_id,
  winning_conversation_id, not_fully_idle, killed, last_user_input_time, app_data_dir,
  spawner_conversation_id, pinned, coordinator`;

function parseWorkspaceUris(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string" || !item) continue;
      if (item.startsWith("file://")) {
        try {
          result.push(fileURLToPath(item));
        } catch {
          try {
            result.push(decodeURIComponent(item.slice("file://".length)));
          } catch {
            result.push(item.slice("file://".length));
          }
        }
      } else {
        result.push(item);
      }
    }
    return result;
  } catch {
    return [];
  }
}

function projectIdFor(row: SummaryRow): string {
  const workspaces = parseWorkspaceUris(row.workspace_uris);
  if (workspaces.length) return workspaces[0];
  if (row.project_id && row.project_id.trim()) return row.project_id;
  return "antigravity-default";
}

function buildFtsQuery(qRaw: string, scope: string): string | null {
  const tokens = qRaw
    .split(/\s+/)
    .map((token) => token.replace(/[^\p{L}\p{N}_-]/gu, ""))
    .filter(Boolean);
  if (!tokens.length) return null;
  const terms = tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
  if (scope === "user") return `{user_body} : (${terms})`;
  if (scope === "assistant") return `{agent_body} : (${terms})`;
  return terms;
}

function looksLikeAntigravityDirectory(path: string): { root: string; summariesDb: string } | null {
  if (!existsSync(path)) return null;
  let root = path;
  try {
    if (statSync(path).isFile()) {
      root = dirname(path);
      const summariesDb = path;
      if (!summariesDb.endsWith(".db")) return null;
      return { root, summariesDb };
    }
  } catch {
    return null;
  }
  const summariesDb = join(root, "conversation_summaries.db");
  if (!existsSync(summariesDb)) return null;
  let db: Database | null = null;
  try {
    db = new Database(summariesDb, { readonly: true });
    const table = db
      .query<{ name: string }, SQLQueryBindings[]>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'conversation_summaries'",
      )
      .get();
    return table ? { root, summariesDb } : null;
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

export class AntigravityStore implements SessionStore {
  readonly id = "antigravity";
  readonly label = "Antigravity CLI";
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
    live: false,
  };

  private readonly root: string;
  private readonly summariesDbPath: string;
  private readonly conversationsDir: string;
  private readonly db: Database;
  private readonly allSummariesStmt;
  private readonly summaryByIdStmt;
  private readonly subagentsStmt;
  private readonly ftsStmt;
  private transcriptCache = new Map<string, { mtimeMs: number; messages: Message[] }>();

  constructor(source: SourceDescriptor) {
    this.source = source;
    const resolved = looksLikeAntigravityDirectory(source.path);
    if (!resolved) {
      throw new StoreError(`Antigravity directory not found or invalid at: ${source.path}`, 400);
    }
    this.root = resolved.root;
    this.summariesDbPath = resolved.summariesDb;
    this.conversationsDir = join(this.root, "conversations");
    try {
      this.db = new Database(this.summariesDbPath, { readonly: true });
    } catch (error) {
      throw new StoreError(`Failed to open Antigravity summaries database: ${String(error)}`, 500);
    }
    try {
      this.db.exec("PRAGMA busy_timeout = 5000");
    } catch {
      /* best effort */
    }
    this.allSummariesStmt = this.db.query<SummaryRow, SQLQueryBindings[]>(
      `SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries ORDER BY last_modified_time DESC`,
    );
    this.summaryByIdStmt = this.db.query<SummaryRow, SQLQueryBindings[]>(
      `SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries WHERE conversation_id = ?`,
    );
    this.subagentsStmt = this.db.query<SummaryRow, SQLQueryBindings[]>(
      `SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries
       WHERE parent_conversation_id = ?
       ORDER BY last_modified_time ASC`,
    );
    try {
      this.ftsStmt = this.db.query<{ conversation_id: string }, SQLQueryBindings[]>(
        `SELECT DISTINCT conversation_id FROM conversations_fts WHERE conversations_fts MATCH ?`,
      );
    } catch {
      this.ftsStmt = null;
    }
  }

  private projectFromId(projectId: string): Project {
    const worktree =
      projectId.startsWith("antigravity-") && projectId === "antigravity-default" ? "" : projectId;
    const name = worktree ? basename(worktree) || worktree : projectId;
    return {
      id: projectId,
      name,
      worktree,
      iconColor: null,
      createdAt: null,
      updatedAt: null,
      raw: { id: projectId, worktree, name },
    };
  }

  private mapSession(row: SummaryRow, includeProject = false): Session {
    const workspaces = parseWorkspaceUris(row.workspace_uris);
    const projectId = projectIdFor(row);
    const directory = workspaces[0] ?? null;
    const updatedAt = parseTimestamp(row.last_modified_time);
    const createdAt = parseTimestamp(row.last_user_input_time) ?? updatedAt;
    const sourceDb = join(this.conversationsDir, `${row.conversation_id}.db`);
    const title = (row.title ?? "").trim() || (row.preview ?? "").trim() || "Untitled conversation";
    const raw: JsonObject = {
      conversation_id: row.conversation_id,
      title: row.title,
      preview: row.preview,
      step_count: row.step_count,
      last_modified_time: row.last_modified_time,
      workspace_uris: row.workspace_uris,
      status: row.status,
      source: row.source,
      project_id: row.project_id,
      agent_name: row.agent_name,
      parent_conversation_id: row.parent_conversation_id,
      nesting_depth: row.nesting_depth,
      spawner_conversation_id: row.spawner_conversation_id,
    };
    return {
      id: row.conversation_id,
      projectId,
      parentId: row.parent_conversation_id?.trim() ? row.parent_conversation_id : null,
      title,
      summary: row.preview?.trim() ? row.preview : null,
      directory,
      createdAt,
      updatedAt,
      sourcePath: existsSync(sourceDb) ? sourceDb : undefined,
      projectName: includeProject ? this.projectFromId(projectId).name : undefined,
      projectWorktree: includeProject ? this.projectFromId(projectId).worktree : undefined,
      vendorMeta: {
        stepCount: row.step_count ?? 0,
        status: row.status ?? null,
        source: row.source ?? null,
        projectId: row.project_id ?? null,
        agentName: row.agent_name ?? null,
        parentConversationId: row.parent_conversation_id || null,
        spawnerConversationId: row.spawner_conversation_id || null,
        nestingDepth: row.nesting_depth ?? 0,
        battleId: row.battle_id || null,
        winningConversationId: row.winning_conversation_id || null,
        pinned: Boolean(row.pinned),
        coordinator: Boolean(row.coordinator),
        appDataDir: row.app_data_dir ?? null,
        lastUserInputTime: row.last_user_input_time ?? null,
        workspaceUris: workspaces,
      },
      raw,
    };
  }

  private performSearch(qRaw: string, scope: string): SummaryRow[] {
    const needle = qRaw.toLowerCase();
    const ftsIds = new Set<string>();
    const ftsQuery = this.ftsStmt ? buildFtsQuery(qRaw, scope) : null;
    if (ftsQuery) {
      try {
        for (const row of this.ftsStmt?.all(ftsQuery) ?? []) {
          ftsIds.add(row.conversation_id);
        }
      } catch {
        /* malformed FTS query; fall back to title/preview */
      }
    }
    const rows = this.allSummariesStmt.all();
    return rows.filter((row) => {
      if (row.parent_conversation_id && row.parent_conversation_id.trim()) return false;
      if ((row.title ?? "").toLowerCase().includes(needle)) return true;
      if ((row.preview ?? "").toLowerCase().includes(needle)) return true;
      if (ftsIds.has(row.conversation_id)) return true;
      return false;
    });
  }

  async listProjects(): Promise<Project[]> {
    const rows = this.allSummariesStmt.all();
    const groups = new Map<string, Project>();
    for (const row of rows) {
      const projectId = projectIdFor(row);
      const updatedAt = parseTimestamp(row.last_modified_time);
      const createdAt = parseTimestamp(row.last_user_input_time) ?? updatedAt;
      const existing = groups.get(projectId);
      if (!existing) {
        const project = this.projectFromId(projectId);
        project.createdAt = createdAt;
        project.updatedAt = updatedAt;
        groups.set(projectId, project);
      } else {
        if (createdAt !== null && (existing.createdAt === null || createdAt < existing.createdAt)) {
          existing.createdAt = createdAt;
        }
        if (updatedAt !== null && (existing.updatedAt === null || updatedAt > existing.updatedAt)) {
          existing.updatedAt = updatedAt;
        }
      }
    }
    return Array.from(groups.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  async getProject(id: string): Promise<Project | null> {
    const projects = await this.listProjects();
    return projects.find((project) => project.id === id) ?? this.projectFromId(id);
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    let rows: SummaryRow[];
    if (qRaw) {
      rows = this.performSearch(qRaw, query.scope ?? "all").filter(
        (row) => projectIdFor(row) === projectId,
      );
    } else {
      rows = this.allSummariesStmt
        .all()
        .filter(
          (row) =>
            projectIdFor(row) === projectId &&
            (!row.parent_conversation_id || !row.parent_conversation_id.trim()),
        );
    }
    rows.sort((a, b) => {
      const ta = parseTimestamp(a.last_modified_time) ?? 0;
      const tb = parseTimestamp(b.last_modified_time) ?? 0;
      if (tb !== ta) return tb - ta;
      return b.conversation_id.localeCompare(a.conversation_id);
    });
    const total = rows.length;
    const pageRows = rows.slice(query.offset, query.offset + query.limit);
    return { total, sessions: pageRows.map((row) => this.mapSession(row)) };
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) return { total: 0, sessions: [] };
    const rows = this.performSearch(qRaw, query.scope ?? "all");
    rows.sort((a, b) => {
      const ta = parseTimestamp(a.last_modified_time) ?? 0;
      const tb = parseTimestamp(b.last_modified_time) ?? 0;
      if (tb !== ta) return tb - ta;
      return b.conversation_id.localeCompare(a.conversation_id);
    });
    const total = rows.length;
    const pageRows = rows.slice(query.offset, query.offset + query.limit);
    return { total, sessions: pageRows.map((row) => this.mapSession(row, true)) };
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.summaryByIdStmt.get(sessionId);
    if (row) return this.mapSession(row);
    const dbPath = join(this.conversationsDir, `${sessionId}.db`);
    if (!existsSync(dbPath)) return null;
    let mtime = Date.now();
    try {
      mtime = statSync(dbPath).mtimeMs;
    } catch {
      /* ignore */
    }
    return {
      id: sessionId,
      projectId: "antigravity-default",
      parentId: null,
      title: `Conversation ${sessionId.slice(0, 8)}`,
      summary: null,
      directory: null,
      createdAt: Math.floor(mtime),
      updatedAt: Math.floor(mtime),
      sourcePath: dbPath,
      raw: { conversation_id: sessionId },
    };
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    const rows = this.subagentsStmt.all(sessionId);
    return rows.map((row) => this.mapSession(row));
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const dbPath = join(this.conversationsDir, `${sessionId}.db`);
    if (!existsSync(dbPath)) return [];
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(dbPath).mtimeMs;
    } catch {
      /* ignore */
    }
    const cached = this.transcriptCache.get(sessionId);
    if (cached && cached.mtimeMs === mtimeMs) return cached.messages;
    let db: Database | null = null;
    try {
      db = new Database(dbPath, { readonly: true });
      db.exec("PRAGMA busy_timeout = 5000");
      const rows = db
        .query<
          {
            idx: number;
            step_type: number;
            status: number;
            step_payload: Uint8Array | null;
          },
          SQLQueryBindings[]
        >("SELECT idx, step_type, status, step_payload FROM steps ORDER BY idx ASC")
        .all();
      const messages = this.decodeSteps(sessionId, rows);
      this.transcriptCache.set(sessionId, { mtimeMs, messages });
      return messages;
    } catch {
      return [];
    } finally {
      try {
        db?.close();
      } catch {
        /* ignore */
      }
    }
  }

  private decodeSteps(
    conversationId: string,
    rows: Array<{
      idx: number;
      step_type: number;
      status: number;
      step_payload: Uint8Array | null;
    }>,
  ): Message[] {
    const messages: Message[] = [];
    const toolParts = new Map<string, ToolPart>();

    for (const row of rows) {
      const payload = row.step_payload ? new Uint8Array(row.step_payload) : null;
      const decoded = antigravityPayloadCodec.decode(payload);
      const messageId = `${conversationId}:${row.idx}`;
      if (!decoded.ok) {
        messages.push({
          id: messageId,
          sessionId: conversationId,
          ordinal: messages.length,
          createdAt: null,
          updatedAt: null,
          role: "system",
          kind: "control",
          parts: [
            {
              id: `${messageId}:undecodable`,
              type: "control",
              text: `[undecodable agy step ${row.idx} type ${row.step_type}: ${decoded.error ?? "unknown error"}]`,
              raw: {
                stepType: row.step_type,
                status: row.status,
                codec: antigravityPayloadCodec.id,
                codecVersion: antigravityPayloadCodec.version,
              },
            },
          ],
          raw: {
            stepType: row.step_type,
            status: row.status,
            undecodable: true,
          },
        });
        continue;
      }

      if (decoded.kind === "user") {
        messages.push({
          id: messageId,
          sessionId: conversationId,
          ordinal: messages.length,
          createdAt: decoded.timestamp,
          updatedAt: decoded.timestamp,
          role: "user",
          kind: "message",
          parts: [
            {
              id: `${messageId}:user`,
              type: "text",
              text: decoded.text ?? "",
              createdAt: decoded.timestamp,
              updatedAt: decoded.timestamp,
            },
          ],
          raw: decoded.raw,
        });
        continue;
      }

      if (decoded.kind === "assistant") {
        const parts: Part[] = [];
        if (decoded.reasoning) {
          parts.push({
            id: `${messageId}:reasoning`,
            type: "reasoning",
            text: decoded.reasoning,
            createdAt: decoded.timestamp,
            updatedAt: decoded.timestamp,
          });
        }
        if (decoded.text) {
          parts.push({
            id: `${messageId}:text`,
            type: "text",
            text: decoded.text,
            createdAt: decoded.timestamp,
            updatedAt: decoded.timestamp,
          });
        }
        const calls = decoded.toolCalls ?? [];
        calls.forEach((call, index) => {
          const part: ToolPart = {
            id: `${messageId}:tool:${index}`,
            type: "tool",
            callId: call.callId,
            name: call.name,
            input: call.input ?? {},
            output: undefined,
            status: "pending",
            content: undefined,
            executed: false,
            state: { status: "pending", input: call.input ?? {} },
            createdAt: decoded.timestamp,
            updatedAt: decoded.timestamp,
            raw: {
              callId: call.callId,
              name: call.name,
              input: call.input,
              stepType: decoded.stepType,
            },
          };
          parts.push(part);
          if (call.callId) toolParts.set(call.callId, part);
        });
        if (!parts.length) {
          parts.push({
            id: `${messageId}:text`,
            type: "text",
            text: decoded.text ?? "",
            createdAt: decoded.timestamp,
            updatedAt: decoded.timestamp,
          });
        }
        messages.push({
          id: messageId,
          sessionId: conversationId,
          ordinal: messages.length,
          createdAt: decoded.timestamp,
          updatedAt: decoded.timestamp,
          role: "assistant",
          kind: "message",
          parts,
          raw: decoded.raw,
        });
        continue;
      }

      if (decoded.kind === "tool") {
        const calls = decoded.toolCalls ?? [];
        if (!calls.length) {
          continue;
        }
        const unmatched: ToolPart[] = [];
        for (const call of calls) {
          const existing = call.callId ? toolParts.get(call.callId) : undefined;
          const status = decoded.statusLabel;
          if (existing) {
            const state =
              existing.state && typeof existing.state === "object" ? existing.state : {};
            existing.output = decoded.output;
            existing.status = status;
            existing.content = decoded.output;
            existing.executed = true;
            existing.state = {
              ...state,
              status,
              output: decoded.output,
              content: decoded.output,
              title: decoded.action ?? decoded.summary ?? state.title,
            };
            if (decoded.summary) (existing as Record<string, unknown>).summary = decoded.summary;
            if (decoded.action) (existing as Record<string, unknown>).action = decoded.action;
          } else {
            unmatched.push({
              id: `${messageId}:tool:${unmatched.length}`,
              type: "tool",
              callId: call.callId,
              name: call.name,
              input: call.input ?? {},
              output: decoded.output,
              status,
              content: decoded.output,
              executed: true,
              state: {
                status,
                input: call.input ?? {},
                output: decoded.output,
                content: decoded.output,
                title: decoded.action ?? decoded.summary ?? undefined,
              },
              createdAt: decoded.timestamp,
              updatedAt: decoded.timestamp,
              raw: {
                callId: call.callId,
                name: call.name,
                stepType: decoded.stepType,
                status: decoded.status,
              },
            });
          }
        }
        if (unmatched.length) {
          messages.push({
            id: messageId,
            sessionId: conversationId,
            ordinal: messages.length,
            createdAt: decoded.timestamp,
            updatedAt: decoded.timestamp,
            role: "tool",
            kind: "message",
            parts: unmatched,
            raw: decoded.raw,
          });
        }
      }
    }

    messages.forEach((message, index) => {
      message.ordinal = index;
    });
    return messages;
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}

export const antigravityAdapter: AdapterDefinition = {
  vendor: "antigravity",
  label: "Antigravity CLI",
  description: "Antigravity CLI conversation summaries SQLite + protobuf conversation DBs",
  aliases: ["agy", "antigravity-cli"],
  detect(source) {
    if (source.kind !== "directory" && source.kind !== "custom") {
      if (!(source.kind === "sqlite" && source.path.endsWith("conversation_summaries.db")))
        return false;
    }
    return Boolean(looksLikeAntigravityDirectory(source.path));
  },
  open(context) {
    return new AntigravityStore(context.source);
  },
};

export { parseWorkspaceUris };
