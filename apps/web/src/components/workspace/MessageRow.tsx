import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { cn } from 'cn';
import {
  Activity as ActivityIcon,
  BookmarkPlus,
  Bot,
  Check,
  ClipboardCopy,
  Clock,
  Copy,
  FileCode2,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react';
import type {
  Message,
  MessageComment,
  Part,
  SavedList,
  SourcePlatform,
} from '../../types/vault';
import {
  getFirstTextSnippet,
  getVisibleParts,
  isActivityPart,
  messageMatchesId,
  summarizeActivity,
  summarizeOmitted,
} from './helpers';
import { loadCommentAuthor, saveCommentAuthor } from './comments';
import { MessagePart } from './MessagePart';
import { SubagentCard } from './SubagentCard';
import type { ListPickerMode, ListReferenceItem, SubagentTarget } from './types';
import { useProfilePreferences } from '../../state/profile-preferences';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { Bubble, BubbleContent } from '../ui/bubble';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Marker, MarkerContent, MarkerIcon } from '../ui/marker';
import { SourceIcon } from '../ui/source-icon';
import { TooltipHint } from '../ui/tooltip';
import { Textarea } from '../ui/textarea';
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from '../ui/trace';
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
  source?: SourcePlatform;
  alignRight: boolean;
  highlightMessageId: string | null;
  findQuery: string;
  showThinking: boolean;
  showTools: boolean;
  showAsciiHint?: boolean;
  readOnly?: boolean;
  subagentTestIdPrefix?: string;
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
  onCopyMessageMarkdown?: (msgId: string, parts: Part[]) => void;
  onCopyMessageStyled?: (msgId: string, parts: Part[]) => void;
  onStartEditPart: (partId: string, content: string, expand?: boolean) => void;
  onCancelEditPart: () => void;
  onSaveEditPart: (msgId: string, partId: string) => void;
  onChangePartDraft: (value: string) => void;
  onToggleBlock: (partId: string) => void;
  onPrunePart: (msgId: string, part: Part) => void;
  onPurgePart: (msgId: string, part: Part) => void;
  onAddToList: (listId: string, item: ListReferenceItem) => void;
  onCreateListAndAdd: (listName: string, item: ListReferenceItem) => void;
  onDeleteMessage?: (chatId: string, messageIds: string | string[]) => void;
  comments?: MessageComment[];
  onAddComment?: (msgId: string, text: string, author: string) => void;
  onOpenSubagent?: (target: SubagentTarget) => void;
}

