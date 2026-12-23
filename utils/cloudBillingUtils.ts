export interface CloudBillingConfig {
  projectId: string;
  dataset: string;
  table: string;
  serviceAccountJson: string;
}

export interface CloudBillingSkuRow {
  service: string;
  sku: string;
  grossCostUsd: number;
  creditsUsd: number;
  netCostUsd: number;
  usageAmount: number;
  usageUnit: string;
}

export interface CloudBillingResponse {
  configured: boolean;
  available: boolean;
  periodDays: number;
  currency: string;
  fetchedAt?: string;
  cached?: boolean;
  grossCostUsd?: number;
  creditsUsd?: number;
  netCostUsd?: number;
  skus?: CloudBillingSkuRow[];
  setupVars?: string[];
  error?: string;
}

const PROJECT_ID_REGEX = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET_ID_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,1023}$/;
const TABLE_ID_REGEX = /^[a-zA-Z0-9_$-]{1,1024}$/;

export function validateBigQueryIdentifiers(input: {
  projectId?: string;
  dataset?: string;
  table?: string;
}): { ok: true; projectId: string; dataset: string; table: string } | { ok: false; error: string } {
  const projectId = (input.projectId || "").trim();
  const dataset = (input.dataset || "").trim();
  const table = (input.table || "").trim();

  if (!PROJECT_ID_REGEX.test(projectId)) {
    return { ok: false, error: "Invalid GCP_BILLING_BQ_PROJECT identifier." };
  }
  if (!DATASET_ID_REGEX.test(dataset)) {
    return { ok: false, error: "Invalid GCP_BILLING_BQ_DATASET identifier." };
  }
  if (!TABLE_ID_REGEX.test(table)) {
    return { ok: false, error: "Invalid GCP_BILLING_BQ_TABLE identifier." };
  }

  return { ok: true, projectId, dataset, table };
}

export function readCloudBillingConfig(
  env: Readonly<Record<string, string | undefined>>
):
  | { configured: true; config: CloudBillingConfig }
  | { configured: false; missingVars: string[] } {
  const projectId = (env.GCP_BILLING_BQ_PROJECT || "").trim();
  const dataset = (env.GCP_BILLING_BQ_DATASET || "").trim();
  const table = (env.GCP_BILLING_BQ_TABLE || "").trim();
  const serviceAccountJson = (env.GCP_BILLING_SERVICE_ACCOUNT_JSON || "").trim();

  const missingVars: string[] = [];
  if (!projectId) missingVars.push("GCP_BILLING_BQ_PROJECT");
  if (!dataset) missingVars.push("GCP_BILLING_BQ_DATASET");
  if (!table) missingVars.push("GCP_BILLING_BQ_TABLE");
  if (!serviceAccountJson) missingVars.push("GCP_BILLING_SERVICE_ACCOUNT_JSON");

  if (missingVars.length > 0) {
    return { configured: false, missingVars };
  }

  return {
    configured: true,
    config: { projectId, dataset, table, serviceAccountJson },
  };
}

export function buildBillingExportQuery(params: {
  projectId: string;
  dataset: string;
  table: string;
}): string {
  const validated = validateBigQueryIdentifiers(params);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const fqn = `\`${validated.projectId}.${validated.dataset}.${validated.table}\``;
  return [
    "SELECT",
    "  service.description AS service,",
    "  sku.description AS sku,",
    "  ROUND(SUM(cost), 6) AS gross_cost,",
    "  ROUND(SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0)), 6) AS credits,",
    "  ROUND(SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) AS c), 0)), 6) AS net_cost,",
    "  ROUND(SUM(usage.amount), 4) AS usage_amount,",
    "  ANY_VALUE(usage.unit) AS usage_unit,",
    "  ANY_VALUE(currency) AS currency",
    `FROM ${fqn}`,
    "WHERE usage_start_time >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL @periodDays DAY)",
    "  AND service.description IN ('Generative Language API', 'Vertex AI')",
    "GROUP BY service, sku",
    "ORDER BY gross_cost DESC",
    "LIMIT 50",
  ].join("\n");
}

function toFiniteNumber(val: unknown): number {
  const n = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
  return Number.isFinite(n) ? n : 0;
}

export function parseBigQueryBillingRows(raw: unknown): {
  currency: string;
  grossCostUsd: number;
  creditsUsd: number;
  netCostUsd: number;
  skus: CloudBillingSkuRow[];
} {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { rows?: unknown }).rows)
      ? ((raw as { rows: Array<{ f?: Array<{ v?: unknown }> }> }).rows)
      : [];

  const skus: CloudBillingSkuRow[] = [];
  let grossCostUsd = 0;
  let creditsUsd = 0;
  let netCostUsd = 0;
  let currency = "USD";

  for (const row of rows) {
    const fields = Array.isArray(row?.f) ? row.f : [];
    const service = String(fields[0]?.v ?? "").trim() || "Unknown";
    const sku = String(fields[1]?.v ?? "").trim() || "Unknown SKU";
    const gross = toFiniteNumber(fields[2]?.v);
    const credits = toFiniteNumber(fields[3]?.v);
    const net = toFiniteNumber(fields[4]?.v);
    const usageAmount = toFiniteNumber(fields[5]?.v);
    const usageUnit = String(fields[6]?.v ?? "").trim();
    const rowCurrency = String(fields[7]?.v ?? "").trim();
    if (rowCurrency) currency = rowCurrency;

    grossCostUsd += gross;
    creditsUsd += credits;
    netCostUsd += net;
    skus.push({
      service,
      sku,
      grossCostUsd: gross,
      creditsUsd: credits,
      netCostUsd: net,
      usageAmount,
      usageUnit,
    });
  }

  return { currency, grossCostUsd, creditsUsd, netCostUsd, skus };
}

export function parseServiceAccountCredentials(rawJson: string): {
  ok: true;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
} | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const privateKey = typeof parsed.private_key === "string" ? parsed.private_key.replace(/\\n/g, "\n") : "";
    const tokenUri =
      typeof parsed.token_uri === "string" && parsed.token_uri.startsWith("https://")
        ? parsed.token_uri
        : "https://oauth2.googleapis.com/token";
    if (!clientEmail || !privateKey.includes("PRIVATE KEY")) {
      return { ok: false, error: "Invalid service account JSON credentials." };
    }
    return { ok: true, clientEmail, privateKey, tokenUri };
  } catch {
    return { ok: false, error: "GCP_BILLING_SERVICE_ACCOUNT_JSON is not valid JSON." };
  }
}
