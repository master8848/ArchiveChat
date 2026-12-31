export type JsonObject = Record<string, unknown>;

export type SourceKind = "sqlite" | "directory" | "jsonl-dir" | "archive" | "library" | "custom";

export type Source =
  | { kind: "sqlite"; path: string; schemaHint?: "v1" | "v2" | "auto" }
  | { kind: "directory"; path: string }
  | { kind: "jsonl-dir"; path: string }
  | { kind: "archive"; path: string }
  | { kind: "library"; path?: string }
  | { kind: "custom"; path: string; adapter: string };

export type SourceDescriptor = {
  kind: SourceKind;
  path: string;
  schemaHint?: "v1" | "v2" | "auto";
  adapter?: string;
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
  parentId?: string | null;
  iconColor: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  adapter?: string | null;
  sourceId?: string | null;
  vendorMeta?: JsonObject;
  raw?: JsonObject;
  logicalId?: string;
  provenance?: JsonObject;
  sessionCount?: number;
  byteSize?: number;
};

export type SessionBranch = {
  id: string;
  leafId: string;
  createdAt: number | null;
  eventCount: number;
  messages: Message[];
};

export type SessionLifecycle = "imported" | "hidden" | "trashed" | "purged";

export type Session = {
  id: string;
  projectId: string | null;
  parentId: string | null;
  parentCallId?: string | null;
  relation?: string | null;
  status?: string | null;
  vendor?: string;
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
  logicalId?: string;
  lifecycle?: SessionLifecycle;
  hidden?: boolean;
  trashed?: boolean;
  starred?: boolean;
  pinned?: boolean;
  tags?: string[];
  provenance?: JsonObject;
  importId?: string | null;
  byteSize?: number;
};

export type SessionEvent = {
  id: string;
  sessionId: string;
  ordinal: number;
  kind: string;
  createdAt: number | null;
  data: JsonObject;
  vendorMeta?: JsonObject;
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
  error?: unknown;
  executed?: boolean | null;
  state?: JsonObject;
};

export type FilePart = PartBase & {
  type: "file";
  assetId?: string | null;
  name?: string | null;
  filename?: string | null;
  mime?: string | null;
  mimeType?: string | null;
  size?: number | null;
  sha256?: string | null;
  path?: string | null;
  url?: string | null;
  filenameFallback?: string | null;
  hasImage?: boolean;
  hasAttachments?: boolean;
};

export type AttachmentPart = PartBase & {
  type: "attachment";
  assetId?: string | null;
  name?: string | null;
  filename?: string | null;
  mime?: string | null;
  mimeType?: string | null;
  size?: number | null;
  sha256?: string | null;
  path?: string | null;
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
  | TextPart
  | ReasoningPart
  | ToolPart
  | FilePart
  | AttachmentPart
  | ControlPart
  | UnknownPart;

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
  usage?: JsonObject | null;
  parts: Part[];
  title?: string | null;
  summary?: string | null;
  directory?: string | null;
  vendorMeta?: JsonObject;
  raw?: JsonObject;
};

export type Transcript = {
  session: Session;
  events: SessionEvent[];
  messages: Message[];
  branches: SessionBranch[];
  subagents: Session[];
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
  includeHidden?: boolean;
  includeTrashed?: boolean;
  includePurged?: boolean;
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
  events?: SessionEvent[];
  subagents: SubagentExport[];
  attachments: ExportAttachment[];
  vendorMeta: JsonObject;
  branches: SessionBranch[];
};

export type SubagentExport = {
  session: Session;
  messages: Message[];
  events?: SessionEvent[];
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
  sha256?: string;
  dataUri?: string;
};

export type MbsksaccProfile = "readable" | "compact";
export type MbsksaccContainer = "zip" | "tar.xz";
export type MbsksaccScope = "session" | "library";

export type MbsksaccCompression = {
  codec: "deflate" | "xz";
  level?: number;
  preset?: string;
};

export type CanonicalProject = {
  id: string;
  name: string;
  worktree: string;
  iconColor?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  vendorMeta?: JsonObject;
  logicalId?: string;
  provenance?: JsonObject;
};

export type CanonicalSession = {
  type: "session";
  id: string;
  projectId: string | null;
  parentId: string | null;
  parentCallId?: string | null;
  relation?: string | null;
  title: string | null;
  summary?: string | null;
  directory?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  status?: string | null;
  vendor: string;
  sourcePath?: string;
  vendorMeta?: JsonObject;
  logicalId?: string;
  lifecycle?: SessionLifecycle;
  hidden?: boolean;
  trashed?: boolean;
  starred?: boolean;
  pinned?: boolean;
  tags?: string[];
  provenance?: JsonObject;
};

