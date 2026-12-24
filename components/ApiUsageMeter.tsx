import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Cloud,
  ExternalLink,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  computeUsageRatio,
  formatTokenCount,
  formatUsdEstimate,
  type ApiUsageSnapshot,
} from '../utils/apiUsageUtils';
import type { CloudBillingResponse } from '../utils/cloudBillingUtils';
import {
  clearStoredUsageHistory,
  emptyUsageTotals,
  mergeServerSnapshotIntoHistory,
  readStoredUsageHistory,
  writeStoredUsageHistory,
  type PersistedUsageHistory,
  type UsageTotalsRecord,
} from '../utils/usageHistoryUtils';

interface ApiUsageMeterProps {
  isOpen: boolean;
}

type HistoryTab = 'today' | 'month' | 'all_time';

function getProgressValueClass(ratio: number): string {
  if (ratio >= 0.9) return '[&::-webkit-progress-value]:bg-red-400 [&::-moz-progress-bar]:bg-red-400';
  if (ratio >= 0.7) return '[&::-webkit-progress-value]:bg-amber-400 [&::-moz-progress-bar]:bg-amber-400';
  return '[&::-webkit-progress-value]:bg-cyan-400 [&::-moz-progress-bar]:bg-cyan-400';
}

function formatCategoryTokens(tokens: number, estimatedCount: number): string {
  if (tokens > 0 && estimatedCount > 0) {
    return `${formatTokenCount(tokens)} tok (+${estimatedCount} est.)`;
  }
  if (tokens > 0) {
    return `${formatTokenCount(tokens)} tok`;
  }
  if (estimatedCount > 0) {
    return `${estimatedCount} est.`;
  }
  return '0 tok';
}

function getActiveTotals(
  tab: HistoryTab,
  snapshot: ApiUsageSnapshot | null,
  history: PersistedUsageHistory | null
): UsageTotalsRecord {
  if (!history || !snapshot) return emptyUsageTotals();
  if (tab === 'today') return history.days[snapshot.dayKey] || emptyUsageTotals();
  if (tab === 'month') return history.months[snapshot.monthKey] || emptyUsageTotals();
  return history.allTime;
}

