import { describe, expect, mock, test } from 'bun:test';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShortcutsProvider } from '@/state/shortcuts';
import { SettingsScreen } from '@/components/screens/SettingsScreen';
import type { ShortcutPreferences } from '@/types/vault';

const noop = () => {};

function SettingsHarness({
  onPreferences,
}: {
  onPreferences: (preferences: ShortcutPreferences) => void;
}) {
  const [preferences, setPreferences] = useState<ShortcutPreferences>({});
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(['library-stats'], { dbSizeBytes: 0 });
  return (
    <QueryClientProvider client={queryClient}>
      <ShortcutsProvider
        preferences={preferences}
        onChangePreferences={(next) => {
          setPreferences(next);
          onPreferences(next);
        }}
        platform="mac"
      >
        <SettingsScreen
          activeTab="shortcuts"
          onSelectTab={noop}
          theme="dark"
          onChangeTheme={noop}
          themePreset="luma"
          onChangeThemePreset={noop}
          accent="moss"
          onChangeAccent={noop}
          themeRadius="small"
          onChangeThemeRadius={noop}
          railSide="left"
          onChangeRailSide={noop}
          chatLayout="stacked"
          onChangeChatLayout={noop}
          chats={[]}
          onTriggerExport={noop}
        />
      </ShortcutsProvider>
    </QueryClientProvider>
  );
}

describe('Keyboard shortcuts settings', () => {
  test('lists grouped shortcuts and filters them with search', async () => {
    render(<SettingsHarness onPreferences={() => {}} />);

    expect(screen.getByText('Keyboard shortcuts')).toBeTruthy();
    expect(screen.getByText('Chat reader')).toBeTruthy();
    expect(screen.getByTestId('shortcut-row-global.commandPalette')).toBeTruthy();
    expect(screen.getByTestId('shortcut-row-chat.addTag')).toBeTruthy();
    expect(screen.getByTestId('shortcut-row-chat.addToList')).toBeTruthy();
    expect(screen.getByTestId('shortcut-row-search.clearFilters')).toBeTruthy();

    const search = screen.getByTestId('shortcuts-search-input');
    fireEvent.change(search, { target: { value: 'add tag' } });
    expect(screen.getByTestId('shortcut-row-chat.addTag')).toBeTruthy();
    expect(screen.queryByTestId('shortcut-row-workspace.closeTab')).toBeNull();

    fireEvent.change(search, { target: { value: 'workspace tabs' } });
    expect(screen.getByTestId('shortcut-row-workspace.closeTab')).toBeTruthy();
    expect(screen.queryByTestId('shortcut-row-chat.addTag')).toBeNull();
  });

  test('rebinds with the recorder, rejects conflicts, toggles, and resets', async () => {
    const onPreferences = mock((_prefs: ShortcutPreferences) => {});
    const user = userEvent.setup();
    render(<SettingsHarness onPreferences={onPreferences} />);

    // Rebind chat.addTag to Mod+J.
    await user.click(screen.getByTestId('shortcut-record-chat.addTag'));
    expect(screen.getByTestId('shortcut-recording-chat.addTag')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    fireEvent.keyUp(window, { key: 'j', metaKey: true });

    expect(onPreferences).toHaveBeenCalled();
    const afterRebind = onPreferences.mock.calls.at(-1)?.[0];
    expect(afterRebind?.bindings?.['chat.addTag']).toBeTruthy();
    expect(screen.queryByTestId('shortcut-recording-chat.addTag')).toBeNull();
    expect(screen.getByTestId('shortcut-row-chat.addTag').textContent).toContain('Custom');

    // Conflict: try to bind command palette to focus search (Mod+Shift+F).
    await user.click(screen.getByTestId('shortcut-record-global.commandPalette'));
    const callsBefore = onPreferences.mock.calls.length;
    fireEvent.keyDown(window, { key: 'f', metaKey: true, shiftKey: true });
    fireEvent.keyUp(window, { key: 'f', metaKey: true, shiftKey: true });
    expect(screen.getByTestId('shortcut-conflict-global.commandPalette').textContent).toContain(
      'Focus search'
    );
    expect(onPreferences.mock.calls.length).toBe(callsBefore);

    // Toggle disable/enable for chat.addToList.
    await user.click(screen.getByTestId('shortcut-toggle-chat.addToList'));
    expect(onPreferences.mock.calls.at(-1)?.[0].disabled).toContain('chat.addToList');
    expect(screen.getByTestId('shortcut-row-chat.addToList').textContent).toContain('Disabled');
    await user.click(screen.getByTestId('shortcut-toggle-chat.addToList'));
    expect(onPreferences.mock.calls.at(-1)?.[0].disabled ?? []).not.toContain('chat.addToList');

    // Reset chat.addTag removes the override.
    await user.click(screen.getByTestId('shortcut-reset-chat.addTag'));
    const afterReset = onPreferences.mock.calls.at(-1)?.[0];
    expect(afterReset?.bindings?.['chat.addTag']).toBeUndefined();
  });
});
