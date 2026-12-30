import { describe, expect, test } from 'bun:test';
import {
  buildWorkspaceResults,
  compareChatsByRules,
} from '../src/components/workspace/helpers';
import {
  buildFolderModel,
  collectSubagentIds,
} from '../src/components/workspace/folder-model';
import { chatMatchesFilters, isFilterDraftText } from '../src/utils/format';
import type { Chat, SortRule } from '../src/types/vault';

function makeChat(overrides: Partial<Chat> & { chat_id: string }): Chat {
  return {
    title: overrides.chat_id,
    source: 'claude_code',
    source_session_id: overrides.chat_id,
    project_name: 'Alpha',
    batch_id: 'batch-1',
    import_tags: [],
    created_at: '2026-01-01T00:00:00Z',
    imported_at: '2026-01-02T00:00:00Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    ...overrides,
  };
}

describe('folder browser model', () => {
  test('builds provider root folders with project children, counts and sizes', () => {
    const chats = [
      makeChat({
        chat_id: 'a1',
        title: 'Alpha one',
        source: 'claude_code',
        project_name: 'Alpha',
        size_bytes: 100,
      }),
      makeChat({
        chat_id: 'a2',
        title: 'Alpha two',
        source: 'claude_code',
        project_name: 'Alpha',
        size_bytes: 250,
      }),
      makeChat({
        chat_id: 'p1',
        title: 'Pi one',
        source: 'pi',
        project_name: 'Beta',
        size_bytes: 50,
      }),
    ];
    const results = chats.map((chat) => ({ chat }));
    const model = buildFolderModel({ results, allChats: chats, showSubagents: false });
    expect(model.providers.map((folder) => folder.name)).toEqual(['Claude Code', 'Pi']);
    const claude = model.providers[0];
    expect(claude.level).toBe('provider');
    expect(claude.itemCount).toBe(2);
    expect(claude.sizeBytes).toBe(350);
    expect(claude.children.length).toBe(1);
    expect(claude.children[0].name).toBe('Alpha');
    expect(claude.children[0].itemCount).toBe(2);
    expect(claude.children[0].sizeBytes).toBe(350);
  });

  test('hides subagent sessions unless showSubagents is enabled', () => {
    const chats = [
      makeChat({ chat_id: 'root', source_session_id: 'root-session', title: 'Root' }),
      makeChat({
        chat_id: 'child',
        source_session_id: 'child-session',
        parent_id: 'root-session',
        title: 'Child subagent',
      }),
    ];
    expect(Array.from(collectSubagentIds(chats))).toEqual(['child']);
    const results = chats.map((chat) => ({ chat }));
    const hidden = buildFolderModel({ results, allChats: chats, showSubagents: false });
    expect(hidden.byChatId.has('child')).toBe(false);
    expect(hidden.providers[0].itemCount).toBe(1);
    const shown = buildFolderModel({ results, allChats: chats, showSubagents: true });
    expect(shown.byChatId.has('child')).toBe(true);
    expect(shown.providers[0].itemCount).toBe(2);
  });

  test('multi-key sort uses later keys to break ties', () => {
    const chats = [
      makeChat({ chat_id: 'b', title: 'Beta', size_bytes: 100 }),
      makeChat({ chat_id: 'a', title: 'Alpha', size_bytes: 100 }),
      makeChat({ chat_id: 'c', title: 'Gamma', size_bytes: 300 }),
    ];
    const rules: SortRule[] = [
      { key: 'size', direction: 'desc' },
      { key: 'title', direction: 'asc' },
    ];
    const ordered = [...chats].sort((a, b) => compareChatsByRules(a, b, rules));
    expect(ordered.map((chat) => chat.chat_id)).toEqual(['c', 'a', 'b']);

    const results = buildWorkspaceResults({
      nonTrashed: chats,
      tokens: [],
      freeText: '',
      tagMatchMode: 'any',
      searchScope: 'all',
      searchRole: 'all',
      sortRules: rules,
    });
    expect(results.map((row) => row.chat.chat_id)).toEqual(['c', 'a', 'b']);
  });

  test('chatTitle and project tokens combine as nested AND filters', () => {
    const chat = makeChat({
      chat_id: 'x',
      title: 'Fix sidebar layout',
      project_name: 'legacy-chats',
    });
    const matched = chatMatchesFilters(
      chat,
      [
        { key: 'project', value: 'legacy' },
        { key: 'chatTitle', value: 'sidebar' },
      ],
      '',
      false,
      'all',
      'all',
      'all',
    );
    expect(matched.matched).toBe(true);
    const wrongTitle = chatMatchesFilters(
      chat,
      [
        { key: 'project', value: 'legacy' },
        { key: 'chatTitle', value: 'billing' },
      ],
      '',
      false,
      'all',
      'all',
      'all',
    );
    expect(wrongTitle.matched).toBe(false);
  });

  test('has:subagent matches parent chats and repeated filters combine sensibly', () => {
    const parent = makeChat({
      chat_id: 'parent',
      project_name: 'Alpha',
      messages: [
        {
          message_id: 'subagent:s1',
          role: 'assistant',
          subagent: true,
          timestamp: '2026-01-01T00:00:00Z',
          parts: [],
        },
      ],
    });
    const plain = makeChat({ chat_id: 'plain', project_name: 'Beta' });

    expect(
      chatMatchesFilters(parent, [{ key: 'has', value: 'subagent' }], '', false, 'all', 'all', 'all')
        .matched,
    ).toBe(true);
    expect(
      chatMatchesFilters(plain, [{ key: 'has', value: 'subagent' }], '', false, 'all', 'all', 'all')
        .matched,
    ).toBe(false);

    // Repeated project tokens are ORed.
    expect(
      chatMatchesFilters(
        parent,
        [
          { key: 'project', value: 'Beta' },
          { key: 'project', value: 'Alpha' },
        ],
        '',
        false,
        'all',
        'all',
        'all',
      ).matched,
    ).toBe(true);

    // Repeated has content tokens are ANDed.
    const thinkingOnly = makeChat({
      chat_id: 'thinking-only',
      messages: [
        {
          message_id: 'm1',
          role: 'assistant',
          timestamp: '2026-01-01T00:00:00Z',
          parts: [
            {
              part_id: 'p1',
              class: 'thinking',
              state: 'live',
              raw_bytes: 1,
              compressed_bytes: 1,
            },
          ],
        },
      ],
    });
    expect(
      chatMatchesFilters(
        thinkingOnly,
        [
          { key: 'has', value: 'thinking' },
          { key: 'has', value: 'tools' },
        ],
        '',
        false,
        'all',
        'all',
        'all',
      ).matched,
    ).toBe(false);
  });

  test('detects in-progress filter drafts so they are not searched as free text', () => {
    expect(isFilterDraftText('pro')).toBe(true);
    expect(isFilterDraftText('has:sub')).toBe(true);
    expect(isFilterDraftText('is:')).toBe(true);
    expect(isFilterDraftText('#urgent')).toBe(true);
    expect(isFilterDraftText('-tag:old')).toBe(true);
    expect(isFilterDraftText('hello')).toBe(false);
    expect(isFilterDraftText('hello world')).toBe(false);
    expect(isFilterDraftText('https://example.com')).toBe(false);
  });

  test('nests project folders under their parent project', () => {
    const chats = [
      makeChat({
        chat_id: 'parent-chat',
        source: 'claude_code',
        project_name: 'Parent',
      }),
      makeChat({
        chat_id: 'child-chat',
        source: 'claude_code',
        project_name: 'Child',
      }),
    ];
    const results = chats.map((chat) => ({ chat }));
    const projects = [
      {
        raw: { provenance: { origin: 'manual', source: 'claude_code' } },
        id: 'proj-parent',
        name: 'Parent',
        worktree: 'Parent',
        parentId: null,
        adapter: 'manual',
        iconColor: null,
        updatedAt: null,
      },
      {
        raw: {},
        id: 'proj-child',
        name: 'Child',
        worktree: 'Child',
        parentId: 'proj-parent',
        adapter: 'manual',
        iconColor: null,
        updatedAt: null,
      },
    ];
    const model = buildFolderModel({
      results,
      allChats: chats,
      showSubagents: false,
      projects,
      includeEmptyProjects: true,
    });
    const claude = model.providers[0];
    expect(claude.children.map((folder) => folder.name)).toEqual(['Parent']);
    const parent = claude.children[0];
    expect(parent.children.map((folder) => folder.name)).toEqual(['Child']);
    expect(parent.children[0].key).toBe('project:claude_code:Parent/Child');
    expect(parent.children[0].path.map((segment) => segment.name)).toEqual([
      'Parent',
      'Child',
    ]);
    expect(parent.itemCount).toBe(2);
    expect(parent.children[0].itemCount).toBe(1);
  });
});
