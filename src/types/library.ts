import type { CleanupRules } from '../types';

export type ImportStatus = 'running' | 'completed' | 'partial' | 'failed' | 'canceled' | 'stalled';

export type ImportMode = 'copy' | 'clear';

export type ImportUnit = 'days' | 'hours';

export type ImportTimeBasis = 'updated' | 'created';

export type ImportWindow = {
  value: number;
  unit: ImportUnit;
};

export type ImportSelectionMode = 'all' | 'chats' | 'last' | 'before';

export type ImportSelection = {
  mode?: ImportSelectionMode;
  sessionIds?: string[];
  last?: ImportWindow;
  before?: ImportWindow;
  after?: number;
  beforeAt?: number;
  timeBasis?: ImportTimeBasis;
};

export type ImportRecord = {
  id: string;
  packId?: string | null;
  sourceId?: string | null;
  vendor: string;
  mode: ImportMode;
  status: ImportStatus;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  updatedAt?: string | null;
  jobId?: string | null;
  totalCount: number;
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  attemptCount: number;
  options?: Record<string, unknown>;
  error?: unknown;
  result?: unknown;
};

export type ImportSelectionBody = {
  sourceId?: string | null;
  mode?: ImportMode;
  sessionIds?: string[];
  selection?: ImportSelection;
  newerThan?: ImportWindow;
  olderThan?: ImportWindow;
  after?: number;
  before?: number;
  timeBasis?: ImportTimeBasis;
  presetId?: string;
  rules?: CleanupRules;
  includeSubagents?: boolean;
  confirmIrreversible?: boolean;
  dryRun?: boolean;
  async?: boolean;
};

export type LibraryPruneClass =
  | 'thinking'
  | 'tool_call'
  | 'tool_output'
  | 'subagent_detail'
  | 'subagent_clear';

export type LibraryPruneScope = {
  sessionIds?: string[];
  logicalSessionIds?: string[];
  projectIds?: string[];
  tagNames?: string[];
  searchIds?: string[];
  messageIds?: string[];
  partIds?: string[];
};

export type LibraryPruneRequest = {
  classes: LibraryPruneClass[];
  scope?: LibraryPruneScope;
  preview?: boolean;
};

export type LibraryPruneResult = {
  classes: LibraryPruneClass[];
  preview: boolean;
  matchedParts: number;
  prunedParts: number;
  affectedMessages: number;
  affectedSessions: number;
};

export type LibrarySearchRole = 'all' | 'user' | 'assistant' | 'tools' | 'thinking';

export type LibrarySearchRequest = {
  q?: string;
  query?: string;
  role?: LibrarySearchRole;
  roles?: Array<'user' | 'assistant' | 'tools' | 'thinking'>;
  scopes?: Array<'user' | 'assistant' | 'tools' | 'thinking'>;
  scope?: 'all' | 'title' | 'user' | 'assistant' | 'tools' | 'thinking';
  provider?: string | string[];
  vendor?: string | string[];
  projectId?: string;
  projectIds?: string[];
  sessionIds?: string[];
  tags?: string[];
  excludeTags?: string[];
  tagMatchMode?: 'all' | 'any';
  before?: string | number;
  after?: string | number;
  pinned?: boolean;
  hasAssets?: boolean;
  hasSubagent?: boolean;
  ascii?: boolean;
  hidden?: boolean;
  includeHidden?: boolean;
  page?: number;
  limit?: number;
  tokens?: Array<Record<string, unknown>>;
  freeText?: string;
};

export type LibrarySearchHit = {
  sessionId: string;
  logicalId?: string | null;
  messageId: string;
  partId?: string | null;
  role: string;
  kind?: string;
  partTypes?: string[];
  snippet: string;
  snippetData?: {
    text: string;
    html: string;
    ranges: Array<{ start: number; end: number }>;
  };
  timestamp?: number | null;
  projectId?: string | null;
  projectName?: string | null;
  title?: string | null;
  provider?: string | null;
  vendor?: string | null;
  pinned?: boolean;
  hidden?: boolean;
};

export type LibrarySearchResult = {
  hits: LibrarySearchHit[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
};

export type LibraryStats = {
  packs: number;
  projects: number;
  sessions: number;
  messages: number;
  events: number;
  assets: number;
  dbPath: string;
  dbSizeBytes: number;
};
