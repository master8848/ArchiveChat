import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ControlScreen } from '@/components/screens/ControlScreen';
import type { Project } from '@/types';
import type { Chat } from '@/types/vault';
import type { ArchiveMark } from '@/types/library';

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    chat_id: 'chat-1',
    title: 'First chat',
    source: 'opencode',
    source_session_id: 's1',
    project_name: 'legacy-chats',
    batch_id: 'b1',
    import_tags: [],
    created_at: '2026-01-01T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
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

const chats: Chat[] = [
  makeChat(),
  makeChat({
    chat_id: 'chat-2',
    title: 'Second chat',
    source: 'pi',
    project_name: 'other-project',
    source_session_id: 's2',
  }),
  makeChat({
    chat_id: 'chat-hidden',
    title: 'Archived chat',
    hidden: true,
    source_session_id: 's3',
  }),
];

const projects: Project[] = [
  {
    raw: {},
    id: 'proj-1',
    name: 'legacy-chats',
    worktree: '/tmp/legacy-chats',
    iconColor: null,
    updatedAt: null,
  },
];

const marks: ArchiveMark[] = [
  { kind: 'provider', ref: 'opencode', archivedAt: '2026-01-01T00:00:00.000Z' },
];

const originalFetch = globalThis.fetch;

function analyticsPayload() {
  return {
    ok: true,
    from: null,
    to: null,
    totals: {
      totalChats: 0,
      activeDays: 0,
      currentStreak: 0,
      longestStreak: 0,
      prompts: 0,
      messages: 0,
      words: 0,
      estimatedTokens: 0,
      thinkingWords: 0,
      thinkingTokens: 0,
      thinkingEvents: 0,
      toolCallCount: 0,
      toolCallWords: 0,
      toolCallTokens: 0,
      toolResultWords: 0,
      toolResultTokens: 0,
      toolWords: 0,
      toolTokens: 0,
      loopCount: 0,
    },
    models: [],
    providers: [],
    activity: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
}

beforeAll(() => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(analyticsPayload()), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

function renderControl(overrides: {
  archiveMarks?: ArchiveMark[];
  onSetArchiveMark?: (kind: string, ref: string, archived: boolean) => void;
  onToggleChatHidden?: (chatId: string) => void;
} = {}) {
  const onSetArchiveMark = overrides.onSetArchiveMark ?? mock(() => {});
  const onToggleChatHidden = overrides.onToggleChatHidden ?? mock(() => {});
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ControlScreen
        chats={chats}
        projects={projects}
        archiveMarks={overrides.archiveMarks ?? marks}
        onSetArchiveMark={onSetArchiveMark as never}
        onToggleChatHidden={onToggleChatHidden as never}
      />
    </QueryClientProvider>,
  );
  return { onSetArchiveMark, onToggleChatHidden };
}

describe('ControlScreen', () => {
  test('renders providers, folders, projects and archived sections', () => {
    renderControl();
    expect(screen.getByTestId('control-screen')).toBeTruthy();
    expect(screen.getByTestId('control-section-providers')).toBeTruthy();
    expect(screen.getByTestId('control-section-folders')).toBeTruthy();
    expect(screen.getByTestId('control-section-projects')).toBeTruthy();
    expect(screen.getByTestId('control-section-archived')).toBeTruthy();

    expect(screen.getByTestId('control-provider-opencode')).toBeTruthy();
    expect(screen.getByTestId('control-provider-pi')).toBeTruthy();
    expect(screen.getByTestId('control-folder-opencode::legacy-chats')).toBeTruthy();
    expect(screen.getByTestId('control-project-proj-1')).toBeTruthy();
    expect(screen.getByTestId('control-archived-chat-chat-hidden')).toBeTruthy();
  });

  test('archives and restores providers, folders, projects and archive marks', async () => {
    const user = userEvent.setup();
    const { onSetArchiveMark } = renderControl();

    // opencode is already marked archived, so its button restores it.
    await user.click(screen.getByTestId('control-archive-provider-opencode'));
    expect(onSetArchiveMark).toHaveBeenCalledWith('provider', 'opencode', false);

    await user.click(screen.getByTestId('control-archive-provider-pi'));
    expect(onSetArchiveMark).toHaveBeenCalledWith('provider', 'pi', true);

    await user.click(screen.getByTestId('control-archive-folder-opencode::legacy-chats'));
    expect(onSetArchiveMark).toHaveBeenCalledWith(
      'folder',
      'opencode::legacy-chats',
      true,
    );

    await user.click(screen.getByTestId('control-archive-project-proj-1'));
    expect(onSetArchiveMark).toHaveBeenCalledWith('project', 'proj-1', true);

    await user.click(screen.getByTestId('control-restore-mark-provider:opencode'));
    expect(onSetArchiveMark).toHaveBeenCalledWith('provider', 'opencode', false);
  });

  test('unarchives individually archived chats', async () => {
    const user = userEvent.setup();
    const { onToggleChatHidden } = renderControl();
    await user.click(screen.getByTestId('control-unarchive-chat-chat-hidden'));
    expect(onToggleChatHidden).toHaveBeenCalledWith('chat-hidden');
  });

  test('shows empty archived state when nothing is archived', async () => {
    renderControl({ archiveMarks: [] });
    expect(screen.getByText('No archived providers, folders or projects.')).toBeTruthy();
    expect(screen.getByTestId('control-archived-chat-chat-hidden')).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByTestId('control-mark-provider:opencode')).toBeNull(),
    );
  });
});
