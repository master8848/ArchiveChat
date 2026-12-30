import type {
  Chat,
  ParsedFilterToken,
  Part,
  SearchRole,
  SearchScope,
  SortOption,
  TagMatchMode,
} from '../../types/vault';
import type { Message } from '../../types/vault';
import { chatMatchesFilters, getChatByteTotals } from '../../utils/format';
import type {
  RemoteSearch,
  SnippetLabel,
  WorkspaceResultRow,
} from './types';

export interface LivePartCounts {
  thinking: number;
  tool_call: number;
  tool_output: number;
}

export function getLivePartCounts(chat: Chat): LivePartCounts {
  const counts: LivePartCounts = {
    thinking: 0,
    tool_call: 0,
    tool_output: 0,
  };
  for (const m of chat.messages) {
    for (const p of m.parts) {
      if (p.state !== 'live') continue;
      if (p.class === 'thinking') counts.thinking += 1;
      if (p.class === 'tool_call') counts.tool_call += 1;
      if (p.class === 'tool_output') counts.tool_output += 1;
    }
  }
  return counts;
}

export function getMessageClipboardText(parts: Part[]): string {
  const text = parts
    .filter((p) => p.state === 'live' && p.class === 'text' && p.content)
    .map((p) => p.content)
    .join('\n\n')
    .trim();
  return (
    text ||
    parts
      .filter((p) => p.state === 'live' && p.content)
      .map((p) => p.content)
      .join('\n\n')
      .trim()
  );
}

export function getFirstTextSnippet(parts: Part[], role: string): string {
  return (
    parts.find((p) => p.class === 'text' && p.content)?.content?.slice(0, 56) ??
    `${role} message`
  );
}

export const ACTIVITY_PART_CLASSES = new Set<Part['class']>([
  'thinking',
  'tool_call',
  'tool_output',
  'attachment',
]);

export function isActivityPart(part: Part): boolean {
  return ACTIVITY_PART_CLASSES.has(part.class);
}

export function messageMatchesId(
  message: Message,
  messageId: string | null | undefined
): boolean {
  if (!messageId) return false;
  return (
    message.message_id === messageId ||
    Boolean(message.source_message_ids?.includes(messageId))
  );
}

export function resolveMessageId(messages: Message[], messageId: string): string {
  const match = messages.find((message) => messageMatchesId(message, messageId));
  return match?.message_id ?? messageId;
}

export function isPartVisible(
  part: Part,
  showThinking: boolean,
  showTools: boolean
): boolean {
  if (part.class === 'thinking' && !showThinking) return false;
  if (
    (part.class === 'tool_call' || part.class === 'tool_output') &&
    !showTools
  ) {
    return false;
  }
  return true;
}

export function getVisibleParts(
  parts: Part[],
  showThinking: boolean,
  showTools: boolean
): Part[] {
  return parts.filter((part) => isPartVisible(part, showThinking, showTools));
}

export function hasVisibleMessageParts(
  message: Message,
  showThinking: boolean,
  showTools: boolean
): boolean {
  return message.parts.some((part) => isPartVisible(part, showThinking, showTools));
}

export function hasVisibleText(message: Message): boolean {
  return message.parts.some(
    (part) =>
      part.state === 'live' &&
      part.class === 'text' &&
      (part.content ?? '').trim().length > 0
  );
}

export function isSubstantiveMarkerMessage(message: Message): boolean {
  if (message.system) return false;
  return hasVisibleText(message);
}

export interface FindMatch {
  messageId: string;
  messageIndex: number;
  partIds: string[];
}

export function computeFindMatches(
  messages: Message[],
  query: string,
  showThinking: boolean,
  showTools: boolean
): FindMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: FindMatch[] = [];
  messages.forEach((message, index) => {
    const partIds = message.parts
      .filter(
        (part) =>
          part.state === 'live' &&
          isPartVisible(part, showThinking, showTools) &&
          (part.content ?? '').toLowerCase().includes(q)
      )
      .map((part) => part.part_id);
    if (partIds.length > 0) {
      matches.push({ messageId: message.message_id, messageIndex: index, partIds });
    }
  });
  return matches;
}

