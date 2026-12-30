import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, FileArchive, Upload } from 'lucide-react';
import { importArchive, previewArchive } from '../../api/client';
import {
  btnPrimary,
  btnSecondary,
  errorMessage,
  JsonBlock,
  Notice,
  SectionCard,
  selectClass,
} from './shared';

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
  const inputRef = useRef<HTMLInputElement>(null);
  const [validationMode, setValidationMode] = useState<'tolerant' | 'strict'>('tolerant');
  const [file, setFile] = useState<File | null>(initialFile);
  const [path, setPath] = useState('');
  const [preview, setPreview] = useState<any | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  const previewMutation = useMutation({
    mutationFn: (input: { file?: File; path?: string }) =>
      previewArchive({ ...input, validationMode }),
    onMutate: () => {
      setError(null);
      setPreview(null);
      setResult(null);
    },
    onSuccess: (payload) => setPreview(payload),
    onError: (err) => setError(errorMessage(err)),
  });

  const importMutation = useMutation({
    mutationFn: (input: { file?: File; path?: string }) =>
      importArchive({ ...input, validationMode }),
    onMutate: () => {
      setError(null);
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
    onError: (err) => setError(errorMessage(err)),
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

  return (
    <SectionCard
      title="Import .mbsksacc archive"
      description="Preview and import a ChatVault archive file or unpacked folder into the library."
      actions={
        (file || preview || onClearInitial) && (
          <button
            type="button"
            onClick={() => {
              setFile(null);
              setPath('');
              setPreview(null);
              setResult(null);
              setError(null);
              onClearInitial?.();
            }}
            className={btnSecondary}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        )
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept=".mbsksacc,.zip,.tar,.xz,.json"
        className="hidden"
        onChange={(e) => {
          startFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {!file && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[200px] flex-1 space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Archive path
            </span>
            <input
              type="text"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/path/to/archive.mbsksacc"
              className="h-8 w-full rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2.5 font-mono text-xs text-[var(--cv-ink)] focus:border-[var(--cv-accent)] focus:outline-none"
            />
          </label>
          <button
            type="button"
            disabled={!path.trim() || busy}
            onClick={() => previewMutation.mutate({ path: path.trim() })}
            className={btnSecondary}
          >
            Preview path
          </button>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Validation</span>
            <select
              value={validationMode}
              onChange={(e) =>
                setValidationMode(e.target.value === 'strict' ? 'strict' : 'tolerant')
              }
              aria-label="Archive validation mode"
              className={selectClass}
            >
              <option value="tolerant">Tolerant</option>
              <option value="strict">Strict</option>
            </select>
          </label>
        </div>
      )}

      {!file && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            startFile(e.dataTransfer.files?.[0]);
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-6 py-6 text-center transition-colors hover:border-[var(--cv-accent)] hover:bg-[var(--cv-accent-container)]/15"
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

      {error && <Notice>{error}</Notice>}
      {previewMutation.isPending && (
        <Notice kind="info">Inspecting archive…</Notice>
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
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (file) importMutation.mutate({ file });
                else if (path.trim()) importMutation.mutate({ path: path.trim() });
              }}
              className={btnPrimary}
              data-testid="archive-import-btn"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{importMutation.isPending ? 'Importing…' : 'Import into library'}</span>
            </button>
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
