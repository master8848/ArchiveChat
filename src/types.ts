export type Json = Record<string, unknown>;

export interface Capabilities {
  write?: boolean;
  delete?: boolean;
  events?: boolean;
  vacuum?: boolean;
  checkpoint?: boolean;
  evict?: boolean;
  evictAlpha?: boolean;
  [key: string]: unknown;
}

export interface SourceRegistration {
  id: string;
  vendor?: string;
  label?: string;
  kind?: string;
  path?: string;
  available?: boolean;
  isDefault?: boolean;
  readOnly?: boolean;
  error?: string;
  capabilities?: Capabilities;
}

export interface ConfigResponse {
  write?: boolean;
  vendor?: string;
  label?: string;
  capabilities?: Capabilities;
  version?: string;
  sourceId?: string | null;
  theme?: string;
  sources?: SourceRegistration[];
  library?: { available?: boolean; dbPath?: string; packs?: number; sessions?: number; assets?: number } | null;
}

export interface Project {
  raw: Json;
  id: string;
  name: string;
  worktree: string;
  parentId?: string | null;
  adapter?: string | null;
  iconColor: string | null;
  updatedAt: number | null;
  byteSize?: number;
}

export interface ProjectSession {
  raw: Json;
  id: string;
  projectId: string | null;
  parentId?: string | null;
  projectName: string | null;
  projectWorktree: string | null;
  title: string;
  updatedAt: number | null;
  hasSummary: boolean;
  starred: boolean;
  pinned: boolean;
  tags: string[];
  lifecycle: string | null;
  hidden: boolean;
  trashed: boolean;
  importId?: string | null;
  byteSize?: number;
}

export interface NormalizedMessage {
  raw: Json;
  _type: "message" | "subagent";
  id: string;
  ordinal?: number;
  role: string | null;
  title?: string;
  summary?: unknown;
  model: string | null;
  timestamp: number | null;
  cost: unknown;
  tokens: number | null;
  parts: Record<string, unknown>[];
}

export interface NormalizedEvent extends Json {
  _type: "event";
  id: string;
  ordinal?: number;
  timestamp: number | null;
}

export interface SessionDetail {
  payload: Json;
  session: Json;
  title: string;
  updatedAt: number | null;
  messages: NormalizedMessage[];
  events: NormalizedEvent[];
  branches: Json[];
}

export interface SessionMetadata {
  logicalSessionId?: string;
  id?: string;
  starred?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  trashed?: boolean;
  lifecycle?: string;
  note?: string | null;
  tags?: string[];
  provenance?: Json;
  createdAt?: string;
  updatedAt?: string;
}

export interface ArchivePack {
  id: string;
  filename?: string;
  profile?: string;
  vendors?: string[];
  projectCount?: number;
  sessionCount?: number;
  messageCount?: number;
  eventCount?: number;
  assetCount?: number;
  byteSize?: number;
  importedAt?: string;
  origin?: string;
  retentionUntil?: string | null;
  [key: string]: unknown;
}

export interface ArchiveStats {
  packs?: number;
  packCount?: number;
  sessions?: number;
  assets?: number;
  messages?: number;
  events?: number;
  projects?: number;
  bytes?: number;
  diskBytes?: number;
  dbSizeBytes?: number;
  assetsBytes?: number;
}

export interface ArchivesResponse {
  packs: ArchivePack[];
  stats?: ArchiveStats | null;
}

export interface CleanupRules {
  toolCalls?: string;
  reasoning?: string;
  subagents?: {
    collapseTranscript?: boolean;
    dropEvents?: boolean;
    reasoning?: string;
    toolCalls?: string;
    keepNested?: boolean;
  };
  assets?: { gcUnreferenced?: boolean };
  scope?: {
    projectIds?: string[];
    vendors?: string[];
    sessionIds?: string[];
    tags?: string[];
    olderThanDays?: number;
    rootOnly?: boolean;
    includeSubagents?: boolean;
  };
  [key: string]: unknown;
}

export interface CleanupPreset {
  id: string;
  name: string;
  description?: string;
  version: number;
  rules: CleanupRules;
  builtin?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CleanupPreview {
  before?: { sessions?: number; messages?: number; bytes?: number; events?: number; assets?: number };
  after?: { sessions?: number; messages?: number; bytes?: number; events?: number; assets?: number };
  removed?: {
    toolCalls?: number;
    reasoning?: number;
    assets?: number;
    events?: number;
    messages?: number;
    subagentMessages?: number;
  };
  operations?: string[];
  [key: string]: unknown;
}

export interface MovePreflight {
  eligibleRoots?: string[];
  counts?: { sessions?: number; messages?: number; events?: number; bytes?: number };
  skipped?: { sessionId: string; reason: string }[];
  entries?: {
    rootId: string;
    eligible: boolean;
    reason?: string;
    title?: string | null;
    active?: boolean;
    createdAt?: number | null;
    updatedAt?: number | null;
  }[];
  [key: string]: unknown;
}

export interface JobRecord {
  id: string;
  type: string;
  status: "queued" | "running" | "completed" | "failed" | "canceled" | "stalled" | string;
  progress: number;
  total: number;
  message?: string;
  error?: string | null;
  payload?: Json;
  result?: Json | null;
  createdAt?: string;
  startedAt?: string;
  updatedAt?: string;
  completedAt?: string;
  canceledAt?: string;
  settledAt?: string | null;
}

export interface RetentionResponse {
  settings: { days: number; retentionDays?: number };
  records: Json[];
  packs: ArchivePack[];
}

export interface AuditRecord {
  id?: string;
  targetPackId?: string;
  sourceId?: string;
  sessionId?: string;
  action?: string;
  status?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface CollectionPolicy {
  id: string;
  name: string;
  rules: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface TagRecord {
  id?: string;
  name: string;
  color?: string | null;
  [key: string]: unknown;
}

export interface SavedListItemRecord {
  id: string;
  listId: string;
  kind: "chat" | "message";
  chatId: string;
  messageId: string | null;
  label: string;
  addedAt: string;
}

export interface SavedListRecord {
  id: string;
  name: string;
  pinned: boolean;
  parentId?: string | null;
  items: SavedListItemRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface SmartListRecord {
  id: string;
  name: string;
  pinned: boolean;
  tokens: Json[];
  freeText: string;
  includeCold: boolean;
  tagMatchMode: "all" | "any";
  createdAt: string;
  updatedAt: string;
}

export interface PluginFormat {
  id: string;
  label?: string;
  extension?: string;
  mime?: string;
  build: (ctx: Record<string, unknown>) => string | Blob | Promise<string | Blob>;
}

export interface PluginAction {
  id: string;
  label: string;
  danger?: boolean;
  write?: boolean;
  handler: (ctx: Record<string, unknown>) => unknown;
}

export interface PluginInfo {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
}

export interface StatusState {
  label?: string;
  current?: number;
  total?: number;
  notice?: boolean;
  jobId?: string;
}
