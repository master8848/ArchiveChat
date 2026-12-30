import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, FileArchive, FileText, Share } from 'lucide-react';
import {
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
} from '../../api/client';
import { decodeChatId } from '../../state/vault';
import type { Chat } from '../../types/vault';
import { formatBytes } from '../../utils/format';
import { SegmentedControl } from '../ui/Primitives';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { errorMessage, NONE_VALUE, Notice } from '../library/shared';
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsLayout';

type ExportScope = 'library' | 'single';
type SingleFormat = 'html' | 'md';

export function ExportScreen({
  chats,
  onTriggerExport,
}: {
  chats: Chat[];
  onTriggerExport: (summary: string) => void;
}) {
  const activeChats = useMemo(() => chats.filter((c) => !c.trashed), [chats]);

  const [scope, setScope] = useState<ExportScope>('library');
  const [singleFormat, setSingleFormat] = useState<SingleFormat>('html');
  const [selectedChatId, setSelectedChatId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const selectedChat = useMemo(
    () =>
      activeChats.find((c) => c.chat_id === selectedChatId) ?? activeChats[0] ?? null,
    [activeChats, selectedChatId],
  );

  const exportMutation = useMutation({
    mutationFn: async () => {
      if (scope === 'library') {
        return {
          result: await exportLibraryArchive({
            sourceId: 'library',
            format: 'mbsksacc',
            profile: 'readable',
            includeSubagents: true,
          }),
          summary: (filename: string, size: number) =>
            `Exported entire Library to ${filename} (${formatBytes(size)})`,
        };
      }
      if (!selectedChat) throw new Error('Select a chat to export');
      const sessionId =
        selectedChat.source_session_id || decodeChatId(selectedChat.chat_id).sessionId;
      const title = selectedChat.title;
      return {
        result: await exportSessionFile(sessionId, {
          format: singleFormat,
          includeSubagents: true,
        }),
        summary: (filename: string, size: number) =>
          `Exported "${title}" to ${filename} (${formatBytes(size)})`,
      };
    },
    onMutate: () => {
      setError(null);
    },
    onSuccess: ({ result, summary }) => {
      downloadBlob(result.blob, result.filename, result.blob.type);
      onTriggerExport(summary(result.filename, result.blob.size));
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const canExport = scope === 'library' || selectedChat !== null;

  return (
    <div className="space-y-8">
      <SettingsPageHeader
        title="Export"
        description="Export the entire Library as an archive, or a single chat as HTML or Markdown."
      />

      <SettingsGroup title="Scope" icon={Share}>
        <SettingsRow
          title="Export scope"
          description="Choose between the entire Library or one conversation."
        >
          <SegmentedControl<ExportScope>
            ariaLabel="Export scope"
            testId="export-scope-tabs"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'library', label: 'Entire Library' },
              { value: 'single', label: 'Single chat' },
            ]}
          />
        </SettingsRow>

        {scope === 'library' ? (
          <div className="flex items-start gap-2.5 py-4 text-xs text-[var(--cv-ink-muted)]">
            <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
            <span>
              Exports all {activeChats.length}{' '}
              {activeChats.length === 1 ? 'chat' : 'chats'} in the Library as a
              .mbsksacc archive (zip or tar.xz container, handled by the backend).
              Reopenable in the Library or standalone viewer.
            </span>
          </div>
        ) : (
          <>
            <SettingsRow
              title="Chat"
              description="Select the conversation to export."
            >
              <label htmlFor="export-single-chat" className="sr-only">
                Chat
              </label>
              <Select
                value={selectedChat?.chat_id ?? NONE_VALUE}
                items={{
                  [NONE_VALUE]:
                    activeChats.length === 0
                      ? 'No chats available'
                      : 'Select a chat',
                  ...Object.fromEntries(
                    activeChats.map((chat) => [chat.chat_id, chat.title])
                  ),
                }}
                onValueChange={(value) =>
                  setSelectedChatId(
                    !value || value === NONE_VALUE ? '' : value
                  )
                }
                disabled={activeChats.length === 0}
              >
                <SelectTrigger
                  id="export-single-chat"
                  className="h-8 w-64 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {activeChats.length === 0 && (
                    <SelectItem value={NONE_VALUE}>No chats available</SelectItem>
                  )}
                  {activeChats.map((chat) => (
                    <SelectItem key={chat.chat_id} value={chat.chat_id}>
                      {chat.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>

            <SettingsRow
              title="Format"
              description="Choose the output document type."
            >
              <SegmentedControl<SingleFormat>
                ariaLabel="Single chat export format"
                testId="export-format-tabs"
                value={singleFormat}
                onChange={setSingleFormat}
                options={[
                  { value: 'html', label: 'HTML' },
                  { value: 'md', label: 'Markdown' },
                ]}
              />
            </SettingsRow>

            <div className="flex items-start gap-2.5 py-4 text-xs text-[var(--cv-ink-muted)]">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
              <span>
                {singleFormat === 'html'
                  ? 'Self-contained HTML document of the selected chat, including subagents.'
                  : 'Markdown (.md) document of the selected chat, including subagents.'}
              </span>
            </div>
          </>
        )}
      </SettingsGroup>

      {error && <Notice>{error}</Notice>}

      <Button
        variant="default"
        size="default"
        disabled={!canExport || exportMutation.isPending}
        onClick={() => exportMutation.mutate()}
        data-testid="export-run-btn"
        className="w-full"
      >
        <Download className="h-4 w-4" />
        <span>
          {exportMutation.isPending
            ? 'Exporting…'
            : scope === 'library'
              ? 'Export entire Library (.mbsksacc)'
              : singleFormat === 'html'
                ? 'Export chat as HTML'
                : 'Export chat as Markdown (.md)'}
        </span>
      </Button>
    </div>
  );
}
