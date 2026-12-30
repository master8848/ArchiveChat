import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Eye } from 'lucide-react';
import {
  getCleanupPresets,
  getConfig,
  moveExecute,
  movePreflight,
} from '../../api/client';
import type { MovePreflight } from '../../types';
import { sourceDisplayLabel } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { SourceIcon } from '@/components/ui/source-icon';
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

export function MoveTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const configQuery = useQuery({ queryKey: ['config'], queryFn: getConfig });
  const presetsQuery = useQuery({ queryKey: ['cleanup-presets'], queryFn: getCleanupPresets });
  const presets = useMemo(() => presetsQuery.data ?? [], [presetsQuery.data]);
  const evictSources = useMemo(
    () =>
      (configQuery.data?.sources ?? []).filter(
        (source) => source.available !== false && source.capabilities?.evict === true
      ),
    [configQuery.data]
  );

  const [sourceId, setSourceId] = useState('');
  const [presetId, setPresetId] = useState('');
  const [ageDays, setAgeDays] = useState('7');
  const [retentionDays, setRetentionDays] = useState('7');
  const [skipBackup, setSkipBackup] = useState(false);
  const [confirmIrreversible, setConfirmIrreversible] = useState(false);
  const [rules, setRules] = useState<RuleState>({ ...DEFAULT_RULE_STATE });
  const [preflight, setPreflight] = useState<MovePreflight | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedSource = evictSources.find((source) => source.id === sourceId) ?? null;
  const effectiveSourceId = sourceId || evictSources[0]?.id || '';

  const buildBody = () => {
    const body: Record<string, unknown> = {};
    if (effectiveSourceId) body.sourceId = effectiveSourceId;
    if (presetId) {
      body.presetId = presetId;
    } else {
      const base = toCleanupRules(rules);
      const scope = { ...(base.scope ?? {}) };
      const age = Number(ageDays);
      if (Number.isFinite(age) && age > 0) scope.olderThanDays = age;
      body.rules = { ...base, scope };
    }
    const retention = Number(retentionDays);
    if (Number.isFinite(retention) && retention > 0) body.retentionDays = retention;
    if (skipBackup) {
      body.skipBackup = true;
      body.confirmIrreversible = confirmIrreversible;
    }
    return body;
  };

  const preflightMutation = useMutation({
    mutationFn: () => movePreflight(buildBody()),
    onMutate: () => {
      setError(null);
      setPreflight(null);
      setResult(null);
    },
    onSuccess: (payload) => setPreflight(payload),
    onError: (err) => setError(errorMessage(err)),
  });

  const executeMutation = useMutation({
    mutationFn: () => moveExecute(buildBody()),
    onMutate: () => {
      setError(null);
      setResult(null);
    },
    onSuccess: async (payload) => {
      setResult(payload);
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const busy = preflightMutation.isPending || executeMutation.isPending;

  const runExecute = async () => {
    if (!effectiveSourceId) return;
    if (skipBackup && !confirmIrreversible) {
      setError('Confirm the irreversible skip-backup checkbox first.');
      return;
    }
    const count = preflight?.eligibleRoots?.length;
    const ok = await confirm({
      title: `Move/Evict${count !== undefined ? ` ${count}` : ''} session tree(s)?`,
      description:
        'A verified library copy is committed before vendor rows are deleted. Projects are never deleted.',
      detailNote: skipBackup
        ? 'WARNING: raw backup is disabled for this irreversible move.'
        : undefined,
      confirmLabel: 'Move / Evict',
      destructive: true,
    });
    if (!ok) return;
    executeMutation.mutate();
  };

  return (
    <div className="space-y-4">
      <SectionCard
        title="Move / Evict sessions"
        description="Verify a cleaned library copy, keep a raw backup pack, then evict the selected session trees from a compatible vendor source."
      >
        {configQuery.isLoading && <Notice kind="info">Loading sources…</Notice>}
        {configQuery.error && <Notice>{errorMessage(configQuery.error)}</Notice>}
        {configQuery.data && evictSources.length === 0 && (
          <Notice kind="info">
            No available source supports safe eviction. Copy-mode import and library cleanup remain available.
          </Notice>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Vendor source (evict-capable)
            </span>
            <Select
              value={effectiveSourceId || NONE_VALUE}
              items={{
                [NONE_VALUE]:
                  evictSources.length === 0
                    ? 'No evict-capable sources'
                    : 'Select a source',
                ...Object.fromEntries(
                  evictSources.map((source) => [
                    source.id,
                    sourceDisplayLabel(
                      source.vendor ?? source.kind ?? source.id,
                      source.label
                    ),
                  ])
                ),
              }}
              onValueChange={(value) => {
                if (value) setSourceId(value === NONE_VALUE ? '' : value);
              }}
              disabled={evictSources.length === 0}
            >
              <SelectTrigger aria-label="Move source" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {evictSources.length === 0 && (
                  <SelectItem value={NONE_VALUE}>No evict-capable sources</SelectItem>
                )}
                {evictSources.map((source) => (
                  <SelectItem key={source.id} value={source.id}>
                    <span className="inline-flex items-center gap-2">
                      <SourceIcon
                        source={source.vendor ?? source.kind ?? source.id}
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      {sourceDisplayLabel(source.vendor ?? source.kind ?? source.id, source.label)}
                    </span>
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
              <SelectTrigger aria-label="Move cleanup preset" className="h-8 w-full text-xs">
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

        {!presetId && (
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Backup retention (days)
            </span>
            <Input
              type="number"
              min={1}
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              className="h-8 text-xs"
            />
          </label>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--cv-border)] px-3.5 py-3">
          <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
            <Checkbox
              checked={skipBackup}
              onCheckedChange={(checked) => {
                const next = checked === true;
                setSkipBackup(next);
                if (!next) setConfirmIrreversible(false);
              }}
              className="h-3.5 w-3.5"
            />
            <span>Skip raw backup pack (irreversible)</span>
          </label>
          {skipBackup && (
            <label className="flex items-center gap-2 text-xs text-[var(--cv-warn)]">
              <Checkbox
                checked={confirmIrreversible}
                onCheckedChange={(checked) => setConfirmIrreversible(checked === true)}
                className="h-3.5 w-3.5"
              />
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>I understand this cannot be undone without a raw backup.</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !effectiveSourceId}
            onClick={() => preflightMutation.mutate()}
            data-testid="move-preflight-btn"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{preflightMutation.isPending ? 'Checking…' : 'Run preflight'}</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={busy || !effectiveSourceId || (skipBackup && !confirmIrreversible)}
            onClick={() => void runExecute()}
            data-testid="move-execute-btn"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>{executeMutation.isPending ? 'Moving…' : 'Move / Evict'}</span>
          </Button>
        </div>

        {!selectedSource && effectiveSourceId && (
          <Notice kind="info">
            Using source {effectiveSourceId}.
          </Notice>
        )}
        {error && <Notice>{error}</Notice>}
        {busy && <Notice kind="info">Working…</Notice>}

        {preflight && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono text-[var(--cv-ink)]">
                eligible roots: {preflight.eligibleRoots?.length ?? 0}
              </span>
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono text-[var(--cv-ink)]">
                sessions: {preflight.counts?.sessions ?? 0}
              </span>
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono text-[var(--cv-ink)]">
                messages: {preflight.counts?.messages ?? 0}
              </span>
              {preflight.skipped?.length ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--cv-warn)]/10 px-2 py-1 font-mono text-[var(--cv-warn)]">
                  <AlertTriangle className="h-3 w-3" />
                  skipped: {preflight.skipped.length}
                </span>
              ) : null}
            </div>

            {preflight.entries?.length ? (
              <div className="max-h-64 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                {preflight.entries.slice(0, 200).map((entry) => (
                  <div
                    key={entry.rootId}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="min-w-0 truncate font-medium text-[var(--cv-ink)]">
                      {(entry as { title?: string | null }).title || entry.rootId}
                    </span>
                    {entry.eligible ? (
                      <span className="shrink-0 font-mono text-[10px] text-[var(--cv-live)]">
                        eligible
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                        {entry.reason ?? 'skipped'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : null}

            <details className="text-xs text-[var(--cv-ink-muted)]">
              <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
                Raw preflight
              </summary>
              <div className="mt-2">
                <JsonBlock value={preflight} />
              </div>
            </details>
          </div>
        )}

        {result && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex items-start gap-2 rounded-lg border border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 px-3.5 py-2.5 text-xs text-[var(--cv-live)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {result?.job?.id
                  ? `Move/evict queued as job ${result.job.id}. Track progress in the Jobs tab.`
                  : 'Move/evict request completed.'}
              </span>
            </div>
            <JsonBlock value={result} label="Move/evict result" />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
