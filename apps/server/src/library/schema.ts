import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const packs = sqliteTable("packs", {
  id: text("id").primaryKey(),
  hash: text("hash").notNull().unique(),
  filename: text("filename").notNull(),
  profile: text("profile").notNull(),
  container: text("container").notNull(),
  formatVersion: integer("format_version").notNull(),
  schemaVersion: integer("schema_version").notNull(),
  scope: text("scope").notNull(),
  vendorsJson: text("vendors_json").notNull(),
  projectCount: integer("project_count").notNull().default(0),
  sessionCount: integer("session_count").notNull().default(0),
  messageCount: integer("message_count").notNull().default(0),
  eventCount: integer("event_count").notNull().default(0),
  assetCount: integer("asset_count").notNull().default(0),
  byteSize: integer("byte_size").notNull().default(0),
  importedAt: text("imported_at").notNull(),
  sourceMetaJson: text("source_meta_json").notNull().default("{}"),
  origin: text("origin").notNull().default("import"),
  cleanupJson: text("cleanup_json"),
  deletedAt: text("deleted_at"),
  importId: text("import_id"),
}, (table) => [
  index("packs_import_id_idx").on(table.importId),
]);

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    packId: text("pack_id").references(() => packs.id, { onDelete: "set null" }),
    vendorProjectId: text("vendor_project_id").notNull(),
    logicalId: text("logical_id"),
    name: text("name").notNull(),
    worktree: text("worktree").notNull(),
    parentId: text("parent_id"),
    iconColor: text("icon_color"),
    createdAt: integer("created_at"),
    updatedAt: integer("updated_at"),
    vendorMetaJson: text("vendor_meta_json"),
    adapter: text("adapter"),
    sourceId: text("source_id"),
    provenanceJson: text("provenance_json"),
    metadataJson: text("metadata_json"),
  },
  (table) => [
    index("projects_pack_id_idx").on(table.packId),
    index("projects_logical_id_idx").on(table.logicalId),
    index("projects_parent_id_idx").on(table.parentId),
  ],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    parentId: text("parent_id"),
    parentCallId: text("parent_call_id"),
    relation: text("relation"),
    title: text("title"),
    summary: text("summary"),
    directory: text("directory"),
    status: text("status"),
    vendor: text("vendor").notNull(),
    sourcePath: text("source_path"),
    createdAt: integer("created_at"),
    updatedAt: integer("updated_at"),
    vendorMetaJson: text("vendor_meta_json"),
    logicalId: text("logical_id"),
    originVendorSessionId: text("origin_vendor_session_id"),
    originVendorProjectId: text("origin_vendor_project_id"),
    adapter: text("adapter"),
    sourceId: text("source_id"),
    provenanceJson: text("provenance_json"),
    lifecycle: text("lifecycle").notNull().default("imported"),
    hiddenAt: integer("hidden_at"),
    trashedAt: integer("trashed_at"),
    purgedAt: integer("purged_at"),
    starred: integer("starred").notNull().default(0),
    pinned: integer("pinned").notNull().default(0),
    importedAt: text("imported_at"),
    importId: text("import_id"),
  },
  (table) => [
    index("sessions_pack_id_idx").on(table.packId),
    index("sessions_project_id_idx").on(table.projectId),
    index("sessions_parent_id_idx").on(table.parentId),
    index("sessions_logical_id_idx").on(table.logicalId),
    index("sessions_import_id_idx").on(table.importId),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    kind: text("kind").notNull(),
    createdAt: integer("created_at"),
    dataJson: text("data_json").notNull(),
    vendorMetaJson: text("vendor_meta_json"),
  },
  (table) => [
    index("events_pack_id_idx").on(table.packId),
    index("events_session_id_idx").on(table.sessionId),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    ordinal: integer("ordinal").notNull(),
    role: text("role"),
    kind: text("kind").notNull(),
    modelId: text("model_id"),
    providerId: text("provider_id"),
    agent: text("agent"),
    usageJson: text("usage_json"),
    createdAt: integer("created_at"),
    updatedAt: integer("updated_at"),
    vendorMetaJson: text("vendor_meta_json"),
  },
  (table) => [
    index("messages_pack_id_idx").on(table.packId),
    index("messages_session_id_idx").on(table.sessionId),
    index("messages_parent_id_idx").on(table.parentId),
  ],
);

