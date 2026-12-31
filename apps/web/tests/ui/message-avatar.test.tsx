import { afterEach, describe, expect, test } from 'bun:test';
import { render, screen, waitFor } from '@testing-library/react';
import type { Message, Part } from '@/types/vault';
import { MessageRow } from '@/components/workspace/MessageRow';
import {
  resetProfilePreferencesCacheForTests,
  setCachedProfilePreferences,
} from '@/state/profile-preferences';

const originalImage = window.Image;

class MockImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 16;
  naturalHeight = 16;
  width = 16;
  height = 16;
  complete = false;
  referrerPolicy = '';
  crossOrigin: string | null = null;
  private source = '';
  set src(value: string) {
    this.source = value;
    setTimeout(() => this.onload?.(), 0);
  }
  get src() {
    return this.source;
  }
}

afterEach(() => {
  window.Image = originalImage;
  resetProfilePreferencesCacheForTests();
});

function renderMessage(msg: Message) {
  const part: Part = {
    part_id: `p-${msg.message_id}`,
    class: 'text',
    state: 'live',
    raw_bytes: 5,
    compressed_bytes: 5,
    content: 'Hello',
  };
  return render(
    <MessageRow
      msg={{ ...msg, parts: msg.parts.length > 0 ? msg.parts : [part] }}
      chatId="c1"
      chatTitle="Test"
      sourceLabel="Claude"
      alignRight={false}
      highlightMessageId={null}
      findQuery=""
      showThinking
      showTools
      savedLists={[]}
      expandedBlocks={{}}
      editingPartId={null}
      partDraft=""
      copiedMsgId={null}
      menuOpen={false}
      listPickerMode={null}
      newListName=""
      menuRef={{ current: null }}
      onToggleMenu={() => {}}
      onCloseMenu={() => {}}
      onSetListPickerMode={() => {}}
      onChangeNewListName={() => {}}
      onCopyMessage={() => {}}
      onStartEditPart={() => {}}
      onCancelEditPart={() => {}}
      onSaveEditPart={() => {}}
      onChangePartDraft={() => {}}
      onToggleBlock={() => {}}
      onPrunePart={() => {}}
      onPurgePart={() => {}}
      onAddToList={() => {}}
      onCreateListAndAdd={() => {}}
    />,
  );
}

describe('MessageRow profile avatar', () => {
  test('renders user and assistant avatar images and display name from cached prefs', async () => {
    window.Image = MockImage as unknown as typeof Image;
    const userAvatar = 'data:image/png;base64,AAAA';
    const assistantAvatar = 'data:image/png;base64,BBBB';
    setCachedProfilePreferences({
      displayName: 'Ada',
      avatarDataUrl: userAvatar,
      assistantAvatarDataUrl: assistantAvatar,
    });

    const base = {
      timestamp: '2026-01-01T00:00:00.000Z',
      parts: [] as Part[],
    };
    renderMessage({ ...base, message_id: 'm1', role: 'user' } as Message);
    renderMessage({ ...base, message_id: 'm2', role: 'assistant' } as Message);

    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.queryByText('You')).toBeNull();

    await waitFor(() => {
      const images = screen.getAllByTestId('message-avatar-image');
      expect(images).toHaveLength(2);
      expect(images[0].getAttribute('src')).toBe(userAvatar);
      expect(images[1].getAttribute('src')).toBe(assistantAvatar);
    });
  });
});
