import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileText,
  Lock,
  Share,
} from 'lucide-react';
import { toast } from 'sonner';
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
import { Input } from '../ui/input';
import { Switch } from '../ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { errorMessage, NONE_VALUE } from '../library/shared';
import {
  BACKUP_PASSWORD_MAX_BYTES,
  BACKUP_PASSWORD_MIN_LENGTH,
  backupPasswordStrength,
  validateBackupPasswordFields,
} from './backup-password';
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsLayout';

type ExportScope = 'library' | 'single';
type SingleFormat = 'html' | 'md' | 'mbsksacc';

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
  const [encrypt, setEncrypt] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const encryptionApplies = scope === 'library' || singleFormat === 'mbsksacc';
  const encrypting = encryptionApplies && encrypt;
  const passwordError = encrypting
    ? validateBackupPasswordFields(password, confirmPassword)
    : null;
  const passwordStrength = backupPasswordStrength(password);
  const showPasswordError =
    Boolean(passwordError) && (password.length > 0 || confirmPassword.length > 0);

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
            profile: encrypting ? 'compact' : 'readable',
            includeSubagents: true,
            ...(encrypting ? { encrypt: true, password } : {}),
          }),
          summary: (filename: string, size: number) =>
            `Exported ${encrypting ? 'encrypted ' : ''}entire Library to ${filename} (${formatBytes(size)})`,
        };
      }
      if (!selectedChat) throw new Error('Select a chat to export');
      const sessionId =
        selectedChat.source_session_id || decodeChatId(selectedChat.chat_id).sessionId;
      const title = selectedChat.title;
      const encryptSingle = encrypting && singleFormat === 'mbsksacc';
      return {
        result: await exportSessionFile(sessionId, {
          format: singleFormat,
          ...(singleFormat === 'mbsksacc'
            ? { profile: encryptSingle ? 'compact' : 'readable' }
            : {}),
          includeSubagents: true,
          ...(encryptSingle ? { password } : {}),
        }),
        summary: (filename: string, size: number) =>
          `Exported ${encryptSingle ? 'encrypted ' : ''}"${title}" to ${filename} (${formatBytes(size)})`,
      };
    },
    onSuccess: ({ result, summary }) => {
      downloadBlob(result.blob, result.filename, result.blob.type);
      onTriggerExport(summary(result.filename, result.blob.size));
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const canExport = (scope === 'library' || selectedChat !== null) && !passwordError;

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
                  { value: 'mbsksacc', label: 'Archive' },
                ]}
              />
            </SettingsRow>

            <div className="flex items-start gap-2.5 py-4 text-xs text-[var(--cv-ink-muted)]">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
              <span>
                {singleFormat === 'html'
                  ? 'Self-contained HTML document of the selected chat, including subagents.'
                  : singleFormat === 'md'
                    ? 'Markdown (.md) document of the selected chat, including subagents.'
                    : '.mbsksacc archive of the selected chat, including subagents. Reopenable in the Library or standalone viewer.'}
              </span>
            </div>
          </>
        )}
      </SettingsGroup>

      {encryptionApplies && (
        <SettingsGroup title="Encryption" icon={Lock}>
          <SettingsRow
            title="Encrypt backup"
            description="The archive is compressed first, then encrypted with scrypt + AES-256-GCM. Keep the password safe; it cannot be recovered."
          >
            <Switch
              checked={encrypt}
              onCheckedChange={setEncrypt}
              aria-label="Encrypt backup"
              data-testid="export-encrypt-toggle"
            />
          </SettingsRow>

          {encrypt && (
            <div className="space-y-3 py-4" data-testid="export-encryption-fields">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-xs">
                  <span className="block font-medium text-[var(--cv-ink-muted)]">
                    Backup password
                  </span>
                  <div className="relative">
                    <Input
                      id="export-backup-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={`At least ${BACKUP_PASSWORD_MIN_LENGTH} characters`}
                      autoComplete="new-password"
                      aria-invalid={showPasswordError}
                      data-testid="export-password-input"
                      className="h-8 pr-9 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      data-testid="export-password-visibility"
                      className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--cv-ink-subtle)] transition-colors hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="block font-medium text-[var(--cv-ink-muted)]">
                    Confirm password
                  </span>
                  <Input
                    id="export-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Repeat the password"
                    autoComplete="new-password"
                    aria-invalid={showPasswordError}
                    data-testid="export-confirm-password-input"
                    className="h-8 text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--cv-ink-subtle)]">
                <span>
                  Minimum {BACKUP_PASSWORD_MIN_LENGTH} characters, maximum{' '}
                  {BACKUP_PASSWORD_MAX_BYTES} UTF-8 bytes.
                </span>
                {password && (
                  <span
                    data-testid="export-password-strength"
                    data-score={passwordStrength.score}
                  >
                    Strength: {passwordStrength.label}
                  </span>
                )}
              </div>

              {showPasswordError && (
                <p
                  role="alert"
                  data-testid="export-password-error"
                  className="text-xs text-[var(--cv-danger)]"
                >
                  {passwordError}
                </p>
              )}
            </div>
          )}
        </SettingsGroup>
      )}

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
              ? encrypting
                ? 'Export encrypted Library (.mbsksacc.enc)'
                : 'Export entire Library (.mbsksacc)'
              : singleFormat === 'html'
                ? 'Export chat as HTML'
                : singleFormat === 'md'
                  ? 'Export chat as Markdown (.md)'
                  : encrypting
                    ? 'Export encrypted chat archive'
                    : 'Export chat archive (.mbsksacc)'}
        </span>
      </Button>
    </div>
  );
}
