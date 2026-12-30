import type { RefObject } from 'react';
import {
  BookmarkPlus,
  Bot,
  Check,
  Clock,
  Copy,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { Message, Part, SavedList } from '../../types/vault';
import { getFirstTextSnippet } from './helpers';
import { MessagePart } from './MessagePart';
import type { ListPickerMode, ListReferenceItem } from './types';
import { Avatar, AvatarFallback } from '../ui/avatar';
import { Bubble, BubbleContent } from '../ui/bubble';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Message as ChatMessage,
  MessageAvatar,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from '../ui/message';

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

  const messageAlign = alignRight ? 'end' : 'start';
  const bubbleVariant = isUser ? 'secondary' : 'ghost';

  return (
    <ChatMessage
      id={`msg-${msg.message_id}`}
      align={messageAlign}
      className={`rounded-xl transition-colors ${
        isHighlighted ? '-mx-3 bg-accent/40 px-3 py-2' : ''
      }`}
    >
      <MessageAvatar>
        <Avatar size="sm">
          <AvatarFallback>
            {isUser ? (
              <UserRound className="h-3.5 w-3.5" />
            ) : (
              <Bot className="h-3.5 w-3.5" />
            )}
          </AvatarFallback>
        </Avatar>
      </MessageAvatar>

      <MessageContent className="gap-1.5">
        <MessageHeader>{isUser ? 'You' : sourceLabel}</MessageHeader>

        {visibleParts.length > 0 && (
          <Bubble
            variant={bubbleVariant}
            align={messageAlign}
            className={isUser ? 'max-w-[85%]' : undefined}
          >
            <BubbleContent
              className={isUser ? 'px-4 py-2.5' : 'overflow-visible'}
            >
              <div className="space-y-2.5">
                {visibleParts.map((part) => (
                  <MessagePart
                    key={part.part_id}
                    part={part}
                    showAsciiHint={showAsciiHint}
                    expanded={Boolean(expandedBlocks[part.part_id])}
                    isEditing={editingPartId === part.part_id}
                    draft={partDraft}
                    onToggleExpanded={() => onToggleBlock(part.part_id)}
                    onEditBlock={() =>
                      onStartEditPart(part.part_id, part.content ?? '', true)
                    }
                    onEditText={() =>
                      onStartEditPart(part.part_id, part.content ?? '')
                    }
                    onDraftChange={onChangePartDraft}
                    onCancelEdit={onCancelEditPart}
                    onSaveEdit={() => onSaveEditPart(msg.message_id, part.part_id)}
                    onPrune={() => onPrunePart(msg.message_id, part)}
                    onPurge={() => onPurgePart(msg.message_id, part)}
                  />
                ))}
              </div>
            </BubbleContent>
          </Bubble>
        )}

        <MessageFooter className="gap-1">
          <Button
            type="button"
            aria-label="Copy message"
            title="Copy message"
            data-testid={`msg-copy-btn-${msg.message_id}`}
            onClick={() => onCopyMessage(msg.message_id, msg.parts)}
            variant="ghost"
            size="xs"
            className={
              copiedMsgId === msg.message_id
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }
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
              className="text-muted-foreground hover:text-foreground"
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
              className={`text-muted-foreground hover:text-foreground ${
                menuOpen ? 'bg-muted text-foreground' : ''
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>

            {menuOpen && (
              <div
                role="menu"
                data-testid={`msg-menu-${msg.message_id}`}
                className={`absolute top-7 z-30 w-64 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg ${
                  alignRight ? 'left-0' : 'right-0'
                }`}
              >
                <div className="flex items-start gap-2.5 border-b border-border px-2.5 py-2 text-xs">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-medium tabular-nums text-foreground">
                      {exactTimestamp}
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {msg.message_id}
                    </div>
                  </div>
                </div>

                {!listPickerMode ? (
                  <div className="space-y-0.5 pt-1">
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => onSetListPickerMode('message')}
                      variant="ghost"
                      className="w-full justify-start gap-2.5 text-xs font-normal"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Add message to list…</span>
                    </Button>
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => onSetListPickerMode('chat')}
                      variant="ghost"
                      className="w-full justify-start gap-2.5 text-xs font-normal"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Add entire chat to list…</span>
                    </Button>
                    {onDeleteMessage && (
                      <>
                        <div className="my-1 border-t border-border" />
                        <Button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onCloseMenu();
                            onDeleteMessage(chatId, msg.message_id);
                          }}
                          variant="ghost"
                          className="w-full justify-start gap-2.5 text-xs font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete message permanently…</span>
                        </Button>
                      </>
                    )}
                  </div>
                ) : (
                  pickerItem && (
                    <div className="space-y-1.5 pt-1.5">
                      <div className="flex items-center justify-between px-2 text-[11px] font-medium text-muted-foreground">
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
                          className="text-primary hover:underline"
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
                            className="w-full justify-between text-xs font-normal"
                          >
                            <span className="truncate">{list.name}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {list.items.length}
                            </span>
                          </Button>
                        ))}
                      </div>
                      <div className="flex gap-1 border-t border-border px-1 pt-1.5">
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
                          className="h-8 flex-1 text-[11px]"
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
        </MessageFooter>
      </MessageContent>
    </ChatMessage>
  );
}