export function summarizeActivity(parts: Part[]): string {
  const thinking = parts.filter((p) => p.class === 'thinking').length;
  const tools = parts.filter(
    (p) => p.class === 'tool_call' || p.class === 'tool_output'
  );
  const attachments = parts.filter((p) => p.class === 'attachment').length;
  const toolNames = Array.from(
    new Set(tools.map((p) => p.tool_name).filter((v): v is string => Boolean(v)))
  );
  const pieces: string[] = [];
  if (tools.length > 0) {
    const names = toolNames.slice(0, 3).join(', ');
    pieces.push(
      `${tools.length} tool${tools.length === 1 ? '' : 's'}${
        names ? ` (${names}${toolNames.length > 3 ? ', …' : ''})` : ''
      }`
    );
  }
  if (thinking > 0) pieces.push(`${thinking} thinking`);
  if (attachments > 0) {
    pieces.push(`${attachments} attachment${attachments === 1 ? '' : 's'}`);
  }
  return pieces.join(' · ');
}

export function getSearchScopeLabel(
  searchScope: SearchScope,
  searchRole: SearchRole
): string {
  if (searchScope === 'title') return 'Searching titles only';
  if (searchRole === 'all') return 'Searching titles & all messages';
  if (searchRole === 'user') return 'Searching your prompts';
  if (searchRole === 'assistant') return 'Searching AI replies';
  return 'Searching tools & thinking';
}

export function buildWorkspaceResults(args: {
  nonTrashed: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortBy: SortOption;
  remoteSearch?: RemoteSearch | null;
}): WorkspaceResultRow[] {
  const {
    nonTrashed,
    tokens,
    freeText,
    tagMatchMode,
    searchScope,
    searchRole,
    sortBy,
    remoteSearch,
  } = args;
  const list: WorkspaceResultRow[] = [];
  const remoteActive = Boolean(remoteSearch?.active);

  for (const chat of nonTrashed) {
    if (remoteActive && remoteSearch) {
      if (!remoteSearch.ids.has(chat.chat_id)) continue;
      const hit = remoteSearch.hitByChatId?.get(chat.chat_id);
      let snippet: string | undefined;
      let snippetLabel: SnippetLabel | undefined;
      let matchedMessageId: string | undefined;
      if (hit) {
        snippet = hit.snippet.replace(/<\/?mark>/gi, '').trim() || undefined;
        matchedMessageId = hit.messageId;
        const partTypes = hit.partTypes ?? [];
        const kind = String(hit.kind ?? '').toLowerCase();
        if (hit.role === 'user') snippetLabel = 'You';
        else if (
          kind.includes('reason') ||
          partTypes.includes('reasoning') ||
          partTypes.includes('thinking')
        ) {
          snippetLabel = 'Thinking';
        } else if (
          kind.startsWith('tool') ||
          partTypes.some((type) => type.startsWith('tool'))
        ) {
          snippetLabel = 'Tool';
        } else {
          snippetLabel = 'AI';
        }
      }
      list.push({
        chat,
        snippet,
        snippetLabel,
        matchedMessageId,
      });
      continue;
    }

    const m = chatMatchesFilters(
      chat,
      tokens,
      freeText,
      false,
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
    }
  }
  const createdAt = (chat: Chat) => new Date(chat.created_at).getTime() || 0;
  const tieBreak = (a: Chat, b: Chat) => a.chat_id.localeCompare(b.chat_id);
  list.sort((a, b) => {
    if (sortBy === 'newest') {
      return createdAt(b.chat) - createdAt(a.chat) || tieBreak(a.chat, b.chat);
    }
    if (sortBy === 'oldest') {
      return createdAt(a.chat) - createdAt(b.chat) || tieBreak(a.chat, b.chat);
    }
    if (sortBy === 'project_newest') {
      const byProject = a.chat.project_name.localeCompare(b.chat.project_name, undefined, {
        sensitivity: 'base',
      });
      if (byProject !== 0) return byProject;
      return createdAt(b.chat) - createdAt(a.chat) || tieBreak(a.chat, b.chat);
    }
    if (sortBy === 'largest') {
      return getChatByteTotals(b.chat).compressed - getChatByteTotals(a.chat).compressed;
    }
    return b.chat.messages.length - a.chat.messages.length;
  });
  return list;
}
