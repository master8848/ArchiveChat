import { useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Info,
  Pencil,
  Plus,
  Search,
  Tag,
  Terminal,
  X,
} from 'lucide-react';
import type {
  Chat,
  ChatLayoutMode,
  ParsedFilterToken,
  Part,
  SavedList,
} from '../../types/vault';
import {
  buildResumeCommand,
  formatBytes,
  formatShortDate,
  getChatByteTotals,
  SOURCE_LABELS,
} from '../../utils/format';
import { InlineMetaRow } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  getLivePartCounts,
  getMessageClipboardText,
} from './helpers';
import { MessageRow } from './MessageRow';
import { ReaderInspector } from './ReaderInspector';
import type {
  ListReferenceItem,
  PruneClass,
} from './types';
import type { ReaderState } from './useReaderState';

export interface ChatReaderProps {
  selectedChat: Chat;
  chats: Chat[];
  reader: ReaderState;
  chatLayout: ChatLayoutMode;
  savedLists: SavedList[];
  highlightMessageId: string | null;
  openInspectorToken?: number;
  detailLoading?: boolean;
  detailError?: string | null;
  onBackToList: () => void;
  onChangeTokens: (next: ParsedFilterToken[]) => void;
  onToggleHidden: (chatId: string) => void;
  onMoveChatsToProject: (chatIds: string[], projectName: string) => void;
  onRenameProject: (oldName: string, newName: string) => void;
  onPrunePart: (chatId: string, messageId: string, part: Part) => void;
  onPurgePart: (chatId: string, messageId: string, part: Part) => void;
  onPruneChatByClass: (chatId: string, targetClass: PruneClass) => void;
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
  onAddToList: (listId: string, item: ListReferenceItem) => void;
  onCreateListAndAdd: (listName: string, item: ListReferenceItem) => void;
  onDeleteMessage?: (chatId: string, messageId: string) => void;
  onDeleteChat?: (chatId: string) => void;
}

