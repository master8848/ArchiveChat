import type { RefObject } from 'react';
import {
  BookmarkPlus,
  Check,
  Clock,
  Copy,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { Message, Part, SavedList } from '../../types/vault';
import { getFirstTextSnippet } from './helpers';
import { MessagePart } from './MessagePart';
import type { ListPickerMode, ListReferenceItem } from './types';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export interface MessageRowProps {
  msg: Message;
  chatId: string;
  chatTitle: string;
  sourceLabel: string;
  alignRight: boolean;
  highlightMessageId: string | null;
  findQuery: string;
  showThinking: boolean;
  showTools: boolean;
  showAsciiHint: boolean;
  savedLists: SavedList[];
  expandedBlocks: Record<string, boolean>;
  editingPartId: string | null;
  partDraft: string;
  copiedMsgId: string | null;
  menuOpen: boolean;
  listPickerMode: ListPickerMode | null;
  newListName: string;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggleMenu: (msgId: string) => void;
  onCloseMenu: () => void;
  onSetListPickerMode: (mode: ListPickerMode | null) => void;
  onChangeNewListName: (value: string) => void;
  onCopyMessage: (msgId: string, parts: Part[]) => void;
  onStartEditPart: (partId: string, content: string, expand?: boolean) => void;
  onCancelEditPart: () => void;
  onSaveEditPart: (msgId: string, partId: string) => void;
  onChangePartDraft: (value: string) => void;
  onToggleBlock: (partId: string) => void;
  onPrunePart: (msgId: string, part: Part) => void;
  onPurgePart: (msgId: string, part: Part) => void;
  onAddToList: (listId: string, item: ListReferenceItem) => void;
  onCreateListAndAdd: (listName: string, item: ListReferenceItem) => void;
  onDeleteMessage?: (chatId: string, messageId: string) => void;
}

export function MessageRow({
  msg,
  chatId,
  chatTitle,
  sourceLabel,
  alignRight,
  highlightMessageId,
  findQuery,
  showThinking,
  showTools,
  showAsciiHint,
  savedLists,
  expandedBlocks,
  editingPartId,
  partDraft,
  copiedMsgId,
  menuOpen,
  listPickerMode,
  newListName,
  menuRef,
  onToggleMenu,
  onCloseMenu,
  onSetListPickerMode,
  onChangeNewListName,
  onCopyMessage,
  onStartEditPart,
  onCancelEditPart,
  onSaveEditPart,
  onChangePartDraft,
  onToggleBlock,
  onPrunePart,
  onPurgePart,
  onAddToList,
  onCreateListAndAdd,
  onDeleteMessage,
}: MessageRowProps) {
  const isUser = msg.role === 'user';
  const q = findQuery.trim().toLowerCase();
  const matchesFind =
    Boolean(q) &&
    msg.parts.some(
      (p) =>
        p.state === 'live' && (p.content ?? '').toLowerCase().includes(q)
    );
  const isHighlighted = highlightMessageId === msg.message_id || matchesFind;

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

  const firstTextSnippet = getFirstTextSnippet(msg.parts, msg.role);

  const exactTimestamp = new Date(msg.timestamp).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const editableTextPart = msg.parts.find(
    (p) => p.state === 'live' && p.class === 'text'
  );

  const pickerItem: ListReferenceItem | null = listPickerMode
    ? {
        kind: listPickerMode,
        chat_id: chatId,
        message_id: listPickerMode === 'message' ? msg.message_id : undefined,
        label: listPickerMode === 'message' ? firstTextSnippet : chatTitle,
      }
    : null;

  return (
    <article
      id={`msg-${msg.message_id}`}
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
            {isUser ? 'You' : sourceLabel}
          </span>
        </div>

        {/* Always-visible Copy, Edit, and Three-dot message actions */}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            aria-label="Copy message"
            title="Copy message"
            data-testid={`msg-copy-btn-${msg.message_id}`}
            onClick={() => onCopyMessage(msg.message_id, msg.parts)}
            variant="ghost"
            size="xs"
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
          </Button>

          {editableTextPart && (
            <Button
              type="button"
              aria-label="Edit message"
              title="Edit message"
              data-testid={`msg-edit-btn-${msg.message_id}`}
              onClick={() =>
                onStartEditPart(
                  editableTextPart.part_id,
                  editableTextPart.content ?? ''
                )
              }
              variant="ghost"
              size="icon-xs"
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
            >
              <Pencil className="h-3 w-3" />
            </Button>
          )}

          <div className="relative" ref={menuOpen ? menuRef : undefined}>
            <Button
              type="button"
              aria-label="Message actions"
              data-testid={`msg-menu-btn-${msg.message_id}`}
              onClick={() => onToggleMenu(msg.message_id)}
              variant="ghost"
              size="icon-xs"
              className={`flex h-6 w-6 items-center justify-center rounded text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer ${
                menuOpen ? 'bg-[var(--cv-surface-tonal)]' : ''
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>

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
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => onSetListPickerMode('message')}
                      variant="ghost"
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                      <span>Add message to list…</span>
                    </Button>
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => onSetListPickerMode('chat')}
                      variant="ghost"
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                      <span>Add entire chat to list…</span>
                    </Button>
                    {onDeleteMessage && (
                      <>
                        <div className="my-1 border-t border-[var(--cv-border)]" />
                        <Button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onCloseMenu();
                            onDeleteMessage(chatId, msg.message_id);
                          }}
                          variant="destructive"
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete message permanently…</span>
                        </Button>
                      </>
                    )}
                  </div>
                ) : (
                  pickerItem && (
                    <div className="pt-1.5 space-y-1.5">
                      <div className="flex items-center justify-between px-2 text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                        <span>
                          {listPickerMode === 'message'
                            ? 'Save message reference to:'
                            : 'Save entire chat to:'}
                        </span>
                        <Button
                          type="button"
                          onClick={() => onSetListPickerMode(null)}
                          variant="ghost"
                          size="xs"
                          className="text-[var(--cv-accent)] hover:underline cursor-pointer"
                        >
                          Back
                        </Button>
                      </div>
                      <div className="space-y-0.5">
                        {savedLists.map((list) => (
                          <Button
                            key={list.list_id}
                            type="button"
                            onClick={() => {
                              onAddToList(list.list_id, pickerItem);
                              onCloseMenu();
                            }}
                            variant="ghost"
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                          >
                            <span className="truncate">{list.name}</span>
                            <span className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                              {list.items.length}
                            </span>
                          </Button>
                        ))}
                      </div>
                      <div className="flex gap-1 border-t border-[var(--cv-border)] pt-1.5 px-1">
                        <Input
                          type="text"
                          value={newListName}
                          onChange={(e) => onChangeNewListName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newListName.trim()) {
                              onCreateListAndAdd(newListName.trim(), pickerItem);
                              onCloseMenu();
                              onChangeNewListName('');
                            }
                          }}
                          placeholder="New list name…"
                          className="h-8 flex-1 rounded border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px] text-[var(--cv-ink)] focus:outline-none focus:border-[var(--cv-accent)]"
                        />
                        <Button
                          type="button"
                          aria-label="Create list and add"
                          onClick={() => {
                            if (!newListName.trim()) return;
                            onCreateListAndAdd(newListName.trim(), pickerItem);
                            onCloseMenu();
                            onChangeNewListName('');
                          }}
                          size="icon-sm"
                          className="flex h-7 w-7 items-center justify-center rounded bg-[var(--cv-accent)] text-white cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )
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
        {visibleParts.map((part) => (
          <MessagePart
            key={part.part_id}
            part={part}
            isUser={isUser}
            showAsciiHint={showAsciiHint}
            expanded={Boolean(expandedBlocks[part.part_id])}
            isEditing={editingPartId === part.part_id}
            draft={partDraft}
            onToggleExpanded={() => onToggleBlock(part.part_id)}
            onEditBlock={() =>
              onStartEditPart(part.part_id, part.content ?? '', true)
            }
            onEditText={() => onStartEditPart(part.part_id, part.content ?? '')}
            onDraftChange={onChangePartDraft}
            onCancelEdit={onCancelEditPart}
            onSaveEdit={() => onSaveEditPart(msg.message_id, part.part_id)}
            onPrune={() => onPrunePart(msg.message_id, part)}
            onPurge={() => onPurgePart(msg.message_id, part)}
          />
        ))}
      </div>
    </article>
  );
}