export const ApiUsageMeter: React.FC<ApiUsageMeterProps> = ({ isOpen }) => {
  const [snapshot, setSnapshot] = useState<ApiUsageSnapshot | null>(null);
  const [history, setHistory] = useState<PersistedUsageHistory | null>(() =>
    readStoredUsageHistory()
  );
  const [activeTab, setActiveTab] = useState<HistoryTab>('all_time');
  const [cloudBilling, setCloudBilling] = useState<CloudBillingResponse | null>(null);
  const [billingDays, setBillingDays] = useState<7 | 30 | 90>(30);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRates, setShowRates] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const fetchUsage = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/usage', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as ApiUsageSnapshot;
      setSnapshot(data);
      setHistory((prev) => {
        const merged = mergeServerSnapshotIntoHistory(prev ?? readStoredUsageHistory(), data);
        writeStoredUsageHistory(merged);
        return merged;
      });
      setError(null);
    } catch {
      if (!silent) {
        setError('Unable to load usage data.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const fetchCloudBilling = useCallback(async (days: 7 | 30 | 90) => {
    try {
      const res = await fetch(`/api/usage/cloud-billing?days=${days}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as CloudBillingResponse | null;
      if (data && typeof data === 'object') {
        setCloudBilling(data);
      }
    } catch {
      // Leave previous billing state untouched on transient failure
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchUsage(false);
    void fetchCloudBilling(billingDays);
    const id = window.setInterval(() => {
      void fetchUsage(true);
    }, 10_000);
    return () => window.clearInterval(id);
  }, [isOpen, billingDays, fetchUsage, fetchCloudBilling]);

  const handleReset = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/usage/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as ApiUsageSnapshot;
      clearStoredUsageHistory();
      const freshHistory = mergeServerSnapshotIntoHistory(null, data);
      writeStoredUsageHistory(freshHistory);
      setSnapshot(data);
      setHistory(freshHistory);
      setConfirmReset(false);
      setError(null);
    } catch {
      setError('Could not reset counters.');
    } finally {
      setLoading(false);
    }
  }, []);

  const activeTotals = getActiveTotals(activeTab, snapshot, history);
  const monthGroundingUsed =
    snapshot && history
      ? Math.max(
          snapshot.limits.monthlyGroundingUsed,
          history.months[snapshot.monthKey]?.groundingQueries || 0
        )
      : snapshot?.limits.monthlyGroundingUsed || 0;
  const groundingRatio = snapshot
    ? computeUsageRatio(monthGroundingUsed, snapshot.limits.monthlyGroundingFree)
    : 0;
  const dailyUsed =
    snapshot && history
      ? Math.max(
          snapshot.limits.dailyRequestsUsed,
          history.days[snapshot.dayKey]?.requests || 0
        )
      : snapshot?.limits.dailyRequestsUsed || 0;
  const dailyRatio = snapshot
    ? computeUsageRatio(dailyUsed, snapshot.limits.dailyRequestsLimitRef)
    : 0;

  return (
    <div className="pt-6 border-t border-white/10">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
          <BarChart3 size={12} />
          <span>API Usage &amp; Account Totals</span>
        </div>
        <button
          type="button"
          onClick={() => {
            void fetchUsage(false);
            void fetchCloudBilling(billingDays);
          }}
          disabled={loading}
          aria-label="Refresh API usage"
          className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:text-cyan-300 hover:border-cyan-400/30 transition disabled:opacity-40"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {error && (
        <div className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] font-mono text-red-300">
          {error}
        </div>
      )}

      {snapshot && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          {snapshot.lastQuotaError && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/15 p-3 space-y-2 text-[10px] font-mono">
              <div className="flex items-start gap-2 text-red-200 font-semibold">
                <AlertTriangle size={13} className="shrink-0 mt-0.5 text-red-300" />
                <span>
                  {snapshot.lastQuotaError.code === 'quota_exceeded'
                    ? 'Quota / Billing Limit Reached'
                    : snapshot.lastQuotaError.code === 'billing_or_auth'
                      ? 'Billing or API Key Issue'
                      : 'Rate Limit Reached'}
                  {snapshot.lastQuotaError.status > 0 ? ` (HTTP ${snapshot.lastQuotaError.status})` : ''}
                </span>
              </div>
              <div className="text-red-100/85 leading-relaxed">
                {snapshot.lastQuotaError.message}{' '}
                <span className="text-red-100/70">
                  Last hit on {snapshot.lastQuotaError.category.replace('_', ' ')} ({snapshot.totals.quotaErrors} quota/billing {snapshot.totals.quotaErrors === 1 ? 'error' : 'errors'} this session). Google does not expose remaining credit balance directly here unless BigQuery Billing Export is linked.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="https://aistudio.google.com/rate-limit"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300/35 bg-red-500/20 px-2 py-1 text-[9px] text-red-100 hover:bg-red-500/30 transition"
                >
                  Rate Limits <ExternalLink size={10} />
                </a>
                <a
                  href="https://console.cloud.google.com/billing"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-[9px] text-white/85 hover:bg-white/15 transition"
                >
                  Check Billing <ExternalLink size={10} />
                </a>
              </div>
            </div>
          )}

          {/* Persistent scope tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/50 p-1 border border-white/5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'month', label: 'Month' },
                { id: 'all_time', label: 'All-Time' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg py-1.5 text-[10px] font-mono uppercase tracking-wider transition ${
                  activeTab === tab.id
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 font-semibold'
                    : 'text-white/50 hover:text-white/80 border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/5 bg-black/40 p-2.5">
              <div className="text-[9px] font-mono uppercase tracking-wider text-white/45">
                API Tokens
              </div>
              <div className="mt-1 text-sm font-mono font-bold text-white">
                {formatTokenCount(activeTotals.totalTokens)}
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/40 p-2.5">
              <div className="text-[9px] font-mono uppercase tracking-wider text-white/45">
                Est. Cost
              </div>
              <div className="mt-1 text-sm font-mono font-bold text-cyan-300">
                {formatUsdEstimate(activeTotals.estimatedCostUsd)}
              </div>
            </div>
            <div className="rounded-xl border border-white/5 bg-black/40 p-2.5">
              <div className="text-[9px] font-mono uppercase tracking-wider text-white/45">
                Saved
              </div>
              <div className="mt-1 text-sm font-mono font-bold text-emerald-300">
                {formatUsdEstimate(activeTotals.estimatedCacheSavingsUsd)}
              </div>
            </div>
          </div>

          {/* Exact token counts reported by the Gemini API */}
          <div className="rounded-xl border border-white/5 bg-black/40 p-2.5 space-y-1.5 text-[10px] font-mono">
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/60 uppercase tracking-wider">Saved Exact Tokens</span>
              <span className="text-cyan-300">
                {activeTotals.reportedRequests} exact · {activeTotals.estimatedRequests} est.
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-white/75">
              <div className="flex justify-between">
                <span className="text-white/45">Input</span>
                <span>{formatTokenCount(activeTotals.inputTokens)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/45">Output</span>
                <span>{formatTokenCount(activeTotals.outputTokens)}</span>
              </div>
              {activeTotals.thoughtTokens > 0 && (
                <div className="flex justify-between">
                  <span className="text-white/45">Thought</span>
                  <span>{formatTokenCount(activeTotals.thoughtTokens)}</span>
                </div>
              )}
              {activeTotals.toolUseTokens > 0 && (
                <div className="flex justify-between">
                  <span className="text-white/45">Tool use</span>
                  <span>{formatTokenCount(activeTotals.toolUseTokens)}</span>
                </div>
              )}
              {activeTotals.cachedTokens > 0 && (
                <div className="flex justify-between">
                  <span className="text-white/45">Cached</span>
                  <span>{formatTokenCount(activeTotals.cachedTokens)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Grounding quota bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-white/65">Search Grounding (Monthly)</span>
              <span className="text-white/85">
                {monthGroundingUsed.toLocaleString()} /{' '}
                {snapshot.limits.monthlyGroundingFree.toLocaleString()} free
              </span>
            </div>
            <progress
              max={100}
              value={Math.round(groundingRatio * 100)}
              aria-label="Monthly search grounding quota usage"
              className={`block h-2 w-full appearance-none overflow-hidden rounded-full bg-white/10 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-300 ${getProgressValueClass(groundingRatio)}`}
            />
            <div className={`text-[10px] font-mono ${snapshot.categories.web_search.quotaErrors > 0 ? 'text-red-300' : 'text-white/40'}`}>
              {snapshot.categories.web_search.quotaErrors > 0
                ? `Blocked by real API quota/billing error (${snapshot.categories.web_search.quotaErrors}×) · Local counter may be below Google tier cap`
                : `${Math.max(0, snapshot.limits.monthlyGroundingFree - monthGroundingUsed).toLocaleString()} est. left (Paid Tier ref.)`}{' '}
              · {snapshot.categories.web_search.lastMinuteCount}/
              {snapshot.limits.webSearchPerMinuteLimit} this min
            </div>
          </div>

          {/* Daily requests reference bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-white/65">Daily Requests (Ref. Cap)</span>
              <span className="text-white/85">
                {dailyUsed.toLocaleString()} / {snapshot.limits.dailyRequestsLimitRef.toLocaleString()}
              </span>
            </div>
            <progress
              max={100}
              value={Math.round(dailyRatio * 100)}
              aria-label="Daily request reference quota usage"
              className={`block h-2 w-full appearance-none overflow-hidden rounded-full bg-white/10 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-300 ${getProgressValueClass(dailyRatio)}`}
            />
          </div>

          {/* Current session breakdown rows */}
          <div className="space-y-1.5 pt-2 border-t border-white/10 text-[10px] font-mono">
            <div className="text-[9px] uppercase tracking-wider text-white/40">
              This Server Session
            </div>
            <div className="flex items-center justify-between gap-2 text-white/75">
              <span>Live Voice ({snapshot.categories.live_voice.turns})</span>
              <span className="text-right">
                {formatCategoryTokens(
                  snapshot.categories.live_voice.totalTokens,
                  snapshot.categories.live_voice.estimatedRequests
                )}{' '}
                · {formatUsdEstimate(snapshot.categories.live_voice.estimatedCostUsd)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-white/75">
              <span>
                Web Search ({snapshot.categories.web_search.requests} ·{' '}
                {snapshot.categories.web_search.cacheHits}c)
              </span>
              <span className="text-right">
                {formatCategoryTokens(
                  snapshot.categories.web_search.totalTokens,
                  snapshot.categories.web_search.estimatedRequests
                )}{' '}
                · {formatUsdEstimate(snapshot.categories.web_search.estimatedCostUsd)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-white/75">
              <span>
                Affect ({snapshot.categories.affect.requests} ·{' '}
                {snapshot.categories.affect.cacheHits}c)
              </span>
              <span className="text-right">
                {formatCategoryTokens(
                  snapshot.categories.affect.totalTokens,
                  snapshot.categories.affect.estimatedRequests
                )}{' '}
                · {formatUsdEstimate(snapshot.categories.affect.estimatedCostUsd)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-white/75">
              <span>Pet Persona ({snapshot.categories.pet_persona.requests})</span>
              <span className="text-right">
                {formatCategoryTokens(
                  snapshot.categories.pet_persona.totalTokens,
                  snapshot.categories.pet_persona.estimatedRequests
                )}{' '}
                · {formatUsdEstimate(snapshot.categories.pet_persona.estimatedCostUsd)}
              </span>
            </div>
            {snapshot.totals.errors > 0 && (
              <div className="flex items-center justify-between gap-2 text-amber-300/90 pt-1">
                <span>Failed API Calls</span>
                <span>
                  {snapshot.totals.errors} total
                  {snapshot.totals.quotaErrors > 0 ? ` (${snapshot.totals.quotaErrors} quota/billing)` : ''}
                </span>
              </div>
            )}
          </div>

          {/* Account-wide Google Cloud Billing Export (BigQuery) */}
          <div className="pt-2.5 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-300/90">
                <Cloud size={12} />
                <span>Account-Wide Cloud Billing</span>
              </div>
              {cloudBilling?.configured && (
                <div className="flex gap-1">
                  {([7, 30, 90] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setBillingDays(d)}
                      className={`rounded px-1.5 py-0.5 text-[9px] font-mono border transition ${
                        billingDays === d
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                          : 'border-white/10 text-white/45 hover:text-white/80'
                      }`}
                    >
                      {d}d
                    </button>
                  ))}
                </div>
              )}
            </div>

            {cloudBilling?.configured && cloudBilling.available ? (
              <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/5 p-2.5 space-y-2 text-[10px] font-mono">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-[9px] text-white/45">Gross</div>
                    <div className="font-bold text-white">
                      {formatUsdEstimate(cloudBilling.grossCostUsd || 0)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-white/45">Credits</div>
                    <div className="font-bold text-emerald-300">
                      {formatUsdEstimate(Math.abs(cloudBilling.creditsUsd || 0))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-white/45">Net</div>
                    <div className="font-bold text-cyan-300">
                      {formatUsdEstimate(cloudBilling.netCostUsd || 0)}
                    </div>
                  </div>
                </div>
                {cloudBilling.skus && cloudBilling.skus.length > 0 ? (
                  <div className="space-y-1 pt-1.5 border-t border-white/10 max-h-28 overflow-y-auto">
                    {cloudBilling.skus.slice(0, 6).map((sku) => (
                      <div
                        key={`${sku.service}:${sku.sku}`}
                        className="flex items-center justify-between gap-2 text-[9px] text-white/70"
                      >
                        <span className="truncate">{sku.sku}</span>
                        <span className="shrink-0 text-white/90">
                          {formatUsdEstimate(sku.netCostUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[9px] text-white/45">
                    No Gemini billing rows found in the last {cloudBilling.periodDays} days.
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-black/40 p-2.5 space-y-2 text-[10px] font-mono text-white/60">
                <div>
                  {cloudBilling?.error
                    ? cloudBilling.error
                    : 'To pull exact totals across all apps and past months, link your BigQuery Billing Export using server environment variables.'}
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="https://aistudio.google.com/usage"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-[9px] text-cyan-200 hover:bg-cyan-500/20 transition"
                  >
                    AI Studio Usage <ExternalLink size={10} />
                  </a>
                  <a
                    href="https://console.cloud.google.com/billing"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[9px] text-white/75 hover:bg-white/10 transition"
                  >
                    Cloud Billing <ExternalLink size={10} />
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Setup & billing notes toggle */}
          <div className="pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => setShowRates((prev) => !prev)}
              className="flex w-full items-center justify-between text-[10px] font-mono text-white/50 hover:text-cyan-300 transition"
            >
              <span>BigQuery setup &amp; tracking notes</span>
              {showRates ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
            {showRates && (
              <div className="mt-2 space-y-1.5 rounded-xl bg-black/40 p-2.5 text-[10px] font-mono leading-relaxed text-white/55">
                <div>
                  Cattech totals (Today / Month / All-Time) are saved in your browser so exact token counts survive reloads and server restarts without double-counting.
                </div>
                <div>
                  For full account totals: enable Cloud Billing Export to BigQuery in Google Cloud Console, grant a read-only service account BigQuery Data Viewer + Job User, and set these server variables in your environment (never in the UI):
                </div>
                <div className="text-cyan-300/80 break-all">
                  GCP_BILLING_BQ_PROJECT, GCP_BILLING_BQ_DATASET, GCP_BILLING_BQ_TABLE, GCP_BILLING_SERVICE_ACCOUNT_JSON
                </div>
              </div>
            )}
          </div>

          {/* Reset */}
          <div className="pt-1 flex gap-2">
            {confirmReset ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleReset()}
                  disabled={loading}
                  className="flex-1 rounded-xl border border-amber-500/40 bg-amber-500/20 py-2 text-[10px] font-mono font-bold uppercase tracking-wider text-amber-200 hover:bg-amber-500/30 transition"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[10px] font-mono uppercase text-white/70 hover:bg-white/10 transition"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 py-2 text-[10px] font-mono uppercase tracking-wider text-white/60 hover:bg-white/10 hover:text-white transition"
              >
                <RotateCcw size={11} />
                Reset Saved &amp; Live Counters
              </button>
            )}
          </div>
        </div>
      )}

      {!snapshot && !error && (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-center text-[11px] font-mono text-white/45">
          Loading usage meter...
        </div>
      )}
    </div>
  );
};
