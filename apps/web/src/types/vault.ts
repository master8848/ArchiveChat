import type { AccentColor, ThemePreset } from '@archive-chat/shared/appearance';
import type { SavedListItemKind } from '@archive-chat/shared/archive';

export type { AccentColor, ThemePreset, SavedListItemKind };

export type ScreenId =
  | 'chats'
  | 'lists'
  | 'import'
  | 'storage'
  | 'settings'
  | 'control'
  | 'analytics';
export type SettingsTabId = 'general' | 'shortcuts' | 'storage' | 'export';
export type WorkspaceViewer = 'chat' | 'search' | 'import' | 'lists';
export type SidebarGroupMode = 'provider' | 'tag';
export type SidebarTabId = 'sources' | 'tags' | 'lists';
export type SearchScope = 'title' | 'all';
export type SearchRole = 'all' | 'user' | 'assistant' | 'tools';

export type RailSide = 'left' | 'right';
export type ThemeMode = 'light' | 'dark';
export type ThemeRadius = 'sharp' | 'small' | 'medium' | 'large';
export type ChatLayoutMode = 'stacked' | 'aligned';

export type SourcePlatform =
  | 'claude_code'
  | 'opencode'
  | 'codex'
  | 'pi'
  | 'jcode'
  | 'antigravity'
  | 'claude'
  | 'chatgpt'
  | 'gemini';

export type ChatTier = 'live' | 'cold';
export type PartClass =
  | 'text'
  | 'thinking'
  | 'tool_call'
  | 'tool_output'
  | 'attachment';
export type PartState = 'live' | 'stub' | 'pruned' | 'purged';
export type MessageRole = 'user' | 'assistant';

export interface Part {
  part_id: string;
  class: PartClass;
  state: PartState;
  raw_bytes: number;
  compressed_bytes: number;
  content?: string;
  tool_name?: string;
  attachment_name?: string;
  stub_note?: string;
  has_ascii?: boolean;
}

export interface OmittedPartCounts {
  thinking: number;
  toolCalls: number;
}

export interface Message {
  message_id: string;
  role: MessageRole;
  /** Original vendor role was "system"/"developer" (e.g. Pi system prompt) */
  system?: boolean;
  /** Synthetic reference row for a subagent session */
  subagent?: boolean;
  /** Target subagent session id when this row is a subagent reference */
  subagent_session_id?: string;
  /** Display title for the referenced subagent session */
  subagent_title?: string;
  /** Optional summary for the referenced subagent session */
  subagent_summary?: string;
  timestamp: string;
  parts: Part[];
  /** Underlying message ids when consecutive activity-only assistant messages are grouped for display */
  source_message_ids?: string[];
  /** Maps each part id to the underlying message id that owns it in a grouped row */
  part_message_ids?: Record<string, string>;
  /** Counts of dropped reasoning/tool-call parts represented on this message */
  omitted?: OmittedPartCounts;
}

export interface MessageComment {
  id: string;
  chat_id: string;
  chat_title: string;
  message_id: string;
  snippet: string;
  author: string;
  text: string;
  created_at: string;
  updated_at?: string;
}

export interface Chat {
  chat_id: string;
  title: string;
  source: SourcePlatform;
  source_session_id: string;
  /** Original folder path captured from coding agents like Claude Code, OpenCode, or Pi */
  workspace_path?: string;
  /** Editable archival project/folder name exported in metadata */
  project_name: string;
  batch_id: string;
  import_id?: string;
  import_tags: string[];
  created_at: string;
  updated_at?: string;
  imported_at: string;
  size_bytes?: number;
  parent_id?: string | null;
  tier: ChatTier;
  hidden: boolean;
  trashed: boolean;
  trashed_at?: string;
  pinned: boolean;
  has_ascii: boolean;
  ascii_ratio: number;
  /** Optional short decision summary / note */
  note?: string;
  /** Optional list of files touched extracted from coding agent sessions */
  files_touched?: string[];
  messages: Message[];
}

export interface QuarantineEntry {
  entry_id: string;
  chat_id: string;
  chat_title: string;
  message_id: string;
  part_id: string;
  part_class: PartClass;
  bytes: number;
  pruned_at: string;
  expires_in_days: number;
  preview: string;
}