export function ChatReader({
  selectedChat,
  chats,
  reader,
  chatLayout,
  savedLists,
  highlightMessageId,
  openInspectorToken,
  detailLoading,
  detailError,
  onBackToList,
  onChangeTokens,
  onToggleHidden,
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
  onAddToList,
  onCreateListAndAdd,
  onDeleteMessage,
  onDeleteChat,
}: ChatReaderProps) {
  const {
    showThinking,
    setShowThinking,
    showTools,
    setShowTools,
    showAsciiHint,
    setShowAsciiHint,
    showInspector,
    setShowInspector,
    expandedBlocks,
    setExpandedBlocks,
    editingTitle,
    setEditingTitle,
    titleDraft,
    setTitleDraft,
    editingPartId,
    setEditingPartId,
    partDraft,
    setPartDraft,
    showFindBar,
    setShowFindBar,
    findQuery,
    setFindQuery,
    openMenuMsgId,
    setOpenMenuMsgId,
    listPickerMode,
    setListPickerMode,
    newListName,
    setNewListName,
    copiedMsgId,
    setCopiedMsgId,
    addingTag,
    setAddingTag,
    newTagDraft,
    setNewTagDraft,
  } = reader;
  const findInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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
        onPruneChatByClass(selectedChat.chat_id, 'thinking');
      } else if (e.key === 'T' && e.shiftKey) {
        e.preventDefault();
        onPruneChatByClass(selectedChat.chat_id, 'all_tools');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedChat.chat_id,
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
  }, [highlightMessageId, selectedChat.chat_id]);

  const availableProjects = useMemo(() => {
    const s = new Set<string>();
    chats
      .filter((c) => !c.trashed)
      .forEach((c) => s.add(c.project_name));
    return Array.from(s).sort();
  }, [chats]);

  const handleCopyMessage = (msgId: string, parts: Part[]) => {
    const text = getMessageClipboardText(parts);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedMsgId(msgId);
    onCopyMessage();
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1500);
  };

  const handleCommitInlineTag = (chat: Chat) => {
    const cleaned = newTagDraft.trim().toLowerCase().replace(/\s+/g, '-');
    if (cleaned && !chat.import_tags.includes(cleaned)) {
      onUpdateChatTags(chat.chat_id, [...chat.import_tags, cleaned]);
    }
    setNewTagDraft('');
    setAddingTag(false);
  };

  const closeMenu = () => {
    setOpenMenuMsgId(null);
    setListPickerMode(null);
  };

  const toggleMenu = (msgId: string) => {
    if (openMenuMsgId === msgId) {
      setOpenMenuMsgId(null);
      setListPickerMode(null);
    } else {
      setOpenMenuMsgId(msgId);
      setListPickerMode(null);
    }
  };

  const startEditPart = (partId: string, content: string, expand?: boolean) => {
    if (expand) {
      setExpandedBlocks((prev) => ({ ...prev, [partId]: true }));
    }
    setEditingPartId(partId);
    setPartDraft(content);
  };

  const saveEditPart = (messageId: string, partId: string) => {
    onEditPartContent(selectedChat.chat_id, messageId, partId, partDraft);
    setEditingPartId(null);
  };

  const toggleBlock = (partId: string) => {
    setExpandedBlocks((prev) => ({
      ...prev,
      [partId]: !prev[partId],
    }));
  };

  const totals = getChatByteTotals(selectedChat);
  const liveChatCounts = getLivePartCounts(selectedChat);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--cv-surface)]">
      {/* Top Bar: Back + Editable Chat Title (No breadcrumb) + View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--cv-border)] px-6 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Button
            type="button"
            onClick={onBackToList}
            aria-label="Back to all chats"
            data-testid="reader-back-btn"
            variant="ghost"
            size="icon-sm"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </Button>

          {editingTitle ? (
            <Input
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
              className="h-8 min-w-0 flex-1 rounded-md border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-2.5 py-1 font-display text-sm font-semibold text-[var(--cv-ink)] focus:outline-none"
            />
          ) : (
            <Button
              type="button"
              onClick={() => {
                setTitleDraft(selectedChat.title);
                setEditingTitle(true);
              }}
              title="Click to edit title"
              data-testid="reader-title-btn"
              variant="ghost"
              size="xs"
              className="group/title flex min-w-0 items-center gap-2 text-left cursor-pointer"
            >
              <h1 className="truncate font-display text-base font-semibold tracking-tight text-[var(--cv-ink)] group-hover/title:text-[var(--cv-accent)] transition-colors">
                {selectedChat.title}
              </h1>
              <Pencil className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)] opacity-60 group-hover/title:opacity-100 group-hover/title:text-[var(--cv-accent)]" />
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            onClick={() =>
              onCopyText(buildResumeCommand(selectedChat), 'Copied resume command')
            }
            aria-label="Copy resume command"
            title={`Copy: ${buildResumeCommand(selectedChat)}`}
            data-testid="reader-copy-resume-btn"
            variant="ghost"
            size="sm"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] transition-colors cursor-pointer"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Resume</span>
          </Button>

          <Button
            type="button"
            onClick={() => {
              setShowFindBar((v) => !v);
              if (showFindBar) setFindQuery('');
            }}
            aria-label="Search in chat"
            title="Search in chat ( / or ⌘F )"
            data-testid="reader-find-toggle"
            variant="ghost"
            size="icon-sm"
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
              showFindBar
                ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
            }`}
          >
            <Search className="h-4 w-4" />
          </Button>

          <Button
            type="button"
            onClick={() => setShowInspector((v) => !v)}
            aria-label="Chat info and controls"
            title="Info, Thinking & Tools ( I )"
            data-testid="reader-details-toggle"
            variant="ghost"
            size="icon-sm"
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
              showInspector
                ? 'bg-[var(--cv-surface-tonal)] text-[var(--cv-ink)]'
                : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
            }`}
          >
            <Info className="h-4 w-4" />
          </Button>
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
            <Input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find in this chat…"
              aria-label="Find in this chat"
              data-testid="reader-find-input"
              className="h-8 min-w-0 flex-1 border-transparent bg-transparent text-xs text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] shadow-none focus:outline-none"
            />
            {q && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                {matchCount} {matchCount === 1 ? 'match' : 'matches'}
              </span>
            )}
            <Button
              type="button"
              aria-label="Close find bar"
              onClick={() => {
                setShowFindBar(false);
                setFindQuery('');
              }}
              variant="ghost"
              size="icon-xs"
              className="rounded p-1 text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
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
                    <Button
                      type="button"
                      onClick={() => {
                        onChangeTokens([{ key: 'tag', value: tag }]);
                        onBackToList();
                      }}
                      title={`Filter all chats tagged "${tag}"`}
                      variant="ghost"
                      size="xs"
                      className="hover:text-[var(--cv-accent)] hover:underline cursor-pointer"
                    >
                      {tag}
                    </Button>
                    <Button
                      type="button"
                      onClick={() =>
                        onUpdateChatTags(
                          selectedChat.chat_id,
                          selectedChat.import_tags.filter((t) => t !== tag)
                        )
                      }
                      aria-label={`Remove tag ${tag}`}
                      variant="ghost"
                      size="icon-xs"
                      className="opacity-40 hover:opacity-100 hover:text-[var(--cv-danger)] cursor-pointer"
                    >
                      <X className="h-2.5 w-2.5" />
                    </Button>
                  </span>
                ))}

                {addingTag ? (
                  <Input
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
                    className="h-5 w-24 rounded border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-1.5 font-mono text-[11px] text-[var(--cv-ink)] focus:outline-none"
                  />
                ) : (
                  <Button
                    type="button"
                    onClick={() => setAddingTag(true)}
                    data-testid="reader-add-tag-btn"
                    variant="ghost"
                    size="xs"
                    className="inline-flex items-center gap-0.5 text-[11px] text-[var(--cv-accent)] hover:underline cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add tag</span>
                  </Button>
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
              {selectedChat.messages.map((msg) => (
                <MessageRow
                  key={msg.message_id}
                  msg={msg}
                  chatId={selectedChat.chat_id}
                  chatTitle={selectedChat.title}
                  sourceLabel={SOURCE_LABELS[selectedChat.source]}
                  alignRight={chatLayout === 'aligned' && msg.role === 'user'}
                  highlightMessageId={highlightMessageId}
                  findQuery={findQuery}
                  showThinking={showThinking}
                  showTools={showTools}
                  showAsciiHint={showAsciiHint}
                  savedLists={savedLists}
                  expandedBlocks={expandedBlocks}
                  editingPartId={editingPartId}
                  partDraft={partDraft}
                  copiedMsgId={copiedMsgId}
                  menuOpen={openMenuMsgId === msg.message_id}
                  listPickerMode={listPickerMode}
                  newListName={newListName}
                  menuRef={menuRef}
                  onToggleMenu={toggleMenu}
                  onCloseMenu={closeMenu}
                  onSetListPickerMode={setListPickerMode}
                  onChangeNewListName={setNewListName}
                  onCopyMessage={handleCopyMessage}
                  onStartEditPart={startEditPart}
                  onCancelEditPart={() => setEditingPartId(null)}
                  onSaveEditPart={saveEditPart}
                  onChangePartDraft={setPartDraft}
                  onToggleBlock={toggleBlock}
                  onPrunePart={(messageId, part) =>
                    onPrunePart(selectedChat.chat_id, messageId, part)
                  }
                  onPurgePart={(messageId, part) =>
                    onPurgePart(selectedChat.chat_id, messageId, part)
                  }
                  onAddToList={onAddToList}
                  onCreateListAndAdd={onCreateListAndAdd}
                  onDeleteMessage={onDeleteMessage}
                />
              ))}
            </div>
            )}
          </div>
        </div>

        {/* Right Info Drawer (show/hide + delete thinking/tools + shortcuts) */}
        {showInspector && (
          <ReaderInspector
            chat={selectedChat}
            reader={reader}
            totals={totals}
            availableProjects={availableProjects}
            liveCounts={liveChatCounts}
            showThinking={showThinking}
            onToggleThinking={setShowThinking}
            showTools={showTools}
            onToggleTools={setShowTools}
            showAsciiHint={showAsciiHint}
            onToggleAsciiHint={setShowAsciiHint}
            onPruneChatByClass={(targetClass) =>
              onPruneChatByClass(selectedChat.chat_id, targetClass)
            }
            onRenameProject={onRenameProject}
            onMoveChatsToProject={(projectName) =>
              onMoveChatsToProject([selectedChat.chat_id], projectName)
            }
            onUpdateChatNote={(nextNote) =>
              onUpdateChatNote(selectedChat.chat_id, nextNote)
            }
            onCopyText={onCopyText}
            onToggleHidden={() => onToggleHidden(selectedChat.chat_id)}
            onDeleteChat={
              onDeleteChat ? () => onDeleteChat(selectedChat.chat_id) : undefined
            }
            onExportChat={(format) => onExportChat(selectedChat, format)}
          />
        )}
      </div>
    </div>
  );
}
