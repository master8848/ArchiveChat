import type {
  Chat,
  ChatLayoutMode,
  ParsedFilterToken,
  Part,
  SavedList,
  SearchRole,
  SmartList,
  SearchScope,
  TagMatchMode,
} from '../../types/vault';
import type { Project } from '../../types';

export type ListPickerMode = 'message' | 'chat';

export type SnippetLabel = 'You' | 'AI' | 'Tool' | 'Thinking';

export type PruneClass =
  | 'thinking'
  | 'tool_call'
  | 'tool_output'
  | 'all_tools'
  | 'subagent_detail'
  | 'subagent_clear';

export interface SubagentTarget {
  sessionId: string;
  title: string;
  summary?: string | null;
}

export interface RemoteSearch {
  query: string;
  requestKey?: string;
  active?: boolean;
  ids: Set<string>;
  hitByChatId?: Map<
    string,
    {
      messageId: string;
      snippet: string;
      role?: string | null;
      kind?: string;
      partTypes?: string[];
    }
  >;
  loading: boolean;
  error: string | null;
  total: number | null;
}

export interface WorkspaceResultRow {
  chat: Chat;
  snippet?: string;
  snippetLabel?: SnippetLabel;
  matchedMessageId?: string;
}

export interface ListReferenceItem {
  kind: 'chat' | 'message';
  chat_id: string;
  message_id?: string;
  label: string;
}

export interface WorkspaceProps {
  chats: Chat[];
  selectedChatId: string | null;
  highlightMessageId: string | null;
  openInspectorToken?: number;
  chatLayout: ChatLayoutMode;
  savedLists: SavedList[];
  smartLists?: SmartList[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  focusSearchToken?: number;
  onChangeTokens: (next: ParsedFilterToken[]) => void;
  onChangeFreeText: (next: string) => void;
  onChangeTagMatchMode: (next: TagMatchMode) => void;
  onChangeSearchScope: (next: SearchScope) => void;
  onChangeSearchRole: (next: SearchRole) => void;
  onSaveSmartList: (name: string) => void;
  onApplySmartList?: (list: SmartList) => void;
  onTogglePinSmartList?: (smartId: string) => void;
  onDeleteSmartList?: (smartId: string) => void;
  onAddToList: (listId: string, item: ListReferenceItem) => void;
  onCreateListAndAdd: (listName: string, item: ListReferenceItem) => void;
  onAddChatsToList?: (listId: string, chatIds: string[]) => void;
  onCreateListWithChats?: (name: string, chatIds: string[]) => void;
  onAddTagToChats?: (chatIds: string[], tag: string) => void;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onBackToList: () => void;
  onToggleHidden: (chatId: string) => void;
  onMoveChatsToProject: (
    chatIds: string[],
    projectName: string,
    projectId?: string,
  ) => void;
  projects?: Project[];
  onCreateProject?: (input: {
    name: string;
    parentId?: string | null;
    source?: Chat['source'];
  }) => void | Promise<void>;
  onDeleteFolder?: (scope: {
    source?: Chat['source'];
    project?: string;
    projectId?: string;
    label: string;
  }) => void;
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
  onOpenImport: () => void;
  onDeleteMessage?: (chatId: string, messageIds: string | string[]) => void;
  onDeleteChat?: (chatId: string) => void;
  onPruneChatsByClass?: (chatIds: string[], targetClass: PruneClass) => void;
  remoteSearch?: RemoteSearch | null;
  detailLoading?: boolean;
  detailError?: string | null;
}
