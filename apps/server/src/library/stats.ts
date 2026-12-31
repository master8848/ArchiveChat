/**
 * stats.ts
 *
 * Pure helpers for pre-clean library statistics:
 * - canonical model-key normalization across providers/snapshots/aliases;
 * - per-session word/token/thinking/tool/loop accounting with model+provider
 *   breakdowns;
 * - per-day activity buckets (UTC days);
 * - streak calculation for analytics.
 */
import { parseTimestamp } from "../core/util";
import type { CanonicalMessage, CanonicalSession } from "../core/types";

export type ModelProviderBreakdown = {
  messages: number;
  words: number;
  tokens: number;
};

export type SessionModelBreakdown = {
  key: string;
  rawModels: string[];
  messages: number;
  words: number;
  tokens: number;
  providers: Record<string, ModelProviderBreakdown>;
};

export type SessionProviderBreakdown = {
  provider: string;
  messages: number;
  words: number;
  tokens: number;
};

export type ComputedSessionStats = {
  promptCount: number;
  userMessageCount: number;
  assistantMessageCount: number;
  messageCount: number;
  totalWords: number;
  estimatedTokens: number;
  thinkingWords: number;
  thinkingTokens: number;
  thinkingEvents: number;
  toolCallCount: number;
  toolCallWords: number;
  toolCallTokens: number;
  toolResultWords: number;
  toolResultTokens: number;
  loopCount: number;
  models: Record<string, SessionModelBreakdown>;
  providers: Record<string, SessionProviderBreakdown>;
};

export type ComputedActivityDay = {
  day: string;
  messages: number;
  prompts: number;
  words: number;
  estimatedTokens: number;
  thinkingWords: number;
  thinkingTokens: number;
  thinkingEvents: number;
  toolCallCount: number;
  toolCallWords: number;
  toolCallTokens: number;
  toolResultWords: number;
  toolResultTokens: number;
  loopCount: number;
};

export type StatsIdentity = {
  vendor?: string | null;
  createdAt?: string | number | null;
  updatedAt?: string | number | null;
};

export type StatsPartInput = {
  type: string;
  text?: string | null;
  name?: string | null;
  input?: unknown;
  output?: unknown;
  content?: unknown;
  error?: unknown;
  result?: unknown;
  dataJson?: string | null;
};

export type StatsMessageInput = {
  role?: string | null;
  kind?: string | null;
  modelId?: string | null;
  providerId?: string | null;
  createdAt?: string | number | null;
  parts?: StatsPartInput[];
};

const PROVIDER_PREFIXES = new Set([
  "openai",
  "anthropic",
  "google",
  "gemini",
  "openrouter",
  "azure",
  "bedrock",
  "aws",
  "amazon",
  "vertex",
  "vertexai",
  "mistral",
  "mistralai",
  "groq",
  "xai",
  "deepseek",
  "meta",
  "meta-llama",
  "ollama",
  "opencode",
  "github",
  "copilot",
  "fireworks",
  "together",
  "together-ai",
  "perplexity",
  "moonshot",
  "moonshotai",
  "zhipu",
  "zhipuai",
  "qwen",
  "alibaba",
  "models",
  "accounts",
]);

const MODEL_ALIASES: Record<string, string> = {
  gpt4o: "gpt-4o",
  gpt4omini: "gpt-4o-mini",
  "gpt-4o-latest": "gpt-4o",
  "claude-sonnet-4-0": "claude-sonnet-4",
  "claude-opus-4-0": "claude-opus-4",
  "claude-4-sonnet": "claude-sonnet-4",
  "claude-4-opus": "claude-opus-4",
  "claude-sonnet-4-5": "claude-sonnet-4.5",
  "claude-opus-4-1": "claude-opus-4.1",
  "claude-haiku-4-5": "claude-haiku-4.5",
  "gemini-1-5-pro": "gemini-1.5-pro",
  "gemini-2-5-pro": "gemini-2.5-pro",
  "gemini-2-5-flash": "gemini-2.5-flash",
  "gemini-1.5-pro-latest": "gemini-1.5-pro",
  "o3-mini-latest": "o3-mini",
  "o1-latest": "o1",
};

/**
 * Normalize a raw model identifier to a stable canonical key across
 * providers, snapshot/date suffixes and common aliases.
 */
