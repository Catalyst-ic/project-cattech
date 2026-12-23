import type { ApiUsageSnapshot } from "./apiUsageUtils";

export const USAGE_HISTORY_STORAGE_KEY = "cattech_api_usage_history_v1";

export interface UsageTotalsRecord {
  requests: number;
  reportedRequests: number;
  estimatedRequests: number;
  cacheHits: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  toolUseTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  estimatedCacheSavingsUsd: number;
  groundingQueries: number;
}

export interface PersistedUsageHistory {
  version: 1;
  serverStartedAt: string;
  lastServerTotals: UsageTotalsRecord;
  days: Record<string, UsageTotalsRecord>;
  months: Record<string, UsageTotalsRecord>;
  allTime: UsageTotalsRecord;
  updatedAt: string;
}

export function emptyUsageTotals(): UsageTotalsRecord {
  return {
    requests: 0,
    reportedRequests: 0,
    estimatedRequests: 0,
    cacheHits: 0,
    errors: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    toolUseTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    estimatedCacheSavingsUsd: 0,
    groundingQueries: 0,
  };
}

export function snapshotToTotals(snapshot: ApiUsageSnapshot): UsageTotalsRecord {
  return {
    requests: snapshot.totals.requests,
    reportedRequests: snapshot.totals.reportedRequests,
    estimatedRequests: snapshot.totals.estimatedRequests,
    cacheHits: snapshot.totals.cacheHits,
    errors: snapshot.totals.errors,
    inputTokens: snapshot.totals.inputTokens,
    outputTokens: snapshot.totals.outputTokens,
    thoughtTokens: snapshot.totals.thoughtTokens,
    cachedTokens: snapshot.totals.cachedTokens,
    toolUseTokens: snapshot.totals.toolUseTokens,
    totalTokens: snapshot.totals.totalTokens,
    estimatedCostUsd: snapshot.totals.estimatedCostUsd,
    estimatedCacheSavingsUsd: snapshot.totals.estimatedCacheSavingsUsd,
    groundingQueries: snapshot.limits.monthlyGroundingUsed,
  };
}

const NUMERIC_KEYS: Array<keyof UsageTotalsRecord> = [
  "requests",
  "reportedRequests",
  "estimatedRequests",
  "cacheHits",
  "errors",
  "inputTokens",
  "outputTokens",
  "thoughtTokens",
  "cachedTokens",
  "toolUseTokens",
  "totalTokens",
  "estimatedCostUsd",
  "estimatedCacheSavingsUsd",
  "groundingQueries",
];

function addTotals(base: UsageTotalsRecord, delta: UsageTotalsRecord): UsageTotalsRecord {
  const next = { ...base };
  for (const key of NUMERIC_KEYS) {
    next[key] = Math.max(0, (base[key] || 0) + (delta[key] || 0));
  }
  return next;
}

function diffTotals(current: UsageTotalsRecord, previous: UsageTotalsRecord): UsageTotalsRecord {
  const delta = emptyUsageTotals();
  for (const key of NUMERIC_KEYS) {
    delta[key] = Math.max(0, (current[key] || 0) - (previous[key] || 0));
  }
  return delta;
}

export function createEmptyUsageHistory(serverStartedAt = ""): PersistedUsageHistory {
  return {
    version: 1,
    serverStartedAt,
    lastServerTotals: emptyUsageTotals(),
    days: {},
    months: {},
    allTime: emptyUsageTotals(),
    updatedAt: new Date().toISOString(),
  };
}

export function mergeServerSnapshotIntoHistory(
  existing: PersistedUsageHistory | null,
  snapshot: ApiUsageSnapshot
): PersistedUsageHistory {
  const currentTotals = snapshotToTotals(snapshot);
  const base = existing && existing.version === 1 ? existing : createEmptyUsageHistory(snapshot.startedAt);
  const isSameServerSession = base.serverStartedAt === snapshot.startedAt;
  const delta = isSameServerSession
    ? diffTotals(currentTotals, base.lastServerTotals)
    : currentTotals;

  const days = { ...base.days };
  const months = { ...base.months };
  days[snapshot.dayKey] = addTotals(days[snapshot.dayKey] || emptyUsageTotals(), delta);
  months[snapshot.monthKey] = addTotals(months[snapshot.monthKey] || emptyUsageTotals(), delta);

  // Trim old daily buckets beyond 90 days to keep localStorage tiny
  const dayKeys = Object.keys(days).sort();
  while (dayKeys.length > 90) {
    const oldest = dayKeys.shift();
    if (oldest) delete days[oldest];
  }

  return {
    version: 1,
    serverStartedAt: snapshot.startedAt,
    lastServerTotals: currentTotals,
    days,
    months,
    allTime: addTotals(base.allTime, delta),
    updatedAt: snapshot.updatedAt,
  };
}

export function readStoredUsageHistory(): PersistedUsageHistory | null {
  try {
    const raw = localStorage.getItem(USAGE_HISTORY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedUsageHistory;
    if (!parsed || parsed.version !== 1 || !parsed.allTime || !parsed.days || !parsed.months) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredUsageHistory(history: PersistedUsageHistory): void {
  try {
    localStorage.setItem(USAGE_HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredUsageHistory(): void {
  try {
    localStorage.removeItem(USAGE_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
