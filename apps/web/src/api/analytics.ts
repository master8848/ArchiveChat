import { fetchJson } from './client';

export interface AnalyticsTotals {
  totalChats: number;
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  prompts: number;
  messages: number;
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
  toolWords: number;
  toolTokens: number;
  loopCount: number;
}

export interface AnalyticsActivityDay {
  date: string;
  messages: number;
  prompts: number;
  words: number;
  tokens: number;
  thinkingWords: number;
  thinkingTokens: number;
  thinkingEvents: number;
  toolCalls: number;
  toolCallCount: number;
  toolCallWords: number;
  toolCallTokens: number;
  toolResultWords: number;
  toolResultTokens: number;
  toolWords: number;
  toolTokens: number;
  loopCount: number;
}

export interface AnalyticsModelProvider {
  provider: string;
  messages: number;
  words: number;
  tokens: number;
  rawProviders: string[];
  vendors: AnalyticsVendorBreakdown[];
}

export interface AnalyticsVendorBreakdown {
  vendor: string;
  messages: number;
  words: number;
  tokens: number;
}

export interface AnalyticsModel {
  key: string;
  model: string;
  messages: number;
  words: number;
  tokens: number;
  rawModels: string[];
  providers: AnalyticsModelProvider[];
  vendors: AnalyticsVendorBreakdown[];
}

export interface AnalyticsProvider {
  provider: string;
  messages: number;
  words: number;
  tokens: number;
  rawProviders: string[];
  vendors: AnalyticsVendorBreakdown[];
}

export interface AnalyticsProviderGroup {
  name: string;
  providers: string[];
}

export interface LibraryAnalytics {
  ok: boolean;
  from: string | null;
  to: string | null;
  totals: AnalyticsTotals;
  models: AnalyticsModel[];
  providers: AnalyticsProvider[];
  vendors: AnalyticsVendorBreakdown[];
  providerGroups: AnalyticsProviderGroup[];
  activity: AnalyticsActivityDay[];
  generatedAt: string;
}

function toNumber(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function normalizeTotals(raw: unknown): AnalyticsTotals {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    totalChats: toNumber(value.totalChats),
    activeDays: toNumber(value.activeDays),
    currentStreak: toNumber(value.currentStreak),
    longestStreak: toNumber(value.longestStreak),
    prompts: toNumber(value.prompts),
    messages: toNumber(value.messages),
    words: toNumber(value.words),
    estimatedTokens: toNumber(value.estimatedTokens),
    thinkingWords: toNumber(value.thinkingWords),
    thinkingTokens: toNumber(value.thinkingTokens),
    thinkingEvents: toNumber(value.thinkingEvents),
    toolCallCount: toNumber(value.toolCallCount),
    toolCallWords: toNumber(value.toolCallWords),
    toolCallTokens: toNumber(value.toolCallTokens),
    toolResultWords: toNumber(value.toolResultWords),
    toolResultTokens: toNumber(value.toolResultTokens),
    toolWords: toNumber(value.toolWords),
    toolTokens: toNumber(value.toolTokens),
    loopCount: toNumber(value.loopCount),
  };
}

function normalizeActivityDay(raw: unknown): AnalyticsActivityDay {
  const value = (raw ?? {}) as Record<string, unknown>;
  const toolCallCount = toNumber(value.toolCallCount ?? value.toolCalls);
  const toolCallWords = toNumber(value.toolCallWords);
  const toolResultWords = toNumber(value.toolResultWords);
  const toolCallTokens = toNumber(value.toolCallTokens);
  const toolResultTokens = toNumber(value.toolResultTokens);
  return {
    date: typeof value.date === 'string' ? value.date : '',
    messages: toNumber(value.messages),
    prompts: toNumber(value.prompts),
    words: toNumber(value.words),
    tokens: toNumber(value.tokens ?? value.estimatedTokens),
    thinkingWords: toNumber(value.thinkingWords),
    thinkingTokens: toNumber(value.thinkingTokens),
    thinkingEvents: toNumber(value.thinkingEvents),
    toolCalls: toNumber(value.toolCalls ?? toolCallCount),
    toolCallCount,
    toolCallWords,
    toolCallTokens,
    toolResultWords,
    toolResultTokens,
    toolWords: toNumber(value.toolWords ?? toolCallWords + toolResultWords),
    toolTokens: toNumber(value.toolTokens ?? toolCallTokens + toolResultTokens),
    loopCount: toNumber(value.loopCount),
  };
}

