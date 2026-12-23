import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBillingExportQuery,
  parseBigQueryBillingRows,
  parseServiceAccountCredentials,
  readCloudBillingConfig,
  validateBigQueryIdentifiers,
} from "./cloudBillingUtils.ts";

test("validateBigQueryIdentifiers accepts valid identifiers and rejects injection attempts", () => {
  assert.equal(
    validateBigQueryIdentifiers({
      projectId: "my-gemini-proj-1",
      dataset: "billing_export",
      table: "gcp_billing_export_v1_012345",
    }).ok,
    true
  );

  assert.equal(
    validateBigQueryIdentifiers({
      projectId: "my-proj; DROP TABLE x",
      dataset: "billing_export",
      table: "t1",
    }).ok,
    false
  );
  assert.equal(
    validateBigQueryIdentifiers({
      projectId: "valid-project-1",
      dataset: "billing`export",
      table: "t1",
    }).ok,
    false
  );
});

test("readCloudBillingConfig lists all missing env vars", () => {
  const missing = readCloudBillingConfig({ GCP_BILLING_BQ_PROJECT: "my-proj-1" });
  assert.equal(missing.configured, false);
  if (!missing.configured) {
    assert.deepEqual(missing.missingVars, [
      "GCP_BILLING_BQ_DATASET",
      "GCP_BILLING_BQ_TABLE",
      "GCP_BILLING_SERVICE_ACCOUNT_JSON",
    ]);
  }
});

test("buildBillingExportQuery produces parameterized read-only SQL", () => {
  const sql = buildBillingExportQuery({
    projectId: "my-gemini-proj-1",
    dataset: "billing_export",
    table: "gcp_billing_export_v1_ABC",
  });
  assert.match(sql, /`my-gemini-proj-1\.billing_export\.gcp_billing_export_v1_ABC`/);
  assert.match(sql, /INTERVAL @periodDays DAY/);
  assert.match(sql, /'Generative Language API'/);
});

test("parseBigQueryBillingRows sums gross, credits, and net costs safely", () => {
  const parsed = parseBigQueryBillingRows({
    rows: [
      {
        f: [
          { v: "Generative Language API" },
          { v: "Gemini Flash Input Tokens" },
          { v: "1.25" },
          { v: "-0.25" },
          { v: "1.00" },
          { v: "500000" },
          { v: "tokens" },
          { v: "USD" },
        ],
      },
      {
        f: [
          { v: "Generative Language API" },
          { v: "Google Search Grounding" },
          { v: "0.70" },
          { v: "0" },
          { v: "0.70" },
          { v: "50" },
          { v: "requests" },
          { v: "USD" },
        ],
      },
    ],
  });
  assert.equal(parsed.currency, "USD");
  assert.ok(Math.abs(parsed.grossCostUsd - 1.95) < 1e-6);
  assert.ok(Math.abs(parsed.creditsUsd - -0.25) < 1e-6);
  assert.ok(Math.abs(parsed.netCostUsd - 1.7) < 1e-6);
  assert.equal(parsed.skus.length, 2);
});

test("parseServiceAccountCredentials validates JSON structure", () => {
  assert.equal(parseServiceAccountCredentials("not-json").ok, false);
  assert.equal(parseServiceAccountCredentials("{}").ok, false);
  const ok = parseServiceAccountCredentials(
    JSON.stringify({
      client_email: "reader@my-proj.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n",
    })
  );
  assert.equal(ok.ok, true);
});
