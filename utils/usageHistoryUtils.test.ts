import test from "node:test";
import assert from "node:assert/strict";
import { createApiUsageTracker } from "./apiUsageUtils.ts";
import { mergeServerSnapshotIntoHistory } from "./usageHistoryUtils.ts";

test("mergeServerSnapshotIntoHistory avoids double counting within a session and accumulates across server restarts", () => {
  const t1 = Date.parse("2026-12-22T10:00:00Z");
  const server1 = createApiUsageTracker({ now: t1 });
  server1.record({ category: "web_search", inputTokens: 200, outputTokens: 50, now: t1 + 1000 });
  const snap1 = server1.getSnapshot({ now: t1 + 2000 });

  const h1 = mergeServerSnapshotIntoHistory(null, snap1);
  assert.equal(h1.allTime.totalTokens, 250);
  assert.equal(h1.days["2026-12-22"].totalTokens, 250);

  // Polling the exact same snapshot again must NOT double-count
  const h1Repeat = mergeServerSnapshotIntoHistory(h1, snap1);
  assert.equal(h1Repeat.allTime.totalTokens, 250);

  // More traffic on same server session adds only the delta
  server1.record({ category: "affect", inputTokens: 100, outputTokens: 20, now: t1 + 5000 });
  const snap2 = server1.getSnapshot({ now: t1 + 6000 });
  const h2 = mergeServerSnapshotIntoHistory(h1Repeat, snap2);
  assert.equal(h2.allTime.totalTokens, 370);
  assert.equal(h2.days["2026-12-22"].totalTokens, 370);

  // Simulated server restart (new startedAt) adds new server totals on top of saved history
  const t2 = Date.parse("2026-12-23T09:00:00Z");
  const server2 = createApiUsageTracker({ now: t2 });
  server2.record({ category: "live_voice", inputTokens: 500, outputTokens: 100, now: t2 + 1000 });
  const snap3 = server2.getSnapshot({ now: t2 + 2000 });
  const h3 = mergeServerSnapshotIntoHistory(h2, snap3);

  assert.equal(h3.allTime.totalTokens, 970);
  assert.equal(h3.days["2026-12-22"].totalTokens, 370);
  assert.equal(h3.days["2026-12-23"].totalTokens, 600);
  assert.equal(h3.months["2026-12"].totalTokens, 970);
});
