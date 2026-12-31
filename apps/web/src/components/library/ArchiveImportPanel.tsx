import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, FileArchive, Upload } from 'lucide-react';
import { importArchive, previewArchive } from '../../api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  errorMessage,
  JsonBlock,
  Notice,
  SectionCard,
} from './shared';

const ARCHIVE_ACCEPT = {
  'application/vnd.mbsksacc': ['.mbsksacc'],
  'application/zip': ['.zip'],
  'application/x-tar': ['.tar'],
  'application/x-xz': ['.xz'],
  'application/json': ['.json'],
};
const ARCHIVE_ACCEPT_ATTR = '.mbsksacc,.zip,.tar,.xz,.json';

export function ArchiveImportPanel({
  initialFile = null,
  onClearInitial,
  onImported,
}: {
  initialFile?: File | null;
  onClearInitial?: () => void;
  onImported?: (payload: any, label: string) => void;
}) {
  const queryClient = useQueryClient();
  const [validationMode, setValidationMode] = useState<'tolerant' | 'strict'>('tolerant');
  const [file, setFile] = useState<File | null>(initialFile);
  const [path, setPath] = useState('');
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<any | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const passwordOption = password.length > 0 ? password : undefined;

  const previewMutation = useMutation({
    mutationFn: (input: { file?: File; path?: string }) =>
      previewArchive({
        ...input,
        validationMode,
        ...(passwordOption !== undefined ? { password: passwordOption } : {}),
      }),
    onMutate: () => {
      setPreview(null);
      setResult(null);
    },
    onSuccess: (payload) => setPreview(payload),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const importMutation = useMutation({
    mutationFn: (input: { file?: File; path?: string }) =>
      importArchive({
        ...input,
        validationMode,
        ...(passwordOption !== undefined ? { password: passwordOption } : {}),
      }),
    onMutate: () => {
      setResult(null);
    },
    onSuccess: async (payload, input) => {
      setResult(payload);
      const label = input.file?.name || input.path || 'archive';
      onImported?.(payload, label);
      setFile(null);
      onClearInitial?.();
      await Promise.all(
        ['imports', 'jobs', 'archives', 'projects', 'sessions', 'chats', 'config'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const startFile = (next: File | undefined) => {
    if (!next) return;
    setFile(next);
    setPath('');
    previewMutation.mutate({ file: next });
  };

  useEffect(() => {
    if (!initialFile) return;
    setFile(initialFile);
    previewMutation.mutate({ file: initialFile });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  const busy = previewMutation.isPending || importMutation.isPending;
  const targetLabel = file?.name || path.trim();
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: ARCHIVE_ACCEPT,
    multiple: false,
    disabled: busy,
    onDrop: (acceptedFiles) => startFile(acceptedFiles[0]),
  });

  return (
    <SectionCard
      title="Import .mbsksacc archive"
      description="Preview and import an Archive Chat archive file or unpacked folder into the library."
      actions={
        (file || preview || onClearInitial) && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFile(null);
              setPath('');
              setPreview(null);
              setResult(null);
              onClearInitial?.();
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Reset</span>
          </Button>
        )
      }
    >
      <input {...getInputProps({ accept: ARCHIVE_ACCEPT_ATTR, className: 'hidden' })} />

      {!file && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[200px] flex-1 space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Archive path
            </span>
            <Input
              type="text"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/path/to/archive.mbsksacc"
              className="h-8 font-mono text-xs"
            />
          </label>
          <Button
            variant="outline"
            size="sm"
            disabled={!path.trim() || busy}
            onClick={() => previewMutation.mutate({ path: path.trim() })}
          >
            Preview path
          </Button>
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Validation</span>
            <Select
              value={validationMode}
              items={{ tolerant: 'Tolerant', strict: 'Strict' }}
              onValueChange={(value) => {
                if (value) {
                  setValidationMode(value === 'strict' ? 'strict' : 'tolerant');
                }
              }}
            >
              <SelectTrigger
                aria-label="Archive validation mode"
                className="h-8 w-full text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tolerant">Tolerant</SelectItem>
                <SelectItem value="strict">Strict</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {!file && (
        <div
          {...getRootProps({ role: 'button' })}
          aria-disabled={busy}
          className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-6 py-6 text-center transition-colors ${
            busy
              ? 'cursor-not-allowed opacity-60'
              : 'cursor-pointer hover:border-[var(--cv-accent)] hover:bg-[var(--cv-accent-container)]/15'
          } ${isDragActive ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/15' : ''}`}
        >
          <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
            <Upload className="h-4 w-4" />
          </div>
          <div className="text-sm font-medium text-[var(--cv-ink)]">
            Drop a .mbsksacc file here, or click to browse
          </div>
        </div>
      )}

      {file && (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[var(--cv-surface-tonal)] px-3.5 py-2.5">
          <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-[var(--cv-ink)]">
            <FileArchive className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
            <span className="truncate">{file.name}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
            {Math.max(1, Math.round(file.size / 1024))} KB
          </span>
        </div>
      )}

      <label className="block space-y-1 text-xs">
        <span className="block font-medium text-[var(--cv-ink-muted)]">
          Backup password (optional)
        </span>
        <Input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Leave blank for unencrypted backups"
          autoComplete="off"
          data-testid="archive-password-input"
          className="h-8 text-xs"
        />
        <span className="block text-[11px] text-[var(--cv-ink-subtle)]">
          Required only for encrypted .mbsksacc.enc backups. Enter the password and preview
          again if the archive is encrypted.
        </span>
      </label>

      {file && !preview && !previewMutation.isPending && (
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => previewMutation.mutate({ file })}
            data-testid="archive-preview-btn"
          >
            {previewMutation.isError ? 'Preview again' : 'Preview'}
          </Button>
        </div>
      )}

      {previewMutation.isPending && (
        <Notice kind="info">Inspecting archive…</Notice>
      )}

      {previewMutation.isError && !preview && (
        <Notice kind="error">{errorMessage(previewMutation.error)}</Notice>
      )}

      {preview && !result && (
        <div className="space-y-3">
          <Notice kind="info">
            Preview ready{targetLabel ? ` for ${targetLabel}` : ''}. Review the manifest before importing.
          </Notice>
          {preview?.preview && (
            <JsonBlock value={preview.preview} label="Preview" />
          )}
          {preview?.manifest && <JsonBlock value={preview.manifest} label="Manifest" />}
          {!preview?.preview && !preview?.manifest && (
            <JsonBlock value={preview} label="Preview response" />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="default"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (file) importMutation.mutate({ file });
                else if (path.trim()) importMutation.mutate({ path: path.trim() });
              }}
              data-testid="archive-import-btn"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{importMutation.isPending ? 'Importing…' : 'Import into library'}</span>
            </Button>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 px-3.5 py-2.5 text-xs text-[var(--cv-live)]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {result?.deduplicated
                ? `Archive already in library: ${result?.pack?.filename ?? targetLabel}`
                : `Imported archive: ${result?.pack?.filename ?? targetLabel}`}
            </span>
          </div>
          <JsonBlock value={result} label="Import result" />
        </div>
      )}
    </SectionCard>
  );
}
