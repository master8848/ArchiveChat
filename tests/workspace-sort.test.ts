import { describe, expect, test } from 'bun:test';
import { buildWorkspaceResults } from '../src/components/workspace/helpers';
import type { Chat, SortOption } from '../src/types/vault';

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

const chats = [
  makeChat({
    chat_id: 'beta-new',
    project_name: 'beta',
    created_at: '2026-03-01T00:00:00Z',
  }),
  makeChat({
    chat_id: 'alpha-old',
    project_name: 'Alpha',
    created_at: '2026-01-01T00:00:00Z',
  }),
  makeChat({
    chat_id: 'alpha-new',
    project_name: 'alpha',
    created_at: '2026-02-01T00:00:00Z',
  }),
  makeChat({
    chat_id: 'gamma',
    project_name: 'Gamma',
    created_at: '2026-04-01T00:00:00Z',
  }),
];

function ordered(sortBy: SortOption): string[] {
  return buildWorkspaceResults({
    nonTrashed: chats,
    tokens: [],
    freeText: '',
    tagMatchMode: 'any',
    searchScope: 'title',
    searchRole: 'all',
    sortBy,
  }).map((row) => row.chat.chat_id);
}

describe('buildWorkspaceResults sorting', () => {
  test('newest orders by created_at descending', () => {
    expect(ordered('newest')).toEqual(['gamma', 'beta-new', 'alpha-new', 'alpha-old']);
  });

  test('oldest orders by created_at ascending', () => {
    expect(ordered('oldest')).toEqual(['alpha-old', 'alpha-new', 'beta-new', 'gamma']);
  });

  test('project_newest orders projects alphabetically then created_at descending', () => {
    expect(ordered('project_newest')).toEqual(['alpha-new', 'alpha-old', 'beta-new', 'gamma']);
  });
});
