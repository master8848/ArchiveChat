import type {
  ArchivePackEntry,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  ExportDocument,
  JsonObject,
  LibraryImportCreateInput,
  LibraryImportDeleteResult,
  LibraryImportPatch,
  LibraryImportRecord,
  LibraryCleanupPreview,
  LibraryCleanupRemoved,
  LibraryCleanupRequest,
  LibraryCleanupResult,
  LibraryCleanupStats,
  LibraryPackRecord,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibraryTaskHooks,
  LibrarySearchRequest,
  LibrarySearchResult,
  MbsksaccContainer,
  SessionMutationResult,
  ValidationIssue,
  MbsksaccManifest,
  MbsksaccProfile,
  Project,
  Session,
  SessionStore,
  StoredAsset,
} from "./types";

export type {
  AdapterContext,
  AdapterDefinition,
  ArchivePackEntry,
  Capabilities,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  ExportAttachment,
  ExportDocument,
  ImagePayload,
  JsonObject,
  ImportStatus,
  LibraryImportCreateInput,
  LibraryImportDeleteResult,
  LibraryImportPatch,
  LibraryImportRecord,
  LibraryCleanupPreview,
  LibraryCleanupRemoved,
  LibraryCleanupRequest,
  LibraryCleanupResult,
  LibraryCleanupStats,
  LibraryPackRecord,
  LibraryPruneClass,
  LibraryPrunePartClass,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibraryPruneScope,
  LibraryPruneSubagentClass,
  LibraryTaskHooks,
  LibrarySearchHit,
  LibrarySearchRequest,
  LibrarySearchResult,
  LibrarySearchScope,
  LibrarySearchSnippet,
  MbsksaccContainer,
  ValidationIssue,
  MbsksaccManifest,
  MbsksaccProfile,
  Message,
  Part,
  PayloadCodec,
  Project,
  Session,
  SessionEvent,
  SessionPage,
  SessionQuery,
  SessionMutationResult,
  SessionStore,
  Source,
  SourceDescriptor,
  SourceKind,
  SourceRegistration,
  StoredAsset,
  SubagentExport,
  Transcript,
} from "./types";

export interface SessionIndex<TEntry = unknown> {
  has(key: string): boolean;
  get(key: string): TEntry | undefined;
  set(key: string, entry: TEntry): void;
  values(): TEntry[];
  clear(): void;
}

export interface ContainerCodec {
  id: string;
  container: MbsksaccContainer;
  profile: MbsksaccProfile;
  magicBytes: Uint8Array;
  detect(header: Uint8Array): boolean;
  pack(entries: ArchivePackEntry[]): Promise<Uint8Array>;
  unpack(bytes: Uint8Array, limits?: ArchiveLimits): Promise<Map<string, Uint8Array>>;
  listEntries?(bytes: Uint8Array, limits?: ArchiveLimits): Promise<string[]>;
  readEntry?(bytes: Uint8Array, path: string, limits?: ArchiveLimits): Promise<Uint8Array | null>;
}

export type ArchiveLimits = {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
};

export type DecodedSessionEntry = {
  session: CanonicalSession;
  events: CanonicalEvent[];
  messages: CanonicalMessage[];
};

export type DecodedPack = {
  manifest: MbsksaccManifest;
  projects: CanonicalProject[];
  sessions: Map<string, DecodedSessionEntry>;
  assets: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>;
  rawHash: string;
  byteSize: number;
  warnings?: ValidationIssue[];
};

export type ImportValidationMode = "tolerant" | "strict";

export type DecodeOptions = {
  validationMode?: ImportValidationMode;
};

export interface ArchiveStore extends SessionStore {
  getManifest(): Promise<MbsksaccManifest>;
  listEntries(): Promise<string[]>;
  readEntry(path: string): Promise<Uint8Array | null>;
}