export interface BatchSummary {
  batch_id: string;
  label: string;
  source: SourcePlatform;
  imported_at: string;
  tags: string[];
  drop_policy: Record<Exclude<PartClass, 'text'>, 'keep' | 'stub'>;
  new_chats: number;
  merged_chats: number;
  tombstone_skipped: number;
  dedup_saved_bytes: number;
  compression_preset: 'standard' | 'balanced' | 'ascii_compact';
}

export interface SnackbarItem {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ConfirmDialogOption {
  id: string;
  label: string;
  description?: string;
}

export interface ConfirmDialogConfig {
  title: string;
  description: string;
  detailNote?: string;
  confirmLabel: string;
  destructive?: boolean;
  options?: ConfirmDialogOption[];
  defaultOptionId?: string;
  onConfirm: (optionId?: string) => void;
}

export interface ConfirmOptions {
  title: string;
  description: string;
  detailNote?: string;
  confirmLabel?: string;
  destructive?: boolean;
  options?: ConfirmDialogOption[];
  defaultOptionId?: string;
}

export type ShortcutBinding = string | readonly string[];

export interface ShortcutPreferences {
  /** User overrides keyed by shortcut id; `null` leaves the shortcut unbound. */
  bindings?: Record<string, ShortcutBinding | null>;
  /** Shortcut ids disabled by the user. */
  disabled?: string[];
}

export interface UiPreferences {
  theme?: ThemeMode;
  themePreset?: ThemePreset;
  accent?: AccentColor;
  themeRadius?: ThemeRadius;
  railSide?: RailSide;
  chatLayout?: ChatLayoutMode;
  shortcuts?: ShortcutPreferences;
}

export type WorkspaceTabKind = 'chat' | 'search' | 'lists' | 'import';

export interface SearchTabState {
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
}

export interface WorkspaceTab {
  /** Stable identifier for callbacks; chat tabs use the chat id for backwards compatibility. */
  chatId: string;
  title: string;
  source?: SourcePlatform;
  /** Optional tab kind; omitted means a chat tab. */
  kind?: WorkspaceTabKind;
  /** Optional stable tab id; defaults to chatId. */
  id?: string;
  /** Per-search-tab filter state (only present for kind === 'search'). */
  searchState?: SearchTabState;
}

export interface StorageStats {
  totalChats: number;
  liveChats: number;
  coldChats: number;
  hiddenChats: number;
  trashedChats: number;
  totalMessages: number;
  totalParts: number;
  stubParts: number;
  prunedParts: number;
  purgedParts: number;
  totalRawBytes: number;
  totalCompressedBytes: number;
  bytesByClass: Record<PartClass, { raw: number; compressed: number }>;
  sharedBytes: number;
  dedupSavedBytes: number;
  quarantineBytes: number;
  trashBytes: number;
  reclaimableBytes: number;
  asciiCandidateChats: Chat[];
  liveThinkingCount: number;
  liveThinkingBytes: number;
  liveToolOutputCount: number;
  liveToolOutputBytes: number;
}

export type TagMatchMode = 'any' | 'all';
export type SortOption = 'newest' | 'oldest' | 'project_newest' | 'largest' | 'messages';
export type SortKey =
  | 'created_at'
  | 'updated_at'
  | 'title'
  | 'project'
  | 'source'
  | 'size'
  | 'messages';
export type SortRule = { key: SortKey; direction: 'asc' | 'desc' };

export interface ParsedFilterToken {
  key:
    | 'provider'
    | 'tag'
    | 'project'
    | 'tier'
    | 'is'
    | 'has'
    | 'before'
    | 'after'
    | 'excludeTag'
    | 'import'
    | 'chatTitle'
    | 'list';
  value: string;
}

export interface SavedListItem {
  id: string;
  kind: SavedListItemKind;
  chat_id: string;
  message_id?: string;
  label: string;
  added_at: string;
}

export interface SavedList {
  list_id: string;
  name: string;
  pinned: boolean;
  parent_id?: string | null;
  created_at?: string;
  items: SavedListItem[];
}

export interface SmartList {
  smart_id: string;
  name: string;
  pinned: boolean;
  tokens: ParsedFilterToken[];
  freeText: string;
  includeCold: boolean;
  tagMatchMode: TagMatchMode;
  created_at: string;
}
