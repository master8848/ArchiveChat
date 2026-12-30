export type JsonObject = Record<string, unknown>;

export type SourceKind = "sqlite" | "directory" | "jsonl-dir" | "custom";

export type SourceDescriptor = {
  kind: SourceKind;
  path: string;
  [key: string]: unknown;
};

export type Capabilities = {
  read: boolean;
  write: boolean;
  delete: boolean;
  search: boolean;
  subagents: boolean;
  toolCalls: boolean;
  images: boolean;
  events: boolean;
  vacuum: boolean;
  checkpoint: boolean;
  live: boolean;
};

export type Project = {
  id: string;
  name: string;
  worktree: string;
  iconColor: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  raw?: JsonObject;
};

export type SessionBranch = {
  id: string;
  leafId: string;
  createdAt: number | null;
  eventCount: number;
  messages: Message[];
};

export type Session = {
  id: string;
  projectId: string | null;
  parentId: string | null;
  title: string | null;
  summary: string | null;
  directory: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  sourcePath?: string;
  vendorMeta?: JsonObject;
  branches?: SessionBranch[];
  projectName?: string | null;
  projectWorktree?: string | null;
  raw?: JsonObject;
};

export type PartBase = {
  id: string;
  ordinal?: number;
  createdAt?: number | null;
  updatedAt?: number | null;
  raw?: JsonObject;
  [key: string]: unknown;
};

export type TextPart = PartBase & {
  type: "text";
  text: string;
};

export type ReasoningPart = PartBase & {
  type: "reasoning";
  text: string;
};

export type ToolPart = PartBase & {
  type: "tool";
  callId?: string | null;
  name: string;
  input?: unknown;
  output?: unknown;
  status?: string | null;
  content?: unknown;
  executed?: boolean | null;
  state?: JsonObject;
};

export type FilePart = PartBase & {
  type: "file";
  filename?: string | null;
  mime?: string | null;
  mimeType?: string | null;
  url?: string | null;
  filenameFallback?: string | null;
  hasImage?: boolean;
  hasAttachments?: boolean;
};

export type AttachmentPart = PartBase & {
  type: "attachment";
  filename?: string | null;
  mime?: string | null;
  mimeType?: string | null;
  url?: string | null;
  hasImage?: boolean;
};

export type ControlPart = PartBase & {
  type: "step" | "patch" | "snapshot" | "control" | "compaction" | "agent" | "retry";
  text?: string;
  summary?: string;
  hash?: string;
  files?: string[];
  [key: string]: unknown;
};

export type UnknownPart = PartBase & {
  type: string;
};

export type Part =
  TextPart | ReasoningPart | ToolPart | FilePart | AttachmentPart | ControlPart | UnknownPart;

export type Message = {
  id: string;
  sessionId: string;
  parentId?: string | null;
  ordinal: number;
  createdAt: number | null;
  updatedAt: number | null;
  role: string | null;
  kind: string;
  modelId?: string | null;
  providerId?: string | null;
  agent?: string | null;
  cost?: number | null;
  tokens?: unknown;
  parts: Part[];
  title?: string | null;
  summary?: string | null;
  directory?: string | null;
  raw?: JsonObject;
};

export type Scope = "all" | "user" | "assistant";

export type PageQuery = {
  page: number;
  limit: number;
  offset: number;
};

export type SessionQuery = PageQuery & {
  q?: string;
  scope?: Scope;
};

export type SessionPage = {
  total: number;
  sessions: Session[];
};

export type DbInfo = {
  size: number;
  pageSize: number;
  pageCount: number;
  freelistPages: number;
  reclaimableBytes: number;
  autoVacuum: number;
  journalMode: string;
  walSize: number;
};

export type EventLogInfo = {
  available: boolean;
  events: number;
  aggregates: number;
  orphanedAggregates: number;
  orphanedEvents: number;
};

export type PurgeEventsResult = {
  aggregates: number;
  events: number;
};

export type VacuumResult = {
  ok: boolean;
  mode: string;
  info?: DbInfo;
  sizeBefore?: number;
  sizeAfter?: number;
};

export type ImagePayload = {
  data: Uint8Array;
  mime: string;
};

export type ExportDocument = {
  schemaVersion: 1;
  vendor: string;
  source: SourceDescriptor;
  exportedAt: string;
  project: Project | null;
  session: Session;
  messages: Message[];
  subagents: SubagentExport[];
  attachments: ExportAttachment[];
  vendorMeta: JsonObject;
  branches: SessionBranch[];
};

export type SubagentExport = {
  session: Session;
  messages: Message[];
  subagents: SubagentExport[];
  attachments?: ExportAttachment[];
};

export type ExportAttachment = {
  id: string;
  sessionId: string;
  messageId: string;
  partId: string;
  type: string;
  filename?: string | null;
  mime?: string | null;
  size?: number;
  dataUri?: string;
};

export type AdapterDefinition = {
  vendor: string;
  label: string;
  description?: string;
  aliases?: string[];
  detect?: (source: SourceDescriptor) => boolean | Promise<boolean>;
  open: (context: {
    source: SourceDescriptor;
    write: boolean;
    options?: Record<string, unknown>;
  }) => Promise<SessionStore> | SessionStore;
};

export type AdapterContext = {
  source: SourceDescriptor;
  write: boolean;
  options?: Record<string, unknown>;
};

export type SessionStore = {
  id: string;
  label: string;
  source: SourceDescriptor;
  capabilities: Capabilities;

  listProjects(): Promise<Project[]>;
  getProject?(id: string): Promise<Project | null>;
  listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage>;
  searchSessions(query: SessionQuery): Promise<SessionPage>;
  getSession(sessionId: string): Promise<Session | null>;
  getTranscript(sessionId: string): Promise<Message[]>;
  listSubagents(sessionId: string): Promise<Session[]>;
  getPartImage?(partId: string): Promise<ImagePayload | null>;

  createProject?(fields: JsonObject): Promise<{ id: string }>;
  updateProject?(id: string, fields: JsonObject): Promise<number>;
  deleteProject?(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }>;

  createSession?(fields: JsonObject): Promise<{ id: string }>;
  updateSession?(id: string, fields: JsonObject): Promise<number>;
  deleteSession?(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }>;

  createMessage?(sessionId: string, fields: JsonObject): Promise<{ id: string }>;
  updateMessage?(id: string, fields: JsonObject): Promise<number>;
  deleteMessage?(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }>;

  createPart?(messageId: string, fields: JsonObject): Promise<{ id: string }>;
  updatePart?(id: string, fields: JsonObject): Promise<number>;
  deletePart?(id: string): Promise<{ deleted: number; purged: PurgeEventsResult }>;

  bulkDelete?(
    projectIds: string[],
    sessionIds: string[],
  ): Promise<{
    deletedProjects: number;
    deletedSessions: number;
    purged: PurgeEventsResult;
  }>;

  getDbInfo?(): Promise<DbInfo>;
  eventLogInfo?(): Promise<EventLogInfo>;
  purgeEvents?(): Promise<PurgeEventsResult>;
  vacuum?(mode: string, mb?: number): Promise<VacuumResult>;
  checkpoint?(): Promise<{
    ok: boolean;
    busy: number;
    logPages: number;
    checkpointedPages: number;
    walSize: number;
  }>;

  close?(): void;
};

export type PayloadCodec<Raw = unknown, Decoded = unknown> = {
  id: string;
  version: number;
  decode(raw: Raw, context?: JsonObject): Decoded;
  encode?(decoded: Decoded): Raw;
};