export function normalizeModelKey(raw: string | null | undefined): string {
  let value = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!value) return "";
  // Strip provider/model paths, keeping the final model segment.
  const segments = value.split("/").filter(Boolean);
  if (segments.length > 1) {
    while (segments.length > 1) {
      const head = segments[0];
      if (PROVIDER_PREFIXES.has(head) || head === "models" || head.startsWith("@")) {
        segments.shift();
        continue;
      }
      // Unknown prefix segments are still treated as provider namespaces.
      segments.shift();
    }
    value = segments.join("/");
  }
  value = value.replace(/^@/, "");
  // Strip trailing tags such as ":latest", ":free", "@2024..." or "#versions".
  value = value.replace(/[:#].*$/, "");
  value = value.replace(/@.*$/, "");
  // Strip snapshot/date suffixes like -2024-08-06, -20240806, _2024_08_06.
  value = value.replace(/(?:[-_])20\d{2}[-_]?\d{2}[-_]?\d{2}$/, "");
  value = value.replace(/(?:[-_])v?\d{6,8}$/, "");
  value = value.replace(/[-_]latest$/, "");
  // Normalize Claude version segments: claude-3-5-sonnet -> claude-3.5-sonnet.
  value = value.replace(/^claude-(\d+)-(\d+)-/, "claude-$1.$2-");
  value = value.replace(/^(claude-(?:sonnet|opus|haiku))-(\d+)-(\d+)$/, "$1-$2.$3");
  value = value.replace(/^(gemini)-(\d+)-(\d+)-/, "$1-$2.$3-");
  value = value.replace(/^(claude-(?:sonnet|opus|haiku)-\d+)\.0$/, "$1");
  return MODEL_ALIASES[value] ?? value;
}

export function countWords(text: string | null | undefined): number {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/** Lightweight token estimate; deterministic and dependency-free. */
export function estimateTokens(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  return Math.ceil(words * 1.33);
}

function stringifyUnknown(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    const encoded = JSON.stringify(value);
    return typeof encoded === "string" ? encoded : "";
  } catch {
    return "";
  }
}

function joinNonEmpty(values: unknown[]): string {
  return values
    .map((value) => stringifyUnknown(value))
    .filter((value) => value.trim().length > 0)
    .join("\n");
}

type PartContribution = {
  visibleWords: number;
  thinkingWords: number;
  thinkingEvents: number;
  toolCallCount: number;
  toolCallWords: number;
  toolResultWords: number;
};

function partContribution(part: StatsPartInput): PartContribution {
  const type = String(part.type ?? "").toLowerCase();
  const result: PartContribution = {
    visibleWords: 0,
    thinkingWords: 0,
    thinkingEvents: 0,
    toolCallCount: 0,
    toolCallWords: 0,
    toolResultWords: 0,
  };
  if (type === "text") {
    const text = typeof part.text === "string" ? part.text : part.dataJson ?? "";
    result.visibleWords = countWords(text);
    return result;
  }
  if (type === "reasoning" || type === "thinking") {
    const text = typeof part.text === "string" ? part.text : part.dataJson ?? "";
    result.thinkingWords = countWords(text);
    result.thinkingEvents = 1;
    return result;
  }
  if (type === "tool") {
    result.toolCallCount = 1;
    let callText = joinNonEmpty([part.name ?? "", part.input ?? ""]);
    let resultText = joinNonEmpty([
      part.output ?? "",
      part.content ?? "",
      part.error ?? "",
    ]);
    if (!callText && !resultText && part.dataJson) {
      try {
        const parsed = JSON.parse(part.dataJson) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          callText = joinNonEmpty([parsed.name ?? "", parsed.input ?? ""]);
          resultText = joinNonEmpty([
            parsed.output ?? "",
            parsed.content ?? "",
            parsed.error ?? "",
            parsed.result ?? "",
          ]);
        }
      } catch {
        // ignore malformed payloads
      }
    }
    if (!callText && typeof part.text === "string") callText = part.text;
    result.toolCallWords = countWords(callText);
    result.toolResultWords = countWords(resultText);
    return result;
  }
  if (
    type === "tool_result" ||
    type === "tool-result" ||
    type === "toolresult" ||
    type === "tool_output" ||
    type === "tool-output"
  ) {
    const text =
      typeof part.text === "string"
        ? part.text
        : joinNonEmpty([
            part.output ?? "",
            part.content ?? "",
            part.error ?? "",
            part.result ?? "",
            part.dataJson ?? "",
          ]);
    result.toolResultWords = countWords(text);
    return result;
  }
  return result;
}

