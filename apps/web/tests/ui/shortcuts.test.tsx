import { describe, expect, mock, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatForDisplay } from '@tanstack/react-hotkeys';
import {
  ShortcutScope,
  ShortcutsProvider,
  useShortcut,
  useShortcuts,
} from '@/state/shortcuts';
import {
  shortcutDefinitions,
  shortcutDefinitionById,
} from '@/state/shortcut-definitions';
import {
  getEffectiveBinding,
  normalizeShortcutPreferences,
} from '@/state/shortcut-preferences';
import type { ShortcutConflict } from '@/state/shortcut-preferences';
import type { ShortcutPreferences } from '@/types/vault';

function RegistryHarness({
  onFire,
  onConflict,
}: {
  onFire: () => void;
  onConflict: (conflicts: ShortcutConflict[]) => void;
}) {
  const shortcuts = useShortcuts();
  useShortcut('global.commandPalette', onFire);

  return (
    <div>
      <div data-testid="binding">{JSON.stringify(shortcuts.getConfiguredBinding('global.commandPalette'))}</div>
      <button
        type="button"
        data-testid="rebind-j"
        onClick={() => shortcuts.setBinding('global.commandPalette', 'Mod+J')}
      >
        rebind j
      </button>
      <button
        type="button"
        data-testid="rebind-conflict"
        onClick={() => onConflict(shortcuts.setBinding('global.commandPalette', 'Mod+Shift+F'))}
      >
        conflict
      </button>
      <button
        type="button"
        data-testid="rebind-seq"
        onClick={() => shortcuts.setBinding('global.commandPalette', ['G', 'G'])}
      >
        sequence
      </button>
      <button
        type="button"
        data-testid="reset-shortcut"
        onClick={() => shortcuts.resetShortcut('global.commandPalette')}
      >
        reset
      </button>
      <button
        type="button"
        data-testid="disable-shortcut"
        onClick={() => shortcuts.setEnabled('global.commandPalette', false)}
      >
        disable
      </button>
      <button
        type="button"
        data-testid="enable-shortcut"
        onClick={() => shortcuts.setEnabled('global.commandPalette', true)}
      >
        enable
      </button>
    </div>
  );
}

function RegistryProviderHarness(props: {
  onFire: () => void;
  onConflict: (conflicts: ShortcutConflict[]) => void;
}) {
  const [preferences, setPreferences] = useState<ShortcutPreferences>({});
  return (
    <ShortcutsProvider
      preferences={preferences}
      onChangePreferences={setPreferences}
      platform="mac"
    >
      <RegistryHarness {...props} />
    </ShortcutsProvider>
  );
}

describe('shortcut registry', () => {
  test('catalog defaults are unique, valid, conflict-free, and platform-aware', () => {
    const ids = shortcutDefinitions.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(shortcutDefinitionById['global.commandPalette'].defaultHotkey).toBe('Mod+K');
    expect(shortcutDefinitionById['chat.addTag'].defaultHotkey).toBe('A');
    expect(shortcutDefinitionById['chat.addToList'].defaultHotkey).toBe('L');
    expect(shortcutDefinitionById['chat.addTag'].scope).toBe('chat');

    const macLabel = formatForDisplay('Mod+K', { platform: 'mac' });
    const winLabel = formatForDisplay('Mod+K', { platform: 'windows' });
    expect(macLabel).not.toBe(winLabel);
    expect(winLabel).toContain('Ctrl');
  });

  test('invalid or unknown saved bindings fall back to defaults', () => {
    const normalized = normalizeShortcutPreferences({
      bindings: {
        'global.commandPalette': 'Not+A+Real+Modifier+Thing',
        'chat.addTag': 'Mod+J',
        'unknown.shortcut': 'Mod+U',
      },
      disabled: ['chat.addToList', 'unknown.shortcut'],
    });
    expect(normalized.bindings?.['global.commandPalette']).toBeUndefined();
    expect(normalized.bindings?.['chat.addTag']).toBe('Mod+J');
    expect(normalized.disabled).toEqual(['chat.addToList']);
    expect(getEffectiveBinding('global.commandPalette', normalized)).toBe('Mod+K');
    expect(getEffectiveBinding('chat.addToList', normalized)).toBeNull();
  });

  test('rebinds, detects conflicts, disables/enables, resets, and supports sequences', () => {
    const onFire = mock(() => {});
    const onConflict = mock((_conflicts: ShortcutConflict[]) => {});
    render(<RegistryProviderHarness onFire={onFire} onConflict={onConflict} />);

    // Default Mod+K (Meta+K on mac platform).
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(1);

    // Rebind to Mod+J.
    fireEvent.click(screen.getByTestId('rebind-j'));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(2);

    // Conflict with global.search is rejected and reported.
    fireEvent.click(screen.getByTestId('rebind-conflict'));
    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(onConflict.mock.calls[0]?.[0][0]?.otherId).toBe('global.search');
    expect(screen.getByTestId('binding').textContent).toContain('Mod+J');

    // Disable / enable.
    fireEvent.click(screen.getByTestId('disable-shortcut'));
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('enable-shortcut'));
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(3);

    // Reset restores the default.
    fireEvent.click(screen.getByTestId('reset-shortcut'));
    expect(screen.getByTestId('binding').textContent).toBe('"Mod+K"');
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onFire).toHaveBeenCalledTimes(4);

    // Sequence binding ['G', 'G'].
    fireEvent.click(screen.getByTestId('rebind-seq'));
    fireEvent.keyDown(window, { key: 'g' });
    fireEvent.keyDown(window, { key: 'g' });
    expect(onFire).toHaveBeenCalledTimes(5);
  });

  test('ignores single-key shortcuts while typing and still allows Mod shortcuts in inputs', () => {
    const onToggle = mock(() => {});
    const onPalette = mock(() => {});

    function InputHarness() {
      useShortcut('chat.toggleThinking', onToggle);
      useShortcut('global.commandPalette', onPalette);
      return <input data-testid="typing-input" />;
    }

    render(
      <ShortcutsProvider platform="mac">
        <ShortcutScope scope="chat">
          <InputHarness />
        </ShortcutScope>
      </ShortcutsProvider>
    );

    const input = screen.getByTestId('typing-input');
    fireEvent.keyDown(input, { key: 'h' });
    expect(onToggle).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'h' });
    expect(onToggle).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'k', metaKey: true });
    expect(onPalette).toHaveBeenCalledTimes(1);
  });
});
