import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowLeft,
  Bookmark,
  Brain,
  ChevronDown,
  ChevronUp,
  Info,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Tag,
  Wrench,
  X,
} from 'lucide-react';
import type {
  Chat,
  ChatLayoutMode,
  Message,
  MessageComment,
  ParsedFilterToken,
  Part,
  SavedList,
} from '../../types/vault';
import {
  formatBytes,
  formatShortDate,
  getChatByteTotals,
  SOURCE_LABELS,
} from '../../utils/format';
import {
  buildStyledMessageHtml,
  copyRichText,
  getMessageMarkdown,
} from '../../utils/clipboard';
import { InlineMetaRow } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { TooltipHint } from '../ui/tooltip';
import { useDebouncedValue } from '../../utils/debounce';
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from '../ui/marker';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '../ui/message-scroller';
import { SourceIcon } from '../ui/source-icon';
import {
  computeFindMatches,
  getFirstTextSnippet,
  getLivePartCounts,
  getMessageClipboardText,
  hasVisibleMessageParts,
  isActivityPart,
  isSubstantiveMarkerMessage,
  messageMatchesId,
  resolveMessageId,
} from './helpers';
import {
  createComment,
  loadComments,
  saveComments,
} from './comments';
import { MessageRow } from './MessageRow';
import { ReaderInspector } from './ReaderInspector';
import { ScrollMarkers } from './ScrollMarkers';
import { SubagentDialog } from './SubagentDialog';
import {
  findMessageElement,
  readChatScrollSnapshot,
  rememberChatScrollPosition,
  type ChatScrollSnapshot,
} from './chat-scroll-memory';
import { decodeChatId } from '../../state/vault';
import { ShortcutScope, useShortcut } from '../../state/shortcuts';
import type { ScrollMarkerEntry } from './ScrollMarkers';
import type {
  ListReferenceItem,
  PruneClass,
  SubagentTarget,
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
  onCopyLabel?: (label: string) => void;
  onAddToList: (listId: string, item: ListReferenceItem) => void;
  onCreateListAndAdd: (listName: string, item: ListReferenceItem) => void;
  onDeleteMessage?: (chatId: string, messageIds: string | string[]) => void;
  onDeleteChat?: (chatId: string) => void;
  onSelectChat?: (chatId: string, messageId?: string) => void;
}

interface ScrollRequest {
  messageId: string;
  align: 'center' | 'start';
  token: number;
}

const VIRTUALIZE_THRESHOLD = 40;

