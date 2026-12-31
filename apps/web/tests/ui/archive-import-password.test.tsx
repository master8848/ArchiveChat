import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArchiveImportPanel } from '@/components/library/ArchiveImportPanel';
import { previewArchive } from '@/api/client';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('ArchiveImportPanel password handling', () => {
  test('passes password to preview and import path requests', async () => {
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({ url, init });
      if (url.startsWith('/api/archives/preview')) {
        return new Response(JSON.stringify({ preview: { packs: 1 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/archives/import')) {
        return new Response(JSON.stringify({ ok: true, pack: { filename: 'secret.mbsksacc.enc' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ArchiveImportPanel />
      </QueryClientProvider>,
    );

    await user.type(
      screen.getByPlaceholderText('/path/to/archive.mbsksacc'),
      '/tmp/secret.mbsksacc.enc',
    );
    await user.type(screen.getByTestId('archive-password-input'), 'correct-horse');
    await user.click(screen.getByText('Preview path'));

    await waitFor(() => expect(fetchCalls.length).toBe(1));
    expect(fetchCalls[0].url).toContain('/api/archives/preview');
    expect(JSON.parse(String(fetchCalls[0].init?.body))).toMatchObject({
      path: '/tmp/secret.mbsksacc.enc',
      password: 'correct-horse',
    });

    await user.click(screen.getByTestId('archive-import-btn'));
    await waitFor(() => expect(fetchCalls.length).toBe(2));
    expect(fetchCalls[1].url).toContain('/api/archives/import');
    expect(JSON.parse(String(fetchCalls[1].init?.body))).toMatchObject({
      path: '/tmp/secret.mbsksacc.enc',
      origin: 'import',
      password: 'correct-horse',
    });
  });
});

describe('archive client password transport', () => {
  test('sends password in JSON for path requests and header for raw file uploads', async () => {
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({ url: String(input), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await previewArchive({ path: '/tmp/backup.mbsksacc.enc', password: 'hunter2-secret' });
    expect(fetchCalls[0].url).toBe('/api/archives/preview');
    expect(JSON.parse(String(fetchCalls[0].init?.body))).toMatchObject({
      path: '/tmp/backup.mbsksacc.enc',
      validationMode: 'tolerant',
      password: 'hunter2-secret',
    });

    const file = new File(['encrypted'], 'backup.mbsksacc.enc', {
      type: 'application/octet-stream',
    });
    await previewArchive({ file, password: 'hunter2-secret' });
    const headers = fetchCalls[1].init?.headers as Record<string, string>;
    expect(fetchCalls[1].url).toContain('/api/archives/preview?');
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['x-backup-password']).toBe('hunter2-secret');
    expect(headers['x-filename']).toBe('backup.mbsksacc.enc');

    await previewArchive({ path: '/tmp/plain.mbsksacc' });
    expect(JSON.parse(String(fetchCalls[2].init?.body))).not.toHaveProperty('password');
  });
});