export const parts = sqliteTable(
  "parts",
  {
    id: text("id").primaryKey(),
    packId: text("pack_id")
      .notNull()
      .references(() => packs.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    type: text("type").notNull(),
    textContent: text("text_content"),
    toolCallId: text("tool_call_id"),
    toolName: text("tool_name"),
    assetSha256: text("asset_sha256"),
    dataJson: text("data_json").notNull(),
  },
  (table) => [
    index("parts_pack_id_idx").on(table.packId),
    index("parts_message_id_idx").on(table.messageId),
    index("parts_session_id_idx").on(table.sessionId),
    index("parts_asset_sha256_idx").on(table.assetSha256),
  ],
);

export const assets = sqliteTable("assets", {
  sha256: text("sha256").primaryKey(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  ext: text("ext").notNull(),
  name: text("name"),
  storagePath: text("storage_path"),
  createdAt: text("created_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color"),
  createdAt: text("created_at").notNull(),
});

export const sessionTags = sqliteTable(
  "session_tags",
  {
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    logicalSessionId: text("logical_session_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tagId, table.logicalSessionId] }),
    index("session_tags_logical_idx").on(table.logicalSessionId),
  ],
);

export const savedLists = sqliteTable(
  "saved_lists",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    pinned: integer("pinned").notNull().default(0),
    parentId: text("parent_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("saved_lists_parent_idx").on(table.parentId)],
);

export const savedListItems = sqliteTable(
  "saved_list_items",
  {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => savedLists.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    chatId: text("chat_id").notNull(),
    messageId: text("message_id"),
    label: text("label").notNull(),
    addedAt: text("added_at").notNull(),
  },
  (table) => [index("saved_list_items_list_idx").on(table.listId)],
);

export const smartLists = sqliteTable("smart_lists", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  pinned: integer("pinned").notNull().default(0),
  tokensJson: text("tokens_json").notNull().default("[]"),
  freeText: text("free_text").notNull().default(""),
  includeCold: integer("include_cold").notNull().default(0),
  tagMatchMode: text("tag_match_mode").notNull().default("all"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sessionMetadata = sqliteTable("session_metadata", {
  logicalSessionId: text("logical_session_id").primaryKey(),
  starred: integer("starred").notNull().default(0),
  pinned: integer("pinned").notNull().default(0),
  hidden: integer("hidden").notNull().default(0),
  trashed: integer("trashed").notNull().default(0),
  lifecycle: text("lifecycle").notNull().default("imported"),
  note: text("note"),
  provenanceJson: text("provenance_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    status: text("status").notNull(),
    progress: integer("progress").notNull().default(0),
    total: integer("total").notNull().default(0),
    message: text("message").notNull().default(""),
    error: text("error"),
    payloadJson: text("payload_json").notNull().default("{}"),
    resultJson: text("result_json"),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    updatedAt: text("updated_at").notNull(),
    completedAt: text("completed_at"),
    canceledAt: text("canceled_at"),
    settledAt: text("settled_at"),
  },
  (table) => [index("jobs_status_idx").on(table.status)],
);

export const imports = sqliteTable(
  "imports",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id"),
    vendor: text("vendor").notNull(),
    mode: text("mode").notNull(),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    jobId: text("job_id"),
    packId: text("pack_id"),
    totalCount: integer("total_count").notNull().default(0),
    importedCount: integer("imported_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    attemptCount: integer("attempt_count").notNull().default(1),
    optionsJson: text("options_json").notNull().default("{}"),
    errorJson: text("error_json"),
    resultJson: text("result_json"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("imports_status_idx").on(table.status),
    index("imports_pack_id_idx").on(table.packId),
  ],
);

export const archiveMarks = sqliteTable(
  "archive_marks",
  {
    kind: text("kind").notNull(),
    ref: text("ref").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.ref] })],
);

export const sessionStats = sqliteTable("session_stats", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id, { onDelete: "cascade" }),
  capturedAt: text("captured_at").notNull(),
  promptCount: integer("prompt_count").notNull().default(0),
  userMessageCount: integer("user_message_count").notNull().default(0),
  assistantMessageCount: integer("assistant_message_count").notNull().default(0),
  messageCount: integer("message_count").notNull().default(0),
  totalWords: integer("total_words").notNull().default(0),
  estimatedTokens: integer("estimated_tokens").notNull().default(0),
  thinkingWords: integer("thinking_words").notNull().default(0),
  thinkingTokens: integer("thinking_tokens").notNull().default(0),
  thinkingEvents: integer("thinking_events").notNull().default(0),
  toolCallCount: integer("tool_call_count").notNull().default(0),
  toolCallWords: integer("tool_call_words").notNull().default(0),
  toolCallTokens: integer("tool_call_tokens").notNull().default(0),
  toolResultWords: integer("tool_result_words").notNull().default(0),
  toolResultTokens: integer("tool_result_tokens").notNull().default(0),
  loopCount: integer("loop_count").notNull().default(0),
  modelsJson: text("models_json").notNull().default("{}"),
  providersJson: text("providers_json").notNull().default("{}"),
});

export const sessionActivity = sqliteTable(
  "session_activity",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    messages: integer("messages").notNull().default(0),
    prompts: integer("prompts").notNull().default(0),
    words: integer("words").notNull().default(0),
    estimatedTokens: integer("estimated_tokens").notNull().default(0),
    thinkingWords: integer("thinking_words").notNull().default(0),
    thinkingTokens: integer("thinking_tokens").notNull().default(0),
    thinkingEvents: integer("thinking_events").notNull().default(0),
    toolCallCount: integer("tool_call_count").notNull().default(0),
    toolCallWords: integer("tool_call_words").notNull().default(0),
    toolCallTokens: integer("tool_call_tokens").notNull().default(0),
    toolResultWords: integer("tool_result_words").notNull().default(0),
    toolResultTokens: integer("tool_result_tokens").notNull().default(0),
    loopCount: integer("loop_count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.day] }),
    index("session_activity_day_idx").on(table.day),
  ],
);