export interface LibraryStore extends SessionStore {
  listPacks(): Promise<LibraryPackRecord[]>;
  listPackSessions?(packId: string): Promise<Session[]>;
  getPack(packId: string): Promise<LibraryPackRecord | null>;
  findPackByHash(hash: string): Promise<LibraryPackRecord | null>;
  importDecodedPack(
    pack: DecodedPack,
    filename: string,
    sourceMeta?: JsonObject,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }>;
  deletePack(
    packId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<{ deleted: boolean; removedSessions: number }>;
  setPackCleanup?(
    packId: string,
    cleanup: import("./types").CleanupTransformSummary,
  ): Promise<boolean>;
  deleteSessions?(
    sessionIds: string[],
    hooks?: LibraryTaskHooks,
  ): Promise<{ removedSessions: number; assets?: number }>;
  putAsset(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    data: Uint8Array;
  }): Promise<StoredAsset>;
  putAssetFile?(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    filePath: string;
    size?: number;
  }): Promise<StoredAsset>;
  getAsset(sha256: string): Promise<StoredAsset | null>;
  getStats(): Promise<{
    packs: number;
    projects: number;
    sessions: number;
    messages: number;
    events: number;
    assets: number;
    dbPath: string;
    dbSizeBytes: number;
    assetsBytes?: number;
  }>;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  listTags?(): Promise<import("./types").LibraryTag[]>;
  createTag?(name: string, color?: string | null): Promise<import("./types").LibraryTag>;
  updateTag?(
    idOrName: string,
    patch: { name?: string; color?: string | null },
  ): Promise<import("./types").LibraryTag | null>;
  deleteTag?(idOrName: string): Promise<boolean>;
  getSessionMetadata?(
    logicalSessionId: string,
  ): Promise<import("./types").LibrarySessionMetadata | null>;
  listSessionMetadata?(): Promise<import("./types").LibrarySessionMetadata[]>;
  updateSessionFlags?(
    logicalSessionId: string,
    flags: Partial<{
      starred: boolean;
      pinned: boolean;
      hidden: boolean;
      trashed: boolean;
      lifecycle: import("./types").SessionLifecycle;
      note: string | null;
      provenance: import("./types").JsonObject;
    }>,
  ): Promise<import("./types").LibrarySessionMetadata>;
  setSessionTags?(
    logicalSessionId: string,
    tagNames: string[],
  ): Promise<import("./types").LibraryTag[]>;
  listSavedLists?(): Promise<import("./types").SavedListRecord[]>;
  createSavedList?(
    input: { name: string; pinned?: boolean; parentId?: string | null },
  ): Promise<import("./types").SavedListRecord>;
  updateSavedList?(
    id: string,
    patch: { name?: string; pinned?: boolean; parentId?: string | null },
  ): Promise<import("./types").SavedListRecord | null>;
  deleteSavedList?(id: string): Promise<boolean>;
  addSavedListItem?(
    listId: string,
    input: {
      kind: "chat" | "message";
      chatId: string;
      messageId?: string | null;
      label: string;
    },
  ): Promise<import("./types").SavedListItemRecord | null>;
  removeSavedListItem?(listId: string, itemId: string): Promise<boolean>;
  listSmartLists?(): Promise<import("./types").SmartListRecord[]>;
  createSmartList?(
    input: {
      name: string;
      pinned?: boolean;
      tokens?: import("./types").JsonObject[];
      freeText?: string;
      includeCold?: boolean;
      tagMatchMode?: "all" | "any";
    },
  ): Promise<import("./types").SmartListRecord>;
  updateSmartList?(
    id: string,
    patch: {
      name?: string;
      pinned?: boolean;
      tokens?: import("./types").JsonObject[];
      freeText?: string;
      includeCold?: boolean;
      tagMatchMode?: "all" | "any";
    },
  ): Promise<import("./types").SmartListRecord | null>;
  deleteSmartList?(id: string): Promise<boolean>;
  listCleanupPresets?(): Promise<import("./types").CleanupPresetRecord[]>;
  getCleanupPreset?(id: string): Promise<import("./types").CleanupPresetRecord | null>;
  saveCleanupPreset?(
    preset: Omit<import("./types").CleanupPresetRecord, "createdAt" | "updatedAt"> & {
      createdAt?: string;
    },
  ): Promise<import("./types").CleanupPresetRecord>;
  deleteCleanupPreset?(id: string): Promise<boolean>;
  recordCleanupTransform?(
    record: Omit<import("./types").CleanupTransformRecord, "id" | "appliedAt"> & {
      appliedAt?: string;
    },
  ): Promise<import("./types").CleanupTransformRecord>;
  listCleanupTransforms?(): Promise<import("./types").CleanupTransformRecord[]>;
  listCollectionPolicies?(): Promise<import("./types").CollectionPolicyRecord[]>;
  saveCollectionPolicy?(
    policy: Omit<import("./types").CollectionPolicyRecord, "createdAt" | "updatedAt"> & {
      createdAt?: string;
    },
  ): Promise<import("./types").CollectionPolicyRecord>;
  deleteCollectionPolicy?(id: string): Promise<boolean>;
  listJobs?(): Promise<import("./types").JobRecord[]>;
  getJob?(id: string): Promise<import("./types").JobRecord | null>;
  createJob?(
    type: string,
    payload: JsonObject,
    options?: { id?: string; total?: number; message?: string },
  ): Promise<import("./types").JobRecord>;
  updateJob?(
    id: string,
    patch: Partial<{
      status: import("./types").JobStatus;
      progress: number;
      total: number;
      message: string;
      error: string | null;
      result: JsonObject | null;
      startedAt: string | null;
      completedAt: string | null;
      canceledAt: string | null;
    }>,
  ): Promise<import("./types").JobRecord | null>;
  listEvictionAudits?(): Promise<import("./types").EvictionAuditRecord[]>;
  createEvictionAudit?(
    audit: Omit<import("./types").EvictionAuditRecord, "id" | "startedAt"> & { startedAt?: string },
  ): Promise<import("./types").EvictionAuditRecord>;
  updateEvictionAudit?(
    id: string,
    patch: Partial<import("./types").EvictionAuditRecord>,
  ): Promise<import("./types").EvictionAuditRecord | null>;
  setPackRetention?(
    packId: string,
    input: { kind?: string; retainUntil?: string | null; status?: string },
  ): Promise<import("./types").JsonObject | null>;
  listPackRetention?(): Promise<import("./types").JsonObject[]>;
  listImports?(): Promise<LibraryImportRecord[]>;
  getImport?(id: string): Promise<LibraryImportRecord | null>;
  getImportPackId?(importId: string): Promise<string | null>;
  createImport?(input: LibraryImportCreateInput): Promise<LibraryImportRecord>;
  updateImport?(id: string, patch: LibraryImportPatch): Promise<LibraryImportRecord | null>;
  deleteImportData?(id: string, hooks?: LibraryTaskHooks): Promise<LibraryImportDeleteResult>;
  beginImport?(input: {
    sourceId?: string;
    vendor: string;
    mode: "copy" | "clear";
    filename?: string;
    options?: JsonObject;
    jobId?: string;
    hash?: string;
    profile?: MbsksaccProfile;
    container?: MbsksaccContainer;
    formatVersion?: number;
    schemaVersion?: number;
    scope?: string;
    byteSize?: number;
    origin?: string;
    vendors?: string[];
    sourceMeta?: JsonObject;
  }): Promise<{ import: LibraryImportRecord; packId: string }>;
  appendImportSession?(
    importId: string,
    input: {
      project?: CanonicalProject;
      session: CanonicalSession;
      events?: CanonicalEvent[];
      messages: CanonicalMessage[];
      assets?: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>;
    },
  ): Promise<{
    sessionId: string;
    logicalId: string;
    messageCount: number;
    partCount: number;
    assetCount: number;
    skipped: boolean;
  }>;
  finalizeImport?(
    importId: string,
    patch: {
      status: "completed" | "partial" | "failed" | "canceled";
      importedCount: number;
      failedCount: number;
      skippedCount: number;
      totalCount: number;
      errorJson?: JsonObject | null;
      resultJson?: JsonObject | null;
      completedAt?: string;
    },
  ): Promise<LibraryImportRecord | null>;
  renameSessionTitle?(sessionId: string, title: string): Promise<SessionMutationResult>;
  renameProject?(projectIdOrName: string, name: string): Promise<SessionMutationResult>;
  createLibraryProject?(input: {
    name: string;
    parentId?: string | null;
    worktree?: string;
    source?: string | null;
  }): Promise<Project>;
  updateLibraryProject?(
    projectId: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<Project | null>;
  deleteLibraryProject?(
    projectId: string,
    options?: {
      mode?: "delete" | "move";
      moveToProjectId?: string | null;
      source?: string | null;
    },
  ): Promise<{
    deletedProjects: number;
    deletedSessions: number;
    movedSessions: number;
    targetProjectId: string | null;
  } | null>;
  moveSessionProject?(
    sessionId: string,
    target: string | { projectId?: string; projectName?: string; worktree?: string; name?: string },
  ): Promise<SessionMutationResult>;
  deleteLibraryMessage?(
    sessionId: string,
    messageId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult>;
  deleteLibrarySession?(
    sessionId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult>;
  hasSessionKey?(sessionKey: string): Promise<boolean>;
  listSessionIdsByProvider?(provider: string): Promise<string[]>;
  pruneLibraryParts?(
    request: LibraryPruneRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryPruneResult>;
  previewLibraryCleanup?(
    request: LibraryCleanupRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryCleanupResult>;
  applyLibraryCleanup?(
    request: LibraryCleanupRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryCleanupResult>;
  searchLibrary?(request: LibrarySearchRequest): Promise<LibrarySearchResult>;
}

export type ExportOptions = {
  profile?: MbsksaccProfile;
  includeSubagents?: boolean;
  lossless?: boolean;
};

export interface Exporter {
  buildDocument(store: SessionStore, sessionId: string): Promise<ExportDocument | null>;
  exportSession(
    store: SessionStore,
    sessionId: string,
    options?: ExportOptions,
  ): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }>;
  exportLibrary(
    stores: SessionStore[],
    options?: ExportOptions & { sessionIds?: string[]; projectIds?: string[] },
  ): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }>;
  renderJson(doc: ExportDocument): string;
  renderMarkdown(doc: ExportDocument): string;
  renderHtml(doc: ExportDocument): string;
}

export interface Importer {
  detectContainer(header: Uint8Array): MbsksaccContainer | null;
  validateManifest(raw: unknown): MbsksaccManifest;
  decodeBytes(
    bytes: Uint8Array,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<DecodedPack>;
  decodeDirectory(
    dirPath: string,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<DecodedPack>;
  openArchive(path: string, limits?: ArchiveLimits): Promise<ArchiveStore>;
  importBytes(
    bytes: Uint8Array,
    filename: string,
    library: LibraryStore,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }>;
  importPath(
    filePath: string,
    library: LibraryStore,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }>;
}