function ReaderScrollToMessage({
  request,
  virtual,
  ready,
}: {
  request: ScrollRequest | null;
  virtual: boolean;
  ready: boolean;
}) {
  const { scrollToMessage } = useMessageScroller();

  useEffect(() => {
    if (!request || virtual || !ready) return;
    const frame = window.requestAnimationFrame(() => {
      scrollToMessage(request.messageId, {
        align: request.align,
        behavior: 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [request, scrollToMessage, virtual, ready]);

  return null;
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
  onRenameProject,
  onPrunePart,
  onPurgePart,
  onPruneChatByClass,
  onRenameChat,
  onUpdateChatTags,
  onEditPartContent,
  onExportChat,
  onCopyMessage,
  onCopyText,
  onCopyLabel,
  onAddToList,
  onCreateListAndAdd,
  onDeleteMessage,
  onDeleteChat,
  onSelectChat,
}: ChatReaderProps) {
  const {
    showThinking,
    setShowThinking,
    showTools,
    setShowTools,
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
  const scrollerHostRef = useRef<HTMLDivElement>(null);
  const scrollTokenRef = useRef(0);
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const viewportElementRef = useRef<HTMLDivElement | null>(null);
  const handleViewportRef = useCallback((el: HTMLDivElement | null) => {
    viewportElementRef.current = el;
    setViewportEl(el);
  }, []);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [scrollRequest, setScrollRequest] = useState<ScrollRequest | null>(null);
  const [localHighlightId, setLocalHighlightId] = useState<string | null>(null);
  const [findMatchIndex, setFindMatchIndex] = useState(0);
  const [comments, setComments] = useState<MessageComment[]>(() => loadComments());
  const [subagentHistory, setSubagentHistory] = useState<SubagentTarget[]>([]);
  const subagentTarget = subagentHistory[subagentHistory.length - 1] ?? null;
  const [chatListPickerOpen, setChatListPickerOpen] = useState(false);
  const [chatNewListName, setChatNewListName] = useState('');
  const chatListPickerRef = useRef<HTMLDivElement>(null);
  const initialScrollRef = useRef<{
    chatId: string;
    snapshot: ChatScrollSnapshot | null;
  } | null>(null);
  if (initialScrollRef.current?.chatId !== selectedChat.chat_id) {
    initialScrollRef.current = {
      chatId: selectedChat.chat_id,
      snapshot: readChatScrollSnapshot(selectedChat.chat_id),
    };
  }
  const providerDefaultScrollRef = useRef<{
    chatId: string;
    value: 'start' | 'last-anchor';
  } | null>(null);
  if (providerDefaultScrollRef.current?.chatId !== selectedChat.chat_id) {
    providerDefaultScrollRef.current = {
      chatId: selectedChat.chat_id,
      value:
        initialScrollRef.current.snapshot && !highlightMessageId
          ? 'start'
          : 'last-anchor',
    };
  }
  const restoredChatRef = useRef<string | null>(null);
  const restoringScrollRef = useRef(false);
  const restoreTokenRef = useRef(0);

  const displayMessages = useMemo(
    () =>
      selectedChat.messages.filter((message) =>
        hasVisibleMessageParts(message, showThinking, showTools)
      ),
    [selectedChat.messages, showThinking, showTools]
  );

  const debouncedFindQueryValue = useDebouncedValue(findQuery, 200);
  const activeFindQuery = findQuery.trim() ? debouncedFindQueryValue : '';
  const findMatches = useMemo(
    () => computeFindMatches(displayMessages, activeFindQuery, showThinking, showTools),
    [displayMessages, activeFindQuery, showThinking, showTools]
  );

  const shouldVirtualize = displayMessages.length > VIRTUALIZE_THRESHOLD;

  const virtualizer = useVirtualizer({
    count: displayMessages.length,
    getScrollElement: () => viewportEl,
    estimateSize: () => 200,
    overscan: 6,
    initialRect: { width: 800, height: 800 },
    getItemKey: (index) => displayMessages[index]?.message_id ?? index,
    scrollMargin,
    enabled: shouldVirtualize,
  });

  const requestScrollToMessage = useCallback(
    (messageId: string, align: 'center' | 'start' = 'center') => {
      scrollTokenRef.current += 1;
      setScrollRequest({ messageId, align, token: scrollTokenRef.current });
    },
    []
  );

  useEffect(() => {
    setExpandedBlocks({});
    setEditingPartId(null);
    setLocalHighlightId(null);
    setSubagentHistory([]);
  }, [selectedChat.chat_id, setEditingPartId, setExpandedBlocks]);

  useEffect(() => {
    if (!highlightMessageId) return;
    setLocalHighlightId(null);
    requestScrollToMessage(highlightMessageId, 'center');
  }, [highlightMessageId, selectedChat.chat_id, requestScrollToMessage]);

  useEffect(() => {
    if (!scrollRequest) return;
    if (!shouldVirtualize) return;
    const index = displayMessages.findIndex(
      (message) => messageMatchesId(message, scrollRequest.messageId)
    );
    if (index < 0) return;
    const frame = window.requestAnimationFrame(() => {
      virtualizer.scrollToIndex(index, {
        align: scrollRequest.align,
        behavior: 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollRequest, displayMessages, shouldVirtualize, virtualizer]);

  useLayoutEffect(() => {
    if (!viewportEl || !listEl || !shouldVirtualize) return;
    const measure = () => {
      const next = Math.max(
        0,
        listEl.getBoundingClientRect().top -
          viewportEl.getBoundingClientRect().top +
          viewportEl.scrollTop
      );
      setScrollMargin((prev) => (Math.abs(prev - next) > 0.5 ? next : prev));
    };
    measure();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    resizeObserver?.observe(viewportEl);
    resizeObserver?.observe(listEl);
    window.addEventListener('resize', measure);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [
    viewportEl,
    listEl,
    shouldVirtualize,
    selectedChat.chat_id,
    selectedChat.import_tags.length,
    selectedChat.note,
    detailLoading,
    detailError,
    displayMessages.length,
  ]);

  useLayoutEffect(() => {
    const viewport = viewportElementRef.current;
    if (!viewport) return;
    const chatId = selectedChat.chat_id;
    if (restoredChatRef.current === chatId) return;
    const initial = initialScrollRef.current;
    if (!initial || initial.chatId !== chatId) return;
    const snapshot = initial.snapshot;
    if (!snapshot) {
      restoredChatRef.current = chatId;
      return;
    }
    // A deep-linked message or comment jump owns the initial scroll.
    if (highlightMessageId) {
      restoredChatRef.current = chatId;
      viewport.style.visibility = '';
      return;
    }
    if (detailLoading) return;
    if (displayMessages.length === 0) {
      restoredChatRef.current = chatId;
      return;
    }

    const restoreToken = ++restoreTokenRef.current;
    const finishRestore = () => {
      if (restoreTokenRef.current !== restoreToken) return;
      restoringScrollRef.current = false;
      viewport.style.visibility = '';
    };

    if (shouldVirtualize) {
      // Keep the transcript hidden while the virtualizer measures and settles
      // so the top of the chat never flashes before the saved anchor lands.
      viewport.style.visibility = 'hidden';
      if (!listEl || scrollMargin <= 0) return;
      restoredChatRef.current = chatId;
      restoringScrollRef.current = true;
      const anchorId = snapshot.anchorId;
      const index = anchorId
        ? displayMessages.findIndex((message) =>
            messageMatchesId(message, anchorId)
          )
        : -1;
      if (index < 0) {
        viewport.scrollTop = snapshot.scrollTop;
        window.requestAnimationFrame(finishRestore);
        return;
      }
      let correctionFrames = 0;
      const correctAnchorOffset = () => {
        const anchor = anchorId ? findMessageElement(viewport, anchorId) : null;
        if (anchor) {
          const viewportRect = viewport.getBoundingClientRect();
          const anchorRect = anchor.getBoundingClientRect();
          if (viewportRect.height > 0 && anchorRect.height > 0) {
            const delta =
              anchorRect.top - viewportRect.top - snapshot.anchorOffset;
            if (Math.abs(delta) > 1) {
              viewport.scrollTop += delta;
              if (correctionFrames < 4) {
                correctionFrames += 1;
                window.requestAnimationFrame(correctAnchorOffset);
                return;
              }
            }
          }
        }
        window.requestAnimationFrame(finishRestore);
      };
      virtualizer.scrollToIndex(index, {
        align: 'start',
        behavior: 'auto',
        onSettled: () => {
          window.requestAnimationFrame(correctAnchorOffset);
        },
      });
      window.setTimeout(finishRestore, 900);
      return;
    }

    restoredChatRef.current = chatId;
    restoringScrollRef.current = true;
    // Hidden only for the synchronous restore below; browser paints after
    // layout effects, so the user never sees the pre-restore frame.
    viewport.style.visibility = 'hidden';
    let target = snapshot.scrollTop;
    if (snapshot.anchorId) {
      const anchor = findMessageElement(viewport, snapshot.anchorId);
      if (anchor) {
        const viewportRect = viewport.getBoundingClientRect();
        const anchorRect = anchor.getBoundingClientRect();
        if (viewportRect.height > 0 && anchorRect.height > 0) {
          const anchorTop =
            anchorRect.top - viewportRect.top + viewport.scrollTop;
          target = anchorTop - snapshot.anchorOffset;
        }
      }
    }
    viewport.scrollTop = Math.max(0, target);
    finishRestore();
  }, [
    viewportEl,
    listEl,
    scrollMargin,
    displayMessages,
    shouldVirtualize,
    detailLoading,
    highlightMessageId,
    selectedChat.chat_id,
    virtualizer,
  ]);

  const jumpToMatch = useCallback(
    (index: number) => {
      if (findMatches.length === 0) return;
      const safeIndex = ((index % findMatches.length) + findMatches.length) % findMatches.length;
      const target = findMatches[safeIndex];
      if (!target) return;
      setFindMatchIndex(safeIndex);
      const message = displayMessages[target.messageIndex];
      if (message) {
        setExpandedBlocks((prev) => {
          const next = { ...prev };
          if (message.system) next[`system:${message.message_id}`] = true;
          if (
            message.role === 'assistant' &&
            message.parts.some(
              (part) =>
                target.partIds.includes(part.part_id) && isActivityPart(part)
            )
          ) {
            next[`group:${message.message_id}`] = true;
          }
          for (const partId of target.partIds) next[partId] = true;
          return next;
        });
        setLocalHighlightId(message.message_id);
      }
      requestScrollToMessage(target.messageId, 'center');
    },
    [displayMessages, findMatches, requestScrollToMessage, setExpandedBlocks]
  );

  useEffect(() => {
    if (!activeFindQuery.trim()) {
      setFindMatchIndex(0);
      return;
    }
    if (findMatches.length === 0) return;
    jumpToMatch(0);
  }, [activeFindQuery, showThinking, showTools, selectedChat.chat_id, findMatches, jumpToMatch]);

  useEffect(() => {
    if (openInspectorToken && openInspectorToken > 0) {
      setShowInspector(true);
    }
  }, [openInspectorToken, setShowInspector]);

  useEffect(() => {
    if (showFindBar) {
      window.requestAnimationFrame(() => findInputRef.current?.focus());
    }
  }, [showFindBar]);

  const openFindBar = () => {
    setShowFindBar(true);
    window.requestAnimationFrame(() => findInputRef.current?.focus());
  };

  const toggleFindBar = () => {
    if (showFindBar) {
      setShowFindBar(false);
      setFindQuery('');
    } else {
      openFindBar();
    }
  };

  useShortcut('chat.toggleFind', toggleFindBar);
  useShortcut('chat.find', openFindBar);
  useShortcut('chat.toggleThinking', () => setShowThinking((v) => !v));
  useShortcut('chat.toggleTools', () => setShowTools((v) => !v));
  useShortcut('chat.toggleInspector', () => setShowInspector((v) => !v));
  useShortcut('chat.pruneThinking', () =>
    onPruneChatByClass(selectedChat.chat_id, 'thinking')
  );
  useShortcut('chat.pruneTools', () =>
    onPruneChatByClass(selectedChat.chat_id, 'all_tools')
  );
  useShortcut('chat.addTag', () => {
    setNewTagDraft('');
    setAddingTag(true);
  });
  useShortcut('chat.addToList', () => {
    setChatListPickerOpen(true);
  });

  // Escape is an internal dismissal key (menus, editing, find bar, inspector)
  // and stays local to the reader rather than being user-rebindable.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (chatListPickerOpen) {
        setChatListPickerOpen(false);
        setChatNewListName('');
      } else if (editingTitle) {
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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    chatListPickerOpen,
    editingTitle,
    editingPartId,
    openMenuMsgId,
    showFindBar,
    showInspector,
    setEditingPartId,
    setEditingTitle,
    setListPickerMode,
    setOpenMenuMsgId,
    setShowFindBar,
    setShowInspector,
    setFindQuery,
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
  }, [setOpenMenuMsgId, setListPickerMode, setNewListName]);

  useEffect(() => {
    if (!chatListPickerOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        chatListPickerRef.current &&
        !chatListPickerRef.current.contains(e.target as Node)
      ) {
        setChatListPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [chatListPickerOpen]);

  const resolvedComments = useMemo(
    () =>
      comments.map((comment) => ({
        ...comment,
        chat_title:
          chats.find((chat) => chat.chat_id === comment.chat_id)?.title ??
          comment.chat_title,
      })),
    [comments, chats]
  );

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

  const handleCopyMessageMarkdown = (msgId: string, parts: Part[]) => {
    onCopyText(getMessageMarkdown(parts), 'Copied message as Markdown');
    setCopiedMsgId(msgId);
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1500);
  };

  const handleCopyMessageStyled = (msgId: string, parts: Part[]) => {
    const html = buildStyledMessageHtml(parts);
    const plain = getMessageClipboardText(parts);
    setCopiedMsgId(msgId);
    void copyRichText(html, plain).then(() => {
      onCopyLabel?.('Copied message with styling');
    });
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1500);
  };

  const handleAddComment = (messageId: string, text: string, author: string) => {
    const message = selectedChat.messages.find(
      (item) => messageMatchesId(item, messageId)
    );
    if (!message) return;
    const comment = createComment({
      chat: selectedChat,
      message,
      text,
      author,
    });
    setComments((prev) => {
      const next = [comment, ...prev];
      saveComments(next);
      return next;
    });
    onCopyLabel?.('Comment added');
  };

  const handleDeleteComment = (commentId: string) => {
    setComments((prev) => {
      const next = prev.filter((comment) => comment.id !== commentId);
      saveComments(next);
      return next;
    });
  };

  const handleJumpToComment = (comment: MessageComment) => {
    if (comment.chat_id !== selectedChat.chat_id) {
      onSelectChat?.(comment.chat_id, comment.message_id);
      return;
    }
    if (!displayMessages.some((message) => messageMatchesId(message, comment.message_id))) {
      const raw = selectedChat.messages.find(
        (message) => messageMatchesId(message, comment.message_id)
      );
      if (raw) {
        if (raw.parts.some((part) => part.class === 'thinking')) {
          setShowThinking(true);
        }
        if (
          raw.parts.some(
            (part) => part.class === 'tool_call' || part.class === 'tool_output'
          )
        ) {
          setShowTools(true);
        }
      }
    }
    const resolvedId = resolveMessageId(displayMessages, comment.message_id);
    setLocalHighlightId(resolvedId);
    requestScrollToMessage(resolvedId, 'center');
  };

  const handleCommitInlineTag = (chat: Chat) => {
    const cleaned = newTagDraft.trim().toLowerCase().replace(/\s+/g, '-');
    if (cleaned && !chat.import_tags.includes(cleaned)) {
      onUpdateChatTags(chat.chat_id, [...chat.import_tags, cleaned]);
    }
    setNewTagDraft('');
    setAddingTag(false);
  };

  const chatListItem: ListReferenceItem = {
    kind: 'chat',
    chat_id: selectedChat.chat_id,
    label: selectedChat.title,
  };

  const handleAddChatToList = (listId: string) => {
    onAddToList(listId, chatListItem);
    setChatListPickerOpen(false);
    setChatNewListName('');
  };

  const handleCreateAndAddChatList = () => {
    const name = chatNewListName.trim();
    if (!name) return;
    onCreateListAndAdd(name, chatListItem);
    setChatListPickerOpen(false);
    setChatNewListName('');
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
      [partId]: !(prev[partId] ?? false),
    }));
  };

  const openSubagent = useCallback((target: SubagentTarget) => {
    setSubagentHistory((prev) => {
      const current = prev[prev.length - 1];
      if (current && current.sessionId === target.sessionId) return prev;
      return [...prev, target];
    });
  }, []);

  const totals = getChatByteTotals(selectedChat);
  const liveChatCounts = getLivePartCounts(selectedChat);
  const activeHighlightId = localHighlightId ?? highlightMessageId;
  const resolvedScrollMessageId = scrollRequest
    ? resolveMessageId(displayMessages, scrollRequest.messageId)
    : null;
  const resolvedScrollRequest = useMemo(
    () =>
      scrollRequest && resolvedScrollMessageId
        ? {
            ...scrollRequest,
            messageId: resolvedScrollMessageId,
          }
        : null,
    [resolvedScrollMessageId, scrollRequest]
  );
  const safeFindIndex =
    findMatches.length > 0
      ? Math.min(findMatchIndex, findMatches.length - 1)
      : 0;

  const markerEntries = useMemo<ScrollMarkerEntry[] | undefined>(() => {
    if (!shouldVirtualize) return undefined;
    const total = Math.max(virtualizer.getTotalSize(), 1);
    const entries: ScrollMarkerEntry[] = [];
    displayMessages.forEach((message, index) => {
      if (!isSubstantiveMarkerMessage(message)) return;
      const offset =
        virtualizer.getOffsetForIndex(index, 'start')?.[0] ??
        virtualizer.measurementsCache[index]?.start ??
        scrollMargin;
      const top = Math.max(0, offset);
      const pct = Math.min(99, Math.max(1, (top / total) * 100));
      entries.push({
        id: message.message_id,
        role: message.role,
        label: getFirstTextSnippet(message.parts, message.role),
        top,
        pct,
      });
    });
    return entries;
  }, [displayMessages, scrollMargin, shouldVirtualize, virtualizer]);

  const handleMarkerNavigate = useCallback(
    (messageId: string) => {
      if (!shouldVirtualize) return;
      const index = displayMessages.findIndex(
        (message) => message.message_id === messageId
      );
      if (index >= 0) {
        virtualizer.scrollToIndex(index, { align: 'start', behavior: 'smooth' });
      }
    },
    [displayMessages, shouldVirtualize, virtualizer]
  );

  const virtualItems = shouldVirtualize ? virtualizer.getVirtualItems() : [];
  const fallbackMessageIndexes = useMemo(() => {
    if (virtualItems.length > 0) return [];
    const indexes = new Set<number>();
    for (let i = 0; i < Math.min(displayMessages.length, 8); i++) indexes.add(i);
    const currentMatch =
      findMatches.length > 0
        ? findMatches[Math.min(findMatchIndex, findMatches.length - 1)]
        : null;
    if (currentMatch) indexes.add(currentMatch.messageIndex);
    if (scrollRequest) {
      const index = displayMessages.findIndex(
        (message) => messageMatchesId(message, scrollRequest.messageId)
      );
      if (index >= 0) indexes.add(index);
    }
    if (activeHighlightId) {
      const index = displayMessages.findIndex(
        (message) => messageMatchesId(message, activeHighlightId)
      );
      if (index >= 0) indexes.add(index);
    }
    return Array.from(indexes)
      .filter((index) => index >= 0 && index < displayMessages.length)
      .sort((a, b) => a - b);
  }, [
    activeHighlightId,
    displayMessages,
    findMatchIndex,
    findMatches,
    scrollRequest,
    virtualItems.length,
  ]);

  const renderMessageRow = (msg: Message) => (
    <MessageRow
      msg={msg}
      chatId={selectedChat.chat_id}
      chatTitle={selectedChat.title}
      sourceLabel={SOURCE_LABELS[selectedChat.source]}
      source={selectedChat.source}
      alignRight={chatLayout === 'aligned' && msg.role === 'user'}
      highlightMessageId={activeHighlightId}
      findQuery={activeFindQuery}
      showThinking={showThinking}
      showTools={showTools}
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
      onCopyMessageMarkdown={handleCopyMessageMarkdown}
      onCopyMessageStyled={handleCopyMessageStyled}
      onPrunePart={(messageId, part) =>
        onPrunePart(selectedChat.chat_id, messageId, part)
      }
      onPurgePart={(messageId, part) =>
        onPurgePart(selectedChat.chat_id, messageId, part)
      }
      onAddToList={onAddToList}
      onCreateListAndAdd={onCreateListAndAdd}
      onDeleteMessage={onDeleteMessage}
      comments={resolvedComments}
      onAddComment={handleAddComment}
      onOpenSubagent={openSubagent}
    />
  );

  return (
    <ShortcutScope scope="chat">
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top Bar: Back + Editable Chat Title (No breadcrumb) + View Controls */}
      <div className="border-b border-border px-6 py-2.5">
        <div className="mx-auto flex w-full max-w-[1220px] flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Button
              type="button"
              onClick={onBackToList}
              aria-label="Back to all chats"
              data-testid="reader-back-btn"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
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
                className="h-8 w-auto min-w-0 max-w-full [field-sizing:content] rounded-md border-transparent bg-transparent px-1.5 font-display text-base font-semibold text-foreground shadow-none outline-none hover:bg-muted/40 focus-visible:border-transparent focus-visible:bg-muted/40 focus-visible:ring-0"
              />
            ) : (
              <TooltipHint content="Click to edit title">
              <Button
                type="button"
                onClick={() => {
                  setTitleDraft(selectedChat.title);
                  setEditingTitle(true);
                }}
                data-testid="reader-title-btn"
                variant="ghost"
                size="xs"
                className="group/title flex min-w-0 items-center gap-2 text-left cursor-pointer"
              >
                <SourceIcon
                  source={selectedChat.source}
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                />
                <h1 className="truncate font-display text-base font-semibold tracking-tight text-foreground transition-colors group-hover/title:text-primary">
                  {selectedChat.title}
                </h1>
                <Pencil className="h-3 w-3 shrink-0 text-muted-foreground/70 opacity-60 group-hover/title:text-primary group-hover/title:opacity-100" />
              </Button>
              </TooltipHint>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <TooltipHint content={showThinking ? 'Hide thinking ( H )' : 'Show thinking ( H )'}>
            <Button
              type="button"
              onClick={() => setShowThinking((v) => !v)}
              aria-label={showThinking ? 'Hide thinking' : 'Show thinking'}
              aria-pressed={showThinking}
              data-testid="reader-toggle-thinking"
              variant="ghost"
              size="icon-sm"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showThinking
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Brain className="h-4 w-4" />
            </Button>
            </TooltipHint>
            <TooltipHint content={showTools ? 'Hide tools ( T )' : 'Show tools ( T )'}>
            <Button
              type="button"
              onClick={() => setShowTools((v) => !v)}
              aria-label={showTools ? 'Hide tools' : 'Show tools'}
              aria-pressed={showTools}
              data-testid="reader-toggle-tools"
              variant="ghost"
              size="icon-sm"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showTools
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Wrench className="h-4 w-4" />
            </Button>
            </TooltipHint>
            <TooltipHint content="Search in chat ( / or ⌘F )">
            <Button
              type="button"
              onClick={() => {
                setShowFindBar((v) => !v);
                if (showFindBar) setFindQuery('');
              }}
              aria-label="Search in chat"
              data-testid="reader-find-toggle"
              variant="ghost"
              size="icon-sm"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showFindBar
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Search className="h-4 w-4" />
            </Button>
            </TooltipHint>

            <TooltipHint content="Info, Thinking & Tools ( I )">
            <Button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              aria-label="Chat info and controls"
              data-testid="reader-details-toggle"
              variant="ghost"
              size="icon-sm"
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                showInspector
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Info className="h-4 w-4" />
            </Button>
            </TooltipHint>
          </div>
        </div>
      </div>

      {/* Inline In-Chat Find Bar */}
      {showFindBar && (() => {
        const q = activeFindQuery.trim();
        return (
          <div className="border-b border-border bg-muted/50 px-6 py-2">
            <div className="mx-auto flex w-full max-w-[1220px] items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
              <Input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (findMatches.length === 0) return;
                    jumpToMatch(e.shiftKey ? safeFindIndex - 1 : safeFindIndex + 1);
                  }
                }}
                placeholder="Find in this chat…"
                aria-label="Find in this chat"
                data-testid="reader-find-input"
                className="h-8 min-w-0 flex-1 border-transparent bg-transparent text-xs text-foreground placeholder:text-muted-foreground shadow-none"
              />
              {q && (
                <>
                  <span
                    data-testid="reader-find-count"
                    className="font-mono text-[11px] tabular-nums text-muted-foreground/70"
                  >
                    {findMatches.length === 0
                      ? '0 matches'
                      : `${safeFindIndex + 1} / ${findMatches.length}`}
                  </span>
                  <TooltipHint content="Previous match (Shift+Enter)">
                  <Button
                    type="button"
                    aria-label="Previous match"
                    disabled={findMatches.length === 0}
                    onClick={() => jumpToMatch(safeFindIndex - 1)}
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </Button>
                  </TooltipHint>
                  <TooltipHint content="Next match (Enter)">
                  <Button
                    type="button"
                    aria-label="Next match"
                    disabled={findMatches.length === 0}
                    onClick={() => jumpToMatch(safeFindIndex + 1)}
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                  </TooltipHint>
                </>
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
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        );
      })()}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <MessageScrollerProvider
          key={selectedChat.chat_id}
          defaultScrollPosition={
            providerDefaultScrollRef.current?.value ?? 'last-anchor'
          }
        >
          <div
            ref={scrollerHostRef}
            className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
          >
            <MessageScroller className="min-w-0 flex-1">
              <MessageScrollerViewport
                ref={handleViewportRef}
                className="px-6 py-8"
                onScroll={(event) => {
                  if (restoringScrollRef.current) return;
                  rememberChatScrollPosition(
                    selectedChat.chat_id,
                    event.currentTarget
                  );
                }}
              >
                <MessageScrollerContent className="mx-auto w-full max-w-[1220px] gap-6 text-left">
                <MessageScrollerItem>
                  <div className="space-y-2 pb-1">
                    <Marker
                      variant="border"
                      className="justify-between gap-3 text-xs text-muted-foreground"
                    >
                      <InlineMetaRow
                        items={[
                          <span
                            key="source"
                            className="inline-flex items-center gap-1.5"
                          >
                            <SourceIcon
                              source={selectedChat.source}
                              className="h-3.5 w-3.5"
                            />
                            {SOURCE_LABELS[selectedChat.source]}
                          </span>,
                          <TooltipHint
                            key="project"
                            content={`Copy path: ${selectedChat.workspace_path || selectedChat.project_name}`}
                          >
                          <Button
                            key="project"
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              onCopyText(
                                selectedChat.workspace_path ||
                                  selectedChat.project_name,
                                'Copied path'
                              )
                            }
                            data-testid="reader-project-path-copy"
                            className="-my-0.5 h-auto cursor-pointer px-1 py-0.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                          >
                            {selectedChat.project_name}
                          </Button>
                          </TooltipHint>,
                          formatShortDate(selectedChat.created_at),
                        ]}
                      />
                      <span
                        data-testid="reader-chat-storage"
                        className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
                      >
                        {formatBytes(totals.compressed)}{' '}
                        <span className="text-muted-foreground/70">
                          ({formatBytes(totals.raw)} raw)
                        </span>
                      </span>
                    </Marker>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <Tag className="h-3 w-3 text-muted-foreground/70" />
                      {selectedChat.import_tags.map((tag) => (
                        <span
                          key={tag}
                          className="group/tag inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
                        >
                          <TooltipHint content={`Filter all chats tagged "${tag}"`}>
                          <Button
                            type="button"
                            onClick={() => {
                              onChangeTokens([{ key: 'tag', value: tag }]);
                              onBackToList();
                            }}
                            variant="ghost"
                            size="xs"
                            className="hover:text-primary hover:underline"
                          >
                            {tag}
                          </Button>
                          </TooltipHint>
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
                            className="opacity-40 hover:text-destructive hover:opacity-100"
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
                          className="h-6 w-24 border-primary bg-muted px-1.5 font-mono text-[11px]"
                        />
                      ) : (
                        <Button
                          type="button"
                          onClick={() => setAddingTag(true)}
                          data-testid="reader-add-tag-btn"
                          variant="ghost"
                          size="xs"
                          className="gap-0.5 text-[11px] text-primary hover:underline"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add tag</span>
                        </Button>
                      )}

                      <div className="relative inline-flex" ref={chatListPickerRef}>
                        <Button
                          type="button"
                          onClick={() => setChatListPickerOpen((open) => !open)}
                          data-testid="reader-add-to-list-btn"
                          aria-haspopup="menu"
                          aria-expanded={chatListPickerOpen}
                          variant="ghost"
                          size="xs"
                          className="gap-0.5 text-[11px] text-primary hover:underline"
                        >
                          <Bookmark className="h-3 w-3" />
                          <span>Add to list</span>
                        </Button>
                        {chatListPickerOpen && (
                          <div
                            role="menu"
                            aria-label="Add chat to list"
                            data-testid="reader-list-picker"
                            className="absolute left-0 top-full z-50 mt-1 w-56 rounded-xl border border-border bg-popover p-1 text-xs text-popover-foreground shadow-xl"
                          >
                            {savedLists.length === 0 ? (
                              <div className="px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                No lists yet
                              </div>
                            ) : (
                              savedLists.map((list) => (
                                <button
                                  key={list.list_id}
                                  type="button"
                                  role="menuitem"
                                  data-testid={`reader-list-option-${list.list_id}`}
                                  onClick={() => handleAddChatToList(list.list_id)}
                                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
                                >
                                  <span className="truncate">{list.name}</span>
                                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                    {list.items.length}
                                  </span>
                                </button>
                              ))
                            )}
                            <div className="mt-1 flex items-center gap-1 border-t border-border px-1 pt-1.5">
                              <Input
                                type="text"
                                value={chatNewListName}
                                onChange={(e) => setChatNewListName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleCreateAndAddChatList();
                                  }
                                  if (e.key === 'Escape') {
                                    setChatListPickerOpen(false);
                                    setChatNewListName('');
                                  }
                                }}
                                placeholder="New list name…"
                                aria-label="New list name"
                                data-testid="reader-list-new-input"
                                className="h-7 min-w-0 flex-1 bg-background px-2 py-1 text-xs"
                              />
                              <Button
                                type="button"
                                onClick={handleCreateAndAddChatList}
                                aria-label="Create list and add chat"
                                data-testid="reader-list-create-btn"
                                size="icon-sm"
                                className="h-7 w-7 shrink-0"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                  </div>
                </MessageScrollerItem>

                {detailLoading && selectedChat.messages.length === 0 ? (
                  <MessageScrollerItem>
                    <Marker role="status" className="justify-center py-10 text-xs">
                      <MarkerIcon>
                        <LoaderCircle className="animate-spin" />
                      </MarkerIcon>
                      <MarkerContent>Loading conversation…</MarkerContent>
                    </Marker>
                  </MessageScrollerItem>
                ) : detailError && selectedChat.messages.length === 0 ? (
                  <MessageScrollerItem>
                    <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                      Failed to load conversation: {detailError}
                    </div>
                  </MessageScrollerItem>
                ) : shouldVirtualize ? (
                  <div
                    ref={setListEl}
                    data-slot="virtual-message-list"
                    className="relative w-full min-w-0"
                    style={{
                      height: Math.max(
                        0,
                        virtualizer.getTotalSize() - scrollMargin
                      ),
                    }}
                  >
                    {virtualItems.length > 0 ? (
                      virtualItems.map((virtualItem) => {
                        const msg = displayMessages[virtualItem.index];
                        if (!msg) return null;
                        const menuOpen = openMenuMsgId === msg.message_id;
                        return (
                          <MessageScrollerItem
                            key={msg.message_id}
                            ref={(el) => {
                              virtualizer.measureElement(el);
                            }}
                            data-index={virtualItem.index}
                            messageId={msg.message_id}
                            scrollAnchor={msg.role === 'user'}
                            className={`pb-6 [content-visibility:visible] [contain-intrinsic-size:none] ${
                              menuOpen ? 'relative z-40' : ''
                            }`}
                            style={{
                              position: 'absolute',
                              top: 0,
                              left: 0,
                              width: '100%',
                              transform: `translateY(${virtualItem.start - scrollMargin}px)`,
                              ...(menuOpen ? { zIndex: 40 } : {}),
                            }}
                          >
                            {renderMessageRow(msg)}
                          </MessageScrollerItem>
                        );
                      })
                    ) : (
                      <div className="space-y-6">
                        {fallbackMessageIndexes.map((index) => {
                          const msg = displayMessages[index];
                          if (!msg) return null;
                          return (
                            <MessageScrollerItem
                              key={msg.message_id}
                              messageId={msg.message_id}
                              scrollAnchor={msg.role === 'user'}
                              className={
                                openMenuMsgId === msg.message_id
                                  ? 'relative z-40 [content-visibility:visible]'
                                  : undefined
                              }
                            >
                              {renderMessageRow(msg)}
                            </MessageScrollerItem>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  displayMessages.map((msg) => (
                    <MessageScrollerItem
                      key={msg.message_id}
                      messageId={msg.message_id}
                      scrollAnchor={msg.role === 'user'}
                      className={
                        openMenuMsgId === msg.message_id
                          ? 'relative z-40 [content-visibility:visible]'
                          : undefined
                      }
                    >
                      {renderMessageRow(msg)}
                    </MessageScrollerItem>
                  ))
                )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <ReaderScrollToMessage
                request={resolvedScrollRequest}
                virtual={shouldVirtualize}
                ready={Boolean(
                  scrollRequest &&
                    displayMessages.some(
                      (message) => messageMatchesId(message, scrollRequest.messageId)
                    )
                )}
              />
              <MessageScrollerButton />
            </MessageScroller>
            <ScrollMarkers
              messages={displayMessages}
              hostRef={scrollerHostRef}
              entries={markerEntries}
              onNavigate={shouldVirtualize ? handleMarkerNavigate : undefined}
            />
          </div>
        </MessageScrollerProvider>

        {/* Right Info Drawer (show/hide + delete thinking/tools + comments) */}
        {showInspector && (
          <ReaderInspector
            chat={selectedChat}
            reader={reader}
            totals={totals}
            liveCounts={liveChatCounts}
            showThinking={showThinking}
            onToggleThinking={setShowThinking}
            showTools={showTools}
            onToggleTools={setShowTools}
            onPruneChatByClass={(targetClass) =>
              onPruneChatByClass(selectedChat.chat_id, targetClass)
            }
            onRenameProject={onRenameProject}
            onCopyText={onCopyText}
            onToggleHidden={() => onToggleHidden(selectedChat.chat_id)}
            onDeleteChat={
              onDeleteChat ? () => onDeleteChat(selectedChat.chat_id) : undefined
            }
            onExportChat={(format) => onExportChat(selectedChat, format)}
            comments={resolvedComments}
            onDeleteComment={handleDeleteComment}
            onJumpToComment={handleJumpToComment}
          />
        )}
      </div>
      {subagentTarget ? (
        <SubagentDialog
          target={subagentTarget}
          sourceId={decodeChatId(selectedChat.chat_id).sourceId}
          source={selectedChat.source}
          history={subagentHistory}
          onOpenNested={openSubagent}
          onBack={() =>
            setSubagentHistory((prev) =>
              prev.length > 1 ? prev.slice(0, -1) : prev
            )
          }
          onClose={() => setSubagentHistory([])}
        />
      ) : null}
    </div>
    </ShortcutScope>
  );
}
