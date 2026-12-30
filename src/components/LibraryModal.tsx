import { For, Show, createEffect, createSignal } from "solid-js";
import {
  activeCapabilities,
  activeSourceId,
  cancelJobById,
  libraryOpen,
  libraryTab,
  loadConfig,
  loadJobs,
  loadProjects,
  loadSources,
  notify,
  retryJobById,
  selectedSessionId,
  setLibraryOpen,
  setLibraryTab,
  setStatus,
  sources,
  switchSource,
  jobs,
} from "../state/store";
import {
  applyCleanup,
  deleteArchive,
  deleteCleanupPreset,
  deleteCollectionPolicy,
  downloadBlob,
  exportLibraryArchive,
  getArchives,
  getAudits,
  getCleanupPresets,
  getCollectionPolicies,
  getRetention,
  importArchive,
  importFromVendor,
  openSource,
  previewArchive,
  previewCleanup,
  previewCollectionPolicy,
  previewImportFromVendor,
  runCollectionPolicy,
  saveCleanupPreset,
  saveCollectionPolicy,
  saveRetention,
  cleanupRetention,
  moveExecute,
  movePreflight,
} from "../api/client";
import { formatDate } from "../api/normalize";
import { formatBytes } from "../utils/format";
import type {
  ArchivePack,
  ArchiveStats,
  AuditRecord,
  CleanupPreset,
  CleanupPreview,
  CleanupRules,
  CollectionPolicy,
  MovePreflight,
  RetentionResponse,
} from "../types";

export interface ImportRequest {
  files: File[];
  nonce: number;
}

interface LibraryModalProps {
  importRequest?: ImportRequest | null;
}

interface RuleState {
  toolCalls: string;
  reasoning: string;
  collapseTranscript: boolean;
  dropEvents: boolean;
  gcUnreferenced: boolean;
}

const DEFAULT_RULE_STATE: RuleState = {
  toolCalls: "keep_full",
  reasoning: "keep",
  collapseTranscript: true,
  dropEvents: true,
  gcUnreferenced: true,
};

