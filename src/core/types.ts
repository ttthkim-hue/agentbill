export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'aws_bedrock'
  | 'deepseek'
  | 'xai'
  | 'mistral'
  | 'unknown';

export type InputSourceFormat =
  | 'openai_csv'
  | 'anthropic_csv'
  | 'gcp_gemini_csv'
  | 'aws_bedrock_csv'
  | 'generic_csv'
  | 'json_logs'
  | 'pdf_invoice';

export interface UsageRecord {
  id: string;
  timestamp: string; // ISO-8601 UTC or YYYY-MM-DDTHH:00:00Z
  date: string; // YYYY-MM-DD
  hourBucket: string; // YYYY-MM-DD HH:00
  provider: ProviderId;
  model: string;
  normalizedModel: string;
  client: string; // project / workspace / api_key / client_id
  apiKey: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  billedUsd: number | null; // null if source CSV only provided tokens
  recalculatedUsd: number;
  effectiveUsd: number; // billedUsd ?? recalculatedUsd
  deltaUsd: number; // billedUsd - recalculatedUsd (0 if billedUsd is null)
  sourceFile: string;
  sourceFormat: InputSourceFormat;
}

export interface DailySpendPoint {
  date: string;
  spendUsd: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  zScore: number;
  isAnomaly: boolean;
  expectedBaselineUsd: number;
  excessUsd: number;
  topModel: string;
  topClient: string;
}

export type RootCauseCode =
  | 'RUNAWAY_AGENT_LOOP'
  | 'CACHE_MISS_STORM'
  | 'MODEL_OVERPROVISIONING'
  | 'BILLING_OVERCHARGE_DELTA'
  | 'UNEXPECTED_SPIKE';

export interface AnomalyIncident {
  id: string;
  date: string;
  severity: 'critical' | 'high' | 'medium';
  rootCause: RootCauseCode;
  title: string;
  detail: string;
  actualUsd: number;
  expectedUsd: number;
  excessUsd: number;
  zScore: number;
  topProvider: ProviderId;
  topModel: string;
  topClient: string;
  topApiKey: string;
  requests: number;
  disputeEligible: boolean;
  recommendedFix: string;
}

export interface ProviderBreakdown {
  provider: ProviderId;
  spendUsd: number;
  recalculatedUsd: number;
  deltaUsd: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  sharePct: number;
}

export interface ModelBreakdown {
  provider: ProviderId;
  model: string;
  spendUsd: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  avgOutputPerReq: number;
  downgradeTarget: string | null;
  potentialRouteSavingsUsd: number;
}

export interface OptimizationOptions {
  targetCacheHitRatePct: number; // e.g. 60%
  simpleCallRoutingPct: number; // e.g. 50% of short-output flagship calls routed to mini/flash/haiku
  enableCircuitBreaker: boolean;
}

export interface OptimizationSimulation {
  currentTotalUsd: number;
  cacheSavingsUsd: number;
  routingSavingsUsd: number;
  circuitBreakerSavingsUsd: number;
  totalProjectedSavingsUsd: number;
  optimizedTotalUsd: number;
  savingsPct: number;
  annualizedSavingsUsd: number;
  guardrailTsCode: string;
  litellmYamlConfig: string;
  n8nCodeNodeJson: string;
}

export interface ForensicReport {
  generatedAtUtc: string;
  auditHash: string;
  sourceFiles: { name: string; format: InputSourceFormat; rowCount: number }[];
  dateRange: { start: string; end: string; days: number };
  totalRecords: number;
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalBilledUsd: number;
  totalRecalculatedUsd: number;
  reconciliationDeltaUsd: number;
  baselineDailyMedianUsd: number;
  baselineDailyMadUsd: number;
  totalExcessAnomalyUsd: number;
  overallCacheHitPct: number;
  dailySeries: DailySpendPoint[];
  incidents: AnomalyIncident[];
  providers: ProviderBreakdown[];
  models: ModelBreakdown[];
  clients: string[];
  disputeLetterText: string;
  records: UsageRecord[];
}

export interface AgencyProfile {
  agencyName: string;
  agencyEmail: string;
  agencyAddress: string;
  taxId: string;
  currency: 'USD' | 'KRW' | 'EUR';
  fxRateFromUsd: number; // 1 for USD, e.g. 1380 for KRW
  defaultMarkupPct: number; // e.g. 100 means 2.0x (100% markup)
  defaultRetainerUsd: number;
  taxRatePct: number;
  hideRawApiCost: boolean; // true = show bundled "AI Platform & Compute Usage" instead of raw API + Markup lines
  paymentTerms: string;
}

export interface ClientBillingOverride {
  clientId: string;
  displayName: string;
  clientEmail: string;
  markupPct: number;
  retainerUsd: number;
  taxRatePct: number;
  invoiceNumber: string;
  dueDate: string;
}

export interface ClientInvoiceLine {
  description: string;
  provider: ProviderId;
  model: string;
  requests: number;
  totalTokens: number;
  rawCostUsd: number;
  billedUsd: number;
}

export interface ClientInvoice {
  clientId: string;
  displayName: string;
  clientEmail: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  periodStart: string;
  periodEnd: string;
  rawApiCostUsd: number;
  markupPct: number;
  markupAmountUsd: number;
  retainerUsd: number;
  subtotalUsd: number;
  taxRatePct: number;
  taxAmountUsd: number;
  totalDueUsd: number;
  effectiveMarginPct: number;
  totalRequests: number;
  totalTokens: number;
  lines: ClientInvoiceLine[];
}
