import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Eye, Play, Plus, Trash2 } from 'lucide-react';
import {
  deleteCollectionPolicy,
  getCollectionPolicies,
  getConfig,
  previewCollectionPolicy,
  runCollectionPolicy,
  saveCollectionPolicy,
} from '../../api/client';
import type { CollectionPolicy } from '../../types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAppController } from '../../state/app-controller';
import {
  errorMessage,
  JsonBlock,
  Notice,
  SectionCard,
} from './shared';

const DEFAULT_POLICY_RULES = `{
  "scope": {
    "olderThanDays": 7
  }
}`;

function policyModeOf(policy: CollectionPolicy): 'copy' | 'clear' {
  const rules = (policy.rules ?? {}) as Record<string, unknown>;
  if (
    rules.mode === 'clear' ||
    rules.mode === 'evict' ||
    rules.clearSource === true ||
    rules.evict === true
  ) {
    return 'clear';
  }
  return 'copy';
}

export function PoliciesTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const configQuery = useQuery({ queryKey: ['config'], queryFn: getConfig });
  const policiesQuery = useQuery({
    queryKey: ['collection-policies'],
    queryFn: getCollectionPolicies,
  });
  const policies = policiesQuery.data ?? [];

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [rulesText, setRulesText] = useState(DEFAULT_POLICY_RULES);
  const [mode, setMode] = useState<'copy' | 'clear'>('copy');
  const [asyncMode, setAsyncMode] = useState(true);
  const [preview, setPreview] = useState<any | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setRulesText(DEFAULT_POLICY_RULES);
    setMode('copy');
    setError(null);
  };

  const saveMutation = useMutation({
    mutationFn: (input: { id?: string; name: string; rules: Record<string, unknown> }) =>
      saveCollectionPolicy(input),
    onMutate: () => {
      setError(null);
      setMessage(null);
    },
    onSuccess: async (_result, input) => {
      setMessage(
        input.id ? `Updated collection policy: ${input.name}` : `Created collection policy: ${input.name}`
      );
      resetForm();
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCollectionPolicy(id),
    onMutate: () => {
      setError(null);
    },
    onSuccess: async (_result, id) => {
      if (editingId === id) resetForm();
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const previewMutation = useMutation({
    mutationFn: (policy: CollectionPolicy) =>
      previewCollectionPolicy(policy.id, { mode: policyModeOf(policy) }),
    onMutate: (policy) => {
      setError(null);
      setMessage(null);
      setPreview(null);
      setRunResult(null);
      setPreviewFor(policy.id);
      setBusyId(`preview:${policy.id}`);
    },
    onSuccess: (payload) => setPreview(payload),
    onError: (err) => setError(errorMessage(err)),
    onSettled: () => setBusyId(null),
  });

  const runMutation = useMutation({
    mutationFn: (policy: CollectionPolicy) =>
      runCollectionPolicy(policy.id, { async: asyncMode, mode: policyModeOf(policy) }),
    onMutate: () => {
      setError(null);
      setMessage(null);
      setPreview(null);
      setRunResult(null);
    },
    onSuccess: async (payload, policy) => {
      setRunResult(payload);
      if (payload?.job?.id) {
        setMessage(`Policy queued: ${policy.name} (job ${payload.job.id}).`);
      } else {
        setMessage(
          payload?.ok === false
            ? `Policy run completed with errors: ${policy.name}`
            : `Policy run completed: ${policy.name}`
        );
      }
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
    onSettled: () => setBusyId(null),
  });

  const submitPolicy = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Policy name is required.');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rulesText || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Rules must be a JSON object.');
      }
    } catch (err) {
      setError(`Invalid rules JSON: ${errorMessage(err)}`);
      return;
    }
    saveMutation.mutate({
      id: editingId ?? undefined,
      name: trimmed,
      rules: { ...(parsed as Record<string, unknown>), mode },
    });
  };

  const editPolicy = (policy: CollectionPolicy) => {
    setEditingId(policy.id);
    setName(policy.name);
    setRulesText(JSON.stringify(policy.rules ?? {}, null, 2));
    setMode(policyModeOf(policy));
    setError(null);
    setPreview(null);
    setPreviewFor(null);
    setRunResult(null);
  };

  const previewPolicy = async (policy: CollectionPolicy) => {
    const ok = await confirm({
      title: `Preview collection policy "${policy.name}"?`,
      description: 'This runs a non-mutating preflight against the configured source.',
      confirmLabel: 'Preview policy',
    });
    if (!ok) return;
    previewMutation.mutate(policy);
  };

  const runPolicy = async (policy: CollectionPolicy) => {
    const ok = await confirm({
      title: `Run collection policy "${policy.name}"?`,
      description:
        'This may move or copy sessions into the library following the policy rules.',
      confirmLabel: 'Run policy',
      destructive: policyModeOf(policy) === 'clear',
    });
    if (!ok) return;
    setBusyId(`run:${policy.id}`);
    runMutation.mutate(policy);
  };

  const libraryUnavailable = configQuery.data?.library?.available === false;

  return (
    <div className="space-y-4">
      {libraryUnavailable && (
        <Notice>
          The Library is not available on this server. Collection policies require an open library.
        </Notice>
      )}

      <SectionCard
        title={editingId ? 'Edit collection policy' : 'New collection policy'}
        description="Policies bundle source selection, age scope, cleanup rules, and copy/clear mode for repeatable runs."
        actions={
          editingId && (
            <Button variant="outline" size="sm" onClick={resetForm}>
              Cancel edit
            </Button>
          )
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Name</span>
            <Input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. nightly-copy"
              className="h-8 text-xs"
            />
          </label>
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Mode</span>
            <Select
              value={mode}
              items={{
                copy: 'Copy to library (source read-only)',
                clear: 'Move / evict from source (requires evict capability)',
              }}
              onValueChange={(value) =>
                setMode(value === 'clear' ? 'clear' : 'copy')
              }
            >
              <SelectTrigger aria-label="Policy mode" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="copy">Copy to library (source read-only)</SelectItem>
                <SelectItem value="clear">
                  Move / evict from source (requires evict capability)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="block font-medium text-[var(--cv-ink-muted)]">
            Rules (JSON)
          </span>
          <Textarea
            value={rulesText}
            onChange={(e) => setRulesText(e.target.value)}
            rows={8}
            spellCheck={false}
            className="font-mono text-xs leading-relaxed"
          />
        </label>

        <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
          <Checkbox
            checked={asyncMode}
            onCheckedChange={(checked) => setAsyncMode(checked === true)}
            className="h-3.5 w-3.5"
          />
          <span>Run as a background job</span>
        </label>

        <Button
          variant="default"
          size="sm"
          disabled={saveMutation.isPending}
          onClick={submitPolicy}
          data-testid="policy-save-btn"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{editingId ? 'Update policy' : 'Create policy'}</span>
        </Button>
      </SectionCard>

      <SectionCard
        title="Saved policies"
        description="Preview or run a policy and track long-running work in the Jobs tab."
        actions={
          <Button variant="outline" size="sm" onClick={() => policiesQuery.refetch()}>
            Refresh
          </Button>
        }
      >
        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}
        {policiesQuery.isLoading && <Notice kind="info">Loading policies…</Notice>}
        {policiesQuery.error && <Notice>{errorMessage(policiesQuery.error)}</Notice>}

        {!policiesQuery.isLoading && policies.length === 0 && (
          <div className="rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-8 text-center text-xs text-[var(--cv-ink-muted)]">
            No collection policies yet. Create one above.
          </div>
        )}

        <div className="space-y-3">
          {policies.map((policy) => {
            const policyMode = policyModeOf(policy);
            const isPreviewBusy = busyId === `preview:${policy.id}`;
            const isRunBusy = busyId === `run:${policy.id}`;
            return (
              <div
                key={policy.id}
                className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-[var(--cv-ink)]">
                        {policy.name}
                      </h3>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          policyMode === 'clear'
                            ? 'bg-[var(--cv-warn)]/10 text-[var(--cv-warn)]'
                            : 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                        }`}
                      >
                        {policyMode}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                      {policy.id}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void previewPolicy(policy)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{isPreviewBusy ? 'Previewing…' : 'Preview'}</span>
                    </Button>
                    <Button
                      variant="default"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void runPolicy(policy)}
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>{isRunBusy ? 'Running…' : 'Run'}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => editPolicy(policy)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={busyId !== null}
                      onClick={async () => {
                        const ok = await confirm({
                          title: `Delete collection policy "${policy.name}"?`,
                          description:
                            'This removes the saved collection policy. This cannot be undone.',
                          confirmLabel: 'Delete policy',
                          destructive: true,
                        });
                        if (ok) deleteMutation.mutate(policy.id);
                      }}
                      aria-label={`Delete policy ${policy.name}`}
                      className="text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <JsonBlock value={policy.rules} label="Rules" />

                {previewFor === policy.id && preview && (
                  <div className="space-y-2 border-t border-[var(--cv-border)] pt-3">
                    <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
                      Preview result
                    </div>
                    <JsonBlock value={preview} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {runResult && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex items-start gap-2 rounded-lg border border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 px-3.5 py-2.5 text-xs text-[var(--cv-live)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {runResult?.job?.id
                  ? `Policy queued as job ${runResult.job.id}. Track progress in the Jobs tab.`
                  : 'Policy run completed.'}
              </span>
            </div>
            <JsonBlock value={runResult} label="Run result" />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
