export type UsageCategory = "web_search" | "affect" | "pet_persona" | "live_voice";

export interface UsagePricingRates {
  googleSearchFreeMonthly: number;
  googleSearchCostPer1kUsd: number;
  dailyRequestLimitRef: number;
  webSearchPerMinuteLimit: number;
  affectPerMinuteLimit: number;
  webSearchFallbackCostUsd: number;
  urlContextExtraCostUsd: number;
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  affectFallbackCostUsd: number;
  petPersonaTurnCostUsd: number;
  liveVoiceTurnFallbackCostUsd: number;
  liveVoiceInputPer1mUsd: number;
  liveVoiceOutputPer1mUsd: number;
}

export const DEFAULT_USAGE_PRICING_RATES: UsagePricingRates = {
  googleSearchFreeMonthly: 5000,
  googleSearchCostPer1kUsd: 14.0,
  dailyRequestLimitRef: 1500,
  webSearchPerMinuteLimit: 12,
  affectPerMinuteLimit: 20,
  webSearchFallbackCostUsd: 0.0005,
  urlContextExtraCostUsd: 0.0004,
  inputCostPer1mUsd: 0.15,
  outputCostPer1mUsd: 0.6,
  affectFallbackCostUsd: 0.0001,
  petPersonaTurnCostUsd: 0.0008,
  liveVoiceTurnFallbackCostUsd: 0.0012,
  liveVoiceInputPer1mUsd: 0.5,
  liveVoiceOutputPer1mUsd: 2.0,
};

export interface ExtractedTokenCounts {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  toolUseTokens: number;
  totalTokens: number;
  reported: boolean;
}

export type ApiErrorCode = "quota_exceeded" | "billing_or_auth" | "rate_limited" | "timeout" | "error";

export interface ApiErrorRecord {
  category: UsageCategory;
  status: number;
  code: ApiErrorCode;
  message: string;
  at: string;
}

