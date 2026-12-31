import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsScreen } from '@/components/screens/SettingsScreen';
import { resetProfilePreferencesCacheForTests } from '@/state/profile-preferences';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetProfilePreferencesCacheForTests();
});

function renderGeneralSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(['library-stats'], { dbSizeBytes: 0 });
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsScreen
        activeTab="general"
        onSelectTab={() => {}}
        theme="dark"
        onChangeTheme={() => {}}
        themePreset="luma"
        onChangeThemePreset={() => {}}
        accent="moss"
        onChangeAccent={() => {}}
        themeRadius="small"
        onChangeThemeRadius={() => {}}
        railSide="left"
        onChangeRailSide={() => {}}
        chatLayout="stacked"
        onChangeChatLayout={() => {}}
        chats={[]}
        onTriggerExport={() => {}}
      />
    </QueryClientProvider>,
  );
}

describe('ProfileSettingsSection', () => {
  test('loads preferences and saves display name and avatar changes', async () => {
    resetProfilePreferencesCacheForTests();
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    const avatar = 'data:image/png;base64,AAAA';
    const assistantAvatar = 'data:image/png;base64,BBBB';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({ url, init });
      if (url === '/api/preferences' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            preferences: {
              displayName: 'Ada',
              avatarDataUrl: avatar,
              assistantAvatarDataUrl: assistantAvatar,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/preferences' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, preferences: body }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    const user = userEvent.setup();
    renderGeneralSettings();

    const nameInput = (await screen.findByTestId('profile-display-name-input')) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe('Ada'));
    expect(screen.getByTestId('profile-avatar-preview').getAttribute('src')).toBe(avatar);
    expect(screen.getByTestId('profile-assistant-avatar-preview').getAttribute('src')).toBe(
      assistantAvatar,
    );

    await user.clear(nameInput);
    await user.type(nameInput, 'Grace');
    await user.click(screen.getByTestId('profile-avatar-remove-btn'));
    await user.click(screen.getByTestId('profile-save-btn'));

    await waitFor(() => {
      const put = fetchCalls.find((call) => call.init?.method === 'PUT');
      expect(put).toBeTruthy();
    });
    const put = fetchCalls.find((call) => call.init?.method === 'PUT');
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      displayName: 'Grace',
      avatarDataUrl: null,
      assistantAvatarDataUrl: assistantAvatar,
    });
  });

  test('rejects unsupported avatar files without setting a preview', async () => {
    resetProfilePreferencesCacheForTests();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ preferences: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    renderGeneralSettings();
    await screen.findByTestId('profile-display-name-input');

    const input = screen.getByTestId('profile-avatar-input') as HTMLInputElement;
    const badFile = new File(['<svg></svg>'], 'avatar.svg', { type: 'image/svg+xml' });
    const user = userEvent.setup();
    await user.upload(input, badFile);

    await waitFor(() => expect(screen.queryByTestId('profile-avatar-preview')).toBeNull());
  });
});