export type CanonicalEvent = {
  type: "event";
  id: string;
  sessionId?: string;
  ordinal: number;
  kind: string;
  createdAt: string | null;
  data: JsonObject;
  vendorMeta?: JsonObject;
};

export type CanonicalPart =
  | { type: "text"; id?: string; text: string; vendorMeta?: JsonObject }
  | { type: "reasoning"; id?: string; text: string; vendorMeta?: JsonObject }
  | {
      type: "tool";
      id?: string;
      callId?: string | null;
      name: string;
      input?: unknown;
      output?: unknown;
      status?: string | null;
      content?: unknown;
      error?: unknown;
      vendorMeta?: JsonObject;
    }
  | {
      type: "file" | "attachment";
      id?: string;
      assetId?: string | null;
      name?: string | null;
      mime?: string | null;
      size?: number | null;
      sha256?: string | null;
      path?: string | null;
      vendorMeta?: JsonObject;
    }
  | {
      type: "patch" | "step" | "snapshot" | "control" | "compaction" | "agent" | "retry";
      id?: string;
      text?: string;
      summary?: string;
      hash?: string;
      files?: string[];
      data?: JsonObject;
      vendorMeta?: JsonObject;
    }
  | { type: string; id?: string; [key: string]: unknown };

export type CanonicalMessage = {
  type: "message";
  id: string;
  sessionId?: string;
  parentId: string | null;
  ordinal: number;
  role: string | null;
  kind: string;
  modelId?: string | null;
  providerId?: string | null;
  agent?: string | null;
  usage?: JsonObject | null;
  createdAt: string | null;
  updatedAt: string | null;
  parts: CanonicalPart[];
  vendorMeta?: JsonObject;
};

export type ManifestProjectIndex = {
  id: string;
  name: string;
  worktree: string;
  sessionCount: number;
};

