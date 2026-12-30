import { describe, expect, mock, test } from 'bun:test';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from '@/components/ui/Primitives';
import type { ConfirmDialogConfig } from '@/types/vault';

function makeConfig(overrides: Partial<ConfirmDialogConfig> = {}): ConfirmDialogConfig {
  return {
    title: 'Delete chat permanently?',
    description:
      'This removes the entire chat, its messages, and its parts from the Library copy. This cannot be undone.',
    detailNote: 'Chat: chat-1',
    confirmLabel: 'Delete chat',
    destructive: true,
    onConfirm: () => {},
    ...overrides,
  };
}

describe('ConfirmDialog', () => {
  test('renders compact dialog content and confirms on accept', async () => {
    const onConfirm = mock(() => {});
    const onCancel = mock(() => {});
    const user = userEvent.setup();
    render(
      <ConfirmDialog config={makeConfig({ onConfirm })} onCancel={onCancel} />,
    );

    expect(screen.getByTestId('confirm-dialog')).toBeTruthy();
    expect(screen.getByText('Delete chat permanently?')).toBeTruthy();
    expect(screen.getByText('Chat: chat-1')).toBeTruthy();

    await user.click(screen.getByTestId('confirm-dialog-accept'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test('cancels from the cancel button and close icon', async () => {
    const onConfirm = mock(() => {});
    const onCancel = mock(() => {});
    const user = userEvent.setup();
    const { rerender } = render(
      <ConfirmDialog config={makeConfig({ onConfirm })} onCancel={onCancel} />,
    );

    await user.click(screen.getByTestId('confirm-dialog-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    rerender(
      <ConfirmDialog config={makeConfig({ onConfirm })} onCancel={onCancel} />,
    );
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  test('renders selectable options, defaults to the first, and passes the chosen option', async () => {
    const onConfirm = mock((_optionId?: string) => {});
    const user = userEvent.setup();
    render(
      <ConfirmDialog
        config={makeConfig({
          title: 'Delete folder "Alpha"?',
          options: [
            {
              id: 'delete-chats',
              label: 'Delete folder and all chats',
              description: 'Permanently deletes everything.',
            },
            {
              id: 'move-chats',
              label: 'Move chats to parent folder',
              description: 'Moves chats to the parent folder.',
            },
          ],
          defaultOptionId: 'delete-chats',
          onConfirm,
        })}
        onCancel={() => {}}
      />,
    );

    const deleteOption = screen.getByTestId('confirm-option-delete-chats');
    const moveOption = screen.getByTestId('confirm-option-move-chats');
    expect(deleteOption.getAttribute('aria-checked')).toBe('true');
    expect(moveOption.getAttribute('aria-checked')).toBe('false');

    await user.click(moveOption);
    expect(moveOption.getAttribute('aria-checked')).toBe('true');
    expect(deleteOption.getAttribute('aria-checked')).toBe('false');
    await user.click(screen.getByTestId('confirm-dialog-accept'));
    expect(onConfirm).toHaveBeenCalledWith('move-chats');
  });
});