export interface CategoryUsageBucket {
  requests: number;
  reportedRequests: number;
  estimatedRequests: number;
  cacheHits: number;
  errors: number;
  quotaErrors: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  toolUseTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface ApiUsageSnapshot {
  startedAt: string;
  updatedAt: string;
  dayKey: string;
  monthKey: string;
  hasServerApiKey: boolean;
  totals: {
    requests: number;
    reportedRequests: number;
    estimatedRequests: number;
    cacheHits: number;
    errors: number;
    quotaErrors: number;
    inputTokens: number;
    outputTokens: number;
    thoughtTokens: number;
    cachedTokens: number;
    toolUseTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    estimatedCacheSavingsUsd: number;
  };
  categories: {
    web_search: CategoryUsageBucket & {
      urlReads: number;
      groundingQueriesMonthly: number;
      lastMinuteCount: number;
    };
    affect: CategoryUsageBucket & {
      lastMinuteCount: number;
    };
    pet_persona: CategoryUsageBucket;
    live_voice: CategoryUsageBucket & {
      sessions: number;
      turns: number;
    };
  };
  lastApiError: ApiErrorRecord | null;
  lastQuotaError: ApiErrorRecord | null;
  limits: {
    monthlyGroundingUsed: number;
    monthlyGroundingFree: number;
    monthlyGroundingRemaining: number;
    monthlyGroundingOverageQueries: number;
    monthlyGroundingOverageUsd: number;
    dailyRequestsUsed: number;
    dailyRequestsLimitRef: number;
    webSearchPerMinuteLimit: number;
    affectPerMinuteLimit: number;
  };
  rates: UsagePricingRates;
}

export interface UsageRecordOptions {
  category: UsageCategory;
  cacheHit?: boolean;
  error?: boolean;
  errorStatus?: number;
  errorMessage?: string;
  inputTokens?: number;
  outputTokens?: number;
  thoughtTokens?: number;
  cachedTokens?: number;
  toolUseTokens?: number;
  totalTokens?: number;
  urlCount?: number;
  groundingQueryCount?: number;
  newSession?: boolean;
  now?: number;
}

function getDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function getMonthKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

function makeBucket(): CategoryUsageBucket {
  return {
    requests: 0,
    reportedRequests: 0,
    estimatedRequests: 0,
    cacheHits: 0,
    errors: 0,
    quotaErrors: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    toolUseTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };
}

export function classifyApiError(status: number, rawMessage?: string): {
  code: ApiErrorCode;
  summary: string;
} {
  const msg = String(rawMessage || "").replace(/\s+/g, " ").trim();
  const isBillingOrQuotaExceeded =
    /exceeded your current quota|check your plan and billing|billing|insufficient.*credit|payment required|quota.*exceeded/i.test(
      msg
    );
  if (isBillingOrQuotaExceeded || status === 402) {
    return {
      code: "quota_exceeded",
      summary: "API quota or billing credits exceeded. Check your plan, credits, or billing tier.",
    };
  }
  if (status === 429 || /rate.?limit|resource_exhausted|too many requests|quota/i.test(msg)) {
    return {
      code: "rate_limited",
      summary: "API rate limit or quota window hit. Wait briefly or upgrade your tier.",
    };
  }
  if (status === 401 || status === 403 || /api.?key|permission.?denied|unauthorized|forbidden/i.test(msg)) {
    return {
      code: "billing_or_auth",
      summary: "API key permission or billing tier rejected this request.",
    };
  }
  if (status === 504 || /timeout|timed out|abort/i.test(msg)) {
    return {
      code: "timeout",
      summary: "The upstream request timed out.",
    };
  }
  return {
    code: "error",
    summary: msg ? msg.slice(0, 160) : "Upstream API request failed.",
  };
}

function toSafeNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

export function extractTokenCounts(raw: unknown): ExtractedTokenCounts {
  if (!raw || typeof raw !== "object") {
    return {
      inputTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      cachedTokens: 0,
      toolUseTokens: 0,
      totalTokens: 0,
      reported: false,
    };
  }
  const rec = raw as Record<string, unknown>;
  // Check streaming interaction.completed event wrapper (`event.interaction.usage`) as well as direct objects
  const nestedInteraction =
    rec.interaction && typeof rec.interaction === "object"
      ? (rec.interaction as Record<string, unknown>)
      : null;
  const source = nestedInteraction ?? rec;
  const usage =
    source.usageMetadata && typeof source.usageMetadata === "object"
      ? (source.usageMetadata as Record<string, unknown>)
      : source.usage && typeof source.usage === "object"
        ? (source.usage as Record<string, unknown>)
        : source;

  const inputTokens = toSafeNonNegInt(
    usage.promptTokenCount ?? usage.inputTokens ?? usage.input_tokens ?? usage.total_input_tokens
  );
  const outputTokens = toSafeNonNegInt(
    usage.candidatesTokenCount ??
      usage.responseTokenCount ??
      usage.outputTokens ??
      usage.output_tokens ??
      usage.total_output_tokens
  );
  const thoughtTokens = toSafeNonNegInt(
    usage.thoughtsTokenCount ?? usage.thoughtTokens ?? usage.thought_tokens ?? usage.total_thought_tokens
  );
  const cachedTokens = toSafeNonNegInt(
    usage.cachedContentTokenCount ?? usage.cachedTokens ?? usage.cached_tokens ?? usage.total_cached_tokens
  );
  const toolUseTokens = toSafeNonNegInt(
    usage.toolUsePromptTokenCount ?? usage.toolUseTokens ?? usage.tool_use_tokens ?? usage.total_tool_use_tokens
  );
  const rawTotal = toSafeNonNegInt(
    usage.totalTokenCount ?? usage.totalTokens ?? usage.total_tokens
  );
  const computedSum = inputTokens + outputTokens + thoughtTokens + toolUseTokens;
  const totalTokens = rawTotal > 0 ? rawTotal : computedSum;
  const reported =
    totalTokens > 0 ||
    inputTokens > 0 ||
    outputTokens > 0 ||
    thoughtTokens > 0 ||
    cachedTokens > 0 ||
    toolUseTokens > 0;

  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    cachedTokens,
    toolUseTokens,
    totalTokens,
    reported,
  };
}

