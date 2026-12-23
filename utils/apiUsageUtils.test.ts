import test from "node:test";
import assert from "node:assert/strict";
import {
  computeUsageRatio,
  createApiUsageTracker,
  extractTokenCounts,
  formatTokenCount,
  formatUsdEstimate,
} from "./apiUsageUtils.ts";

test("createApiUsageTracker separates exact API-reported tokens from fallback estimates", () => {
  const tracker = createApiUsageTracker({
    now: Date.parse("2026-12-22T12:00:00Z"),
    rates: { googleSearchFreeMonthly: 2, googleSearchCostPer1kUsd: 14.0 },
  });

  // 1st web search: no token metadata returned -> counted as estimatedRequests
  tracker.record({
    category: "web_search",
    urlCount: 1,
    now: Date.parse("2026-12-22T12:00:10Z"),
  });
  // Cache hit
  tracker.record({
    category: "web_search",
    cacheHit: true,
    now: Date.parse("2026-12-22T12:00:15Z"),
  });
  // 2nd web search: exact reported tokens
  tracker.record({
    category: "web_search",
    inputTokens: 400,
    outputTokens: 120,
    thoughtTokens: 30,
    toolUseTokens: 50,
    now: Date.parse("2026-12-22T12:00:20Z"),
  });
  // 3rd web search: triggers overage charge ($0.014)
  tracker.record({
    category: "web_search",
    now: Date.parse("2026-12-22T12:00:25Z"),
  });

  tracker.record({
    category: "affect",
    inputTokens: 1000,
    outputTokens: 200,
    now: Date.parse("2026-12-22T12:00:30Z"),
  });
  tracker.record({ category: "live_voice", newSession: true, now: Date.parse("2026-12-22T12:00:32Z") });
  tracker.record({
    category: "live_voice",
    inputTokens: 800,
    outputTokens: 300,
    now: Date.parse("2026-12-22T12:00:35Z"),
  });
  tracker.record({ category: "pet_persona", now: Date.parse("2026-12-22T12:00:40Z") });

  const snap = tracker.getSnapshot({ hasServerApiKey: true, now: Date.parse("2026-12-22T12:00:45Z") });
  assert.equal(snap.totals.reportedRequests, 3);
  assert.equal(snap.totals.estimatedRequests, 3);
  assert.equal(snap.totals.inputTokens, 2200);
  assert.equal(snap.totals.outputTokens, 620);
  assert.equal(snap.totals.thoughtTokens, 30);
  assert.equal(snap.totals.toolUseTokens, 50);
  assert.equal(snap.totals.totalTokens, 2900);
  assert.equal(snap.categories.web_search.requests, 3);
  assert.equal(snap.categories.web_search.cacheHits, 1);
  assert.equal(snap.categories.web_search.urlReads, 1);
  assert.equal(snap.limits.monthlyGroundingOverageQueries, 1);
  assert.ok(Math.abs(snap.limits.monthlyGroundingOverageUsd - 0.014) < 1e-9);
});

test("createApiUsageTracker prunes 60s window and resets daily/monthly counters on rollover", () => {
  const start = Date.parse("2026-12-31T23:59:00Z");
  const tracker = createApiUsageTracker({ now: start });

  tracker.record({ category: "web_search", now: start + 1_000 });
  assert.equal(tracker.getSnapshot({ now: start + 20_000 }).categories.web_search.lastMinuteCount, 1);
  assert.equal(tracker.getSnapshot({ now: start + 65_000 }).categories.web_search.lastMinuteCount, 0);
  assert.equal(tracker.getSnapshot({ now: start + 65_000 }).limits.dailyRequestsUsed, 0);
  assert.equal(tracker.getSnapshot({ now: start + 65_000 }).limits.monthlyGroundingUsed, 0);

  tracker.reset(start + 70_000);
  const afterReset = tracker.getSnapshot({ now: start + 70_000 });
  assert.equal(afterReset.totals.requests, 0);
  assert.equal(afterReset.totals.totalTokens, 0);
});

test("extractTokenCounts reads usageMetadata, interaction.usage, and streaming interaction.completed events", () => {
  assert.deepEqual(
    extractTokenCounts({
      usageMetadata: {
        promptTokenCount: 120,
        candidatesTokenCount: 45,
        thoughtsTokenCount: 10,
        cachedContentTokenCount: 25,
        totalTokenCount: 175,
      },
    }),
    {
      inputTokens: 120,
      outputTokens: 45,
      thoughtTokens: 10,
      cachedTokens: 25,
      toolUseTokens: 0,
      totalTokens: 175,
      reported: true,
    }
  );
  assert.deepEqual(
    extractTokenCounts({
      event_type: "interaction.completed",
      interaction: {
        usage: {
          total_input_tokens: 80,
          total_output_tokens: 20,
          total_thought_tokens: 5,
          total_tool_use_tokens: 15,
        },
      },
    }),
    {
      inputTokens: 80,
      outputTokens: 20,
      thoughtTokens: 5,
      cachedTokens: 0,
      toolUseTokens: 15,
      totalTokens: 120,
      reported: true,
    }
  );
  assert.equal(extractTokenCounts(null).reported, false);
});

test("formatUsdEstimate, formatTokenCount, and computeUsageRatio format edge cases safely", () => {
  assert.equal(formatUsdEstimate(0), "$0.00");
  assert.equal(formatUsdEstimate(0.00001), "<$0.0001");
  assert.equal(formatUsdEstimate(0.0012), "$0.0012");
  assert.equal(formatUsdEstimate(0.025), "$0.025");
  assert.equal(formatTokenCount(0), "0");
  assert.equal(formatTokenCount(12345), "12,345");
  assert.equal(computeUsageRatio(250, 1000), 0.25);
  assert.equal(computeUsageRatio(5000, 1000), 1);
  assert.equal(computeUsageRatio(10, 0), 0);
});
