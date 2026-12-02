import {
  AgencyProfile,
  ClientBillingOverride,
  ClientInvoice,
  ClientInvoiceLine,
  ForensicReport,
  UsageRecord,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const DEFAULT_AGENCY_PROFILE: AgencyProfile = {
  agencyName: 'Northstar AI Automation Studio',
  agencyEmail: 'billing@northstar-ai.example',
  agencyAddress: '548 Market St, Suite 40200, San Francisco, CA 94104',
  taxId: 'EIN 94-0000000',
  currency: 'USD',
  fxRateFromUsd: 1,
  defaultMarkupPct: 100, // 2.0x multiplier (+100% markup)
  defaultRetainerUsd: 250,
  taxRatePct: 0,
  hideRawApiCost: true,
  paymentTerms: 'Net 14 days via ACH / Wire Transfer',
};

export function formatMoney(amountUsd: number, profile: AgencyProfile): string {
  const converted = amountUsd * profile.fxRateFromUsd;
  if (profile.currency === 'KRW') {
    return `KRW ${Math.round(converted).toLocaleString('en-US')}`;
  }
  if (profile.currency === 'EUR') {
    return `EUR ${converted.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `$${converted.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function buildClientInvoices(
  report: ForensicReport,
  profile: AgencyProfile,
  overrides: Record<string, Partial<ClientBillingOverride>> = {}
): ClientInvoice[] {
  const byClient = new Map<string, UsageRecord[]>();
  for (const rec of report.records) {
    const list = byClient.get(rec.client) || [];
    list.push(rec);
    byClient.set(rec.client, list);
  }

  const issueDate = new Date().toISOString().slice(0, 10);
  const dueObj = new Date(Date.now() + 14 * 86400 * 1000);
  const defaultDue = dueObj.toISOString().slice(0, 10);
  const ym = report.dateRange.end.slice(0, 7).replace('-', '') || issueDate.slice(0, 7).replace('-', '');

  const invoices: ClientInvoice[] = [];
  let idx = 1;

  for (const [clientId, recs] of [...byClient.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ov = overrides[clientId] || {};
    const markupPct = ov.markupPct ?? profile.defaultMarkupPct;
    const retainerUsd = ov.retainerUsd ?? profile.defaultRetainerUsd;
    const taxRatePct = ov.taxRatePct ?? profile.taxRatePct;
    const displayName = ov.displayName || clientId;
    const clientEmail =
      ov.clientEmail || `ap@${clientId.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'client'}.example`;
    const invoiceNumber = ov.invoiceNumber || `INV-${ym}-${String(idx).padStart(3, '0')}`;
    const dueDate = ov.dueDate || defaultDue;

    // Group line items by provider + normalizedModel
    const lineMap = new Map<string, ClientInvoiceLine>();
    for (const r of recs) {
      const k = `${r.provider}::${r.normalizedModel}`;
      const curr = lineMap.get(k) || {
        description: `${r.provider.toUpperCase()} ${r.normalizedModel} Compute Usage`,
        provider: r.provider,
        model: r.normalizedModel,
        requests: 0,
        totalTokens: 0,
        rawCostUsd: 0,
        billedUsd: 0,
      };
      curr.requests += r.requests;
      curr.totalTokens += r.inputTokens + r.outputTokens + r.cacheReadTokens;
      curr.rawCostUsd += r.effectiveUsd;
      lineMap.set(k, curr);
    }

    const multiplier = 1 + markupPct / 100;
    const lines = [...lineMap.values()]
      .map((l) => ({
        ...l,
        rawCostUsd: round2(l.rawCostUsd),
        billedUsd: round2(l.rawCostUsd * multiplier),
      }))
      .sort((a, b) => b.billedUsd - a.billedUsd);

    const rawApiCostUsd = round2(lines.reduce((s, l) => s + l.rawCostUsd, 0));
    const billedUsageUsd = round2(lines.reduce((s, l) => s + l.billedUsd, 0));
    const markupAmountUsd = round2(billedUsageUsd - rawApiCostUsd);
    const subtotalUsd = round2(billedUsageUsd + retainerUsd);
    const taxAmountUsd = round2(subtotalUsd * (taxRatePct / 100));
    const totalDueUsd = round2(subtotalUsd + taxAmountUsd);
    const profitUsd = subtotalUsd - rawApiCostUsd;
    const effectiveMarginPct = subtotalUsd > 0 ? round2((profitUsd / subtotalUsd) * 100) : 0;

    const dates = recs.map((r) => r.date).sort();
    invoices.push({
      clientId,
      displayName,
      clientEmail,
      invoiceNumber,
      issueDate,
      dueDate,
      periodStart: dates[0] || report.dateRange.start,
      periodEnd: dates[dates.length - 1] || report.dateRange.end,
      rawApiCostUsd,
      markupPct,
      markupAmountUsd,
      retainerUsd,
      subtotalUsd,
      taxRatePct,
      taxAmountUsd,
      totalDueUsd,
      effectiveMarginPct,
      totalRequests: recs.reduce((s, r) => s + r.requests, 0),
      totalTokens: recs.reduce((s, r) => s + r.inputTokens + r.outputTokens + r.cacheReadTokens, 0),
      lines,
    });
    idx++;
  }

  return invoices.sort((a, b) => b.totalDueUsd - a.totalDueUsd);
}
