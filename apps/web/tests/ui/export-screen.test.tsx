import { afterEach, describe, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Chat } from '@/types/vault';
import { ExportScreen } from '@/components/screens/ExportScreen';

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;

afterEach(() => {
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  HTMLAnchorElement.prototype.click = originalAnchorClick;
});

function renderExport(onTriggerExport = () => {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ExportScreen chats={[]} onTriggerExport={onTriggerExport} />
    </QueryClientProvider>,
  );
  return { onTriggerExport };
}

describe('ExportScreen encrypted backups', () => {
  test('blocks submit for short and mismatched passwords', async () => {
    const user = userEvent.setup();
    renderExport();

    await user.click(screen.getByTestId('export-encrypt-toggle'));
    const passwordInput = screen.getByTestId('export-password-input');
    const confirmInput = screen.getByTestId('export-confirm-password-input');
    const submit = screen.getByTestId('export-run-btn') as HTMLButtonElement;

    await user.type(passwordInput, 'short');
    await user.type(confirmInput, 'short');
    expect(screen.getByTestId('export-password-error').textContent).toContain('at least 8');
    expect(submit.disabled).toBe(true);

    await user.clear(passwordInput);
    await user.type(passwordInput, 'correct-horse');
    await user.clear(confirmInput);
    await user.type(confirmInput, 'correct-house');
    expect(screen.getByTestId('export-password-error').textContent).toContain(
      'do not match',
    );
    expect(submit.disabled).toBe(true);

    await user.clear(confirmInput);
    await user.type(confirmInput, 'correct-horse');
    expect(screen.queryByTestId('export-password-error')).toBeNull();
    expect(submit.disabled).toBe(false);
  });

  test('submits library export with encrypt and password', async () => {
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return new Response(new Blob(['encrypted-bytes']), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="library.mbsksacc.enc"',
        },
      });
    }) as typeof fetch;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = () => {};

    const user = userEvent.setup();
    const onTriggerExport = mock(() => {});
    renderExport(onTriggerExport);

    await user.click(screen.getByTestId('export-encrypt-toggle'));
    await user.type(screen.getByTestId('export-password-input'), 'correct-horse');
    await user.type(screen.getByTestId('export-confirm-password-input'), 'correct-horse');
    await user.click(screen.getByTestId('export-run-btn'));

    await waitFor(() => expect(fetchCalls.length).toBe(1));
    expect(fetchCalls[0].url).toBe('/api/export');
    const body = JSON.parse(String(fetchCalls[0].init?.body));
    expect(body).toMatchObject({
      sourceId: 'library',
      format: 'mbsksacc',
      encrypt: true,
      password: 'correct-horse',
      profile: 'compact',
      includeSubagents: true,
    });
    await waitFor(() => expect(onTriggerExport).toHaveBeenCalled());
  });

  test('encrypts single-chat archive exports with password query params', async () => {
    const chat: Chat = {
      chat_id: 'chat-1',
      title: 'Test chat',
      source: 'codex',
      source_session_id: 'session-1',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      message_count: 1,
      size_bytes: 100,
      project_id: null,
      project_name: null,
      worktree: null,
      source_path: null,
      tags: [],
      starred: false,
      pinned: false,
      hidden: false,
      trashed: false,
      has_assets: false,
      has_subagent: false,
      trashed_at: null,
      purged_at: null,
      lifecycle: 'imported',
      raw: {},
    } as unknown as Chat;

    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return new Response(new Blob(['archive']), {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename="session.mbsksacc.enc"',
        },
      });
    }) as typeof fetch;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = () => {};

    const user = userEvent.setup();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ExportScreen chats={[chat]} onTriggerExport={() => {}} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByTestId('export-scope-tabs').querySelectorAll('[role="tab"]')[1]);
    await user.click(screen.getByTestId('export-format-tabs').querySelectorAll('[role="tab"]')[2]);
    await user.click(screen.getByTestId('export-encrypt-toggle'));
    await user.type(screen.getByTestId('export-password-input'), 'correct-horse');
    await user.type(screen.getByTestId('export-confirm-password-input'), 'correct-horse');
    await user.click(screen.getByTestId('export-run-btn'));

    await waitFor(() => expect(fetchCalls.length).toBe(1));
    const url = new URL(fetchCalls[0].url, 'http://localhost');
    expect(url.pathname).toBe('/api/sessions/session-1/export');
    expect(url.searchParams.get('format')).toBe('mbsksacc');
    expect(url.searchParams.get('encrypt')).toBe('1');
    expect(url.searchParams.get('password')).toBe('correct-horse');
    expect(url.searchParams.get('profile')).toBe('compact');
  });
});