export function MessageRow({
  msg,
  chatId,
  chatTitle,
  sourceLabel,
  source,
  alignRight,
  highlightMessageId,
  findQuery,
  showThinking,
  showTools,
  readOnly = false,
  subagentTestIdPrefix,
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
  onCopyMessageMarkdown,
  onCopyMessageStyled,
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
  comments,
  onAddComment,
  onOpenSubagent,
}: MessageRowProps) {
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(() => loadCommentAuthor());
  const profile = useProfilePreferences();

  useEffect(() => {
    if (!menuOpen) {
      setCommentOpen(false);
      setCommentText('');
    }
  }, [menuOpen]);

  const isUser = msg.role === 'user';
  const isSystem = Boolean(msg.system);
  const q = findQuery.trim().toLowerCase();
  const matchesFind =
    Boolean(q) &&
    msg.parts.some(
      (p) =>
        p.state === 'live' && (p.content ?? '').toLowerCase().includes(q)
    );
  const isHighlighted = messageMatchesId(msg, highlightMessageId) || matchesFind;

  const visibleParts = getVisibleParts(msg.parts, showThinking, showTools);
  const omittedSummary = summarizeOmitted(msg.omitted);

  if (visibleParts.length === 0 && !omittedSummary) return null;

  if (msg.subagent) {
    const sessionId =
      msg.subagent_session_id ?? msg.message_id.replace(/^subagent:/, '');
    const title =
      msg.subagent_title ??
      msg.parts
        .find((part) => part.class === 'text' && part.content)
        ?.content?.replace(/^Subagent session:\s*/, '') ??
      'Subagent';
    return (
      <ChatMessage
        id={`msg-${msg.message_id}`}
        align="start"
        className={`rounded-xl transition-colors ${
          isHighlighted ? '-mx-3 bg-accent/40 px-3 py-2' : ''
        }`}
      >
        <MessageAvatar>
          <Avatar size="sm">
            <AvatarFallback>
              <Bot className="h-3.5 w-3.5" />
            </AvatarFallback>
          </Avatar>
        </MessageAvatar>
        <MessageContent className="gap-1.5">
          <MessageHeader className="gap-1.5">
            <Bot className="h-3.5 w-3.5" />
            <span>Subagent</span>
          </MessageHeader>
          <SubagentCard
            target={{ sessionId, title, summary: msg.subagent_summary }}
            timestamp={msg.timestamp}
            onOpen={onOpenSubagent}
            highlighted={isHighlighted}
            testIdPrefix={subagentTestIdPrefix}
          />
        </MessageContent>
      </ChatMessage>
    );
  }

  const activityParts =
    !isUser && !isSystem ? visibleParts.filter((part) => isActivityPart(part)) : [];
  const activitySummary = summarizeActivity(activityParts);
  const textParts =
    !isUser && !isSystem
      ? visibleParts.filter((part) => !isActivityPart(part))
      : visibleParts;
  const groupKey = `group:${msg.message_id}`;
  const groupExpanded = expandedBlocks[groupKey] ?? false;
  const systemKey = `system:${msg.message_id}`;
  const systemExpanded = expandedBlocks[systemKey] ?? false;
  const messageComments = comments?.filter(
    (comment) => messageMatchesId(msg, comment.message_id)
  );

  const ownerMessageId = (part: Part) =>
    msg.part_message_ids?.[part.part_id] ?? msg.message_id;

  const renderPart = (part: Part) => (
    <MessagePart
      key={part.part_id}
      part={part}
      readOnly={readOnly}
      expanded={expandedBlocks[part.part_id] ?? false}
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
      onPrune={() => onPrunePart(ownerMessageId(part), part)}
      onPurge={() => onPurgePart(ownerMessageId(part), part)}
    />
  );

  const submitComment = () => {
    const text = commentText.trim();
    if (!text || !onAddComment) return;
    onAddComment(msg.message_id, text, commentAuthor);
    if (commentAuthor.trim()) saveCommentAuthor(commentAuthor);
    setCommentText('');
    setCommentOpen(false);
    onCloseMenu();
  };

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
  const bubbleVariant = isUser ? 'chat' : 'ghost';

  if (isSystem) {
    return (
      <ChatMessage
        id={`msg-${msg.message_id}`}
        align="start"
        className={`rounded-xl transition-colors ${
          isHighlighted ? '-mx-3 bg-accent/40 px-3 py-2' : ''
        }`}
      >
        <MessageAvatar>
          <Avatar size="sm">
            <AvatarFallback>
              <Bot className="h-3.5 w-3.5" />
            </AvatarFallback>
          </Avatar>
        </MessageAvatar>
        <MessageContent className="gap-1.5">
          <MessageHeader>System</MessageHeader>
          <div className="w-full min-w-0" data-testid={`system-prompt-${msg.message_id}`}>
            <TraceCollapsible
              open={systemExpanded}
              onOpenChange={(next) => {
                if (next !== systemExpanded) onToggleBlock(systemKey);
              }}
            >
              <TraceCollapsibleTrigger>
                <Marker render={<span />} className="w-auto gap-1.5 text-[13px] font-medium text-muted-foreground/85">
                  <MarkerIcon className="size-3.5 [&_svg:not([class*='size-'])]:size-3.5">
                    <FileText />
                  </MarkerIcon>
                  <MarkerContent className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0">System prompt</span>
                    <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/70">
                      · {visibleParts.length}{' '}
                      {visibleParts.length === 1 ? 'part' : 'parts'}
                    </span>
                  </MarkerContent>
                </Marker>
              </TraceCollapsibleTrigger>
              <TraceCollapsibleContent>
                <div className="space-y-2">{visibleParts.map(renderPart)}</div>
              </TraceCollapsibleContent>
            </TraceCollapsible>
          </div>
        </MessageContent>
      </ChatMessage>
    );
  }

  return (
    <ChatMessage
      id={`msg-${msg.message_id}`}
      align={messageAlign}
      className={`group/msg rounded-xl transition-colors ${
        isHighlighted ? '-mx-3 bg-accent/40 px-3 py-2' : ''
      }`}
    >
      <MessageAvatar>
        <Avatar size="sm">
          {isUser && profile.avatarDataUrl ? (
            <AvatarImage
              src={profile.avatarDataUrl}
              alt={profile.displayName || 'You'}
              data-testid="message-avatar-image"
            />
          ) : !isUser && profile.assistantAvatarDataUrl ? (
            <AvatarImage
              src={profile.assistantAvatarDataUrl}
              alt={profile.displayName ? `${profile.displayName}'s assistant` : 'Assistant'}
              data-testid="message-avatar-image"
            />
          ) : (
            <AvatarFallback>
              {isUser ? (
                <UserRound className="h-3.5 w-3.5" />
              ) : (
                <Bot className="h-3.5 w-3.5" />
              )}
            </AvatarFallback>
          )}
        </Avatar>
      </MessageAvatar>

      <MessageContent className="gap-1.5">
        <MessageHeader className="gap-1.5">
          {isUser ? (
            <UserRound className="h-3.5 w-3.5" />
          ) : (
            source && <SourceIcon source={source} className="h-3.5 w-3.5" />
          )}
          <span>{isUser ? profile.displayName?.trim() || 'You' : sourceLabel}</span>
        </MessageHeader>

        {(visibleParts.length > 0 || omittedSummary) && (
          <Bubble
            variant={bubbleVariant}
            align={messageAlign}
            className={isUser ? 'max-w-[70%]' : 'w-full'}
          >
            <BubbleContent
              className={
                isUser
                  ? 'px-4 py-3 text-[15px] leading-relaxed'
                  : 'w-full overflow-visible'
              }
            >
              <div
                className={
                  isUser
                    ? 'space-y-2.5'
                    : 'flex w-full min-w-0 flex-col gap-2'
                }
              >
                {activityParts.length > 0 && (
                  <div
                    className="w-full min-w-0"
                    data-testid={`activity-group-${msg.message_id}`}
                  >
                    <TraceCollapsible
                      open={groupExpanded}
                      onOpenChange={(next) => {
                        if (next !== groupExpanded) onToggleBlock(groupKey);
                      }}
                    >
                      <TraceCollapsibleTrigger className="-mx-2 w-fit max-w-[calc(100%+1rem)] rounded-lg px-2 py-1 hover:bg-muted/60">
                        <Marker render={<span />} className="w-auto min-w-0 gap-1.5 text-[13px] font-medium text-muted-foreground/85">
                          <MarkerIcon className="size-3.5 [&_svg:not([class*='size-'])]:size-3.5">
                            <ActivityIcon />
                          </MarkerIcon>
                          <MarkerContent className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0">Activity</span>
                            <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/70">
                              · {activityParts.length}{' '}
                              {activityParts.length === 1 ? 'item' : 'items'}
                              {activitySummary ? ` · ${activitySummary}` : ''}
                            </span>
                          </MarkerContent>
                        </Marker>
                      </TraceCollapsibleTrigger>
                      <TraceCollapsibleContent>
                        <div className="space-y-2">
                          {activityParts.map(renderPart)}
                        </div>
                      </TraceCollapsibleContent>
                    </TraceCollapsible>
                  </div>
                )}
                {textParts.map(renderPart)}
                {omittedSummary && (
                  <div
                    className="w-full font-mono text-xs text-muted-foreground"
                    data-testid={`omitted-summary-${msg.message_id}`}
                  >
                    {omittedSummary}
                  </div>
                )}
              </div>
            </BubbleContent>
          </Bubble>
        )}

        <MessageFooter className="gap-1">
          {!readOnly && messageComments && messageComments.length > 0 && (
            <TooltipHint
              content={`${messageComments.length} ${
                messageComments.length === 1 ? 'comment' : 'comments'
              }`}
            >
            <span
              className="inline-flex items-center gap-1 px-1.5 font-mono text-[11px] text-muted-foreground"
            >
              <MessageSquare className="h-3 w-3" />
              {messageComments.length}
            </span>
            </TooltipHint>
          )}
          <TooltipHint content="Copy message">
          <Button
            type="button"
            aria-label="Copy message"
            data-testid={`msg-copy-btn-${msg.message_id}`}
            onClick={() => onCopyMessage(msg.message_id, msg.parts)}
            variant="ghost"
            size="xs"
            className={cn(
              'opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100',
              copiedMsgId === msg.message_id
                ? 'bg-accent text-accent-foreground opacity-100'
                : 'text-muted-foreground hover:text-foreground'
            )}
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
          </TooltipHint>

          {!readOnly && editableTextPart && (
            <TooltipHint content="Edit message">
            <Button
              type="button"
              aria-label="Edit message"
              data-testid={`msg-edit-btn-${msg.message_id}`}
              onClick={() =>
                onStartEditPart(
                  editableTextPart.part_id,
                  editableTextPart.content ?? ''
                )
              }
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground opacity-0 transition-opacity duration-150 hover:text-foreground group-hover/msg:opacity-100 group-focus-within/msg:opacity-100"
            >
              <Pencil className="h-3 w-3" />
            </Button>
            </TooltipHint>
          )}

          {!readOnly && (
          <div className="relative" ref={menuOpen ? menuRef : undefined}>
            <Button
              type="button"
              aria-label="Message actions"
              data-testid={`msg-menu-btn-${msg.message_id}`}
              onClick={() => onToggleMenu(msg.message_id)}
              variant="ghost"
              size="icon-xs"
              className={cn(
                'text-muted-foreground opacity-0 transition-opacity duration-150 hover:text-foreground group-hover/msg:opacity-100 group-focus-within/msg:opacity-100',
                menuOpen && 'bg-muted text-foreground opacity-100'
              )}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>

            {menuOpen && (
              <div
                role="menu"
                data-testid={`msg-menu-${msg.message_id}`}
                className={`absolute top-7 z-30 w-64 rounded-xl border border-border bg-popover bg-[var(--cv-surface)] p-1.5 text-popover-foreground shadow-lg ${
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
                    <div className="px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Copy
                    </div>
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onCopyMessage(msg.message_id, msg.parts);
                        onCloseMenu();
                      }}
                      variant="ghost"
                      className="w-full justify-start gap-2.5 text-xs font-normal"
                    >
                      <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Copy as text</span>
                    </Button>
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        (onCopyMessageMarkdown ?? onCopyMessage)(
                          msg.message_id,
                          msg.parts
                        );
                        onCloseMenu();
                      }}
                      variant="ghost"
                      className="w-full justify-start gap-2.5 text-xs font-normal"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Copy as Markdown</span>
                    </Button>
                    <Button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        (onCopyMessageStyled ?? onCopyMessage)(
                          msg.message_id,
                          msg.parts
                        );
                        onCloseMenu();
                      }}
                      variant="ghost"
                      className="w-full justify-start gap-2.5 text-xs font-normal"
                    >
                      <ClipboardCopy className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Copy with styling</span>
                    </Button>
                    <div className="my-1 border-t border-border" />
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
                    {onAddComment && (
                      <>
                        <div className="my-1 border-t border-border" />
                        <Button
                          type="button"
                          role="menuitem"
                          onClick={() => setCommentOpen((open) => !open)}
                          variant="ghost"
                          className="w-full justify-start gap-2.5 text-xs font-normal"
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>Add comment…</span>
                        </Button>
                        {commentOpen && (
                          <div className="space-y-1.5 px-1.5 pb-1.5" data-testid="comment-composer">
                            <Input
                              type="text"
                              value={commentAuthor}
                              onChange={(e) => setCommentAuthor(e.target.value)}
                              placeholder="Your name (optional)"
                              aria-label="Comment author"
                              className="h-7 rounded-lg text-[11px]"
                            />
                            <Textarea
                              autoFocus
                              rows={3}
                              value={commentText}
                              onChange={(e) => setCommentText(e.target.value)}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                  e.preventDefault();
                                  submitComment();
                                }
                              }}
                              placeholder="Write a comment…"
                              aria-label="Comment text"
                              className="min-h-16 rounded-lg px-2 py-1.5 text-xs"
                            />
                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => {
                                  setCommentOpen(false);
                                  setCommentText('');
                                }}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                data-testid="comment-add-submit"
                                disabled={!commentText.trim()}
                                onClick={submitComment}
                              >
                                Add comment
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                    {onDeleteMessage && (
                      <>
                        <div className="my-1 border-t border-border" />
                        <Button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onCloseMenu();
                            onDeleteMessage(
                              chatId,
                              msg.source_message_ids && msg.source_message_ids.length > 1
                                ? msg.source_message_ids
                                : msg.message_id
                            );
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
          )}
        </MessageFooter>
      </MessageContent>
    </ChatMessage>
  );
}
