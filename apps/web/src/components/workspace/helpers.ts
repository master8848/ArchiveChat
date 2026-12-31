import type {
  Chat,
  ParsedFilterToken,
  Part,
  SearchRole,
  SearchScope,
  SortKey,
  SortOption,
  SortRule,
  TagMatchMode,
} from '../../types/vault';
import type { Message } from '../../types/vault';
import {
  chatMatchesFilters,
  getChatByteTotals,
  SOURCE_LABELS,
} from '../../utils/format';
import type {
  RemoteSearch,
  SnippetLabel,
  WorkspaceResultRow,
} from './types';

export interface LivePartCounts {
  thinking: number;
  tool_call: number;
  tool_output: number;
  subagents: number;
}

export function getLivePartCounts(chat: Chat): LivePartCounts {
  const counts: LivePartCounts = {
    thinking: 0,
    tool_call: 0,
    tool_output: 0,
    subagents: 0,
  };
  for (const m of chat.messages) {
    if (m.subagent) {
      counts.subagents += 1;
      continue;
    }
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
  if (message.omitted && (message.omitted.thinking > 0 || message.omitted.toolCalls > 0)) {
    return true;
  }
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

export function summarizeOmitted(omitted: Message['omitted']): string {
  if (!omitted) return '';
  const pieces: string[] = [];
  if (omitted.thinking > 0) pieces.push(`${omitted.thinking} thinking`);
  if (omitted.toolCalls > 0) {
    pieces.push(
      `${omitted.toolCalls} tool call${omitted.toolCalls === 1 ? '' : 's'}`
    );
  }
  return pieces.length > 0 ? `${pieces.join(' · ')} omitted` : '';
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
  sortBy?: SortOption;
  sortRules?: SortRule[];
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
    sortRules,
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
      searchRole,
      nonTrashed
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
  const rules = sortRules ?? sortRulesFromOption(sortBy ?? 'newest');
  list.sort((a, b) => compareChatsByRules(a.chat, b.chat, rules));
  return list;
}

export function chatSortTimestamp(chat: Chat, key: 'created_at' | 'updated_at'): number {
  const raw = key === 'updated_at' ? chat.updated_at ?? chat.created_at : chat.created_at;
  return new Date(raw).getTime() || 0;
}

export function getChatSizeValue(chat: Chat): number {
  if (typeof chat.size_bytes === 'number' && Number.isFinite(chat.size_bytes)) {
    return chat.size_bytes;
  }
  return getChatByteTotals(chat).compressed;
}

export function chatSortValue(chat: Chat, key: SortKey): number | string {
  switch (key) {
    case 'created_at':
      return chatSortTimestamp(chat, 'created_at');
    case 'updated_at':
      return chatSortTimestamp(chat, 'updated_at');
    case 'title':
      return chat.title;
    case 'project':
      return chat.project_name;
    case 'source':
      return SOURCE_LABELS[chat.source] ?? chat.source;
    case 'size':
      return getChatSizeValue(chat);
    case 'messages':
      return chat.messages.length;
    default:
      return 0;
  }
}

export function compareSortValues(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}

export function compareChatsByRules(a: Chat, b: Chat, rules: SortRule[]): number {
  for (const rule of rules) {
    const delta = compareSortValues(
      chatSortValue(a, rule.key),
      chatSortValue(b, rule.key),
    );
    if (delta !== 0) return rule.direction === 'asc' ? delta : -delta;
  }
  return a.chat_id.localeCompare(b.chat_id);
}

export function sortRulesFromOption(sortBy: SortOption): SortRule[] {
  switch (sortBy) {
    case 'oldest':
      return [{ key: 'created_at', direction: 'asc' }];
    case 'project_newest':
      return [
        { key: 'project', direction: 'asc' },
        { key: 'created_at', direction: 'desc' },
      ];
    case 'largest':
      return [{ key: 'size', direction: 'desc' }];
    case 'messages':
      return [{ key: 'messages', direction: 'desc' }];
    case 'newest':
    default:
      return [{ key: 'created_at', direction: 'desc' }];
  }
}
