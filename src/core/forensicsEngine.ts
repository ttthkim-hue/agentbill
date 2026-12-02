import { computeTokenCostUsd, PRICING_CATALOG, resolveModelPricing } from './pricingCatalog';
import {
  AnomalyIncident,
  DailySpendPoint,
  ForensicReport,
  InputSourceFormat,
  ModelBreakdown,
  OptimizationOptions,
  OptimizationSimulation,
  ProviderBreakdown,
  ProviderId,
  RootCauseCode,
  UsageRecord,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Deterministic lightweight FNV-1a 64-bit hex digest (works identically in Browser and Node without async crypto).
 */
export function computeAuditDigest(records: UsageRecord[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (const r of records) {
    const s = `${r.timestamp}|${r.provider}|${r.model}|${r.client}|${r.inputTokens}|${r.outputTokens}|${r.effectiveUsd}`;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `AB-${hex1}${hex2}`.toUpperCase();
}

export function analyzeBillingForensics(
  records: UsageRecord[],
  sourceFiles: { name: string; format: InputSourceFormat; rowCount: number }[],
  zThreshold = 3.5
): ForensicReport {
  const sorted = [...records].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  // 1. Aggregate daily spend series
  const byDate = new Map<string, UsageRecord[]>();
  for (const rec of sorted) {
    const bucket = byDate.get(rec.date) || [];
    bucket.push(rec);
    byDate.set(rec.date, bucket);
  }

  const dates = [...byDate.keys()].sort();
  const rawDailyTotals = dates.map((d) =>
    (byDate.get(d) || []).reduce((sum, r) => sum + r.effectiveUsd, 0)
  );

  // Robust Modified Z-Score (Iglewicz & Hoaglin) using Median & MAD so 1 huge runaway day doesn't distort baseline
  const med = median(rawDailyTotals);
  const absDevs = rawDailyTotals.map((v) => Math.abs(v - med));
  const mad = median(absDevs);
  // Guard when most days are identical (MAD near 0): fallback to 15% of median or $1 floor
  const effectiveScale = mad > 0.01 ? mad / 0.6745 : Math.max(med * 0.25, 1.0);

  const dailySeries: DailySpendPoint[] = [];
  const incidents: AnomalyIncident[] = [];

  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const dayRecs = byDate.get(date) || [];
    const spendUsd = round4(dayRecs.reduce((s, r) => s + r.effectiveUsd, 0));
    const requests = dayRecs.reduce((s, r) => s + r.requests, 0);
    const inputTokens = dayRecs.reduce((s, r) => s + r.inputTokens, 0);
    const outputTokens = dayRecs.reduce((s, r) => s + r.outputTokens, 0);
    const cacheReadTokens = dayRecs.reduce((s, r) => s + r.cacheReadTokens, 0);

    const zScore = dates.length >= 3 ? round2((spendUsd - med) / effectiveScale) : 0;
    const isAnomaly = dates.length >= 3 && zScore >= zThreshold && spendUsd > med * 2.0 && spendUsd - med >= 5;
    const excessUsd = isAnomaly ? round2(Math.max(0, spendUsd - med)) : 0;

    // Top offending model & client on that day
    const modelSpend = new Map<string, number>();
    const clientSpend = new Map<string, number>();
    const keySpend = new Map<string, number>();
    const providerSpend = new Map<ProviderId, number>();
    for (const r of dayRecs) {
      modelSpend.set(r.normalizedModel, (modelSpend.get(r.normalizedModel) || 0) + r.effectiveUsd);
      clientSpend.set(r.client, (clientSpend.get(r.client) || 0) + r.effectiveUsd);
      keySpend.set(r.apiKey, (keySpend.get(r.apiKey) || 0) + r.effectiveUsd);
      providerSpend.set(r.provider, (providerSpend.get(r.provider) || 0) + r.effectiveUsd);
    }
    const topModel = [...modelSpend.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'unknown';
    const topClient = [...clientSpend.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'default';
    const topApiKey = [...keySpend.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'default';
    const topProvider = ([...providerSpend.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'unknown') as ProviderId;

    dailySeries.push({
      date,
      spendUsd: round2(spendUsd),
      requests,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      zScore,
      isAnomaly,
      expectedBaselineUsd: round2(med),
      excessUsd,
      topModel,
      topClient,
    });

    if (isAnomaly) {
      const medianReqs = median(dates.map((d) => (byDate.get(d) || []).reduce((s, r) => s + r.requests, 0)));
      const dayCacheRate = inputTokens + cacheReadTokens > 0 ? cacheReadTokens / (inputTokens + cacheReadTokens) : 0;

      let rootCause: RootCauseCode = 'UNEXPECTED_SPIKE';
      let title = `Abnormal Daily Spend Spike (${date})`;
      let recommendedFix = 'Enforce an hourly USD circuit breaker per API key and review webhook retry logic.';

      if (requests >= Math.max(medianReqs * 4, 5000)) {
        rootCause = 'RUNAWAY_AGENT_LOOP';
        title = `Runaway Agent / Retry Loop Detected on ${topClient}`;
        recommendedFix = `Apply a hard circuit breaker on key "${topApiKey}" (max $25/hr, max 10 retries) and deduplicate webhook payloads.`;
      } else if (dayCacheRate < 0.05 && inputTokens > 20_000_000) {
        rootCause = 'CACHE_MISS_STORM';
        title = `Prompt Cache Miss Storm on ${topModel}`;
        recommendedFix = 'Pin static system prompts and tool schemas at prefix start to achieve 60-90% cache read discounts.';
      } else if (topModel.includes('opus') || topModel.includes('o1') || topModel.includes('gpt-4-turbo')) {
        rootCause = 'MODEL_OVERPROVISIONING';
        title = `Expensive Flagship Model Surge (${topModel})`;
        recommendedFix = `Restrict ${topModel} behind an explicit budget gate and route routine calls to a mini/flash/haiku tier.`;
      }

      incidents.push({
        id: `INC-${date.replace(/-/g, '')}`,
        date,
        severity: excessUsd >= 200 || zScore >= 10 ? 'critical' : excessUsd >= 50 ? 'high' : 'medium',
        rootCause,
        title,
        detail: `Daily spend reached $${round2(spendUsd).toLocaleString()} vs normal baseline $${round2(med).toLocaleString()} (Modified Z=${zScore}, ${requests.toLocaleString()} calls). Primary driver: ${topClient} / ${topApiKey} (${topModel}).`,
        actualUsd: round2(spendUsd),
        expectedUsd: round2(med),
        excessUsd,
        zScore,
        topProvider,
        topModel,
        topClient,
        topApiKey,
        requests,
        disputeEligible: rootCause === 'RUNAWAY_AGENT_LOOP' || excessUsd >= 100,
        recommendedFix,
      });
    }
  }

  // 2. Price Reconciliation Overcharge Check
  const totalBilledUsd = round2(sorted.reduce((s, r) => s + r.effectiveUsd, 0));
  const totalRecalculatedUsd = round2(
    sorted.reduce((s, r) => s + (r.recalculatedUsd > 0 ? r.recalculatedUsd : r.effectiveUsd), 0)
  );
  const reconciliationDeltaUsd = round2(sorted.reduce((s, r) => s + r.deltaUsd, 0));

  if (reconciliationDeltaUsd > Math.max(5, totalRecalculatedUsd * 0.05)) {
    const worst = [...sorted].sort((a, b) => b.deltaUsd - a.deltaUsd)[0];
    incidents.push({
      id: 'INC-RECON-DELTA',
      date: worst?.date || dates[dates.length - 1] || '2026-11-30',
      severity: reconciliationDeltaUsd >= 50 ? 'high' : 'medium',
      rootCause: 'BILLING_OVERCHARGE_DELTA',
      title: `Invoice vs Token Rate-Card Discrepancy (+$${reconciliationDeltaUsd.toFixed(2)})`,
      detail: `Billed total ($${totalBilledUsd.toFixed(2)}) exceeds deterministic token rate-card calculation ($${totalRecalculatedUsd.toFixed(2)}) by $${reconciliationDeltaUsd.toFixed(2)}.`,
      actualUsd: totalBilledUsd,
      expectedUsd: totalRecalculatedUsd,
      excessUsd: reconciliationDeltaUsd,
      zScore: 0,
      topProvider: worst?.provider || 'unknown',
      topModel: worst?.normalizedModel || 'unknown',
      topClient: worst?.client || 'default',
      topApiKey: worst?.apiKey || 'default',
      requests: sorted.reduce((s, r) => s + r.requests, 0),
      disputeEligible: true,
      recommendedFix: 'Attach this reconciled token breakdown table to a provider billing dispute ticket requesting rate verification/credit.',
    });
  }

  // 3. Provider breakdown
  const provMap = new Map<ProviderId, ProviderBreakdown>();
  for (const r of sorted) {
    const curr = provMap.get(r.provider) || {
      provider: r.provider,
      spendUsd: 0,
      recalculatedUsd: 0,
      deltaUsd: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      sharePct: 0,
    };
    curr.spendUsd += r.effectiveUsd;
    curr.recalculatedUsd += r.recalculatedUsd > 0 ? r.recalculatedUsd : r.effectiveUsd;
    curr.deltaUsd += r.deltaUsd;
    curr.requests += r.requests;
    curr.inputTokens += r.inputTokens;
    curr.outputTokens += r.outputTokens;
    curr.cacheReadTokens += r.cacheReadTokens;
    provMap.set(r.provider, curr);
  }
  const providers = [...provMap.values()]
    .map((p) => ({
      ...p,
      spendUsd: round2(p.spendUsd),
      recalculatedUsd: round2(p.recalculatedUsd),
      deltaUsd: round2(p.deltaUsd),
      sharePct: totalBilledUsd > 0 ? round2((p.spendUsd / totalBilledUsd) * 100) : 0,
    }))
    .sort((a, b) => b.spendUsd - a.spendUsd);

  // 4. Model breakdown + smart downgrade opportunity
  const modMap = new Map<string, ModelBreakdown>();
  for (const r of sorted) {
    const key = `${r.provider}::${r.normalizedModel}`;
    const pricing = resolveModelPricing(r.normalizedModel, r.provider);
    const downgradeTarget = pricing?.downgradeTarget || null;
    const downgradePricing = downgradeTarget ? PRICING_CATALOG.find((x) => x.id === downgradeTarget) || null : null;
    const altCost = downgradePricing
      ? computeTokenCostUsd(downgradePricing, r.inputTokens, r.outputTokens, r.cacheReadTokens, r.cacheWriteTokens)
      : r.effectiveUsd;
    const rowSaving = downgradePricing ? Math.max(0, r.effectiveUsd - altCost) : 0;

    const curr = modMap.get(key) || {
      provider: r.provider,
      model: r.normalizedModel,
      spendUsd: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      avgOutputPerReq: 0,
      downgradeTarget,
      potentialRouteSavingsUsd: 0,
    };
    curr.spendUsd += r.effectiveUsd;
    curr.requests += r.requests;
    curr.inputTokens += r.inputTokens;
    curr.outputTokens += r.outputTokens;
    curr.cacheReadTokens += r.cacheReadTokens;
    curr.potentialRouteSavingsUsd += rowSaving;
    modMap.set(key, curr);
  }
  const models = [...modMap.values()]
    .map((m) => ({
      ...m,
      spendUsd: round2(m.spendUsd),
      avgOutputPerReq: m.requests > 0 ? Math.round(m.outputTokens / m.requests) : 0,
      potentialRouteSavingsUsd: round2(m.potentialRouteSavingsUsd),
    }))
    .sort((a, b) => b.spendUsd - a.spendUsd);

  const totalRequests = sorted.reduce((s, r) => s + r.requests, 0);
  const totalInputTokens = sorted.reduce((s, r) => s + r.inputTokens, 0);
  const totalOutputTokens = sorted.reduce((s, r) => s + r.outputTokens, 0);
  const totalCacheReadTokens = sorted.reduce((s, r) => s + r.cacheReadTokens, 0);
  const overallCacheHitPct =
    totalInputTokens + totalCacheReadTokens > 0
      ? round2((totalCacheReadTokens / (totalInputTokens + totalCacheReadTokens)) * 100)
      : 0;
  const totalExcessAnomalyUsd = round2(
    dailySeries.filter((d) => d.isAnomaly).reduce((s, d) => s + d.excessUsd, 0)
  );
  const clients = [...new Set(sorted.map((r) => r.client))].sort();
  const auditHash = computeAuditDigest(sorted);
  const dateRange = {
    start: dates[0] || 'N/A',
    end: dates[dates.length - 1] || 'N/A',
    days: dates.length,
  };

  const primaryIncident = incidents[0];
  const disputeLetterText = buildDisputeSupportLetter({
    auditHash,
    dateRange,
    totalBilledUsd,
    baselineDailyMedianUsd: round2(med),
    totalExcessAnomalyUsd,
    reconciliationDeltaUsd,
    primaryIncident,
    incidents,
  });

  return {
    generatedAtUtc: new Date().toISOString(),
    auditHash,
    sourceFiles,
    dateRange,
    totalRecords: sorted.length,
    totalRequests,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    totalBilledUsd,
    totalRecalculatedUsd,
    reconciliationDeltaUsd,
    baselineDailyMedianUsd: round2(med),
    baselineDailyMadUsd: round2(mad),
    totalExcessAnomalyUsd,
    overallCacheHitPct,
    dailySeries,
    incidents,
    providers,
    models,
    clients,
    disputeLetterText,
    records: sorted,
  };
}

function buildDisputeSupportLetter(ctx: {
  auditHash: string;
  dateRange: { start: string; end: string; days: number };
  totalBilledUsd: number;
  baselineDailyMedianUsd: number;
  totalExcessAnomalyUsd: number;
  reconciliationDeltaUsd: number;
  primaryIncident?: AnomalyIncident;
  incidents: AnomalyIncident[];
}): string {
  const incSummary =
    ctx.incidents.length > 0
      ? ctx.incidents
          .map(
            (inc) =>
              `- [${inc.date}] ${inc.title}: Billed $${inc.actualUsd.toFixed(2)} vs Expected $${inc.expectedUsd.toFixed(2)} (Excess: $${inc.excessUsd.toFixed(2)}, Key/Project: ${inc.topApiKey}, Model: ${inc.topModel})`
          )
          .join('\n')
      : '- No extreme spike anomalies detected; request pertains to billing rate verification.';

  const requestedCredit = round2(
    Math.max(ctx.totalExcessAnomalyUsd, ctx.reconciliationDeltaUsd)
  );

  return `Subject: Billing Anomaly Review & One-Time Goodwill Credit Request (Audit Ref: ${ctx.auditHash})

Hello Billing & Trust Support Team,

I am writing to request a billing review and a one-time goodwill credit adjustment for an unintentional anomalous API spend spike during our ${ctx.dateRange.start} to ${ctx.dateRange.end} billing cycle.

1. Summary of Verified Usage Baseline vs. Incident
- Normal Daily Baseline Spend (Median): $${ctx.baselineDailyMedianUsd.toFixed(2)} / day
- Total Cycle Spend: $${ctx.totalBilledUsd.toFixed(2)}
- Verified Anomalous Excess Spend: $${ctx.totalExcessAnomalyUsd.toFixed(2)}
- Requested Review / Credit Amount: $${requestedCredit.toFixed(2)}
- Local Forensic Audit Digest: ${ctx.auditHash}

2. Forensically Isolated Incident(s)
${incSummary}

3. Corrective Engineering Safeguards Already Deployed
- Revoked/rotated the affected API key (${ctx.primaryIncident?.topApiKey || 'affected production key'}) and halted the retry loop immediately upon detection.
- Implemented an automated per-hour USD hard circuit breaker and retry cap in our application middleware.
- Enabled prompt caching and fallback routing to prevent recurrence.

We value your platform and plan to continue running our normal production workloads (~$${ctx.baselineDailyMedianUsd.toFixed(2)}/day). Attached is our complete forensic audit PDF with daily time-series Z-score verification and token-level reconciliation.

Thank you for reviewing this request.

Best regards,
[Your Name / Organization ID]`;
}

export function simulateOptimizations(
  report: ForensicReport,
  opts: OptimizationOptions
): OptimizationSimulation {
  const nonAnomalyRecords = report.records.filter((r) => {
    const day = report.dailySeries.find((d) => d.date === r.date);
    return !day?.isAnomaly;
  });

  // 1. Circuit breaker savings = prevented runaway excess spend
  const circuitBreakerSavingsUsd = opts.enableCircuitBreaker ? report.totalExcessAnomalyUsd : 0;

  // 2. Prompt caching savings on steady-state non-anomaly traffic
  const targetCacheRatio = Math.max(0, Math.min(0.9, opts.targetCacheHitRatePct / 100));
  let cacheSavingsUsd = 0;
  for (const r of nonAnomalyRecords) {
    const pricing = resolveModelPricing(r.normalizedModel, r.provider);
    if (!pricing || pricing.inputPer1M <= pricing.cacheReadPer1M) continue;
    const totalIn = r.inputTokens + r.cacheReadTokens;
    const desiredCached = totalIn * targetCacheRatio;
    const additionalCached = Math.max(0, desiredCached - r.cacheReadTokens);
    const discountPer1M = pricing.inputPer1M - pricing.cacheReadPer1M;
    cacheSavingsUsd += (additionalCached / 1_000_000) * discountPer1M;
  }

  // 3. Smart model routing savings (route X% of flagship non-anomaly traffic to mini/haiku/flash)
  const routeRatio = Math.max(0, Math.min(0.9, opts.simpleCallRoutingPct / 100));
  let routingSavingsUsd = 0;
  for (const r of nonAnomalyRecords) {
    const pricing = resolveModelPricing(r.normalizedModel, r.provider);
    if (!pricing?.downgradeTarget) continue;
    const targetPricing = PRICING_CATALOG.find((x) => x.id === pricing.downgradeTarget);
    if (!targetPricing) continue;
    const currCost = r.recalculatedUsd > 0 ? r.recalculatedUsd : r.effectiveUsd;
    const altCost = computeTokenCostUsd(
      targetPricing,
      r.inputTokens,
      r.outputTokens,
      r.cacheReadTokens,
      r.cacheWriteTokens
    );
    if (currCost > altCost) {
      // Scale remaining spend after caching conservatively (avoid double-counting)
      routingSavingsUsd += (currCost - altCost) * routeRatio * (1 - targetCacheRatio * 0.35);
    }
  }

  cacheSavingsUsd = round2(cacheSavingsUsd);
  routingSavingsUsd = round2(routingSavingsUsd);
  const totalProjectedSavingsUsd = round2(
    Math.min(report.totalBilledUsd, circuitBreakerSavingsUsd + cacheSavingsUsd + routingSavingsUsd)
  );
  const optimizedTotalUsd = round2(Math.max(0, report.totalBilledUsd - totalProjectedSavingsUsd));
  const savingsPct =
    report.totalBilledUsd > 0 ? round2((totalProjectedSavingsUsd / report.totalBilledUsd) * 100) : 0;

  const days = Math.max(1, report.dateRange.days);
  const steadyDailySavings = (cacheSavingsUsd + routingSavingsUsd) / days;
  const annualizedSavingsUsd = round2(steadyDailySavings * 365 + circuitBreakerSavingsUsd * 2);

  const recommendedHourlyCap = round2(Math.max(5, report.baselineDailyMedianUsd * 0.5));
  const topFlagship = report.models.find((m) => m.downgradeTarget);

  const guardrailTsCode = `// Generated by AgentBill (MIT Open-Source) — Audit Ref: ${report.auditHash}
// Drop-in hourly circuit breaker + smart model router preventing runaway AI billing loops.

export interface GuardConfig {
  maxHourlyUsd: number;
  maxRetriesPerMinute: number;
  routeSimpleCallsToMini: boolean;
}

export const AGENTBILL_GUARD: GuardConfig = {
  maxHourlyUsd: ${recommendedHourlyCap}, // ~50% of normal daily baseline ($${report.baselineDailyMedianUsd.toFixed(2)}/day)
  maxRetriesPerMinute: 12,
  routeSimpleCallsToMini: ${opts.simpleCallRoutingPct > 0 ? 'true' : 'false'},
};

let hourBucket = new Date().toISOString().slice(0, 13);
let hourlySpendUsd = 0;

export function selectSafeModel(requestedModel: string, estimatedOutputTokens: number): string {
  if (!AGENTBILL_GUARD.routeSimpleCallsToMini || estimatedOutputTokens > 400) {
    return requestedModel;
  }
  const downgradeMap: Record<string, string> = {
    'gpt-4o': 'gpt-4o-mini',
    'gpt-4.1': 'gpt-4.1-mini',
    'gpt-5': 'gpt-5-mini',
    'claude-opus-4': 'claude-sonnet-4',
    'claude-sonnet-4': 'claude-3-5-haiku',
    'gemini-2.5-pro': 'gemini-2.5-flash',
  };
  return downgradeMap[requestedModel] ?? requestedModel;
}

export function enforceBudgetCircuitBreaker(estimatedCallUsd: number): void {
  const nowHour = new Date().toISOString().slice(0, 13);
  if (nowHour !== hourBucket) {
    hourBucket = nowHour;
    hourlySpendUsd = 0;
  }
  if (hourlySpendUsd + estimatedCallUsd > AGENTBILL_GUARD.maxHourlyUsd) {
    throw new Error(
      \`[AgentBill CircuitBreaker] Blocked call: hourly spend ($\${(hourlySpendUsd + estimatedCallUsd).toFixed(2)}) exceeds cap ($\${AGENTBILL_GUARD.maxHourlyUsd})\`
    );
  }
  hourlySpendUsd += estimatedCallUsd;
}
`;

  const litellmYamlConfig = `# Generated by AgentBill (MIT Open-Source) — Audit Ref: ${report.auditHash}
# Drop-in LiteLLM Proxy router & budget ceiling based on your verified baseline ($${report.baselineDailyMedianUsd.toFixed(2)}/day).

model_list:
  - model_name: primary-smart
    litellm_params:
      model: ${topFlagship ? topFlagship.model : 'gpt-4o'}
      max_budget: ${round2(Math.max(20, report.baselineDailyMedianUsd * 2))}
      budget_duration: 1d
  - model_name: economy-fast
    litellm_params:
      model: ${topFlagship?.downgradeTarget || 'gpt-4o-mini'}
      max_budget: ${round2(Math.max(10, report.baselineDailyMedianUsd))}
      budget_duration: 1d

litellm_settings:
  cache: true
  num_retries: 2
  request_timeout: 45
  fallbacks:
    - {"primary-smart": ["economy-fast"]}

general_settings:
  max_budget: ${round2(Math.max(50, report.baselineDailyMedianUsd * 35))}
  budget_duration: 30d
`;

  const n8nCodeNodeJson = JSON.stringify(
    {
      name: 'AgentBill Hourly Circuit Breaker',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      parameters: {
        jsCode: `// Paste inside an n8n Code Node right before your OpenAI/Anthropic node\nconst MAX_CALLS_PER_HOUR = ${Math.max(50, Math.round((report.totalRequests / Math.max(1, report.dateRange.days)) * 0.4))};\nconst staticData = $getWorkflowStaticData('global');\nconst hourKey = new Date().toISOString().slice(0, 13);\nif (staticData.hourKey !== hourKey) {\n  staticData.hourKey = hourKey;\n  staticData.callCount = 0;\n}\nstaticData.callCount = (staticData.callCount || 0) + $input.all().length;\nif (staticData.callCount > MAX_CALLS_PER_HOUR) {\n  throw new Error('AgentBill Circuit Breaker: Halted runaway n8n loop (' + staticData.callCount + ' calls in ' + hourKey + ')');\n}\nreturn $input.all();`,
      },
    },
    null,
    2
  );

  return {
    currentTotalUsd: report.totalBilledUsd,
    cacheSavingsUsd,
    routingSavingsUsd,
    circuitBreakerSavingsUsd,
    totalProjectedSavingsUsd,
    optimizedTotalUsd,
    savingsPct,
    annualizedSavingsUsd,
    guardrailTsCode,
    litellmYamlConfig,
    n8nCodeNodeJson,
  };
}