function dayOf(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

function emptyActivityDay(day: string): ComputedActivityDay {
  return {
    day,
    messages: 0,
    prompts: 0,
    words: 0,
    estimatedTokens: 0,
    thinkingWords: 0,
    thinkingTokens: 0,
    thinkingEvents: 0,
    toolCallCount: 0,
    toolCallWords: 0,
    toolCallTokens: 0,
    toolResultWords: 0,
    toolResultTokens: 0,
    loopCount: 0,
  };
}

export function computeSessionStats(
  identity: StatsIdentity,
  messages: StatsMessageInput[],
): { stats: ComputedSessionStats; activity: ComputedActivityDay[] } {
  const stats: ComputedSessionStats = {
    promptCount: 0,
    userMessageCount: 0,
    assistantMessageCount: 0,
    messageCount: 0,
    totalWords: 0,
    estimatedTokens: 0,
    thinkingWords: 0,
    thinkingTokens: 0,
    thinkingEvents: 0,
    toolCallCount: 0,
    toolCallWords: 0,
    toolCallTokens: 0,
    toolResultWords: 0,
    toolResultTokens: 0,
    loopCount: 0,
    models: {},
    providers: {},
  };
  const days = new Map<string, ComputedActivityDay>();
  const sessionFallbackTs =
    parseTimestamp(identity.updatedAt) ?? parseTimestamp(identity.createdAt) ?? null;
  const vendor = identity.vendor?.trim() || null;

  for (const message of messages) {
    const role = String(message.role ?? "").toLowerCase();
    const parts = Array.isArray(message.parts) ? message.parts : [];
    let visibleWords = 0;
    let thinkingWords = 0;
    let thinkingEvents = 0;
    let toolCallCount = 0;
    let toolCallWords = 0;
    let toolResultWords = 0;
    for (const part of parts) {
      const contribution = partContribution(part);
      visibleWords += contribution.visibleWords;
      thinkingWords += contribution.thinkingWords;
      thinkingEvents += contribution.thinkingEvents;
      toolCallCount += contribution.toolCallCount;
      toolCallWords += contribution.toolCallWords;
      toolResultWords += contribution.toolResultWords;
    }
    const messageWords = visibleWords + thinkingWords + toolCallWords + toolResultWords;
    const messageTokens = estimateTokens(messageWords);
    const messageThinkingTokens = estimateTokens(thinkingWords);
    const messageToolCallTokens = estimateTokens(toolCallWords);
    const messageToolResultTokens = estimateTokens(toolResultWords);
    const loop = role === "assistant" && toolCallCount > 0 ? 1 : 0;

    stats.messageCount += 1;
    if (role === "user") {
      stats.promptCount += 1;
      stats.userMessageCount += 1;
    } else if (role === "assistant") {
      stats.assistantMessageCount += 1;
    }
    stats.totalWords += messageWords;
    stats.thinkingWords += thinkingWords;
    stats.thinkingEvents += thinkingEvents;
    stats.toolCallCount += toolCallCount;
    stats.toolCallWords += toolCallWords;
    stats.toolResultWords += toolResultWords;
    stats.loopCount += loop;

    const rawModel = message.modelId?.trim() || null;
    const rawProvider = message.providerId?.trim() || null;
    if (rawModel || rawProvider) {
      const provider = rawProvider || vendor || "unknown";
      const providerEntry =
        stats.providers[provider] ??
        (stats.providers[provider] = { provider, messages: 0, words: 0, tokens: 0 });
      providerEntry.messages += 1;
      providerEntry.words += messageWords;
      providerEntry.tokens += messageTokens;
      if (rawModel) {
        const key = normalizeModelKey(rawModel) || rawModel.toLowerCase();
        const modelEntry =
          stats.models[key] ??
          (stats.models[key] = {
            key,
            rawModels: [],
            messages: 0,
            words: 0,
            tokens: 0,
            providers: {},
          });
        modelEntry.messages += 1;
        modelEntry.words += messageWords;
        modelEntry.tokens += messageTokens;
        if (!modelEntry.rawModels.includes(rawModel)) modelEntry.rawModels.push(rawModel);
        const modelProvider =
          modelEntry.providers[provider] ??
          (modelEntry.providers[provider] = { messages: 0, words: 0, tokens: 0 });
        modelProvider.messages += 1;
        modelProvider.words += messageWords;
        modelProvider.tokens += messageTokens;
      }
    }

    const timestampMs =
      parseTimestamp(message.createdAt) ?? sessionFallbackTs ?? Date.now();
    const day = dayOf(timestampMs);
    const bucket = days.get(day) ?? emptyActivityDay(day);
    bucket.messages += 1;
    if (role === "user") bucket.prompts += 1;
    bucket.words += messageWords;
    bucket.estimatedTokens += messageTokens;
    bucket.thinkingWords += thinkingWords;
    bucket.thinkingTokens += messageThinkingTokens;
    bucket.thinkingEvents += thinkingEvents;
    bucket.toolCallCount += toolCallCount;
    bucket.toolCallWords += toolCallWords;
    bucket.toolCallTokens += messageToolCallTokens;
    bucket.toolResultWords += toolResultWords;
    bucket.toolResultTokens += messageToolResultTokens;
    bucket.loopCount += loop;
    days.set(day, bucket);
  }

  stats.estimatedTokens = estimateTokens(stats.totalWords);
  stats.thinkingTokens = estimateTokens(stats.thinkingWords);
  stats.toolCallTokens = estimateTokens(stats.toolCallWords);
  stats.toolResultTokens = estimateTokens(stats.toolResultWords);

  if (!days.size) {
    const ts = sessionFallbackTs ?? Date.now();
    days.set(dayOf(ts), emptyActivityDay(dayOf(ts)));
  }

  const activity = Array.from(days.values()).sort((a, b) => a.day.localeCompare(b.day));
  return { stats, activity };
}

export function statsMessagesFromCanonical(messages: CanonicalMessage[]): StatsMessageInput[] {
  return (messages ?? []).map((message) => ({
    role: message.role ?? null,
    kind: message.kind ?? null,
    modelId: message.modelId ?? null,
    providerId: message.providerId ?? null,
    createdAt: message.createdAt ?? null,
    parts: (message.parts ?? []).map((part) => {
      const record = part as Record<string, unknown>;
      return {
        type: String(part.type ?? ""),
        text: typeof record.text === "string" ? record.text : null,
        name: typeof record.name === "string" ? record.name : null,
        input: record.input,
        output: record.output,
        content: record.content,
        error: record.error,
        result: record.result,
      };
    }),
  }));
}

export function statsMessagesFromStored(
  rows: Array<{
    role: string | null;
    kind: string | null;
    modelId: string | null;
    providerId: string | null;
    createdAt: number | null;
    parts: Array<{ type: string; textContent: string | null; dataJson: string | null }>;
  }>,
): StatsMessageInput[] {
  return rows.map((message) => ({
    role: message.role,
    kind: message.kind,
    modelId: message.modelId,
    providerId: message.providerId,
    createdAt: message.createdAt,
    parts: message.parts.map((part) => ({
      type: part.type,
      text: part.type === "text" || part.type === "reasoning" || part.type === "thinking" ? part.textContent : null,
      dataJson: part.dataJson,
    })),
  }));
}

export function statsMessagesFromSession(session: CanonicalSession, messages: CanonicalMessage[]): StatsMessageInput[] {
  void session;
  return statsMessagesFromCanonical(messages);
}

/** Split a sorted unique list of YYYY-MM-DD days into longest/current streaks. */
export function computeStreaks(days: string[], todayDay?: string): { currentStreak: number; longestStreak: number } {
  const sorted = Array.from(new Set(days.filter(Boolean))).sort();
  if (!sorted.length) return { currentStreak: 0, longestStreak: 0 };
  const toMs = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    const diffDays = Math.round((toMs(sorted[i]) - toMs(sorted[i - 1])) / 86_400_000);
    if (diffDays === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (diffDays > 1) {
      run = 1;
    }
  }
  const today = todayDay ?? new Date().toISOString().slice(0, 10);
  const todayMs = toMs(today);
  const latest = sorted[sorted.length - 1];
  const latestDiff = Math.round((todayMs - toMs(latest)) / 86_400_000);
  let current = 0;
  if (latestDiff === 0 || latestDiff === 1) {
    current = 1;
    for (let i = sorted.length - 1; i > 0; i -= 1) {
      const diffDays = Math.round((toMs(sorted[i]) - toMs(sorted[i - 1])) / 86_400_000);
      if (diffDays !== 1) break;
      current += 1;
    }
  }
  return { currentStreak: current, longestStreak: longest };
}