function normalizeModelProvider(raw: unknown): AnalyticsModelProvider {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    provider: typeof value.provider === 'string' ? value.provider : 'unknown',
    messages: toNumber(value.messages),
    words: toNumber(value.words),
    tokens: toNumber(value.tokens),
    rawProviders: Array.isArray(value.rawProviders)
      ? value.rawProviders.filter((item): item is string => typeof item === 'string')
      : [],
    vendors: Array.isArray(value.vendors)
      ? value.vendors.map(normalizeVendorBreakdown)
      : [],
  };
}

function normalizeVendorBreakdown(raw: unknown): AnalyticsVendorBreakdown {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    vendor: typeof value.vendor === 'string' ? value.vendor : 'unknown',
    messages: toNumber(value.messages),
    words: toNumber(value.words),
    tokens: toNumber(value.tokens),
  };
}

function normalizeModel(raw: unknown): AnalyticsModel {
  const value = (raw ?? {}) as Record<string, unknown>;
  const key = typeof value.key === 'string' ? value.key : '';
  const model =
    typeof value.model === 'string' && value.model ? value.model : key || 'unknown';
  return {
    key: key || model,
    model,
    messages: toNumber(value.messages),
    words: toNumber(value.words),
    tokens: toNumber(value.tokens),
    rawModels: Array.isArray(value.rawModels)
      ? value.rawModels.filter((item): item is string => typeof item === 'string')
      : [],
    providers: Array.isArray(value.providers)
      ? value.providers.map(normalizeModelProvider)
      : [],
    vendors: Array.isArray(value.vendors)
      ? value.vendors.map(normalizeVendorBreakdown)
      : [],
  };
}

function normalizeProvider(raw: unknown): AnalyticsProvider {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    provider: typeof value.provider === 'string' ? value.provider : 'unknown',
    messages: toNumber(value.messages),
    words: toNumber(value.words),
    tokens: toNumber(value.tokens),
    rawProviders: Array.isArray(value.rawProviders)
      ? value.rawProviders.filter((item): item is string => typeof item === 'string')
      : [],
    vendors: Array.isArray(value.vendors)
      ? value.vendors.map(normalizeVendorBreakdown)
      : [],
  };
}

function normalizeProviderGroup(raw: unknown): AnalyticsProviderGroup {
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    name: typeof value.name === 'string' ? value.name : '',
    providers: Array.isArray(value.providers)
      ? value.providers.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

export function normalizeAnalytics(raw: unknown): LibraryAnalytics {
  const payload = (raw ?? {}) as Record<string, unknown>;
  return {
    ok: payload.ok !== false,
    from: typeof payload.from === 'string' ? payload.from : null,
    to: typeof payload.to === 'string' ? payload.to : null,
    totals: normalizeTotals(payload.totals),
    models: Array.isArray(payload.models) ? payload.models.map(normalizeModel) : [],
    providers: Array.isArray(payload.providers)
      ? payload.providers.map(normalizeProvider)
      : [],
    vendors: Array.isArray(payload.vendors)
      ? payload.vendors.map(normalizeVendorBreakdown)
      : [],
    providerGroups: Array.isArray(payload.providerGroups)
      ? payload.providerGroups.map(normalizeProviderGroup)
      : [],
    activity: Array.isArray(payload.activity)
      ? payload.activity
          .map(normalizeActivityDay)
          .filter((day) => Boolean(day.date))
      : [],
    generatedAt: typeof payload.generatedAt === 'string' ? payload.generatedAt : '',
  };
}

export async function fetchAnalytics(from?: string, to?: string): Promise<LibraryAnalytics> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const payload = await fetchJson(`/api/library/analytics${suffix}`);
  return normalizeAnalytics(payload);
}

export async function mergeAnalyticsProviders(
  providers: string[],
  name?: string,
): Promise<AnalyticsProviderGroup[]> {
  const payload = await fetchJson('/api/library/analytics/providers/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ providers, ...(name ? { name } : {}) }),
  });
  return Array.isArray(payload?.providerGroups)
    ? payload.providerGroups.map(normalizeProviderGroup)
    : [];
}

export async function unmergeAnalyticsProviders(options: {
  providers?: string[];
  name?: string;
}): Promise<AnalyticsProviderGroup[]> {
  const payload = await fetchJson('/api/library/analytics/providers/unmerge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  return Array.isArray(payload?.providerGroups)
    ? payload.providerGroups.map(normalizeProviderGroup)
    : [];
}