export function addTokenCounts(
  target: CategoryUsageBucket,
  entry: UsageRecordOptions
): boolean {
  const inputTokens = toSafeNonNegInt(entry.inputTokens);
  const outputTokens = toSafeNonNegInt(entry.outputTokens);
  const thoughtTokens = toSafeNonNegInt(entry.thoughtTokens);
  const cachedTokens = toSafeNonNegInt(entry.cachedTokens);
  const toolUseTokens = toSafeNonNegInt(entry.toolUseTokens);
  const rawTotal = toSafeNonNegInt(entry.totalTokens);
  const totalTokens = rawTotal > 0 ? rawTotal : inputTokens + outputTokens + thoughtTokens + toolUseTokens;

  const hasReported =
    totalTokens > 0 ||
    inputTokens > 0 ||
    outputTokens > 0 ||
    thoughtTokens > 0 ||
    cachedTokens > 0 ||
    toolUseTokens > 0;

  if (hasReported) {
    target.reportedRequests += 1;
    target.inputTokens += inputTokens;
    target.outputTokens += outputTokens;
    target.thoughtTokens += thoughtTokens;
    target.cachedTokens += cachedTokens;
    target.toolUseTokens += toolUseTokens;
    target.totalTokens += totalTokens;
  } else {
    target.estimatedRequests += 1;
  }

  return hasReported;
}

