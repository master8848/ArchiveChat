import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Info,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Scissors,
  Search,
  Snowflake,
  Tag,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Chat,
  ChatLayoutMode,
  ParsedFilterToken,
  Part,
  SavedList,
  SearchRole,
  SearchScope,
  SortOption,
  TagMatchMode,
} from '../../types/vault';
import {
  buildCompactContextMarkdown,
  buildResumeCommand,
  chatMatchesFilters,
  formatBytes,
  formatShortDate,
  formatTime,
  getChatByteTotals,
  PART_CLASS_LABELS,
  SOURCE_LABELS,
} from '../../utils/format';
import { FilterToolbar } from '../ui/FilterToolbar';
import { EmptyState, InlineMetaRow, ToggleSwitch } from '../ui/Primitives';

export function ChatsWorkspaceScreen({
  chats,
  selectedChatId,
  highlightMessageId,
  openInspectorToken,
  chatLayout,
  savedLists,
  tokens,
  freeText,
  includeCold,
  tagMatchMode,
  searchScope,
  searchRole,
  focusSearchToken,
  onChangeTokens,
  onChangeFreeText,
  onChangeIncludeCold,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onSaveSmartList,
  onAddToList,
  onCreateListAndAdd,
  onSelectChat,
  onOpenChatWithDetails,
  onBackToList,
  onToggleTier,
  onToggleHidden,
  onTrashChats,
  onBulkSetTier,
  onMoveChatsToProject,
  onRenameProject,
  onPrunePart,
  onPurgePart,
  onPruneChatByClass,
  onRenameChat,
  onUpdateChatTags,
  onUpdateChatNote,
  onEditPartContent,
  onExportChat,
  onCopyMessage,
  onCopyText,
  onOpenImport,
  remoteSearch,
  detailLoading,
  detailError,
}: {
  chats: Chat[];
  selectedChatId: string | null;
  highlightMessageId: string | null;
  openInspectorToken?: number;
  chatLayout: ChatLayoutMode;
  savedLists: SavedList[];
  tokens: ParsedFilterToken[];
  freeText: string;
  includeCold: boolean;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  focusSearchToken?: number;
  onChangeTokens: (next: ParsedFilterToken[]) => void;
  onChangeFreeText: (next: string) => void;
  onChangeIncludeCold: (next: boolean) => void;
  onChangeTagMatchMode: (next: TagMatchMode) => void;
  onChangeSearchScope: (next: SearchScope) => void;
  onChangeSearchRole: (next: SearchRole) => void;
  onSaveSmartList: (name: string) => void;
  onAddToList: (
    listId: string,
    item: {
      kind: 'chat' | 'message';
      chat_id: string;
      message_id?: string;
      label: string;
    }
  ) => void;
  onCreateListAndAdd: (
    listName: string,
    item: {
      kind: 'chat' | 'message';
      chat_id: string;
      message_id?: string;
      label: string;
    }
  ) => void;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onBackToList: () => void;
  onToggleTier: (chatId: string) => void;
  onToggleHidden: (chatId: string) => void;
  onTrashChats: (chatIds: string[]) => void;
  onBulkSetTier: (chatIds: string[], tier: 'live' | 'cold') => void;
  onMoveChatsToProject: (chatIds: string[], projectName: string) => void;
  onRenameProject: (oldName: string, newName: string) => void;
  onPrunePart: (chatId: string, messageId: string, part: Part) => void;
  onPurgePart: (chatId: string, messageId: string, part: Part) => void;
  onPruneChatByClass: (
    chatId: string,
    targetClass: 'thinking' | 'tool_call' | 'tool_output' | 'all_tools'
  ) => void;
  onRenameChat: (chatId: string, nextTitle: string) => void;
  onUpdateChatTags: (chatId: string, nextTags: string[]) => void;
  onUpdateChatNote: (chatId: string, nextNote: string) => void;
  onEditPartContent: (
    chatId: string,
    messageId: string,
    partId: string,
    nextContent: string
  ) => void;
  onExportChat: (chat: Chat, format: 'bin' | 'markdown_zip') => void;
  onCopyMessage: () => void;
  onCopyText: (text: string, label: string) => void;
  onOpenImport: () => void;
  remoteSearch?: {
    query: string;
    ids: Set<string>;
    loading: boolean;
    error: string | null;
    total: number | null;
  } | null;
  detailLoading?: boolean;
  detailError?: string | null;
}) {
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTarget, setMoveTarget] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [newTagDraft, setNewTagDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [editingNote, setEditingNote] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);

  // Reader sub-view state
  const [showThinking, setShowThinking] = useState(true);
  const [showTools, setShowTools] = useState(true);
  const [showAsciiHint, setShowAsciiHint] = useState(true);
  const [showInspector, setShowInspector] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [editingProject, setEditingProject] = useState(false);
  const [projectDraft, setProjectDraft] = useState('');

  // Reader inline editing state (title + any message/thinking/tool part)
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [partDraft, setPartDraft] = useState('');

  // In-chat find bar state
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const findInputRef = useRef<HTMLInputElement>(null);

  // Three-dot menu & copy state per message
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [listPickerMode, setListPickerMode] = useState<'message' | 'chat' | null>(null);
  const [newListName, setNewListName] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [openExportRowId, setOpenExportRowId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openInspectorToken && openInspectorToken > 0) {
      setShowInspector(true);
    }
  }, [openInspectorToken]);

  useEffect(() => {
    if (showFindBar) {
      window.requestAnimationFrame(() => findInputRef.current?.focus());
    }
  }, [showFindBar]);

  useEffect(() => {
    if (!selectedChatId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        window.requestAnimationFrame(() => findInputRef.current?.focus());
        return;
      }

      if (e.key === 'Escape') {
        if (editingTitle) {
          setEditingTitle(false);
        } else if (editingPartId) {
          setEditingPartId(null);
        } else if (openMenuMsgId) {
          setOpenMenuMsgId(null);
          setListPickerMode(null);
        } else if (showFindBar) {
          setShowFindBar(false);
          setFindQuery('');
        } else if (showInspector) {
          setShowInspector(false);
        }
        return;
      }

      if (inField) return;

      if (e.key === '/') {
        e.preventDefault();
        setShowFindBar(true);
        window.requestAnimationFrame(() => findInputRef.current?.focus());
      } else if (e.key === 'h') {
        e.preventDefault();
        setShowThinking((v) => !v);
      } else if (e.key === 't') {
        e.preventDefault();
        setShowTools((v) => !v);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setShowInspector((v) => !v);
      } else if (e.key === 'H' && e.shiftKey) {
        e.preventDefault();
        onPruneChatByClass(selectedChatId, 'thinking');
      } else if (e.key === 'T' && e.shiftKey) {
        e.preventDefault();
        onPruneChatByClass(selectedChatId, 'all_tools');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedChatId,
    editingTitle,
    editingPartId,
    openMenuMsgId,
    showFindBar,
    showInspector,
    onPruneChatByClass,
  ]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenuMsgId(null);
        setListPickerMode(null);
        setNewListName('');
      }
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setOpenExportRowId(null);
      }
      if (rowMenuRef.current && !rowMenuRef.current.contains(e.target as Node)) {
        setOpenRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  useEffect(() => {
    if (!highlightMessageId) return;
    const el = document.getElementById(`msg-${highlightMessageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightMessageId, selectedChatId]);

  const handleCopyMessage = (msgId: string, parts: Part[]) => {
    const text = parts
      .filter((p) => p.state === 'live' && p.class === 'text' && p.content)
      .map((p) => p.content)
      .join('\n\n')
      .trim();
    const fallbackText =
      text ||
      parts
        .filter((p) => p.state === 'live' && p.content)
        .map((p) => p.content)
        .join('\n\n')
        .trim();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(fallbackText).catch(() => {});
    }
    setCopiedMsgId(msgId);
    onCopyMessage();
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1500);
  };

  const nonTrashed = useMemo(() => chats.filter((c) => !c.trashed), [chats]);

  const availableProjects = useMemo(() => {
    const s = new Set<string>();
    nonTrashed.forEach((c) => s.add(c.project_name));
    return Array.from(s).sort();
  }, [nonTrashed]);

  const trimmedFreeText = freeText.trim();
  const remoteSearchActive = Boolean(
    remoteSearch &&
      trimmedFreeText &&
      remoteSearch.query === trimmedFreeText &&
      searchScope === 'all'
  );

  const { results, skippedColdCount } = useMemo(() => {
    const list: {
      chat: Chat;
      snippet?: string;
      snippetLabel?: 'You' | 'AI' | 'Tool' | 'Thinking';
      matchedMessageId?: string;
    }[] = [];
    let skipped = 0;
    const q = freeText.trim();
    const qLower = q.toLowerCase();
    const remoteActive = Boolean(
      remoteSearch &&
        q &&
        remoteSearch.query === q &&
        searchScope === 'all'
    );

    for (const chat of nonTrashed) {
      if (remoteActive && remoteSearch) {
        const base = chatMatchesFilters(
          chat,
          tokens,
          '',
          includeCold,
          tagMatchMode,
          searchScope,
          searchRole
        );
        if (!base.matched) {
          if (base.skippedCold) skipped += 1;
          continue;
        }
        const remoteHit = remoteSearch.ids.has(chat.chat_id);
        const metaHaystack = [
          chat.title,
          chat.chat_id,
          chat.project_name,
          chat.workspace_path ?? '',
          chat.note ?? '',
          SOURCE_LABELS[chat.source],
          ...chat.import_tags,
        ]
          .join(' ')
          .toLowerCase();
        const metaHit =
          chat.title.toLowerCase().includes(qLower) ||
          metaHaystack.includes(qLower);
        if (!remoteHit && !metaHit) continue;

        const detailMatch = chatMatchesFilters(
          chat,
          tokens,
          freeText,
          includeCold,
          tagMatchMode,
          searchScope,
          searchRole
        );
        list.push({
          chat,
          snippet: detailMatch.matched ? detailMatch.snippet : undefined,
          snippetLabel: detailMatch.matched ? detailMatch.snippetLabel : undefined,
          matchedMessageId: detailMatch.matched ? detailMatch.matchedMessageId : undefined,
        });
        continue;
      }

      const m = chatMatchesFilters(
        chat,
        tokens,
        freeText,
        includeCold,
        tagMatchMode,
        searchScope,
        searchRole
      );
      if (m.matched) {
        list.push({
          chat,
          snippet: m.snippet,
          snippetLabel: m.snippetLabel,
          matchedMessageId: m.matchedMessageId,
        });
      } else if (m.skippedCold) {
        skipped += 1;
      }
    }
    list.sort((a, b) => {
      if (sortBy === 'newest') {
        return new Date(b.chat.created_at).getTime() - new Date(a.chat.created_at).getTime();
      }
      if (sortBy === 'oldest') {
        return new Date(a.chat.created_at).getTime() - new Date(b.chat.created_at).getTime();
      }
      if (sortBy === 'largest') {
        return getChatByteTotals(b.chat).compressed - getChatByteTotals(a.chat).compressed;
      }
      return b.chat.messages.length - a.chat.messages.length;
    });
    return { results: list, skippedColdCount: skipped };
  }, [
    nonTrashed,
    tokens,
    freeText,
    includeCold,
    tagMatchMode,
    searchScope,
    searchRole,
    sortBy,
    remoteSearch,
  ]);

  const selectedChat = useMemo(
    () =>
      selectedChatId
        ? chats.find((c) => c.chat_id === selectedChatId && !c.trashed) ?? null
        : null,
    [chats, selectedChatId]
  );

  const handleAddToken = (tok: ParsedFilterToken) => {
    if (tokens.some((t) => t.key === tok.key && t.value === tok.value)) return;
    onChangeTokens([...tokens, tok]);
  };

  const handleRemoveTokenByMatch = (
    key: ParsedFilterToken['key'],
    value: string
  ) => {
    onChangeTokens(tokens.filter((t) => !(t.key === key && t.value === value)));
  };

  const handleSetDateTokens = (after?: string, before?: string) => {
    const base = tokens.filter((t) => t.key !== 'after' && t.key !== 'before');
    if (after) base.push({ key: 'after', value: after });
    if (before) base.push({ key: 'before', value: before });
    onChangeTokens(base);
  };

  const handleCommitInlineTag = (chat: Chat) => {
    const cleaned = newTagDraft.trim().toLowerCase().replace(/\s+/g, '-');
    if (cleaned && !chat.import_tags.includes(cleaned)) {
      onUpdateChatTags(chat.chat_id, [...chat.import_tags, cleaned]);
    }
    setNewTagDraft('');
    setAddingTag(false);
  };

  // --- FLAT CLAUDE-CODE-STYLE READER SUB-VIEW ---
  if (selectedChat) {
    const totals = getChatByteTotals(selectedChat);
    const liveChatCounts = {
      thinking: 0,
      tool_call: 0,
      tool_output: 0,
    };
    for (const m of selectedChat.messages) {
      for (const p of m.parts) {
        if (p.state !== 'live') continue;
        if (p.class === 'thinking') liveChatCounts.thinking += 1;
        if (p.class === 'tool_call') liveChatCounts.tool_call += 1;
        if (p.class === 'tool_output') liveChatCounts.tool_output += 1;
      }
    }

    return (
      <div className="flex h-full min-h-0 flex-col bg-[var(--cv-surface)]">
        {/* Top Bar: Back + Editable Chat Title (No breadcrumb) + View Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--cv-border)] px-6 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={onBackToList}
              aria-label="Back to all chats"
              data-testid="reader-back-btn"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>

            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  const next = titleDraft.trim();
                  if (next && next !== selectedChat.title) {
                    onRenameChat(selectedChat.chat_id, next);
                  }
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const next = titleDraft.trim();
                    if (next && next !== selectedChat.title) {
                      onRenameChat(selectedChat.chat_id, next);
                    }
                    setEditingTitle(false);
                  }
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                aria-label="Edit chat title"
                data-testid="reader-title-input"
                className="min-w-0 flex-1 rounded-md border border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-2.5 py-1 font-display text-sm font-semibold text-[var(--cv-ink)] focus:outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(selectedChat.title);
                  setEditingTitle(true);
                }}
                title="Click to edit title"
                data-testid="reader-title-btn"
                className="group/title flex min-w-0 items-center gap-2 text-left cursor-pointer"
              >
                <h1 className="truncate font-display text-base font-semibold tracking-tight text-[var(--cv-ink)] group-hover/title:text-[var(--cv-accent)] transition-colors">
                  {selectedChat.title}
                </h1>
                <Pencil className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)] opacity-60 group-hover/title:opacity-100 group-hover/title:text-[var(--cv-accent)]" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                onCopyText(buildResumeCommand(selectedChat), 'Copied resume command')
              }
              aria-label="Copy resume command"
              title={`Copy: ${buildResumeCommand(selectedChat)}`}
              data-testid="reader-copy-resume-btn"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] transition-colors cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Resume</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowFindBar((v) => !v);
                if (showFindBar) setFindQuery('');
              }}
              aria-label="Search in chat"
              title="Search in chat ( / or ⌘F )"
              data-testid="reader-find-toggle"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showFindBar
                  ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                  : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              aria-label="Chat info and controls"
              title="Info, Thinking & Tools ( I )"
              data-testid="reader-details-toggle"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showInspector
                  ? 'bg-[var(--cv-surface-tonal)] text-[var(--cv-ink)]'
                  : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              <Info className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Inline In-Chat Find Bar */}
        {showFindBar && (() => {
          const q = findQuery.trim().toLowerCase();
          const matchCount = q
            ? selectedChat.messages.filter((m) =>
                m.parts.some(
                  (p) => p.state === 'live' && (p.content ?? '').toLowerCase().includes(q)
                )
              ).length
            : 0;
          return (
            <div className="flex items-center gap-2 border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 px-6 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Find in this chat…"
                aria-label="Find in this chat"
                data-testid="reader-find-input"
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
              />
              {q && (
                <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {matchCount} {matchCount === 1 ? 'match' : 'matches'}
                </span>
              )}
              <button
                type="button"
                aria-label="Close find bar"
                onClick={() => {
                  setShowFindBar(false);
                  setFindQuery('');
                }}
                className="rounded p-1 text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })()}

        {/* Open Flat Reading Surface (Zero card borders around messages) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="cv-scroll flex-1 overflow-y-auto px-6 py-8">
            <div className="mx-auto max-w-3xl space-y-6">
              <div className="space-y-2 pb-1">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <InlineMetaRow
                    items={[
                      SOURCE_LABELS[selectedChat.source],
                      selectedChat.project_name,
                      formatShortDate(selectedChat.created_at),
                      selectedChat.has_ascii
                        ? `ASCII ${Math.round(selectedChat.ascii_ratio * 100)}%`
                        : null,
                    ]}
                  />
                  <span
                    data-testid="reader-chat-storage"
                    className="font-mono text-xs tabular-nums text-[var(--cv-ink-muted)]"
                  >
                    {formatBytes(totals.compressed)}{' '}
                    <span className="text-[var(--cv-ink-subtle)]">
                      ({formatBytes(totals.raw)} raw)
                    </span>
                  </span>
                </div>

                {/* Inline editable tags */}
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                  <Tag className="h-3 w-3 text-[var(--cv-ink-subtle)]" />
                  {selectedChat.import_tags.map((tag) => (
                    <span
                      key={tag}
                      className="group/tag inline-flex items-center gap-1 font-mono text-[11px] text-[var(--cv-ink-muted)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onChangeTokens([{ key: 'tag', value: tag }]);
                          onBackToList();
                        }}
                        title={`Filter all chats tagged "${tag}"`}
                        className="hover:text-[var(--cv-accent)] hover:underline cursor-pointer"
                      >
                        {tag}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateChatTags(
                            selectedChat.chat_id,
                            selectedChat.import_tags.filter((t) => t !== tag)
                          )
                        }
                        aria-label={`Remove tag ${tag}`}
                        className="opacity-40 hover:opacity-100 hover:text-[var(--cv-danger)] cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}

                  {addingTag ? (
                    <input
                      type="text"
                      autoFocus
                      value={newTagDraft}
                      onChange={(e) => setNewTagDraft(e.target.value)}
                      onBlur={() => handleCommitInlineTag(selectedChat)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitInlineTag(selectedChat);
                        if (e.key === 'Escape') {
                          setNewTagDraft('');
                          setAddingTag(false);
                        }
                      }}
                      placeholder="new-tag"
                      data-testid="reader-inline-tag-input"
                      className="h-5 w-24 rounded border border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-1.5 font-mono text-[11px] text-[var(--cv-ink)] focus:outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingTag(true)}
                      data-testid="reader-add-tag-btn"
                      className="inline-flex items-center gap-0.5 text-[11px] text-[var(--cv-accent)] hover:underline cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Add tag</span>
                    </button>
                  )}
                </div>

                {selectedChat.note && (
                  <p className="text-xs text-[var(--cv-ink-muted)] italic">
                    {selectedChat.note}
                  </p>
                )}
              </div>

              {detailLoading && selectedChat.messages.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--cv-ink-subtle)]">
                  Loading conversation…
                </div>
              ) : detailError && selectedChat.messages.length === 0 ? (
                <div className="rounded-lg border border-[var(--cv-danger)]/30 bg-[var(--cv-danger-bg)]/40 p-4 text-xs text-[var(--cv-danger)]">
                  Failed to load conversation: {detailError}
                </div>
              ) : (
              <div className="space-y-7">
                {selectedChat.messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const alignRight = chatLayout === 'aligned' && isUser;
                  const q = findQuery.trim().toLowerCase();
                  const matchesFind =
                    Boolean(q) &&
                    msg.parts.some(
                      (p) =>
                        p.state === 'live' &&
                        (p.content ?? '').toLowerCase().includes(q)
                    );
                  const isHighlighted =
                    highlightMessageId === msg.message_id || matchesFind;
                  const menuOpen = openMenuMsgId === msg.message_id;

                  const visibleParts = msg.parts.filter((p) => {
                    if (p.class === 'thinking' && !showThinking) return false;
                    if (
                      (p.class === 'tool_call' || p.class === 'tool_output') &&
                      !showTools
                    ) {
                      return false;
                    }
                    return true;
                  });

                  const firstTextSnippet =
                    msg.parts
                      .find((p) => p.class === 'text' && p.content)
                      ?.content?.slice(0, 56) ?? `${msg.role} message`;

                  const exactTimestamp = new Date(msg.timestamp).toLocaleString(
                    'en-US',
                    {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hour12: false,
                    }
                  );

                  return (
                    <article
                      id={`msg-${msg.message_id}`}
                      key={msg.message_id}
                      className={`group relative rounded-lg transition-colors ${
                        isHighlighted
                          ? 'bg-[var(--cv-accent-container)]/40 px-3 py-2 -mx-3'
                          : ''
                      } ${alignRight ? 'flex flex-col items-end' : ''}`}
                    >
                      {/* Turn header row: quiet role + three-dot menu */}
                      <div
                        className={`mb-1.5 flex items-center gap-2 ${
                          alignRight ? 'flex-row-reverse' : 'justify-between w-full'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs text-[var(--cv-ink-subtle)]">
                          <span className="font-medium text-[var(--cv-ink-muted)]">
                            {isUser ? 'You' : SOURCE_LABELS[selectedChat.source]}
                          </span>
                        </div>

                        {/* Always-visible Copy, Edit, and Three-dot message actions */}
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Copy message"
                            title="Copy message"
                            data-testid={`msg-copy-btn-${msg.message_id}`}
                            onClick={() =>
                              handleCopyMessage(msg.message_id, msg.parts)
                            }
                            className={`inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                              copiedMsgId === msg.message_id
                                ? 'text-[var(--cv-accent)] bg-[var(--cv-accent-container)]/60'
                                : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                            }`}
                          >
                            {copiedMsgId === msg.message_id ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>

                          {(() => {
                            const editableTextPart = msg.parts.find(
                              (p) => p.state === 'live' && p.class === 'text'
                            );
                            if (!editableTextPart) return null;
                            return (
                              <button
                                type="button"
                                aria-label="Edit message"
                                title="Edit message"
                                data-testid={`msg-edit-btn-${msg.message_id}`}
                                onClick={() => {
                                  setEditingPartId(editableTextPart.part_id);
                                  setPartDraft(editableTextPart.content ?? '');
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            );
                          })()}

                          <div className="relative" ref={menuOpen ? menuRef : undefined}>
                            <button
                              type="button"
                              aria-label="Message actions"
                              data-testid={`msg-menu-btn-${msg.message_id}`}
                              onClick={() => {
                                if (menuOpen) {
                                  setOpenMenuMsgId(null);
                                  setListPickerMode(null);
                                } else {
                                  setOpenMenuMsgId(msg.message_id);
                                  setListPickerMode(null);
                                }
                              }}
                              className={`flex h-6 w-6 items-center justify-center rounded text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer ${
                                menuOpen ? 'bg-[var(--cv-surface-tonal)]' : ''
                              }`}
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>

                          {menuOpen && (
                            <div
                              role="menu"
                              data-testid={`msg-menu-${msg.message_id}`}
                              className={`absolute top-7 z-30 w-64 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-lg ${
                                alignRight ? 'left-0' : 'right-0'
                              }`}
                            >
                              {/* Exact Date & Time */}
                              <div className="flex items-start gap-2.5 border-b border-[var(--cv-border)] px-2.5 py-2 text-xs">
                                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
                                <div className="min-w-0">
                                  <div className="font-mono text-[11px] font-medium tabular-nums text-[var(--cv-ink)]">
                                    {exactTimestamp}
                                  </div>
                                  <div className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                                    {msg.message_id}
                                  </div>
                                </div>
                              </div>

                              {!listPickerMode ? (
                                <div className="pt-1 space-y-0.5">
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => setListPickerMode('message')}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                  >
                                    <BookmarkPlus className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                                    <span>Add message to list…</span>
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => setListPickerMode('chat')}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                                    <span>Add entire chat to list…</span>
                                  </button>
                                </div>
                              ) : (
                                <div className="pt-1.5 space-y-1.5">
                                  <div className="flex items-center justify-between px-2 text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                                    <span>
                                      {listPickerMode === 'message'
                                        ? 'Save message reference to:'
                                        : 'Save entire chat to:'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setListPickerMode(null)}
                                      className="text-[var(--cv-accent)] hover:underline cursor-pointer"
                                    >
                                      Back
                                    </button>
                                  </div>
                                  <div className="space-y-0.5">
                                    {savedLists.map((list) => (
                                      <button
                                        key={list.list_id}
                                        type="button"
                                        onClick={() => {
                                          onAddToList(list.list_id, {
                                            kind: listPickerMode,
                                            chat_id: selectedChat.chat_id,
                                            message_id:
                                              listPickerMode === 'message'
                                                ? msg.message_id
                                                : undefined,
                                            label:
                                              listPickerMode === 'message'
                                                ? firstTextSnippet
                                                : selectedChat.title,
                                          });
                                          setOpenMenuMsgId(null);
                                          setListPickerMode(null);
                                        }}
                                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                      >
                                        <span className="truncate">{list.name}</span>
                                        <span className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                                          {list.items.length}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                  <div className="flex gap-1 border-t border-[var(--cv-border)] pt-1.5 px-1">
                                    <input
                                      type="text"
                                      value={newListName}
                                      onChange={(e) => setNewListName(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' && newListName.trim()) {
                                          onCreateListAndAdd(newListName.trim(), {
                                            kind: listPickerMode,
                                            chat_id: selectedChat.chat_id,
                                            message_id:
                                              listPickerMode === 'message'
                                                ? msg.message_id
                                                : undefined,
                                            label:
                                              listPickerMode === 'message'
                                                ? firstTextSnippet
                                                : selectedChat.title,
                                          });
                                          setOpenMenuMsgId(null);
                                          setListPickerMode(null);
                                          setNewListName('');
                                        }
                                      }}
                                      placeholder="New list name…"
                                      className="h-7 flex-1 rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px] text-[var(--cv-ink)] focus:outline-none focus:border-[var(--cv-accent)]"
                                    />
                                    <button
                                      type="button"
                                      aria-label="Create list and add"
                                      onClick={() => {
                                        if (!newListName.trim()) return;
                                        onCreateListAndAdd(newListName.trim(), {
                                          kind: listPickerMode,
                                          chat_id: selectedChat.chat_id,
                                          message_id:
                                            listPickerMode === 'message'
                                              ? msg.message_id
                                              : undefined,
                                          label:
                                            listPickerMode === 'message'
                                              ? firstTextSnippet
                                              : selectedChat.title,
                                        });
                                        setOpenMenuMsgId(null);
                                        setListPickerMode(null);
                                        setNewListName('');
                                      }}
                                      className="flex h-7 w-7 items-center justify-center rounded bg-[var(--cv-accent)] text-white cursor-pointer"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                          </div>
                        </div>
                      </div>

                      {/* Message Parts — NO bordered card boxes */}
                      <div
                        className={`space-y-2.5 ${
                          alignRight ? 'max-w-[78%] items-end' : 'w-full'
                        }`}
                      >
                        {visibleParts.map((part) => {
                          const isStubbed = part.state !== 'live';
                          if (isStubbed) {
                            return (
                              <div
                                key={part.part_id}
                                className="py-1 font-mono text-xs text-[var(--cv-ink-subtle)]"
                              >
                                {part.stub_note ??
                                  `[dropped ${part.class}: ${formatBytes(part.raw_bytes)}]`}
                              </div>
                            );
                          }

                          // Collapsible flat inline rows for thinking / tool calls / tool outputs (Claude Code style)
                          if (
                            part.class === 'thinking' ||
                            part.class === 'tool_call' ||
                            part.class === 'tool_output' ||
                            part.class === 'attachment'
                          ) {
                            const isOpen = Boolean(expandedBlocks[part.part_id]);
                            return (
                              <div key={part.part_id} className="space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-xs text-[var(--cv-ink-muted)]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedBlocks((prev) => ({
                                        ...prev,
                                        [part.part_id]: !prev[part.part_id],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1.5 text-left hover:text-[var(--cv-ink)] cursor-pointer"
                                  >
                                    {isOpen ? (
                                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                    <span className="font-medium">
                                      {PART_CLASS_LABELS[part.class]}
                                    </span>
                                    {part.tool_name && (
                                      <span className="font-mono text-[11px] text-[var(--cv-ink-subtle)]">
                                        {part.tool_name}
                                      </span>
                                    )}
                                    {part.attachment_name && (
                                      <span className="font-mono text-[11px] text-[var(--cv-ink-subtle)]">
                                        {part.attachment_name}
                                      </span>
                                    )}
                                    <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                                      · {formatBytes(part.raw_bytes)}
                                    </span>
                                  </button>

                                  <div className="flex items-center gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setExpandedBlocks((prev) => ({
                                          ...prev,
                                          [part.part_id]: true,
                                        }));
                                        setEditingPartId(part.part_id);
                                        setPartDraft(part.content ?? '');
                                      }}
                                      className="text-[11px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-accent)] cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onPrunePart(selectedChat.chat_id, msg.message_id, part)
                                      }
                                      className="text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-warn)] cursor-pointer"
                                    >
                                      Drop
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onPurgePart(selectedChat.chat_id, msg.message_id, part)
                                      }
                                      className="text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-danger)] cursor-pointer"
                                    >
                                      Purge
                                    </button>
                                  </div>
                                </div>

                                {isOpen &&
                                  (editingPartId === part.part_id ? (
                                    <div className="space-y-2 rounded-lg border border-[var(--cv-accent)]/50 bg-[var(--cv-surface-tonal)] p-2.5">
                                      <textarea
                                        autoFocus
                                        rows={6}
                                        value={partDraft}
                                        onChange={(e) => setPartDraft(e.target.value)}
                                        aria-label={`Edit ${PART_CLASS_LABELS[part.class]}`}
                                        className="w-full resize-y rounded bg-[var(--cv-surface)] px-2.5 py-2 font-mono text-xs leading-relaxed text-[var(--cv-ink)] focus:outline-none"
                                      />
                                      <div className="flex justify-end gap-2">
                                        <button
                                          type="button"
                                          onClick={() => setEditingPartId(null)}
                                          className="rounded px-2.5 py-1 text-xs text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-hover)] cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onEditPartContent(
                                              selectedChat.chat_id,
                                              msg.message_id,
                                              part.part_id,
                                              partDraft
                                            );
                                            setEditingPartId(null);
                                          }}
                                          className="rounded bg-[var(--cv-accent)] px-3 py-1 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
                                        >
                                          Save
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <pre className="cv-scroll overflow-x-auto whitespace-pre-wrap rounded-lg bg-[var(--cv-surface-tonal)]/70 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[var(--cv-ink-muted)]">
                                      {part.content}
                                    </pre>
                                  ))}
                              </div>
                            );
                          }

                          // Inline edit mode for user/assistant text turns
                          if (editingPartId === part.part_id) {
                            return (
                              <div
                                key={part.part_id}
                                className="w-full space-y-2 rounded-xl border border-[var(--cv-accent)]/50 bg-[var(--cv-surface-tonal)] p-3"
                              >
                                <textarea
                                  autoFocus
                                  rows={Math.max(3, (partDraft.match(/\n/g)?.length ?? 0) + 2)}
                                  value={partDraft}
                                  onChange={(e) => setPartDraft(e.target.value)}
                                  aria-label="Edit message text"
                                  data-testid={`part-edit-textarea-${part.part_id}`}
                                  className="w-full resize-y rounded-lg bg-[var(--cv-surface)] px-3 py-2 text-[14.5px] leading-relaxed text-[var(--cv-ink)] focus:outline-none"
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingPartId(null)}
                                    className="rounded-md px-3 py-1 text-xs text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-hover)] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`part-edit-save-${part.part_id}`}
                                    onClick={() => {
                                      onEditPartContent(
                                        selectedChat.chat_id,
                                        msg.message_id,
                                        part.part_id,
                                        partDraft
                                      );
                                      setEditingPartId(null);
                                    }}
                                    className="rounded-md bg-[var(--cv-accent)] px-3.5 py-1 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          // Plain open text — no box/card! Subtle tonal tint for user turns only.
                          return (
                            <div
                              key={part.part_id}
                              onDoubleClick={() => {
                                setEditingPartId(part.part_id);
                                setPartDraft(part.content ?? '');
                              }}
                              title="Double-click to edit"
                              className={`whitespace-pre-wrap text-[15px] leading-relaxed text-[var(--cv-ink)] ${
                                isUser
                                  ? 'rounded-xl bg-[var(--cv-surface-tonal)] px-4 py-2.5'
                                  : part.has_ascii
                                    ? 'font-mono text-[12.5px] leading-snug overflow-x-auto'
                                    : ''
                              }`}
                            >
                              {part.content}
                              {showAsciiHint && part.has_ascii && (
                                <div className="mt-1.5 font-mono text-[10px] text-[var(--cv-accent)]">
                                  ASCII diagram / table detected
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}
              </div>
              )}
            </div>
          </div>

          {/* Right Info Drawer (show/hide + delete thinking/tools + shortcuts) */}
          {showInspector && (
            <aside className="cv-scroll flex w-80 shrink-0 flex-col overflow-y-auto border-l border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
                  Thinking & Tools
                </h3>

                <div className="mt-2 divide-y divide-[var(--cv-border)] border-b border-[var(--cv-border)] pb-1">
                  <ToggleSwitch
                    checked={showThinking}
                    onChange={setShowThinking}
                    label="Show thinking"
                    description="Press H to toggle"
                  />
                  <ToggleSwitch
                    checked={showTools}
                    onChange={setShowTools}
                    label="Show tools"
                    description="Press T to toggle"
                  />
                </div>

                <p className="mt-3 text-xs text-[var(--cv-ink-subtle)]">
                  Delete bytes below permanently (keeps readable stub size).
                </p>
                <div className="mt-2.5 space-y-1.5">
                  <button
                    type="button"
                    disabled={liveChatCounts.thinking === 0}
                    onClick={() =>
                      onPruneChatByClass(selectedChat.chat_id, 'thinking')
                    }
                    className="flex w-full items-center justify-between rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                      Delete thinking
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                      {liveChatCounts.thinking}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={liveChatCounts.tool_call === 0}
                    onClick={() =>
                      onPruneChatByClass(selectedChat.chat_id, 'tool_call')
                    }
                    className="flex w-full items-center justify-between rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                      Delete tool calls
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                      {liveChatCounts.tool_call}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={liveChatCounts.tool_output === 0}
                    onClick={() =>
                      onPruneChatByClass(selectedChat.chat_id, 'tool_output')
                    }
                    className="flex w-full items-center justify-between rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                      Delete tool outputs
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                      {liveChatCounts.tool_output}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      liveChatCounts.tool_call === 0 &&
                      liveChatCounts.tool_output === 0
                    }
                    onClick={() =>
                      onPruneChatByClass(selectedChat.chat_id, 'all_tools')
                    }
                    className="flex w-full items-center justify-between rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
                  >
                    <span>Delete all tools</span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                      {liveChatCounts.tool_call + liveChatCounts.tool_output}
                    </span>
                  </button>
                </div>
              </div>

              <div className="border-t border-[var(--cv-border)] pt-4">
                <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
                  Project & Metadata
                </h3>
                <dl className="mt-3 space-y-2.5 text-xs">
                  <div className="space-y-1">
                    <dt className="text-[var(--cv-ink-subtle)]">Archived folder</dt>
                    <dd>
                      {editingProject ? (
                        <input
                          type="text"
                          autoFocus
                          value={projectDraft}
                          onChange={(e) => setProjectDraft(e.target.value)}
                          onBlur={() => {
                            const next = projectDraft.trim();
                            if (next && next !== selectedChat.project_name) {
                              onRenameProject(selectedChat.project_name, next);
                            }
                            setEditingProject(false);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const next = projectDraft.trim();
                              if (next && next !== selectedChat.project_name) {
                                onRenameProject(selectedChat.project_name, next);
                              }
                              setEditingProject(false);
                            }
                            if (e.key === 'Escape') setEditingProject(false);
                          }}
                          className="w-full rounded border border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-2 py-1 text-xs text-[var(--cv-ink)] focus:outline-none"
                        />
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[var(--cv-ink)]">
                            {selectedChat.project_name}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setProjectDraft(selectedChat.project_name);
                              setEditingProject(true);
                            }}
                            aria-label="Rename project folder"
                            className="text-[var(--cv-ink-subtle)] hover:text-[var(--cv-accent)] cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </dd>
                  </div>

                  {selectedChat.workspace_path && (
                    <div className="space-y-0.5">
                      <dt className="text-[var(--cv-ink-subtle)]">Original workspace</dt>
                      <dd className="truncate font-mono text-[11px] text-[var(--cv-ink-muted)]">
                        {selectedChat.workspace_path}
                      </dd>
                    </div>
                  )}

                  <div className="flex justify-between gap-3 pt-1">
                    <dt className="text-[var(--cv-ink-subtle)]">Move to folder</dt>
                    <dd>
                      <select
                        value={selectedChat.project_name}
                        onChange={(e) =>
                          onMoveChatsToProject([selectedChat.chat_id], e.target.value)
                        }
                        aria-label="Move chat to folder"
                        className="h-7 rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px] text-[var(--cv-ink)]"
                      >
                        {availableProjects.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </dd>
                  </div>

                  <div className="flex justify-between gap-3">
                    <dt className="text-[var(--cv-ink-subtle)]">Raw / Packed</dt>
                    <dd className="font-mono tabular-nums text-[var(--cv-ink)]">
                      {formatBytes(totals.raw)} / {formatBytes(totals.compressed)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Quick Note / Decision Summary */}
              <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
                    Quick note
                  </h3>
                  {!editingNote && (
                    <button
                      type="button"
                      onClick={() => {
                        setNoteDraft(selectedChat.note ?? '');
                        setEditingNote(true);
                      }}
                      className="text-[11px] text-[var(--cv-accent)] hover:underline cursor-pointer"
                    >
                      {selectedChat.note ? 'Edit' : 'Add'}
                    </button>
                  )}
                </div>
                {editingNote ? (
                  <div className="space-y-1.5">
                    <textarea
                      autoFocus
                      rows={3}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Short decision summary or context…"
                      className="w-full rounded-lg border border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] p-2 text-xs text-[var(--cv-ink)] focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingNote(false)}
                        className="px-2 py-1 text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateChatNote(selectedChat.chat_id, noteDraft.trim());
                          setEditingNote(false);
                        }}
                        className="rounded bg-[var(--cv-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--cv-ink-muted)]">
                    {selectedChat.note || 'No note yet.'}
                  </p>
                )}
              </div>

              {/* Files Touched (Coding Agents) */}
              {selectedChat.files_touched && selectedChat.files_touched.length > 0 && (
                <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
                  <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[var(--cv-ink)]">
                    <FileCode2 className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                    <span>Files touched</span>
                  </h3>
                  <ul className="space-y-1 font-mono text-[11px] text-[var(--cv-ink-muted)]">
                    {selectedChat.files_touched.map((file) => (
                      <li key={file} className="truncate">
                        {file}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border-t border-[var(--cv-border)] pt-3">
                <ToggleSwitch
                  checked={showAsciiHint}
                  onChange={setShowAsciiHint}
                  label="Label ASCII blocks"
                />
              </div>

              <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    onCopyText(
                      buildCompactContextMarkdown(selectedChat),
                      'Copied compact Markdown context'
                    )
                  }
                  data-testid="reader-copy-context-btn"
                  className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
                  <span>Copy compact context</span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTier(selectedChat.chat_id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <Snowflake className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
                  <span>
                    {selectedChat.tier === 'cold'
                      ? 'Restore to Live tier'
                      : 'Archive to Cold'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleHidden(selectedChat.chat_id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  {selectedChat.hidden ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  <span>{selectedChat.hidden ? 'Unhide chat' : 'Hide chat'}</span>
                </button>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onExportChat(selectedChat, 'bin')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export .bin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportChat(selectedChat, 'markdown_zip')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>.md (.zip)</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onTrashChats([selectedChat.chat_id])}
                  className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-danger)]/30 bg-[var(--cv-danger-bg)]/40 px-3 py-2 text-xs font-medium text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Move to Trash</span>
                </button>
              </div>

              <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
                <h3 className="font-display text-xs font-semibold text-[var(--cv-ink-muted)]">
                  Keyboard shortcuts
                </h3>
                <dl className="space-y-1.5 text-[11px] text-[var(--cv-ink-subtle)]">
                  {[
                    { keys: '/ or ⌘F', label: 'Search in chat' },
                    { keys: 'H', label: 'Show / hide thinking' },
                    { keys: 'T', label: 'Show / hide tools' },
                    { keys: 'Shift + H', label: 'Delete thinking' },
                    { keys: 'Shift + T', label: 'Delete all tools' },
                    { keys: 'I', label: 'Toggle this panel' },
                    { keys: 'Esc', label: 'Close panel / find / edit' },
                  ].map((s) => (
                    <div
                      key={s.keys}
                      className="flex items-center justify-between gap-2"
                    >
                      <span>{s.label}</span>
                      <kbd className="rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-muted)]">
                        {s.keys}
                      </kbd>
                    </div>
                  ))}
                </dl>
              </div>
            </aside>
          )}
        </div>
      </div>
    );
  }

  // --- CHATS LIST / SEARCH VIEW ---
  const allVisibleSelected =
    results.length > 0 &&
    results.every((r) => selectedIds.includes(r.chat.chat_id));

  return (
    <div className="mx-auto max-w-[1220px] space-y-4 p-6">
      <FilterToolbar
        chats={nonTrashed}
        tokens={tokens}
        freeText={freeText}
        includeCold={includeCold}
        skippedColdCount={skippedColdCount}
        tagMatchMode={tagMatchMode}
        searchScope={searchScope}
        searchRole={searchRole}
        sortBy={sortBy}
        resultCount={results.length}
        focusSearchToken={focusSearchToken}
        onAddToken={handleAddToken}
        onRemoveToken={(idx) =>
          onChangeTokens(tokens.filter((_, i) => i !== idx))
        }
        onRemoveTokenByMatch={handleRemoveTokenByMatch}
        onSetDateTokens={handleSetDateTokens}
        onChangeFreeText={onChangeFreeText}
        onClearAll={() => {
          onChangeTokens([]);
          onChangeFreeText('');
        }}
        onToggleIncludeCold={() => onChangeIncludeCold(!includeCold)}
        onChangeTagMatchMode={onChangeTagMatchMode}
        onChangeSearchScope={onChangeSearchScope}
        onChangeSearchRole={onChangeSearchRole}
        onChangeSortBy={setSortBy}
        onSaveSmartList={onSaveSmartList}
      />

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--cv-accent)]/30 bg-[var(--cv-accent-container)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--cv-accent-ink)] tabular-nums">
            {selectedIds.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={moveTarget}
              onChange={(e) => {
                if (e.target.value) {
                  onMoveChatsToProject(selectedIds, e.target.value);
                  setMoveTarget('');
                  setSelectedIds([]);
                }
              }}
              aria-label="Move selected chats to project folder"
              className="h-8 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-xs text-[var(--cv-ink)]"
            >
              <option value="">Move to folder…</option>
              {availableProjects.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                onBulkSetTier(selectedIds, 'cold');
                setSelectedIds([]);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
            >
              <Snowflake className="h-3.5 w-3.5" />
              <span>Archive Cold</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onTrashChats(selectedIds);
                setSelectedIds([]);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--cv-danger)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Trash</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 text-xs text-[var(--cv-accent-ink)] hover:underline cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {results.length === 0 ? (
        <EmptyState
          icon={<Archive className="h-5 w-5" />}
          title={
            remoteSearchActive && remoteSearch?.loading
              ? 'Searching conversations…'
              : 'No conversations match'
          }
          description={
            remoteSearchActive && remoteSearch?.loading
              ? 'Looking up matching messages on the server.'
              : remoteSearchActive && remoteSearch?.error
                ? `Server search failed: ${remoteSearch.error}`
                : skippedColdCount > 0
                  ? `${skippedColdCount} Cold archive ${skippedColdCount === 1 ? 'chat is' : 'chats are'} excluded. Enable "Include Cold archive" inside Filters to search them.`
                  : 'Try removing a filter token or widening your search scope.'
          }
          actionLabel={
            skippedColdCount > 0
              ? 'Include Cold Chats'
              : tokens.length > 0 || freeText
                ? 'Clear Filters'
                : 'Import Chats'
          }
          onAction={() => {
            if (skippedColdCount > 0) onChangeIncludeCold(true);
            else if (tokens.length > 0 || freeText) {
              onChangeTokens([]);
              onChangeFreeText('');
            } else onOpenImport();
          }}
        />
      ) : (
        <div
          className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]"
          data-testid="conversation-list"
        >
          <div className="flex items-center justify-between gap-3 rounded-t-xl border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 px-4 py-2 text-xs text-[var(--cv-ink-muted)]">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={() =>
                  setSelectedIds(
                    allVisibleSelected
                      ? []
                      : results.map((r) => r.chat.chat_id)
                  )
                }
                aria-label="Select all visible chats"
                className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)] cursor-pointer"
              />
              <span className="tabular-nums">
                {results.length}{' '}
                {results.length === 1 ? 'conversation' : 'conversations'}
              </span>
            </label>
            <span className="text-[11px] text-[var(--cv-ink-subtle)]">
              {searchScope === 'title'
                ? 'Searching titles only'
                : searchRole === 'all'
                  ? 'Searching titles & all messages'
                  : searchRole === 'user'
                    ? 'Searching your prompts'
                    : searchRole === 'assistant'
                      ? 'Searching AI replies'
                      : 'Searching tools & thinking'}
            </span>
          </div>

          <ul className="divide-y divide-[var(--cv-border)]">
            {results.map(({ chat, snippet, snippetLabel, matchedMessageId }, index) => {
              const totals = getChatByteTotals(chat);
              const selected = selectedIds.includes(chat.chat_id);
              const rowMenuOpen = openRowMenuId === chat.chat_id;
              const isLast = index === results.length - 1;
              return (
                <li
                  key={chat.chat_id}
                  className={`group px-4 py-3 transition-colors ${
                    isLast ? 'rounded-b-xl' : ''
                  } ${
                    selected
                      ? 'bg-[var(--cv-accent-container)]/45'
                      : 'hover:bg-[var(--cv-surface-tonal)]/45'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(chat.chat_id)
                            ? prev.filter((id) => id !== chat.chat_id)
                            : [...prev, chat.chat_id]
                        )
                      }
                      aria-label={`Select ${chat.title}`}
                      className="mt-1 h-3.5 w-3.5 shrink-0 rounded accent-[var(--cv-accent)] cursor-pointer"
                    />

                    <div className="min-w-0 flex-1 space-y-1.5">
                      {/* Line 1: Full title + right-aligned date & size */}
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                        <button
                          type="button"
                          onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
                          className="min-w-0 flex-1 text-left text-[14px] font-medium leading-snug text-[var(--cv-ink)] hover:text-[var(--cv-accent)] transition-colors cursor-pointer"
                        >
                          {chat.title}
                        </button>
                        <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
                          <span>{formatShortDate(chat.created_at)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[var(--cv-ink-muted)]">
                            {formatBytes(totals.compressed)}
                          </span>
                        </div>
                      </div>

                      {/* Line 2: Quiet source · project · #tags + right-aligned actions */}
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--cv-ink-muted)]">
                          <span>{SOURCE_LABELS[chat.source]}</span>
                          <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                            ·
                          </span>
                          <span className="truncate">{chat.project_name}</span>
                          {chat.tier === 'cold' && (
                            <>
                              <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 text-[var(--cv-accent-ink)]">
                                <Snowflake className="h-3 w-3" />
                                Cold
                              </span>
                            </>
                          )}
                          {chat.hidden && (
                            <>
                              <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 text-[var(--cv-ink-subtle)]">
                                <EyeOff className="h-3 w-3" />
                                Hidden
                              </span>
                            </>
                          )}
                          {chat.has_ascii && (
                            <>
                              <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="tabular-nums text-[var(--cv-ink-subtle)]">
                                ASCII {Math.round(chat.ascii_ratio * 100)}%
                              </span>
                            </>
                          )}
                          {chat.import_tags.length > 0 && (
                            <>
                              <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                {chat.import_tags.map((tag) => (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() => handleAddToken({ key: 'tag', value: tag })}
                                    className="font-mono text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-accent)] transition-colors cursor-pointer"
                                    title={`Filter by #${tag}`}
                                  >
                                    #{tag}
                                  </button>
                                ))}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              onCopyText(buildResumeCommand(chat), 'Copied resume command')
                            }
                            title="Copy resume command"
                            aria-label={`Copy resume command for ${chat.title}`}
                            className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-accent)] cursor-pointer"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                          </button>

                          <div
                            className="relative"
                            ref={
                              openExportRowId === chat.chat_id
                                ? exportMenuRef
                                : undefined
                            }
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setOpenExportRowId(
                                  openExportRowId === chat.chat_id
                                    ? null
                                    : chat.chat_id
                                )
                              }
                              title="Export chat"
                              aria-label={`Export ${chat.title}`}
                              data-testid={`chat-export-btn-${chat.chat_id}`}
                              className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-accent)] cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>

                            {openExportRowId === chat.chat_id && (
                              <div
                                role="menu"
                                className="absolute right-0 top-7 z-30 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left shadow-lg"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenExportRowId(null);
                                    onExportChat(chat, 'bin');
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                >
                                  <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  <span>Export .bin</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenExportRowId(null);
                                    onExportChat(chat, 'markdown_zip');
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                >
                                  <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  <span>Markdown (.zip)</span>
                                </button>
                              </div>
                            )}
                          </div>

                          <div
                            className="relative"
                            ref={rowMenuOpen ? rowMenuRef : undefined}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setOpenRowMenuId(rowMenuOpen ? null : chat.chat_id)
                              }
                              aria-label={`More actions for ${chat.title}`}
                              className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-ink)] cursor-pointer"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>

                            {rowMenuOpen && (
                              <div
                                role="menu"
                                className="absolute right-0 top-7 z-30 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left shadow-lg"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    onOpenChatWithDetails(chat.chat_id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                >
                                  <Info className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  <span>Details & edit</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    onToggleTier(chat.chat_id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                >
                                  <Snowflake className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  <span>
                                    {chat.tier === 'cold' ? 'Move to Live' : 'Archive Cold'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    onToggleHidden(chat.chat_id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                >
                                  {chat.hidden ? (
                                    <Eye className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  ) : (
                                    <EyeOff className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                                  )}
                                  <span>{chat.hidden ? 'Unhide' : 'Hide chat'}</span>
                                </button>
                                <div className="my-1 border-t border-[var(--cv-border)]" />
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    onTrashChats([chat.chat_id]);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Move to Trash</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Line 3: Match snippet (with role label) or touched files preview */}
                      {snippet ? (
                        <button
                          type="button"
                          onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
                          className="flex w-full items-baseline gap-2 rounded-md bg-[var(--cv-surface-tonal)]/65 px-2.5 py-1.5 text-left hover:bg-[var(--cv-surface-tonal)] transition-colors cursor-pointer"
                        >
                          {snippetLabel && (
                            <span className="shrink-0 text-[11px] font-medium text-[var(--cv-accent-ink)]">
                              {snippetLabel}:
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--cv-ink-muted)]">
                            {snippet}
                          </span>
                        </button>
                      ) : chat.files_touched && chat.files_touched.length > 0 ? (
                        <div className="flex items-center gap-1.5 truncate font-mono text-[11px] text-[var(--cv-ink-subtle)]">
                          <FileCode2 className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">
                            {chat.files_touched.slice(0, 3).join(', ')}
                            {chat.files_touched.length > 3
                              ? ` +${chat.files_touched.length - 3}`
                              : ''}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
