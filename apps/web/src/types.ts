import type { SavedListItemKind } from "@archive-chat/shared/archive";

export type Json = Record<string, unknown>;

export interface Capabilities {
  write?: boolean;
  delete?: boolean;
  events?: boolean;
  vacuum?: boolean;
  checkpoint?: boolean;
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
  archived?: boolean;
  trashed?: boolean;
  lifecycle?: string;
  note?: string | null;
  tags?: string[];
  provenance?: Json;
  createdAt?: string;
  updatedAt?: string;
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

export interface SavedListItemRecord {
  id: string;
  listId: string;
  kind: SavedListItemKind;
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