export function formatUsdEstimate(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0.00";
  if (amount < 0.0001) return "<$0.0001";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(3)}`;
}

export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  return Math.round(count).toLocaleString();
}

export function computeUsageRatio(used: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  if (!Number.isFinite(used) || used <= 0) return 0;
  return Math.min(1, used / limit);
}

export function createApiUsageTracker(options?: {
  rates?: Partial<UsagePricingRates>;
  now?: number;
}) {
  const rates: UsagePricingRates = {
    ...DEFAULT_USAGE_PRICING_RATES,
    ...(options?.rates || {}),
  };

  let startedAtMs = options?.now ?? Date.now();
  let updatedAtMs = startedAtMs;
  let dayKey = getDayKey(startedAtMs);
  let monthKey = getMonthKey(startedAtMs);

  let dailyRequestsUsed = 0;
  let monthlyGroundingUsed = 0;
  let estimatedCacheSavingsUsd = 0;

  let webSearchTimestamps: number[] = [];
  let affectTimestamps: number[] = [];

  let webSearch = { ...makeBucket(), urlReads: 0 };
  let affect = makeBucket();
  let petPersona = makeBucket();
  let liveVoice = { ...makeBucket(), sessions: 0, turns: 0 };
  let lastApiError: ApiErrorRecord | null = null;
  let lastQuotaError: ApiErrorRecord | null = null;

  const recordErrorMeta = (target: CategoryUsageBucket, entry: UsageRecordOptions, now: number) => {
    target.errors += 1;
    const status = typeof entry.errorStatus === "number" && Number.isFinite(entry.errorStatus)
      ? Math.max(0, Math.round(entry.errorStatus))
      : 0;
    const classified = classifyApiError(status, entry.errorMessage);
    const recordObj: ApiErrorRecord = {
      category: entry.category,
      status,
      code: classified.code,
      message: classified.summary,
      at: new Date(now).toISOString(),
    };
    lastApiError = recordObj;
    if (
      classified.code === "quota_exceeded" ||
      classified.code === "rate_limited" ||
      classified.code === "billing_or_auth"
    ) {
      target.quotaErrors += 1;
      lastQuotaError = recordObj;
    }
  };

  const pruneWindow = (arr: number[], now: number) => {
    while (arr.length > 0 && now - arr[0] >= 60_000) {
      arr.shift();
    }
  };

  const rollPeriods = (now: number) => {
    const nextDay = getDayKey(now);
    if (nextDay !== dayKey) {
      dayKey = nextDay;
      dailyRequestsUsed = 0;
    }
    const nextMonth = getMonthKey(now);
    if (nextMonth !== monthKey) {
      monthKey = nextMonth;
      monthlyGroundingUsed = 0;
    }
  };

  const computeGroundingOverageUsd = (used: number): number => {
    const overage = Math.max(0, used - rates.googleSearchFreeMonthly);
    return (overage / 1000) * rates.googleSearchCostPer1kUsd;
  };

  const computeTokenCost = (
    inputTokens: number,
    outputTokens: number,
    thoughtTokens: number,
    toolUseTokens: number,
    inRate: number,
    outRate: number
  ): number => {
    return (
      ((inputTokens + toolUseTokens) / 1_000_000) * inRate +
      ((outputTokens + thoughtTokens) / 1_000_000) * outRate
    );
  };

  const record = (entry: UsageRecordOptions) => {
    const now = entry.now ?? Date.now();
    rollPeriods(now);
    updatedAtMs = now;

    if (entry.category === "web_search") {
      if (entry.cacheHit) {
        webSearch.cacheHits += 1;
        estimatedCacheSavingsUsd +=
          rates.webSearchFallbackCostUsd +
          rates.googleSearchCostPer1kUsd / 1000;
        return;
      }

      pruneWindow(webSearchTimestamps, now);
      webSearchTimestamps.push(now);
      dailyRequestsUsed += 1;
      webSearch.requests += 1;

      if (entry.error) {
        recordErrorMeta(webSearch, entry, now);
        return;
      }

      const urlCount = toSafeNonNegInt(entry.urlCount);
      if (urlCount > 0) {
        webSearch.urlReads += 1;
      }

      const prevGrounding = monthlyGroundingUsed;
      const addedGrounding = Math.max(1, toSafeNonNegInt(entry.groundingQueryCount));
      monthlyGroundingUsed += addedGrounding;
      const groundingDeltaUsd =
        computeGroundingOverageUsd(monthlyGroundingUsed) -
        computeGroundingOverageUsd(prevGrounding);

      const hasReported = addTokenCounts(webSearch, entry);
      const tokenCostUsd = hasReported
        ? computeTokenCost(
            toSafeNonNegInt(entry.inputTokens),
            toSafeNonNegInt(entry.outputTokens),
            toSafeNonNegInt(entry.thoughtTokens),
            toSafeNonNegInt(entry.toolUseTokens),
            rates.inputCostPer1mUsd,
            rates.outputCostPer1mUsd
          )
        : rates.webSearchFallbackCostUsd +
          (urlCount > 0 ? rates.urlContextExtraCostUsd : 0);

      webSearch.estimatedCostUsd += tokenCostUsd + groundingDeltaUsd;
      return;
    }

    if (entry.category === "affect") {
      if (entry.cacheHit) {
        affect.cacheHits += 1;
        estimatedCacheSavingsUsd += rates.affectFallbackCostUsd;
        return;
      }

      pruneWindow(affectTimestamps, now);
      affectTimestamps.push(now);
      dailyRequestsUsed += 1;
      affect.requests += 1;

      if (entry.error) {
        recordErrorMeta(affect, entry, now);
        return;
      }

      const hasReported = addTokenCounts(affect, entry);
      affect.estimatedCostUsd += hasReported
        ? computeTokenCost(
            toSafeNonNegInt(entry.inputTokens),
            toSafeNonNegInt(entry.outputTokens),
            toSafeNonNegInt(entry.thoughtTokens),
            toSafeNonNegInt(entry.toolUseTokens),
            rates.inputCostPer1mUsd,
            rates.outputCostPer1mUsd
          )
        : rates.affectFallbackCostUsd;
      return;
    }

    if (entry.category === "pet_persona") {
      if (entry.cacheHit) {
        petPersona.cacheHits += 1;
        return;
      }
      dailyRequestsUsed += 1;
      petPersona.requests += 1;
      if (entry.error) {
        recordErrorMeta(petPersona, entry, now);
        return;
      }
      const hasReported = addTokenCounts(petPersona, entry);
      petPersona.estimatedCostUsd += hasReported
        ? computeTokenCost(
            toSafeNonNegInt(entry.inputTokens),
            toSafeNonNegInt(entry.outputTokens),
            toSafeNonNegInt(entry.thoughtTokens),
            toSafeNonNegInt(entry.toolUseTokens),
            rates.inputCostPer1mUsd,
            rates.outputCostPer1mUsd
          )
        : rates.petPersonaTurnCostUsd;
      return;
    }

    if (entry.category === "live_voice") {
      if (entry.newSession) {
        liveVoice.sessions += 1;
        return;
      }
      dailyRequestsUsed += 1;
      liveVoice.requests += 1;
      liveVoice.turns += 1;
      if (entry.error) {
        recordErrorMeta(liveVoice, entry, now);
        return;
      }
      const hasReported = addTokenCounts(liveVoice, entry);
      liveVoice.estimatedCostUsd += hasReported
        ? computeTokenCost(
            toSafeNonNegInt(entry.inputTokens),
            toSafeNonNegInt(entry.outputTokens),
            toSafeNonNegInt(entry.thoughtTokens),
            toSafeNonNegInt(entry.toolUseTokens),
            rates.liveVoiceInputPer1mUsd,
            rates.liveVoiceOutputPer1mUsd
          )
        : rates.liveVoiceTurnFallbackCostUsd;
    }
  };

  const reset = (nowMs?: number) => {
    const now = nowMs ?? Date.now();
    startedAtMs = now;
    updatedAtMs = now;
    dayKey = getDayKey(now);
    monthKey = getMonthKey(now);
    dailyRequestsUsed = 0;
    monthlyGroundingUsed = 0;
    estimatedCacheSavingsUsd = 0;
    webSearchTimestamps = [];
    affectTimestamps = [];
    webSearch = { ...makeBucket(), urlReads: 0 };
    affect = makeBucket();
    petPersona = makeBucket();
    liveVoice = { ...makeBucket(), sessions: 0, turns: 0 };
    lastApiError = null;
    lastQuotaError = null;
  };

  const getSnapshot = (snapshotOpts?: { hasServerApiKey?: boolean; now?: number }): ApiUsageSnapshot => {
    const now = snapshotOpts?.now ?? Date.now();
    rollPeriods(now);
    pruneWindow(webSearchTimestamps, now);
    pruneWindow(affectTimestamps, now);

    const monthlyGroundingOverageQueries = Math.max(
      0,
      monthlyGroundingUsed - rates.googleSearchFreeMonthly
    );
    const monthlyGroundingOverageUsd = computeGroundingOverageUsd(monthlyGroundingUsed);

    const allBuckets = [webSearch, affect, petPersona, liveVoice];
    const sum = (key: keyof CategoryUsageBucket) =>
      allBuckets.reduce((acc, b) => acc + b[key], 0);

    return {
      startedAt: new Date(startedAtMs).toISOString(),
      updatedAt: new Date(updatedAtMs).toISOString(),
      dayKey,
      monthKey,
      hasServerApiKey: Boolean(snapshotOpts?.hasServerApiKey),
      totals: {
        requests: sum("requests"),
        reportedRequests: sum("reportedRequests"),
        estimatedRequests: sum("estimatedRequests"),
        cacheHits: sum("cacheHits"),
        errors: sum("errors"),
        quotaErrors: sum("quotaErrors"),
        inputTokens: sum("inputTokens"),
        outputTokens: sum("outputTokens"),
        thoughtTokens: sum("thoughtTokens"),
        cachedTokens: sum("cachedTokens"),
        toolUseTokens: sum("toolUseTokens"),
        totalTokens: sum("totalTokens"),
        estimatedCostUsd: sum("estimatedCostUsd"),
        estimatedCacheSavingsUsd,
      },
      categories: {
        web_search: {
          ...webSearch,
          groundingQueriesMonthly: monthlyGroundingUsed,
          lastMinuteCount: webSearchTimestamps.length,
        },
        affect: {
          ...affect,
          lastMinuteCount: affectTimestamps.length,
        },
        pet_persona: { ...petPersona },
        live_voice: { ...liveVoice },
      },
      lastApiError,
      lastQuotaError,
      limits: {
        monthlyGroundingUsed,
        monthlyGroundingFree: rates.googleSearchFreeMonthly,
        monthlyGroundingRemaining: Math.max(
          0,
          rates.googleSearchFreeMonthly - monthlyGroundingUsed
        ),
        monthlyGroundingOverageQueries,
        monthlyGroundingOverageUsd,
        dailyRequestsUsed,
        dailyRequestsLimitRef: rates.dailyRequestLimitRef,
        webSearchPerMinuteLimit: rates.webSearchPerMinuteLimit,
        affectPerMinuteLimit: rates.affectPerMinuteLimit,
      },
      rates,
    };
  };

  return { record, reset, getSnapshot };
}