function toCleanupRules(state: RuleState): CleanupRules {
  return {
    toolCalls: state.toolCalls,
    reasoning: state.reasoning === "drop" ? "drop" : "keep",
    subagents: {
      collapseTranscript: state.collapseTranscript,
      dropEvents: state.dropEvents,
      reasoning: state.reasoning === "drop" ? "drop" : "keep",
    },
    assets: { gcUnreferenced: state.gcUnreferenced },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function warningText(warning: unknown): string {
  if (!warning) return "";
  if (typeof warning === "string") return warning;
  if (typeof warning === "object") {
    const record = warning as Record<string, unknown>;
    const severity = record.severity ? `${String(record.severity)}: ` : "";
    const message = record.message ?? record.code ?? JSON.stringify(record);
    return `${severity}${String(message)}`;
  }
  return String(warning);
}

function RuleFields(props: { state: RuleState; patch: (patch: Partial<RuleState>) => void }) {
  return (
    <div class="form-grid">
      <label class="form-field">
        <span>Tool calls</span>
        <select
          class="library-input"
          value={props.state.toolCalls}
          onChange={(event) => props.patch({ toolCalls: event.currentTarget.value })}
        >
          <option value="keep_full">Keep full</option>
          <option value="drop_output">Drop output</option>
          <option value="summary_only">Summary only</option>
          <option value="drop">Drop with placeholder</option>
        </select>
      </label>
      <label class="form-field">
        <span>Reasoning</span>
        <select
          class="library-input"
          value={props.state.reasoning}
          onChange={(event) => props.patch({ reasoning: event.currentTarget.value })}
        >
          <option value="keep">Keep</option>
          <option value="drop">Drop</option>
        </select>
      </label>
      <label class="form-check">
        <input
          type="checkbox"
          checked={props.state.collapseTranscript}
          onChange={(event) => props.patch({ collapseTranscript: event.currentTarget.checked })}
        />{" "}
        Collapse subagent transcript
      </label>
      <label class="form-check">
        <input
          type="checkbox"
          checked={props.state.dropEvents}
          onChange={(event) => props.patch({ dropEvents: event.currentTarget.checked })}
        />{" "}
        Drop subagent events
      </label>
      <label class="form-check">
        <input
          type="checkbox"
          checked={props.state.gcUnreferenced}
          onChange={(event) => props.patch({ gcUnreferenced: event.currentTarget.checked })}
        />{" "}
        GC unreferenced assets
      </label>
    </div>
  );
}

const DEFAULT_POLICY_RULES = `{
  "scope": {
    "olderThanDays": 7
  }
}`;

export default function LibraryModal(props: LibraryModalProps) {
  const [packs, setPacks] = createSignal<ArchivePack[]>([]);
  const [stats, setStats] = createSignal<ArchiveStats | null>(null);
  const [libraryLoading, setLibraryLoading] = createSignal(false);
  const [libraryError, setLibraryError] = createSignal<string | null>(null);

  const [validationMode, setValidationMode] = createSignal<"tolerant" | "strict">("tolerant");
  const [pendingFiles, setPendingFiles] = createSignal<File[]>([]);
  const [importPreview, setImportPreview] = createSignal<any | null>(null);
  const [importError, setImportError] = createSignal<string | null>(null);
  const [importing, setImporting] = createSignal(false);
  const [openPath, setOpenPath] = createSignal("");
  const [exportingLibrary, setExportingLibrary] = createSignal(false);

  const [vendorAgeDays, setVendorAgeDays] = createSignal("7");
  const [vendorMode, setVendorMode] = createSignal<"copy" | "clear">("copy");
  const [vendorPresetId, setVendorPresetId] = createSignal("");
  const [vendorAsync, setVendorAsync] = createSignal(true);
  const [vendorPreview, setVendorPreview] = createSignal<any | null>(null);
  const [vendorRunResult, setVendorRunResult] = createSignal<any | null>(null);
  const [vendorError, setVendorError] = createSignal<string | null>(null);
  const [vendorBusy, setVendorBusy] = createSignal(false);

  const [presets, setPresets] = createSignal<CleanupPreset[]>([]);
  const [cleanupPresetId, setCleanupPresetId] = createSignal("");
  const [cleanupRules, setCleanupRules] = createSignal<RuleState>({ ...DEFAULT_RULE_STATE });
  const [cleanupOnlySelected, setCleanupOnlySelected] = createSignal(true);
  const [cleanupPreview, setCleanupPreview] = createSignal<CleanupPreview | null>(null);
  const [cleanupError, setCleanupError] = createSignal<string | null>(null);
  const [cleanupBusy, setCleanupBusy] = createSignal(false);
  const [presetName, setPresetName] = createSignal("");

  const [movePresetId, setMovePresetId] = createSignal("");
  const [moveRules, setMoveRules] = createSignal<RuleState>({ ...DEFAULT_RULE_STATE });
  const [moveOnlySelected, setMoveOnlySelected] = createSignal(true);
  const [moveAgeDays, setMoveAgeDays] = createSignal("7");
  const [moveRetentionDays, setMoveRetentionDays] = createSignal("7");
  const [moveSkipBackup, setMoveSkipBackup] = createSignal(false);
  const [moveConfirmIrreversible, setMoveConfirmIrreversible] = createSignal(false);
  const [movePreflightResult, setMovePreflightResult] = createSignal<MovePreflight | null>(null);
  const [moveResult, setMoveResult] = createSignal<any | null>(null);
  const [moveError, setMoveError] = createSignal<string | null>(null);
  const [moveBusy, setMoveBusy] = createSignal(false);

  const [retention, setRetention] = createSignal<RetentionResponse>({
    settings: { days: 7, retentionDays: 7 },
    records: [],
    packs: [],
  });
  const [retentionDays, setRetentionDays] = createSignal("7");
  const [audits, setAudits] = createSignal<AuditRecord[]>([]);

  const [policies, setPolicies] = createSignal<CollectionPolicy[]>([]);
  const [policyError, setPolicyError] = createSignal<string | null>(null);
  const [policyEditingId, setPolicyEditingId] = createSignal<string | null>(null);
  const [policyName, setPolicyName] = createSignal("");
  const [policyRulesText, setPolicyRulesText] = createSignal(DEFAULT_POLICY_RULES);
  const [policyMode, setPolicyMode] = createSignal<"copy" | "clear">("copy");
  const [policyPreview, setPolicyPreview] = createSignal<any | null>(null);
  const [policyRunResult, setPolicyRunResult] = createSignal<any | null>(null);
  const [policyAsync, setPolicyAsync] = createSignal(true);
  const [policyBusy, setPolicyBusy] = createSignal<string | null>(null);

  let fileInput: HTMLInputElement | undefined;

  const closeLibrary = () => {
    setLibraryOpen(false);
    setLibraryError(null);
    setImportError(null);
  };

  const libraryStats = () => {
    const raw = stats() ?? {};
    const list = packs();
    const sum = (key: keyof ArchivePack) =>
      list.reduce((total, pack) => total + (Number(pack?.[key]) || 0), 0);
    const packsCount = Number.isFinite(Number(raw.packs))
      ? Number(raw.packs)
      : Number.isFinite(Number(raw.packCount))
        ? Number(raw.packCount)
        : list.length;
    const sessions = Number.isFinite(Number(raw.sessions))
      ? Number(raw.sessions)
      : sum("sessionCount");
    const assets = Number.isFinite(Number(raw.assets)) ? Number(raw.assets) : sum("assetCount");
    return { packs: packsCount, sessions, assets };
  };

  const loadArchives = async () => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const payload = await getArchives();
      setPacks(payload.packs);
      setStats(payload.stats ?? null);
    } catch (error) {
      setLibraryError(errorMessage(error));
    } finally {
      setLibraryLoading(false);
    }
  };

  const loadPresets = async () => {
    try {
      setPresets(await getCleanupPresets());
    } catch {
      setPresets([]);
    }
  };

  const loadRetentionData = async () => {
    try {
      const data = await getRetention();
      setRetention(data);
      const days = Number(data.settings.days ?? 7);
      setRetentionDays(String(Number.isFinite(days) && days > 0 ? days : 7));
    } catch {
      /* keep defaults */
    }
  };

  const loadAuditsData = async () => {
    try {
      setAudits(await getAudits());
    } catch {
      setAudits([]);
    }
  };

  const loadPolicies = async () => {
    try {
      setPolicies(await getCollectionPolicies());
    } catch {
      setPolicies([]);
    }
  };

  createEffect(() => {
    if (!libraryOpen()) return;
    void loadArchives();
    void loadPresets();
    void loadJobs();
    void loadRetentionData();
    void loadAuditsData();
    void loadPolicies();
  });

  createEffect(() => {
    const tab = libraryTab();
    if (!libraryOpen()) return;
    if (tab === "jobs") void loadJobs();
    else if (tab === "retention") {
      void loadRetentionData();
      void loadAuditsData();
    } else if (tab === "policies") void loadPolicies();
    else if (tab === "cleanup" || tab === "move") void loadPresets();
  });

  const previewFiles = async (files: File[], mode: "tolerant" | "strict") => {
    setImportError(null);
    setImportPreview(null);
    if (!files.length) return;
    try {
      const payload = await previewArchive({ file: files[0], validationMode: mode });
      setImportPreview(payload);
    } catch (error) {
      setImportError(errorMessage(error));
    }
  };

  const handleFiles = async (files: File[]) => {
    if (!files.length) return;
    setLibraryTab("packs");
    setPendingFiles(files);
    await previewFiles(files, validationMode());
  };

  createEffect(() => {
    const request = props.importRequest;
    if (!request) return;
    void handleFiles(request.files);
  });

  const importPending = async () => {
    const files = pendingFiles();
    if (!files.length || importing()) return;
    setImporting(true);
    setImportError(null);
    try {
      for (const file of files) {
        try {
          const payload = await importArchive({ file, validationMode: validationMode() });
          const pack = payload?.pack;
          const name = pack?.filename || file.name;
          notify(
            payload?.deduplicated
              ? `Archive already in library: ${name}`
              : `Imported archive: ${name}`,
          );
        } catch (error) {
          const message = errorMessage(error);
          notify(`Import failed (${file.name}): ${message}`);
          setImportError(message);
        }
      }
      setPendingFiles([]);
      setImportPreview(null);
      await Promise.all([loadConfig(), loadSources(), loadArchives(), loadProjects()]);
    } finally {
      setImporting(false);
    }
  };

  const vendorImportBody = () => {
    const body: Record<string, unknown> = {};
    if (activeSourceId()) body.sourceId = activeSourceId();
    const age = Number(vendorAgeDays());
    if (Number.isFinite(age) && age > 0) body.olderThanDays = age;
    if (vendorPresetId()) body.presetId = vendorPresetId();
    body.mode = vendorMode();
    return body;
  };

  const previewVendorImport = async () => {
    setVendorError(null);
    setVendorPreview(null);
    setVendorRunResult(null);
    setVendorBusy(true);
    try {
      const payload = await previewImportFromVendor(vendorImportBody());
      setVendorPreview(payload);
    } catch (error) {
      setVendorError(errorMessage(error));
    } finally {
      setVendorBusy(false);
    }
  };

  const runVendorImport = async () => {
    if (vendorMode() === "clear") {
      if (activeCapabilities().evict !== true) {
        setVendorError(
          "Clear vendor source requires an adapter with eviction capability. Use Copy to Library or Move/Evict on a supported source.",
        );
        return;
      }
      const ok = window.confirm(
        "Import from vendor and clear the selected older sessions from the vendor source?\n\nA verified backup and library copy are committed before any vendor rows are deleted; projects are never deleted.",
      );
      if (!ok) return;
    }
    setVendorError(null);
    setVendorRunResult(null);
    setVendorBusy(true);
    try {
      notify(vendorMode() === "clear" ? "Importing from vendor and clearing…" : "Importing from vendor…");
      const payload = await importFromVendor({ ...vendorImportBody(), async: vendorAsync() });
      setVendorRunResult(payload);
      const job = payload?.job;
      if (job?.id) {
        setStatus({
          label: "Vendor import queued",
          current: 0,
          total: job.total || 8,
          jobId: job.id,
        });
        await loadJobs();
      } else {
        notify("Vendor import completed.");
      }
      await Promise.all([loadConfig(), loadSources(), loadArchives(), loadProjects()]);
    } catch (error) {
      setVendorError(errorMessage(error));
    } finally {
      setVendorBusy(false);
    }
  };

  const openArchivePath = async () => {
    const path = openPath().trim();
    if (!path) {
      setLibraryError("Enter an archive file or unpacked folder path.");
      return;
    }
    try {
      notify("Opening archive…");
      const payload = await openSource(path);
      const source = payload?.source;
      if (!source?.id) throw new Error("Server did not return a source registration");
      await loadSources();
      setLibraryOpen(false);
      setLibraryError(null);
      setOpenPath("");
      await switchSource(String(source.id));
    } catch (error) {
      const message = errorMessage(error);
      setLibraryError(message);
      notify(`Open failed: ${message}`);
    }
  };

  const findPackSource = (packId: string) => {
    const pack = packs().find((item) => String(item?.id ?? "") === packId);
    const list = sources();
    const direct =
      list.find(
        (source) =>
          String((source as any).packId ?? (source as any).pack_id ?? "") === packId ||
          String(source.id ?? "") === `pack:${packId}` ||
          String(source.id ?? "") === `library:${packId}`,
      ) ||
      list.find((source) => {
        if (source?.kind !== "archive") return false;
        const haystack = `${source?.id ?? ""} ${source?.label ?? ""} ${source?.path ?? ""}`;
        return (
          haystack.includes(packId) ||
          Boolean(pack?.filename && haystack.includes(String(pack.filename)))
        );
      });
    return direct || list.find((source) => source?.kind === "library") || null;
  };

  const openPack = async (packId: string) => {
    let source = findPackSource(packId);
    if (!source || String(source.id ?? "") === String(activeSourceId() ?? "")) {
      await loadSources();
      source = findPackSource(packId);
    }
    if (!source) {
      notify("No source registration found for this pack.");
      return;
    }
    setLibraryOpen(false);
    if (String(source.id ?? "") !== String(activeSourceId() ?? "")) {
      await switchSource(String(source.id));
    } else {
      await loadProjects();
    }
  };

  const removePack = async (packId: string) => {
    const pack = packs().find((item) => String(item?.id ?? "") === packId);
    const name = pack?.filename || packId;
    const ok = window.confirm(
      `Delete "${name}" from the App Library?\n\nThis only removes the imported copy from the library; the original archive file is untouched.`,
    );
    if (!ok) return;
    try {
      await deleteArchive(packId);
      notify(`Removed from library: ${name}`);
      await Promise.all([loadConfig(), loadSources(), loadArchives(), loadProjects()]);
    } catch (error) {
      setLibraryError(errorMessage(error));
    }
  };

  const exportLibrary = async () => {
    if (exportingLibrary()) return;
    setExportingLibrary(true);
    setLibraryError(null);
    try {
      const librarySource =
        sources().find((source) => source.kind === "library" || source.vendor === "library")?.id ??
        activeSourceId();
      const result = await exportLibraryArchive({
        format: "mbsksacc",
        profile: "readable",
        sourceId: librarySource,
      });
      downloadBlob(result.blob, result.filename, result.blob.type);
      notify("Library exported.");
    } catch (error) {
      setLibraryError(errorMessage(error));
    } finally {
      setExportingLibrary(false);
    }
  };

  const cleanupTarget = () => {
    const body: Record<string, unknown> = {};
    if (cleanupPresetId()) body.presetId = cleanupPresetId();
    else body.rules = toCleanupRules(cleanupRules());
    if (selectedSessionId() && cleanupOnlySelected()) {
      body.sessionId = selectedSessionId();
      body.sourceId = activeSourceId();
    } else if (activeSourceId()) {
      body.sourceId = activeSourceId();
    }
    return body;
  };

  const runCleanupPreview = async () => {
    setCleanupError(null);
    setCleanupBusy(true);
    try {
      const payload = await previewCleanup(cleanupTarget());
      setCleanupPreview(payload);
    } catch (error) {
      setCleanupError(errorMessage(error));
    } finally {
      setCleanupBusy(false);
    }
  };

  const runCleanupApply = async (mode: "download" | "import") => {
    setCleanupError(null);
    setCleanupBusy(true);
    try {
      notify("Applying cleanup…");
      const result = await applyCleanup(cleanupTarget(), mode);
      if (mode === "download") {
        if (result.blob) {
          downloadBlob(
            result.blob,
            result.filename || "cleaned.mbsksacc",
            result.blob.type || "application/vnd.mbsksacc",
          );
        }
        notify("Downloaded cleaned archive.");
      } else {
        const payload = result.payload;
        const preview = payload?.cleaned?.preview;
        if (preview) setCleanupPreview(preview);
        notify("Imported cleaned copy into library.");
        await Promise.all([loadConfig(), loadArchives(), loadSources()]);
      }
    } catch (error) {
      setCleanupError(errorMessage(error));
    } finally {
      setCleanupBusy(false);
    }
  };

  const saveCleanupPresetFromForm = async () => {
    const name = presetName().trim();
    if (!name) {
      setCleanupError("Preset name is required.");
      return;
    }
    setCleanupError(null);
    try {
      await saveCleanupPreset({ name, rules: toCleanupRules(cleanupRules()) });
      notify(`Saved cleanup preset: ${name}`);
      setPresetName("");
      await loadPresets();
    } catch (error) {
      setCleanupError(errorMessage(error));
    }
  };

  const removeCleanupPreset = async (id: string) => {
    try {
      await deleteCleanupPreset(id);
      if (cleanupPresetId() === id) setCleanupPresetId("");
      if (movePresetId() === id) setMovePresetId("");
      await loadPresets();
    } catch (error) {
      setCleanupError(errorMessage(error));
    }
  };

  const moveInput = () => {
    const body: Record<string, unknown> = {};
    if (activeSourceId()) body.sourceId = activeSourceId();
    if (selectedSessionId() && moveOnlySelected()) body.sessionIds = [selectedSessionId()];
    if (movePresetId()) body.presetId = movePresetId();
    else body.rules = toCleanupRules(moveRules());
    const age = Number(moveAgeDays());
    if (Number.isFinite(age) && age > 0) {
      const baseRules = (body.rules as CleanupRules | undefined) ?? {};
      body.rules = {
        ...baseRules,
        scope: { ...(baseRules.scope ?? {}), olderThanDays: age },
      };
    }
    const retention = Number(moveRetentionDays());
    if (Number.isFinite(retention) && retention > 0) body.retentionDays = retention;
    if (moveSkipBackup()) {
      body.skipBackup = true;
      body.confirmIrreversible = moveConfirmIrreversible();
    }
    return body;
  };

  const runMovePreflight = async () => {
    setMoveError(null);
    setMoveResult(null);
    setMoveBusy(true);
    try {
      const preflight = await movePreflight(moveInput());
      setMovePreflightResult(preflight);
    } catch (error) {
      setMoveError(errorMessage(error));
    } finally {
      setMoveBusy(false);
    }
  };

  const runMoveExecute = async () => {
    const input = moveInput();
    if (input.skipBackup && !input.confirmIrreversible) {
      setMoveError("Confirm the irreversible skip-backup checkbox first.");
      return;
    }
    const count = movePreflightResult()?.eligibleRoots?.length;
    const label = "the vendor source";
    const ok = window.confirm(
      `Move/Evict${count !== undefined ? ` ${count}` : ""} session tree(s) from ${label}?\n\nA verified library copy is committed before vendor rows are deleted.${
        input.skipBackup ? "\n\nWARNING: raw backup is disabled for this irreversible move." : ""
      }`,
    );
    if (!ok) return;
    setMoveError(null);
    setMoveBusy(true);
    try {
      notify("Running move/evict…");
      const payload = await moveExecute(input);
      const job = payload?.job;
      if (job?.id) {
        setStatus({
          label: "Move/evict queued",
          current: 0,
          total: job.total || 8,
          jobId: job.id,
        });
        await loadJobs();
      }
      if (payload?.result) setMoveResult(payload.result);
      else if (job) setMoveResult({ status: job.status, jobId: job.id });
      await Promise.all([loadConfig(), loadArchives(), loadProjects()]);
    } catch (error) {
      setMoveError(errorMessage(error));
    } finally {
      setMoveBusy(false);
    }
  };

  const saveRetentionDays = async () => {
    const days = Number(retentionDays());
    if (!Number.isFinite(days) || days <= 0) return;
    try {
      await saveRetention(days);
      notify(`Backup retention set to ${Math.floor(days)} day(s).`);
      await loadRetentionData();
    } catch (error) {
      notify(`Retention update failed: ${errorMessage(error)}`);
    }
  };

  const purgeExpiredBackups = async () => {
    const ok = window.confirm("Purge expired backup packs from the library? Target packs are kept.");
    if (!ok) return;
    try {
      const payload = await cleanupRetention();
      notify(`Purged ${payload?.removed?.length ?? 0} expired backup pack(s).`);
      await Promise.all([loadRetentionData(), loadArchives()]);
    } catch (error) {
      notify(`Retention cleanup failed: ${errorMessage(error)}`);
    }
  };

  const resetPolicyForm = () => {
    setPolicyEditingId(null);
    setPolicyName("");
    setPolicyRulesText(DEFAULT_POLICY_RULES);
    setPolicyMode("copy");
    setPolicyError(null);
  };

  const policyModeOf = (policy: CollectionPolicy): "copy" | "clear" => {
    const rules = (policy.rules ?? {}) as Record<string, unknown>;
    if (
      rules.mode === "clear" ||
      rules.mode === "evict" ||
      rules.clearSource === true ||
      rules.evict === true
    ) {
      return "clear";
    }
    return "copy";
  };

  const responseModeIsClear = (mode: unknown): boolean =>
    mode === "clear" || mode === "evict";

  const editPolicy = (policy: CollectionPolicy) => {
    setPolicyEditingId(policy.id);
    setPolicyName(policy.name);
    setPolicyRulesText(JSON.stringify(policy.rules ?? {}, null, 2));
    setPolicyMode(policyModeOf(policy));
    setPolicyError(null);
    setPolicyPreview(null);
    setPolicyRunResult(null);
  };

  const submitPolicy = async () => {
    const name = policyName().trim();
    if (!name) {
      setPolicyError("Policy name is required.");
      return;
    }
    let rules: Record<string, unknown>;
    try {
      const parsed = JSON.parse(policyRulesText() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Rules must be a JSON object.");
      }
      rules = { ...(parsed as Record<string, unknown>), mode: policyMode() };
    } catch (error) {
      setPolicyError(`Invalid rules JSON: ${errorMessage(error)}`);
      return;
    }
    setPolicyError(null);
    setPolicyBusy("save");
    try {
      const id = policyEditingId();
      await saveCollectionPolicy({ id: id ?? undefined, name, rules });
      notify(id ? `Updated collection policy: ${name}` : `Created collection policy: ${name}`);
      resetPolicyForm();
      await loadPolicies();
    } catch (error) {
      setPolicyError(errorMessage(error));
    } finally {
      setPolicyBusy(null);
    }
  };

  const removePolicy = async (policy: CollectionPolicy) => {
    const ok = window.confirm(`Delete collection policy "${policy.name}"?`);
    if (!ok) return;
    setPolicyError(null);
    try {
      await deleteCollectionPolicy(policy.id);
      if (policyEditingId() === policy.id) resetPolicyForm();
      notify(`Deleted policy: ${policy.name}`);
      await loadPolicies();
    } catch (error) {
      setPolicyError(errorMessage(error));
    }
  };

  const previewPolicy = async (policy: CollectionPolicy) => {
    setPolicyError(null);
    setPolicyPreview(null);
    setPolicyRunResult(null);
    setPolicyBusy(`preview:${policy.id}`);
    try {
      const payload = await previewCollectionPolicy(policy.id, { mode: policyModeOf(policy) });
      setPolicyPreview(payload);
    } catch (error) {
      setPolicyError(errorMessage(error));
    } finally {
      setPolicyBusy(null);
    }
  };

  const runPolicy = async (policy: CollectionPolicy) => {
    const ok = window.confirm(
      `Run collection policy "${policy.name}"?\n\nThis may move sessions into the library following the policy rules.`,
    );
    if (!ok) return;
    setPolicyError(null);
    setPolicyPreview(null);
    setPolicyRunResult(null);
    setPolicyBusy(`run:${policy.id}`);
    try {
      const payload = await runCollectionPolicy(policy.id, {
        async: policyAsync(),
        mode: policyModeOf(policy),
      });
      setPolicyRunResult(payload);
      const job = payload?.job;
      if (job?.id) {
        setStatus({ label: `Policy queued: ${policy.name}`, current: 0, total: job.total || 8, jobId: job.id });
        await loadJobs();
      } else {
        notify(payload?.ok === false ? "Policy run completed with errors." : "Policy run completed.");
      }
      await Promise.all([loadConfig(), loadArchives(), loadProjects()]);
    } catch (error) {
      setPolicyError(errorMessage(error));
    } finally {
      setPolicyBusy(null);
    }
  };

  const closeIfOverlay = (event: MouseEvent) => {
    if (event.target === event.currentTarget) closeLibrary();
  };

  return (
    <Show when={libraryOpen()}>
      <div class="modal-overlay" onClick={closeIfOverlay}>
        <div class="modal modal-wide" role="dialog" aria-label="Library and archives">
          <div class="modal-header">
            <h3>Library &amp; Archives</h3>
            <div class="header-actions">
              <a
                class="standalone-link"
                href="/standalone.html"
                target="_blank"
                rel="noopener noreferrer"
              >
                Open standalone viewer
              </a>
              <button class="header-btn" onClick={closeLibrary}>
                Close
              </button>
            </div>
          </div>
          <div class="modal-body">
            <div class="modal-tabs">
              <For
                each={[
                  ["packs", "Packs"],
                  ["cleanup", "Cleanup"],
                  ["move", "Move / Evict"],
                  ["jobs", "Jobs"],
                  ["retention", "Retention & Audits"],
                  ["policies", "Collection Policies"],
                ] as [string, string][]}
              >
                {([id, label]) => (
                  <button
                    class="tab-btn"
                    classList={{ active: libraryTab() === id }}
                    onClick={() => setLibraryTab(id)}
                  >
                    {label}
                  </button>
                )}
              </For>
            </div>

            <Show when={libraryTab() === "packs"}>
              <div class="library-stats">
                <div class="library-stat">
                  <div class="library-stat-value">{libraryStats().packs}</div>
                  <div class="library-stat-label">Packs</div>
                </div>
                <div class="library-stat">
                  <div class="library-stat-value">{libraryStats().sessions}</div>
                  <div class="library-stat-label">Sessions</div>
                </div>
                <div class="library-stat">
                  <div class="library-stat-value">{libraryStats().assets}</div>
                  <div class="library-stat-label">Assets</div>
                </div>
              </div>
              <div class="library-controls">
                <div
                  class="library-control-box"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    const files = Array.from(event.dataTransfer?.files ?? []);
                    if (files.length) void handleFiles(files);
                  }}
                >
                  <div class="library-control-title">1. Import from file (.mbsksacc)</div>
                  <div class="library-control-desc">
                    Pick a .mbsksacc file or drop one anywhere on the window. Archives are read-only
                    and copied into the app-owned Library. Choose tolerant or strict validation, then
                    review the preview and warnings before importing.
                  </div>
                  <div class="form-row">
                    <span>Validation</span>
                    <select
                      class="library-input"
                      value={validationMode()}
                      onChange={(event) => {
                        const mode =
                          event.currentTarget.value === "strict" ? "strict" : "tolerant";
                        setValidationMode(mode);
                        const files = pendingFiles();
                        if (files.length) void previewFiles(files, mode);
                      }}
                    >
                      <option value="tolerant">Tolerant (accept with warnings)</option>
                      <option value="strict">Strict (reject any warning)</option>
                    </select>
                  </div>
                  <div>
                    <input
                      ref={fileInput}
                      class="file-input-hidden"
                      type="file"
                      accept=".mbsksacc"
                      multiple
                      onChange={(event) => {
                        const files = Array.from(event.currentTarget.files ?? []);
                        event.currentTarget.value = "";
                        if (files.length) void handleFiles(files);
                      }}
                    />
                    <button
                      class="header-btn primary"
                      onClick={() => fileInput?.click()}
                      disabled={importing()}
                    >
                      Choose .mbsksacc file…
                    </button>
                  </div>
                  <Show when={importError()}>
                    <div class="state error">{importError()}</div>
                  </Show>
                  <Show when={pendingFiles().length > 0 && importPreview()}>
                    {(preview) => (
                      <div class="preview-box">
                        <div>
                          <strong>File:</strong> {preview().filename || pendingFiles()[0]?.name}
                          {pendingFiles().length > 1 ? ` (+${pendingFiles().length - 1} more)` : ""}
                        </div>
                        <div>
                          <strong>Counts:</strong> {preview().counts?.projects ?? 0} projects ·{" "}
                          {preview().counts?.sessions ?? 0} sessions ·{" "}
                          {preview().counts?.messages ?? 0} messages ·{" "}
                          {preview().counts?.assets ?? 0} assets · {formatBytes(preview().byteSize)}
                        </div>
                        <Show when={preview().deduplicated}>
                          <div class="state error">
                            Already in library{preview().existingPackId ? ` (pack ${preview().existingPackId})` : ""}.
                          </div>
                        </Show>
                        <Show when={(preview().warnings ?? []).length > 0}>
                          <div>
                            <strong>Warnings:</strong>
                            <ul>
                              <For each={preview().warnings ?? []}>
                                {(warning: unknown) => <li>{warningText(warning)}</li>}
                              </For>
                            </ul>
                          </div>
                        </Show>
                        <Show when={(preview().warnings ?? []).length === 0}>
                          <div class="tiny-muted">No validation warnings.</div>
                        </Show>
                        <div class="form-actions">
                          <button
                            class="header-btn primary"
                            disabled={importing()}
                            onClick={() => void importPending()}
                          >
                            {importing() ? "Importing…" : "Import into library"}
                          </button>
                          <button
                            class="header-btn"
                            disabled={importing()}
                            onClick={() => {
                              setPendingFiles([]);
                              setImportPreview(null);
                              setImportError(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>
                  <Show when={pendingFiles().length > 0 && !importPreview() && !importError()}>
                    <div class="tiny-muted">Reading archive preview…</div>
                  </Show>
                </div>

                <div class="library-control-box">
                  <div class="library-control-title">
                    2. Import from vendor older than [days] (by last activity)
                  </div>
                  <div class="library-control-desc">
                    Imports sessions from the active vendor source whose last activity is older than
                    the cutoff (default 7 days) into the App Library. Copy to Library is
                    non-destructive and works for every vendor. Import and clear vendor source
                    requires an eviction-capable adapter and commits a verified backup first;
                    projects are never deleted.
                  </div>
                  <div class="form-grid">
                    <label class="form-field">
                      <span>Older than (days, by last activity)</span>
                      <input
                        class="library-input"
                        type="number"
                        min="0"
                        value={vendorAgeDays()}
                        onInput={(event) => setVendorAgeDays(event.currentTarget.value)}
                      />
                    </label>
                    <label class="form-field">
                      <span>Mode</span>
                      <select
                        class="library-input"
                        value={vendorMode()}
                        onChange={(event) =>
                          setVendorMode(event.currentTarget.value === "clear" ? "clear" : "copy")
                        }
                      >
                        <option value="copy">Copy to Library (default, non-destructive)</option>
                        <option value="clear" disabled={activeCapabilities().evict !== true}>
                          Import and clear vendor source (evict)
                          {activeCapabilities().evict === true ? "" : " — unsupported for active source"}
                        </option>
                      </select>
                    </label>
                  </div>
                  <Show when={vendorMode() === "clear" && activeCapabilities().evict !== true}>
                    <div class="state error">
                      The active source adapter does not support eviction. Clear mode is disabled;
                      use Copy to Library or Move/Evict on a supported source.
                    </div>
                  </Show>
                  <div class="form-row">
                    <span>Cleanup preset</span>
                    <select
                      class="library-input"
                      value={vendorPresetId()}
                      onChange={(event) => setVendorPresetId(event.currentTarget.value)}
                    >
                      <option value="">Default cleanup rules</option>
                      <For each={presets()}>
                        {(preset) => (
                          <option value={preset.id}>
                            {preset.name}
                            {preset.builtin ? "" : " (custom)"}
                          </option>
                        )}
                      </For>
                    </select>
                  </div>
                  <label class="form-check">
                    <input
                      type="checkbox"
                      checked={vendorAsync()}
                      onChange={(event) => setVendorAsync(event.currentTarget.checked)}
                    />{" "}
                    Run asynchronously (background job with progress)
                  </label>
                  <Show when={vendorError()}>
                    <div class="state error">{vendorError()}</div>
                  </Show>
                  <Show when={vendorPreview()}>
                    {(payload) => (
                      <div class="preview-box">
                        <div>
                          <strong>
                            Preview ({String(payload().mode ?? "copy") === "clear"
                              ? "Import and clear"
                              : "Copy to Library"})
                          </strong>
                        </div>
                        <div>
                          Eligible: {payload().preflight?.eligibleRoots?.length ?? 0} root
                          session(s) · {payload().preflight?.counts?.sessions ?? 0} total
                          session(s) · {payload().preflight?.counts?.messages ?? 0} messages ·{" "}
                          {formatBytes(payload().preflight?.counts?.bytes)}
                        </div>
                        <Show when={(payload().preflight?.skipped ?? []).length > 0}>
                          <div>
                            Skipped:{" "}
                            {(payload().preflight?.skipped ?? [])
                              .map((item: any) => `${item.sessionId} (${item.reason})`)
                              .join(", ")}
                          </div>
                        </Show>
                        <Show when={(payload().preflight?.entries ?? []).length > 0}>
                          <div class="tiny-muted">
                            {(payload().preflight?.entries ?? [])
                              .map(
                                (entry: any) =>
                                  `${entry.rootId}${entry.eligible ? " ✓" : ` ✕ ${entry.reason ?? "skipped"}`}`,
                              )
                              .join(" · ")}
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <Show when={vendorRunResult()}>
                    {(payload) => (
                      <div class="preview-box">
                        <div>
                          <strong>Import result:</strong>{" "}
                          {payload().job
                            ? `job ${payload().job.id} (${payload().job.status})`
                            : payload().ok === false
                              ? "completed with errors"
                              : "completed"}
                        </div>
                        <Show when={payload().result}>
                          <pre class="tiny-muted">{JSON.stringify(payload().result, null, 2)}</pre>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <div class="form-actions">
                    <button
                      class="header-btn"
                      disabled={vendorBusy()}
                      onClick={() => void previewVendorImport()}
                    >
                      Preview vendor import
                    </button>
                    <button
                      class="header-btn primary"
                      disabled={vendorBusy() || (vendorMode() === "clear" && activeCapabilities().evict !== true)}
                      onClick={() => void runVendorImport()}
                    >
                      Import from vendor
                    </button>
                  </div>
                </div>

                <div class="library-control-box">
                  <div class="library-control-title">Open archive in place</div>
                  <div class="library-control-desc">
                    Open a local archive file or unpacked folder directly, without importing it.
                  </div>
                  <div class="library-open-form">
                    <input
                      class="library-input"
                      type="text"
                      placeholder="/path/to/archive.mbsksacc"
                      autocomplete="off"
                      spellcheck={false}
                      value={openPath()}
                      onInput={(event) => setOpenPath(event.currentTarget.value)}
                    />
                    <button class="header-btn" onClick={() => void openArchivePath()}>
                      Open
                    </button>
                  </div>
                </div>

                <div class="library-control-box">
                  <div class="library-control-title">Library packs</div>
                  <div class="library-control-desc">
                    Imported packs are stored in the app-owned Library. Deleting a pack only removes
                    the library copy. Export the library to a single .mbsksacc archive for backup or
                    transfer.
                  </div>
                  <div class="form-actions">
                    <button
                      class="header-btn"
                      disabled={exportingLibrary()}
                      onClick={() => void exportLibrary()}
                    >
                      {exportingLibrary() ? "Exporting…" : "Export library (.mbsksacc)"}
                    </button>
                    <button class="header-btn" onClick={() => void loadArchives()}>
                      Refresh library
                    </button>
                  </div>
                </div>
              </div>
              <Show when={libraryError()}>
                <div class="state error">{libraryError()}</div>
              </Show>
              <div class="library-pack-list">
                <Show
                  when={!libraryLoading() || packs().length > 0}
                  fallback={<div class="state">Loading library…</div>}
                >
                  <Show
                    when={packs().length > 0}
                    fallback={
                      <div class="state">
                        No imported archives yet. Drop a .mbsksacc file anywhere or choose one above.
                      </div>
                    }
                  >
                    <For each={packs()}>
                      {(pack) => {
                        const packId = String(pack?.id ?? "");
                        const profile = String(pack?.profile || "readable");
                        const vendors = Array.isArray(pack?.vendors) ? pack.vendors : [];
                        const canOpen = () => Boolean(findPackSource(packId));
                        return (
                          <div class="pack-card">
                            <div class="pack-card-main">
                              <div class="pack-card-top">
                                <span class="pack-name">
                                  {pack?.filename || packId || "Archive"}
                                </span>
                                <span
                                  class="pack-profile-badge"
                                  classList={{ compact: profile === "compact", readable: profile !== "compact" }}
                                >
                                  {profile}
                                </span>
                              </div>
                              <Show when={vendors.length > 0}>
                                <div class="pack-vendors">
                                  <For each={vendors}>
                                    {(vendor) => <span class="vendor-chip">{String(vendor)}</span>}
                                  </For>
                                </div>
                              </Show>
                              <div class="pack-meta">
                                <span>{pack?.projectCount ?? 0} projects</span>
                                <span>{pack?.sessionCount ?? 0} sessions</span>
                                <span>{pack?.messageCount ?? 0} messages</span>
                                <span>{formatBytes(pack?.byteSize)}</span>
                                <span>
                                  {pack?.importedAt ? formatDate(pack.importedAt) : "Unknown"}
                                </span>
                              </div>
                            </div>
                            <div class="pack-actions">
                              <Show when={canOpen()}>
                                <button
                                  class="header-btn"
                                  onClick={() => void openPack(packId)}
                                >
                                  Open
                                </button>
                              </Show>
                              <button
                                class="header-btn danger"
                                onClick={() => void removePack(packId)}
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        );
                      }}
                    </For>
                  </Show>
                </Show>
              </div>
            </Show>

            <Show when={libraryTab() === "cleanup"}>
              <div class="library-control-box">
                <div class="library-control-title">Cleanup preset &amp; preview</div>
                <div class="library-control-desc">
                  Cleanup works on a copy. Vendor data and imported archives are never mutated.
                </div>
                <div class="form-row">
                  <span>Preset</span>
                  <select
                    class="library-input"
                    value={cleanupPresetId()}
                    onChange={(event) => setCleanupPresetId(event.currentTarget.value)}
                  >
                    <option value="">Custom rules</option>
                    <For each={presets()}>
                      {(preset) => (
                        <option value={preset.id}>
                          {preset.name}
                          {preset.builtin ? "" : " (custom)"}
                        </option>
                      )}
                    </For>
                  </select>
                </div>
                <RuleFields
                  state={cleanupRules()}
                  patch={(patch) => setCleanupRules({ ...cleanupRules(), ...patch })}
                />
                <Show when={selectedSessionId()}>
                  <label class="form-check">
                    <input
                      type="checkbox"
                      checked={cleanupOnlySelected()}
                      onChange={(event) => setCleanupOnlySelected(event.currentTarget.checked)}
                    />{" "}
                    Apply cleanup only to selected session
                  </label>
                </Show>
                <Show when={cleanupError()}>
                  <div class="state error">{cleanupError()}</div>
                </Show>
                <Show when={cleanupPreview()}>
                  {(preview) => (
                    <div class="preview-box">
                      <div>
                        <strong>Before:</strong> {preview().before?.sessions ?? 0} sessions ·{" "}
                        {preview().before?.messages ?? 0} messages ·{" "}
                        {formatBytes(preview().before?.bytes)}
                      </div>
                      <div>
                        <strong>After:</strong> {preview().after?.sessions ?? 0} sessions ·{" "}
                        {preview().after?.messages ?? 0} messages ·{" "}
                        {formatBytes(preview().after?.bytes)}
                      </div>
                      <div>
                        <strong>Removed:</strong> {preview().removed?.toolCalls ?? 0} tool calls ·{" "}
                        {preview().removed?.reasoning ?? 0} reasoning ·{" "}
                        {preview().removed?.assets ?? 0} assets
                      </div>
                      <div class="tiny-muted">
                        {(preview().operations ?? []).join(", ") || "No transformations"}
                      </div>
                    </div>
                  )}
                </Show>
                <div class="form-actions">
                  <button
                    class="header-btn"
                    disabled={cleanupBusy()}
                    onClick={() => void runCleanupPreview()}
                  >
                    Preview cleanup
                  </button>
                  <button
                    class="header-btn primary"
                    disabled={cleanupBusy()}
                    onClick={() => void runCleanupApply("download")}
                  >
                    Download cleaned .mbsksacc
                  </button>
                  <button
                    class="header-btn"
                    disabled={cleanupBusy()}
                    onClick={() => void runCleanupApply("import")}
                  >
                    Import cleaned copy
                  </button>
                </div>
              </div>
              <div class="library-control-box">
                <div class="library-control-title">Save reusable preset</div>
                <div class="form-row">
                  <input
                    class="library-input"
                    type="text"
                    placeholder="Preset name"
                    autocomplete="off"
                    value={presetName()}
                    onInput={(event) => setPresetName(event.currentTarget.value)}
                  />
                </div>
                <div class="form-actions">
                  <button class="header-btn" onClick={() => void saveCleanupPresetFromForm()}>
                    Save current rules as preset
                  </button>
                  <For each={presets().filter((preset) => !preset.builtin)}>
                    {(preset) => (
                      <span class="vendor-chip">
                        {preset.name} v{preset.version}
                        <button
                          class="chip-remove"
                          title="Delete preset"
                          onClick={() => void removeCleanupPreset(preset.id)}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            <Show when={libraryTab() === "move"}>
              <Show
                when={activeCapabilities().evict === true}
                fallback={
                  <div class="library-control-box">
                    <div class="library-control-title">Move / Evict unavailable</div>
                    <div class="library-control-desc">
                      The active adapter does not support safe family-aware eviction. Vendor sources
                      remain read-only here. Use Import from file, Export, Cleanup, or a supported
                      eviction-capable source instead; nothing will be deleted from the vendor
                      source.
                    </div>
                  </div>
                }
              >
                <div class="library-control-box">
                  <div class="library-control-title">Import from vendor and clear (Move / Evict)</div>
                  <div class="library-control-desc">
                    Stages a raw backup, imports a cleaned copy, verifies it, then deletes only the
                    selected sessions from the vendor source. Active sessions are skipped and
                    projects are never deleted. This is also the safe "Export and remove" workflow
                    for supported vendor sources (library sources use Export with "Delete from
                    library after export"): a verified archive is committed first, never a raw
                    vendor write. Age defaults to 7 days by last activity.
                  </div>
                  <div class="form-row">
                    <span>Cleanup preset</span>
                    <select
                      class="library-input"
                      value={movePresetId()}
                      onChange={(event) => setMovePresetId(event.currentTarget.value)}
                    >
                      <option value="">Custom rules</option>
                      <For each={presets()}>
                        {(preset) => (
                          <option value={preset.id}>
                            {preset.name}
                            {preset.builtin ? "" : " (custom)"}
                          </option>
                        )}
                      </For>
                    </select>
                  </div>
                  <RuleFields
                    state={moveRules()}
                    patch={(patch) => setMoveRules({ ...moveRules(), ...patch })}
                  />
                  <Show when={selectedSessionId()}>
                    <label class="form-check">
                      <input
                        type="checkbox"
                        checked={moveOnlySelected()}
                        onChange={(event) => setMoveOnlySelected(event.currentTarget.checked)}
                      />{" "}
                      Only selected session (with its subagent tree)
                    </label>
                  </Show>
                  <div class="form-grid">
                    <label class="form-field">
                      <span>Older than (days, by last activity)</span>
                      <input
                        class="library-input"
                        type="number"
                        min="0"
                        placeholder="any"
                        value={moveAgeDays()}
                        onInput={(event) => setMoveAgeDays(event.currentTarget.value)}
                      />
                    </label>
                    <label class="form-field">
                      <span>Backup retention (days)</span>
                      <input
                        class="library-input"
                        type="number"
                        min="1"
                        value={moveRetentionDays()}
                        onInput={(event) => setMoveRetentionDays(event.currentTarget.value)}
                      />
                    </label>
                  </div>
                  <label class="form-check">
                    <input
                      type="checkbox"
                      checked={moveSkipBackup()}
                      onChange={(event) => setMoveSkipBackup(event.currentTarget.checked)}
                    />{" "}
                    Skip raw backup (irreversible)
                  </label>
                  <label class="form-check">
                    <input
                      type="checkbox"
                      checked={moveConfirmIrreversible()}
                      onChange={(event) => setMoveConfirmIrreversible(event.currentTarget.checked)}
                    />{" "}
                    I understand skipping backup cannot be undone
                  </label>
                  <Show when={moveError()}>
                    <div class="state error">{moveError()}</div>
                  </Show>
                  <Show when={movePreflightResult()}>
                    {(preflight) => (
                      <div class="preview-box">
                        <div>
                          <strong>Eligible:</strong> {preflight().eligibleRoots?.length ?? 0} root
                          session(s) · {preflight().counts?.sessions ?? 0} total session(s) ·{" "}
                          {preflight().counts?.messages ?? 0} messages
                        </div>
                        <Show when={(preflight().skipped ?? []).length}>
                          <div>
                            Skipped:{" "}
                            {(preflight().skipped ?? [])
                              .map((item) => `${item.sessionId} (${item.reason})`)
                              .join(", ")}
                          </div>
                        </Show>
                        <div class="tiny-muted">
                          {(preflight().entries ?? [])
                            .map(
                              (entry) =>
                                `${entry.rootId}${entry.eligible ? " ✓" : ` ✕ ${entry.reason ?? "skipped"}`}`,
                            )
                            .join(" · ")}
                        </div>
                      </div>
                    )}
                  </Show>
                  <Show when={moveResult()}>
                    {(result) => (
                      <div class="preview-box">
                        <div>
                          <strong>Status:</strong> {String(result().status ?? "queued")}
                          {result().error ? ` — ${String(result().error)}` : ""}
                        </div>
                        <Show when={result().evicted}>
                          <div>
                            Evicted:{" "}
                            {Array.isArray(result().evicted)
                              ? result().evicted.join(", ")
                              : String(result().evicted)}
                          </div>
                        </Show>
                        <Show when={result().backupPackId}>
                          <div>
                            Backup pack: {String(result().backupPackId)}
                            {result().retentionUntil
                              ? ` (retained until ${String(result().retentionUntil)})`
                              : ""}
                          </div>
                        </Show>
                        <Show when={result().jobId}>
                          <div>Job: {String(result().jobId)}</div>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <div class="form-actions">
                    <button
                      class="header-btn"
                      disabled={moveBusy()}
                      onClick={() => void runMovePreflight()}
                    >
                      Preflight policy
                    </button>
                    <button
                      class="header-btn danger"
                      disabled={moveBusy()}
                      onClick={() => void runMoveExecute()}
                    >
                      Move / Evict…
                    </button>
                  </div>
                </div>
              </Show>
            </Show>

            <Show when={libraryTab() === "jobs"}>
              <div class="library-control-box">
                <div class="library-control-title">Job center</div>
                <div class="library-control-desc">
                  Long-running move/evict and collection policy jobs stream progress over SSE.
                </div>
                <div class="form-actions">
                  <button class="header-btn" onClick={() => void loadJobs()}>
                    Refresh jobs
                  </button>
                </div>
                <div class="library-pack-list">
                  <Show
                    when={jobs().length > 0}
                    fallback={<div class="state">No jobs yet.</div>}
                  >
                    <For each={jobs()}>
                      {(job) => {
                        const pct = () =>
                          job.total > 0
                            ? Math.min(100, Math.round((job.progress / job.total) * 100))
                            : 0;
                        const active = () => job.status === "queued" || job.status === "running";
                        const retryable = () =>
                          job.status === "failed" || job.status === "canceled";
                        return (
                          <div class="job-row">
                            <div class="job-row-top">
                              <span class="job-type">{job.type}</span>
                              <span class="job-status" classList={{ [job.status]: true }}>
                                {job.status}
                              </span>
                              <Show when={active()}>
                                <button
                                  class="header-btn"
                                  onClick={() => void cancelJobById(job.id)}
                                >
                                  Cancel
                                </button>
                              </Show>
                              <Show when={retryable()}>
                                <button
                                  class="header-btn"
                                  onClick={() => void retryJobById(job.id)}
                                >
                                  Retry
                                </button>
                              </Show>
                            </div>
                            <div class="job-message">
                              {job.message || ""} {job.error ? `— ${job.error}` : ""}
                            </div>
                            <div class="status-progress">
                              <div class="status-progress-fill" style={{ width: `${pct()}%` }} />
                            </div>
                            <div class="tiny-muted">
                              {job.id} · {job.total ? `${job.progress}/${job.total}` : ""}
                            </div>
                          </div>
                        );
                      }}
                    </For>
                  </Show>
                </div>
              </div>
            </Show>

            <Show when={libraryTab() === "retention"}>
              <div class="library-control-box">
                <div class="library-control-title">Backup retention</div>
                <div class="library-control-desc">
                  Raw backup packs created by Move/Evict are kept for the configured retention window
                  unless pinned by an audit.
                </div>
                <div class="form-row">
                  <span>Retention days</span>
                  <input
                    class="library-input"
                    type="number"
                    min="1"
                    value={retentionDays()}
                    onInput={(event) => setRetentionDays(event.currentTarget.value)}
                  />
                  <button class="header-btn" onClick={() => void saveRetentionDays()}>
                    Save
                  </button>
                  <button class="header-btn danger" onClick={() => void purgeExpiredBackups()}>
                    Purge expired backups
                  </button>
                </div>
                <div class="library-pack-list">
                  <Show
                    when={retention().packs.length > 0}
                    fallback={<div class="state">No backup packs are being retained.</div>}
                  >
                    <For each={retention().packs}>
                      {(pack) => (
                        <div class="pack-card">
                          <div class="pack-card-main">
                            <div class="pack-card-top">
                              <span class="pack-name">{pack.filename || pack.id}</span>
                              <span class="pack-profile-badge compact">
                                {pack.origin || "import"}
                              </span>
                            </div>
                            <div class="pack-meta">
                              <span>{pack.id}</span>
                              <span>
                                {pack.retentionUntil
                                  ? `expires ${formatDate(pack.retentionUntil)}`
                                  : "no expiry"}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>
              </div>
              <div class="library-control-box">
                <div class="library-control-title">Audit log</div>
                <Show
                  when={audits().length > 0}
                  fallback={<div class="state">No eviction audits yet.</div>}
                >
                  <For each={audits()}>
                    {(audit) => (
                      <div class="job-row">
                        <div class="job-row-top">
                          <span class="job-type">
                            {String((audit as any).adapter ?? audit.action ?? "audit")} ·{" "}
                            {String(audit.status ?? "")}
                          </span>
                          <span class="tiny-muted">{String(audit.id ?? "")}</span>
                        </div>
                        <div class="tiny-muted">
                          {Array.isArray((audit as any).sessionIds)
                            ? (audit as any).sessionIds.join(", ")
                            : ""}
                          {(audit as any).backupPackId
                            ? ` · backup ${String((audit as any).backupPackId)}`
                            : ""}
                          {(audit as any).targetPackId
                            ? ` · target ${String((audit as any).targetPackId)}`
                            : ""}
                          {(audit as any).error ? ` · ${String((audit as any).error)}` : ""}
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </Show>

            <Show when={libraryTab() === "policies"}>
              <div class="library-control-box">
                <div class="library-control-title">
                  Collection policies: Import from vendor older than a date
                </div>
                <div class="library-control-desc">
                  Policies select sessions older than a cutoff (default 7 days, measured by last
                  activity) and import them into the App Library. Copy to Library is the default
                  non-destructive mode and works for every vendor. Import and clear vendor source
                  (evict) is opt-in and only runs for adapters with eviction capability, using a
                  verified backup first; projects are never deleted. For a library source, use
                  session Export with "Delete from library after export" to export and remove.
                </div>
                <Show when={policyError()}>
                  <div class="state error">{policyError()}</div>
                </Show>
                <div class="form-row">
                  <span>{policyEditingId() ? "Edit policy" : "New policy"}</span>
                  <input
                    class="library-input"
                    type="text"
                    placeholder="Policy name"
                    autocomplete="off"
                    value={policyName()}
                    onInput={(event) => setPolicyName(event.currentTarget.value)}
                  />
                </div>
                <div class="form-row">
                  <span>Mode</span>
                  <select
                    class="library-input"
                    value={policyMode()}
                    onChange={(event) =>
                      setPolicyMode(event.currentTarget.value === "clear" ? "clear" : "copy")
                    }
                  >
                    <option value="copy">Copy to Library (default, non-destructive)</option>
                    <option value="clear">Import and clear vendor source (evict)</option>
                  </select>
                </div>
                <Show when={policyMode() === "clear"}>
                  <div class="preview-box">
                    <div>
                      <strong>Import and clear vendor source</strong> requires an adapter with
                      eviction capability. It stages a verified backup plus cleaned archive before
                      removing sessions from the vendor source; projects are never deleted. The
                      vendor source stays untouched for adapters without eviction support and the
                      run will report a clear error.
                    </div>
                  </div>
                </Show>
                <Show when={policyMode() === "copy"}>
                  <div class="tiny-muted">
                    Copy-only imports selected old sessions into the App Library without modifying
                    any vendor source. Works for every vendor.
                  </div>
                </Show>
                <label class="form-field">
                  <span>Rules (JSON)</span>
                  <textarea
                    class="library-input"
                    rows={8}
                    spellcheck={false}
                    value={policyRulesText()}
                    onInput={(event) => setPolicyRulesText(event.currentTarget.value)}
                  />
                </label>
                <div class="form-actions">
                  <button
                    class="header-btn primary"
                    disabled={policyBusy() === "save"}
                    onClick={() => void submitPolicy()}
                  >
                    {policyEditingId() ? "Save changes" : "Create policy"}
                  </button>
                  <Show when={policyEditingId()}>
                    <button class="header-btn" onClick={resetPolicyForm}>
                      Cancel edit
                    </button>
                  </Show>
                </div>
              </div>
              <div class="library-control-box">
                <div class="library-control-title">
                  Policies ({policies().length})
                </div>
                <label class="form-check">
                  <input
                    type="checkbox"
                    checked={policyAsync()}
                    onChange={(event) => setPolicyAsync(event.currentTarget.checked)}
                  />{" "}
                  Run policy asynchronously (background job with progress)
                </label>
                <Show
                  when={policies().length > 0}
                  fallback={<div class="state">No collection policies yet.</div>}
                >
                  <div class="library-pack-list">
                    <For each={policies()}>
                      {(policy) => (
                        <div class="pack-card">
                          <div class="pack-card-main">
                            <div class="pack-card-top">
                              <span class="pack-name">{policy.name}</span>
                              <span class="tiny-muted">{policy.id}</span>
                            </div>
                            <div class="pack-meta">
                              <span>
                                Mode:{" "}
                                {policyModeOf(policy) === "clear"
                                  ? "Import and clear vendor source"
                                  : "Copy to Library"}
                              </span>
                              <span>{JSON.stringify(policy.rules ?? {})}</span>
                            </div>
                          </div>
                          <div class="pack-actions">
                            <button class="header-btn" onClick={() => editPolicy(policy)}>
                              Edit
                            </button>
                            <button
                              class="header-btn"
                              disabled={policyBusy() === `preview:${policy.id}`}
                              onClick={() => void previewPolicy(policy)}
                            >
                              Preview
                            </button>
                            <button
                              class="header-btn primary"
                              disabled={policyBusy() === `run:${policy.id}`}
                              onClick={() => void runPolicy(policy)}
                            >
                              Run
                            </button>
                            <button
                              class="header-btn danger"
                              onClick={() => void removePolicy(policy)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={policyPreview()}>
                  {(payload) => (
                    <div class="preview-box">
                      <div>
                        <strong>Preview — {payload().policy?.name ?? "policy"}</strong>
                        {" · "}
                        {responseModeIsClear(
                          payload().mode ??
                            policyModeOf(payload().policy ?? { id: "", name: "", rules: {} }),
                        )
                          ? "Import and clear vendor source"
                          : "Copy to Library"}
                      </div>
                      <div>
                        Eligible: {payload().preflight?.eligibleRoots?.length ?? 0} root session(s) ·{" "}
                        {payload().preflight?.counts?.sessions ?? 0} total session(s) ·{" "}
                        {payload().preflight?.counts?.messages ?? 0} messages
                      </div>
                      <Show when={(payload().preflight?.skipped ?? []).length}>
                        <div>
                          Skipped:{" "}
                          {(payload().preflight?.skipped ?? [])
                            .map((item: any) => `${item.sessionId} (${item.reason})`)
                            .join(", ")}
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>
                <Show when={policyRunResult()}>
                  {(payload) => (
                    <div class="preview-box">
                      <div>
                        <strong>Run result:</strong>{" "}
                        {payload().job
                          ? `job ${payload().job.id} (${payload().job.status})`
                          : payload().ok === false
                            ? "completed with errors"
                            : "completed"}
                      </div>
                      <Show when={payload().result}>
                        <pre class="tiny-muted">{JSON.stringify(payload().result, null, 2)}</pre>
                      </Show>
                    </div>
                  )}
                </Show>
              </div>
            </Show>
          </div>
          <div class="modal-footer">
            <span class="tiny-muted">
              Deleting a pack only removes it from the App Library. Original archives are untouched.
            </span>
          </div>
        </div>
      </div>
    </Show>
  );
}
