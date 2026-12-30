import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Trash2, Wand2 } from 'lucide-react';
import {
  applyCleanup,
  deleteCleanupPreset,
  getArchives,
  getCleanupPresets,
  previewCleanup,
  saveCleanupPreset,
  type CleanupTarget,
} from '../../api/client';
import type { CleanupPreview } from '../../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAppController } from '../../state/app-controller';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DEFAULT_RULE_STATE,
  errorMessage,
  JsonBlock,
  NONE_VALUE,
  Notice,
  RuleFields,
  RuleState,
  SectionCard,
  toCleanupRules,
} from './shared';

const ALL_LIBRARY = '__all__';

const COUNT_LABELS: Record<string, string> = {
  sessions: 'Sessions',
  messages: 'Messages',
  bytes: 'Bytes',
  events: 'Events',
  assets: 'Assets',
  toolCalls: 'Tool calls',
  reasoning: 'Reasoning',
  subagentMessages: 'Subagent messages',
};

function PreviewSummary({ preview }: { preview: CleanupPreview }) {
  const before = (preview.before ?? {}) as Record<string, unknown>;
  const after = (preview.after ?? {}) as Record<string, unknown>;
  const removed = preview.removed ?? {};
  const rows = Object.entries(removed).filter(([, value]) => typeof value === 'number');
  const beforeRows = Object.entries(before).filter(([, value]) => typeof value === 'number');
  return (
    <div className="space-y-3">
      {beforeRows.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {beforeRows.map(([key, value]) => (
            <div
              key={key}
              className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3 py-2"
            >
              <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--cv-ink-muted)]">
                Before · {COUNT_LABELS[key] ?? key}
              </div>
              <div className="font-mono text-sm font-semibold tabular-nums text-[var(--cv-ink)]">
                {String(value)}
              </div>
              {typeof after[key] === 'number' && (
                <div className="text-[10px] text-[var(--cv-ink-subtle)]">
                  after: {String(after[key])}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {rows.map(([key, value]) => (
            <span
              key={key}
              className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono text-[var(--cv-ink)]"
            >
              {COUNT_LABELS[key] ?? key} removed: {String(value)}
            </span>
          ))}
        </div>
      )}
      {Array.isArray(preview.operations) && preview.operations.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
            Operations
          </div>
          <ul className="space-y-0.5 text-xs text-[var(--cv-ink-muted)]">
            {preview.operations.map((op, index) => (
              <li key={index} className="font-mono">
                • {String(op)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="text-xs text-[var(--cv-ink-muted)]">
        <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
          Raw preview
        </summary>
        <div className="mt-2">
          <JsonBlock value={preview} />
        </div>
      </details>
    </div>
  );
}

export function CleanupTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const presetsQuery = useQuery({ queryKey: ['cleanup-presets'], queryFn: getCleanupPresets });
  const archivesQuery = useQuery({ queryKey: ['archives'], queryFn: getArchives });
  const presets = useMemo(() => presetsQuery.data ?? [], [presetsQuery.data]);
  const packs = useMemo(() => archivesQuery.data?.packs ?? [], [archivesQuery.data]);

  const [packId, setPackId] = useState(ALL_LIBRARY);
  const [presetId, setPresetId] = useState('');
  const [ageDays, setAgeDays] = useState('7');
  const [rules, setRules] = useState<RuleState>({ ...DEFAULT_RULE_STATE });
  const [presetName, setPresetName] = useState('');
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const target = (): CleanupTarget => {
    const body: CleanupTarget = {};
    if (packId && packId !== ALL_LIBRARY) body.packId = packId;
    if (presetId) {
      body.presetId = presetId;
    } else {
      const base = toCleanupRules(rules);
      const scope = { ...(base.scope ?? {}) };
      const age = Number(ageDays);
      if (Number.isFinite(age) && age > 0) scope.olderThanDays = age;
      body.rules = { ...base, scope };
    }
    return body;
  };

  const previewMutation = useMutation({
    mutationFn: () => previewCleanup(target()),
    onMutate: () => {
      setError(null);
      setMessage(null);
      setPreview(null);
    },
    onSuccess: (payload) => setPreview(payload.preview),
    onError: (err) => setError(errorMessage(err)),
  });

  const applyMutation = useMutation({
    mutationFn: () => applyCleanup(target()),
    onMutate: () => {
      setError(null);
      setMessage(null);
    },
    onSuccess: async (result) => {
      setPreview(result.preview);
      setMessage('Applied cleanup in place to Library sessions.');
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const savePresetMutation = useMutation({
    mutationFn: () =>
      saveCleanupPreset({ name: presetName.trim(), rules: toCleanupRules(rules) }),
    onMutate: () => {
      setError(null);
      setMessage(null);
    },
    onSuccess: async () => {
      setMessage(`Saved cleanup preset: ${presetName.trim()}`);
      setPresetName('');
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const deletePresetMutation = useMutation({
    mutationFn: (id: string) => deleteCleanupPreset(id),
    onMutate: () => {
      setError(null);
    },
    onSuccess: async (_result, id) => {
      if (presetId === id) setPresetId('');
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const selectedPreset = presets.find((preset) => preset.id === presetId) ?? null;
  const busy = previewMutation.isPending || applyMutation.isPending;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Cleanup preview & apply"
        description="Preview and apply a cleanup transform in place on Library sessions. Original vendor sources are not modified and no new pack is created."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Library batch</span>
            <Select
              value={packId}
              items={{
                [ALL_LIBRARY]: 'All Library sessions',
                ...Object.fromEntries(
                  packs.map((pack) => [pack.id, pack.filename ?? pack.id])
                ),
              }}
              onValueChange={(value) => {
                if (value) setPackId(value);
              }}
            >
              <SelectTrigger aria-label="Library batch" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_LIBRARY}>All Library sessions</SelectItem>
                {packs.map((pack) => (
                  <SelectItem key={pack.id} value={pack.id}>
                    {pack.filename ?? pack.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Preset</span>
            <Select
              value={presetId || NONE_VALUE}
              items={{
                [NONE_VALUE]: 'Custom rules',
                ...Object.fromEntries(
                  presets.map((preset) => [
                    preset.id,
                    `${preset.name}${preset.builtin ? ' (built-in)' : ''}`,
                  ])
                ),
              }}
              onValueChange={(value) => {
                if (value) setPresetId(value === NONE_VALUE ? '' : value);
              }}
            >
              <SelectTrigger aria-label="Cleanup preset" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Custom rules</SelectItem>
                {presets.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    {preset.name}
                    {preset.builtin ? ' (built-in)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {selectedPreset ? (
          <div className="space-y-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-medium text-[var(--cv-ink)]">
                {selectedPreset.name}
                {selectedPreset.builtin && (
                  <span className="ml-2 rounded bg-[var(--cv-accent-container)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-accent-ink)]">
                    built-in
                  </span>
                )}
              </div>
              {!selectedPreset.builtin && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Delete cleanup preset "${selectedPreset.name}"?`,
                      description:
                        'This removes the saved cleanup preset from the Library. This cannot be undone.',
                      confirmLabel: 'Delete preset',
                      destructive: true,
                    });
                    if (ok) deletePresetMutation.mutate(selectedPreset.id);
                  }}
                  className="text-[11px] text-[var(--cv-danger)] hover:text-[var(--cv-danger)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete preset</span>
                </Button>
              )}
            </div>
            {selectedPreset.description && (
              <div className="text-xs text-[var(--cv-ink-muted)]">
                {selectedPreset.description}
              </div>
            )}
            <JsonBlock value={selectedPreset.rules} label="Rules" />
          </div>
        ) : (
          <div className="space-y-3">
            <RuleFields state={rules} patch={(patch) => setRules((prev) => ({ ...prev, ...patch }))} />
            <label className="inline-flex items-center gap-2 text-xs">
              <span className="font-medium text-[var(--cv-ink-muted)]">
                Only sessions older than (days)
              </span>
              <Input
                type="number"
                min={0}
                value={ageDays}
                onChange={(e) => setAgeDays(e.target.value)}
                className="h-8 w-20 text-xs"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => previewMutation.mutate()}
            data-testid="cleanup-preview-btn"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{previewMutation.isPending ? 'Previewing…' : 'Preview cleanup'}</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const ok = await confirm({
                title: 'Apply cleanup in place?',
                description:
                  'This modifies Library rows directly. Original vendor sources are never modified and no new pack is created.',
                confirmLabel: 'Apply cleanup',
                destructive: true,
              });
              if (!ok) return;
              applyMutation.mutate();
            }}
            data-testid="cleanup-apply-btn"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Apply cleanup in place</span>
          </Button>
        </div>

        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}
        {busy && <Notice kind="info">Working…</Notice>}
        {preview && <PreviewSummary preview={preview} />}
      </SectionCard>

      <SectionCard
        title="Save cleanup preset"
        description="Presets store versioned cleanup rules for reuse in import, move/evict, and policies."
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Preset name</span>
            <Input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="e.g. drop-reasoning"
              className="h-8 text-xs"
            />
          </label>
          <Button
            variant="default"
            size="sm"
            disabled={!presetName.trim() || savePresetMutation.isPending}
            onClick={() => savePresetMutation.mutate()}
          >
            Save preset
          </Button>
        </div>
        {presetsQuery.isLoading && <Notice kind="info">Loading presets…</Notice>}
        {presetsQuery.error && <Notice>{errorMessage(presetsQuery.error)}</Notice>}
        {archivesQuery.error && <Notice>{errorMessage(archivesQuery.error)}</Notice>}
      </SectionCard>
    </div>
  );
}