export type ManifestSessionIndex = {
  id: string;
  projectId: string | null;
  parentId: string | null;
  title: string | null;
  vendor: string;
  path: string;
  messageCount: number;
  eventCount: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export type ManifestAssetIndex = {
  sha256: string;
  path: string;
  mime: string;
  size: number;
  name?: string | null;
};

export type CleanupToolMode = "keep_full" | "summary_only" | "drop_output" | "drop";

export type CleanupRules = {
  toolCalls?: CleanupToolMode;
  reasoning?: "keep" | "drop";
  subagents?: {
    reasoning?: "keep" | "drop";
    toolCalls?: CleanupToolMode;
    collapseTranscript?: boolean;
    dropEvents?: boolean;
    keepNested?: boolean;
  };
  assets?: {
    gcUnreferenced?: boolean;
  };
  scope?: {
    projectIds?: string[];
    vendors?: string[];
    sessionIds?: string[];
    tags?: string[];
    olderThanDays?: number;
    rootOnly?: boolean;
    includeSubagents?: boolean;
  };
};

export type CleanupTransformSummary = {
  presetId: string;
  presetName?: string;
  presetVersion: number;
  appliedAt: string;
  operations: string[];
  counts: {
    toolCalls: number;
    reasoning: number;
    messages: number;
    events: number;
    assets: number;
    subagentMessages: number;
  };
  beforeBytes: number;
  afterBytes: number;
  removedBytes: number;
  sourceSnapshotHash: string;
};

export type MbsksaccManifest = {
  format: "mbsksacc";
  formatVersion: 1;
  schemaVersion: 1;
  profile: MbsksaccProfile;
  container: MbsksaccContainer;
  compression: MbsksaccCompression;
  scope: MbsksaccScope;
  exportedAt: string;
  exporter: { name: string; version: string };
  source: {
    vendors: string[];
    kind: string;
  };
  counts: {
    projects: number;
    sessions: number;
    messages: number;
    events?: number;
    assets: number;
  };
  index: {
    projects: ManifestProjectIndex[];
    sessions: ManifestSessionIndex[];
    assets: ManifestAssetIndex[];
  };
  cleanup?: CleanupTransformSummary;
  provenance?: JsonObject;
};

export type ArchivePackEntry = {
  path: string;
  data: Uint8Array;
  compress?: boolean;
};

export type LibraryPackRecord = {
  id: string;
  hash: string;
  filename: string;
  profile: MbsksaccProfile;
  container: MbsksaccContainer;
  formatVersion: number;
  schemaVersion: number;
  scope: MbsksaccScope;
  vendors: string[];
  projectCount: number;
  sessionCount: number;
  messageCount: number;
  eventCount: number;
  assetCount: number;
  byteSize: number;
  importedAt: string;
  sourceMeta: JsonObject;
  origin?: string;
  cleanup?: CleanupTransformSummary | null;
  deletedAt?: string | null;
  importId?: string | null;
};

export type ImportStatus = "running" | "completed" | "partial" | "failed" | "canceled" | "stalled";

export type LibraryImportRecord = {
  id: string;
  sourceId: string | null;
  vendor: string;
  mode: "copy" | "clear";
  status: ImportStatus;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  jobId: string | null;
  packId: string | null;
  totalCount: number;
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  attemptCount: number;
  options: JsonObject;
  optionsJson: string;
  error: JsonObject | null;
  errorJson: JsonObject | null;
  result: JsonObject | null;
  resultJson: JsonObject | null;
  updatedAt: string;
};

export type LibraryImportCreateInput = {
  id?: string;
  sourceId?: string | null;
  vendor: string;
  mode: "copy" | "clear";
  status?: ImportStatus;
  createdAt?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  jobId?: string | null;
  packId?: string | null;
  totalCount?: number;
  importedCount?: number;
  failedCount?: number;
  skippedCount?: number;
  attemptCount?: number;
  options?: JsonObject;
  errorJson?: JsonObject | null;
  resultJson?: JsonObject | null;
  updatedAt?: string;
};

export type LibraryImportPatch = Partial<{
  sourceId: string | null;
  vendor: string;
  mode: "copy" | "clear";
  status: ImportStatus;
  startedAt: string | null;
  completedAt: string | null;
  jobId: string | null;
  packId: string | null;
  totalCount: number;
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  attemptCount: number;
  options: JsonObject;
  errorJson: JsonObject | null;
  resultJson: JsonObject | null;
  error: JsonObject | null;
  result: JsonObject | null;
  updatedAt: string;
}>;

export type LibraryImportDeleteResult = {
  deleted: boolean;
  importId: string;
  packs: number;
  sessions: number;
  messages: number;
  parts: number;
  events: number;
  projects: number;
  assets: number;
};

export type SessionMutationResult = {
  updated?: number;
  deleted?: number;
  sessionId?: string | null;
  projectId?: string | null;
  messageId?: string | null;
  sessions?: number;
  messages?: number;
  parts?: number;
  events?: number;
  metadata?: number;
  tags?: number;
  assets?: number;
};

export type LibraryPrunePartClass = "thinking" | "tool_call" | "tool_output";

export type LibraryPruneClass =
  | LibraryPrunePartClass
  | "subagent_detail"
  | "subagent_clear";

export type LibraryPruneSubagentClass = "subagent_detail" | "subagent_clear";

export type LibraryPruneScope = {
  sessionIds?: string[];
  projectIds?: string[];
  tagNames?: string[];
  logicalSessionIds?: string[];
  searchIds?: string[];
  messageIds?: string[];
  partIds?: string[];
};

export type LibraryPruneRequest = {
  classes?: LibraryPruneClass[];
  scope?: LibraryPruneScope;
  preview?: boolean;
};

export type LibraryPruneResult = {
  matchedParts: number;
  affectedMessages: number;
  affectedSessions: number;
  prunedParts: number;
  preview: boolean;
  byClass: Record<LibraryPrunePartClass, number>;
};

export type LibraryTaskProgress = {
  progress?: number;
  total?: number;
  message?: string;
};

export type LibraryTaskHooks = {
  onProgress?: (update: LibraryTaskProgress) => void | Promise<void>;
  isCanceled?: () => boolean;
  throwIfCanceled?: () => void;
};

export type LibrarySearchScope = "user" | "assistant" | "tools" | "thinking";

export type LibrarySearchRequest = {
  q?: string;
  query?: string;
  scopes?: LibrarySearchScope[];
  roles?: LibrarySearchScope[];
  scope?: "all" | "title" | LibrarySearchScope;
  provider?: string | string[];
  vendor?: string | string[];
  projectId?: string;
  projectIds?: string[];
  tags?: string[];
  excludeTags?: string[];
  lists?: string[];
  listIds?: string[];
  tagMatchMode?: "all" | "any";
  before?: string | number;
  after?: string | number;
  pinned?: boolean;
  hasAssets?: boolean;
  hasSubagent?: boolean;
  ascii?: boolean;
  includeHidden?: boolean;
  includeTrashed?: boolean;
  includePurged?: boolean;
  page?: number;
  limit?: number;
  tokens?: JsonObject[];
};

export type LibrarySearchSnippet = {
  text: string;
  html: string;
  ranges: Array<{ start: number; end: number }>;
};

export type LibrarySearchHit = {
  sessionId: string;
  logicalId?: string;
  chatMessageId?: string;
  messageId: string;
  partId?: string;
  role: string | null;
  kind: string;
  snippet: string;
  matchRanges: Array<{ start: number; end: number }>;
  snippetData: LibrarySearchSnippet;
  timestamp: number | null;
  projectId: string | null;
  projectName: string | null;
  title: string | null;
  provider: string | null;
  providerId?: string | null;
  vendor: string;
  partTypes: string[];
};

export type LibrarySearchResult = {
  hits: LibrarySearchHit[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
};

export type ValidationIssue = {
  severity: "warning" | "error";
  code: string;
  message: string;
  sessionId?: string;
  entry?: string;
  line?: number;
  recordIndex?: number;
};

export type LibraryTag = {
  id: string;
  name: string;
  color: string | null;
  createdAt: string;
};

export type SavedListItemRecord = {
  id: string;
  listId: string;
  kind: import("@archive-chat/shared/archive").SavedListItemKind;
  chatId: string;
  messageId: string | null;
  label: string;
  addedAt: string;
};

export type SavedListRecord = {
  id: string;
  name: string;
  pinned: boolean;
  parentId?: string | null;
  items: SavedListItemRecord[];
  createdAt: string;
  updatedAt: string;
};

export type SmartListRecord = {
  id: string;
  name: string;
  pinned: boolean;
  tokens: JsonObject[];
  freeText: string;
  includeCold: boolean;
  tagMatchMode: "all" | "any";
  createdAt: string;
  updatedAt: string;
};

export type LibrarySessionMetadata = {
  logicalSessionId: string;
  starred: boolean;
  pinned: boolean;
  hidden: boolean;
  archived?: boolean;
  trashed: boolean;
  lifecycle: SessionLifecycle;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  provenance: JsonObject;
};

export type ArchiveMarkKind = "provider" | "folder" | "project";

export type ArchiveMark = {
  kind: ArchiveMarkKind;
  ref: string;
  archivedAt: string;
};

export type UserStateSession = {
  logicalSessionId: string;
  tags: string[];
  starred: boolean;
  pinned: boolean;
  hidden: boolean;
  archived?: boolean;
  trashed: boolean;
  lifecycle?: SessionLifecycle;
  note: string | null;
  provenance: JsonObject;
  createdAt: string;
  updatedAt: string;
};

export type UserStateSavedListItem = {
  id?: string;
  kind: import("@archive-chat/shared/archive").SavedListItemKind;
  chatId: string;
  messageId?: string | null;
  label: string;
  addedAt?: string;
};

export type UserStateSavedList = {
  id: string;
  name: string;
  pinned: boolean;
  parentId?: string | null;
  createdAt: string;
  updatedAt: string;
  items: UserStateSavedListItem[];
};

export type UserStateSmartList = {
  id: string;
  name: string;
  pinned: boolean;
  tokens?: JsonObject[];
  tokensJson?: string;
  freeText: string;
  includeCold: boolean;
  tagMatchMode: "all" | "any";
  createdAt: string;
  updatedAt: string;
};

export type UserStateArchiveMark = {
  kind: ArchiveMarkKind;
  ref: string;
  archivedAt: string;
};

export type UserStateDocument = {
  version: 1;
  exportedAt: string;
  tags: LibraryTag[];
  sessions: UserStateSession[];
  savedLists: UserStateSavedList[];
  smartLists: UserStateSmartList[];
  archiveMarks: UserStateArchiveMark[];
  preferences: JsonObject | null;
};

export type UserStateRestoreOptions = {
  /** When true (default), missing sessions are reported and skipped. */
  skipMissingSessions?: boolean;
};

export type UserStateRestoreResult = {
  tags: number;
  sessionTags: number;
  sessions: number;
  archiveMarks: number;
  savedLists: number;
  savedListItems: number;
  smartLists: number;
  preferences: boolean;
  skippedSessions: string[];
  warnings: string[];
};

export type LibraryAnalyticsVendorBreakdown = {
  vendor: string;
  messages: number;
  words: number;
  tokens: number;
};

export type LibraryAnalyticsModelProvider = {
  provider: string;
  messages: number;
  words: number;
  tokens: number;
  rawProviders?: string[];
  vendors?: LibraryAnalyticsVendorBreakdown[];
};

export type LibraryAnalyticsModel = {
  key: string;
  model: string;
  messages: number;
  words: number;
  tokens: number;
  rawModels: string[];
  providers: LibraryAnalyticsModelProvider[];
  vendors?: LibraryAnalyticsVendorBreakdown[];
};

export type LibraryAnalyticsProvider = {
  provider: string;
  messages: number;
  words: number;
  tokens: number;
  rawProviders?: string[];
  vendors?: LibraryAnalyticsVendorBreakdown[];
};

export type LibraryAnalyticsProviderGroup = {
  name: string;
  providers: string[];
};

export type LibraryAnalyticsActivityDay = {
  date: string;
  messages: number;
  prompts: number;
  words: number;
  tokens: number;
  thinkingWords: number;
  thinkingTokens: number;
  thinkingEvents: number;
  toolCalls: number;
  toolCallCount: number;
  toolCallWords: number;
  toolCallTokens: number;
  toolResultWords: number;
  toolResultTokens: number;
  toolWords: number;
  toolTokens: number;
  loopCount: number;
};

export type LibraryAnalyticsTotals = {
  totalChats: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  prompts: number;
  messages: number;
  words: number;
  estimatedTokens: number;
  thinkingWords: number;
  thinkingTokens: number;
  thinkingEvents: number;
  toolCallCount: number;
  toolCallWords: number;
  toolCallTokens: number;
  toolResultWords: number;
  toolResultTokens: number;
  toolWords: number;
  toolTokens: number;
  loopCount: number;
};

export type LibraryAnalytics = {
  from: string | null;
  to: string | null;
  totals: LibraryAnalyticsTotals;
  models: LibraryAnalyticsModel[];
  providers: LibraryAnalyticsProvider[];
  vendors?: LibraryAnalyticsVendorBreakdown[];
  providerGroups?: LibraryAnalyticsProviderGroup[];
  activity: LibraryAnalyticsActivityDay[];
  generatedAt: string;
};

export type JobStatus = "queued" | "running" | "completed" | "failed" | "canceled" | "stalled";

export type JobRecord = {
  id: string;
  type: string;
  status: JobStatus;
  progress: number;
  total: number;
  message: string;
  error: string | null;
  payload: JsonObject;
  result: JsonObject | null;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  completedAt: string | null;
  canceledAt: string | null;
  settledAt?: string | null;
};

export type StoredAsset = {
  sha256: string;
  mime: string;
  size: number;
  ext: string;
  name: string | null;
  storagePath: string | null;
  data?: Uint8Array;
};

export type SourceRegistration = {
  id: string;
  vendor: string;
  label: string;
  kind: SourceKind;
  path: string;
  available: boolean;
  isDefault: boolean;
  readOnly: boolean;
  capabilities: Capabilities;
  error?: string;
};

export type AdapterDefinition = {
  vendor: string;
  label: string;
  kind?: SourceKind;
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
  kind?: SourceKind;
  source: SourceDescriptor;
  capabilities: Capabilities;

  listProjects(): Promise<Project[]>;
  getProject?(id: string): Promise<Project | null>;
  listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage>;
  listSessions?(projectId?: string): Promise<Session[]>;
  listAllSessions?(options?: {
    includeHidden?: boolean;
    includeTrashed?: boolean;
    includePurged?: boolean;
  }): Promise<Session[]>;
  searchSessions(query: SessionQuery): Promise<SessionPage>;
  getSession(sessionId: string): Promise<Session | null>;
  getTranscript(sessionId: string): Promise<Message[]>;
  listEvents?(sessionId: string): Promise<SessionEvent[]>;
  getFullTranscript?(sessionId: string): Promise<Transcript | null>;
  listSubagents(sessionId: string): Promise<Session[]>;
  getSubagents?(sessionId: string): Promise<Session[]>;
  getPartImage?(partId: string): Promise<ImagePayload | null>;
  getAsset?(sha256: string): Promise<StoredAsset | null>;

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
