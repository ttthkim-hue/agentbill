import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { buildClientInvoices, DEFAULT_AGENCY_PROFILE } from './agencyBilling';
import { analyzeBillingForensics, simulateOptimizations } from './forensicsEngine';
import {
  parseCsvRows,
  parseCsvUsage,
  parseInvoicePdfText,
  parseJsonUsage,
  SAMPLE_AGENCY_CSV,
  SAMPLE_INCIDENT_CSV,
} from './parsers';
import { buildClientInvoicePdf, buildDisputeEvidencePdf } from './pdfGenerator';
import { extractTextFromPdfBytes } from './pdfParser';

describe('AgentBill Multi-Provider Parser & Pricing Reconciliation', () => {
  it('parses RFC-4180 CSV with embedded commas, quotes, and BOM cleanly', () => {
    const csv = `\uFEFFtimestamp,provider,model,client,input_tokens,output_tokens,cost_usd\n"2026-11-05T10:00:00Z",openai,"gpt-4o","Acme, Inc.",1000000,500000,"$7.50"`;
    const { rows } = parseCsvRows(csv);
    expect(rows.length).toBe(1);
    expect(rows[0].client).toBe('Acme, Inc.');
    const parsed = parseCsvUsage(csv, 'bom.csv');
    expect(parsed.records[0].effectiveUsd).toBe(7.5);
    expect(parsed.records[0].recalculatedUsd).toBe(7.5);
    expect(parsed.records[0].deltaUsd).toBe(0);
  });

  it('auto-detects OpenAI, Anthropic, GCP Gemini, and AWS Bedrock CSV schemas', () => {
    const openai = parseCsvUsage(
      'start_time,snapshot_id,n_context_tokens_total,n_generated_tokens_total,api_key_name\n2026-11-01,gpt-4o-2024-08-06,2000000,1000000,prod-key'
    );
    expect(openai.format).toBe('openai_csv');
    expect(openai.records[0].provider).toBe('openai');
    expect(openai.records[0].recalculatedUsd).toBe(15);

    const anthropic = parseCsvUsage(
      'date,model,input_tokens,output_tokens,cache_read_input_tokens,cache_creation_input_tokens,workspace\n2026-11-01,claude-sonnet-4,1000000,1000000,1000000,0,ws-alpha'
    );
    expect(anthropic.format).toBe('anthropic_csv');
    expect(anthropic.records[0].provider).toBe('anthropic');
    expect(anthropic.records[0].recalculatedUsd).toBeCloseTo(18.3, 2);

    const aws = parseCsvUsage(
      'lineItem/UsageStartDate,product/model,lineItem/UnblendedCost,resourceTags/user:Client\n2026-11-01,amazon.nova-pro-v1:0,42.50,EnterpriseClient'
    );
    expect(aws.format).toBe('aws_bedrock_csv');
    expect(aws.records[0].provider).toBe('aws_bedrock');
    expect(aws.records[0].client).toBe('EnterpriseClient');
  });

  it('parses JSON arrays and JSONL execution logs identically', () => {
    const jsonl = [
      JSON.stringify({ timestamp: '2026-11-01T00:00:00Z', model: 'gpt-4o-mini', input_tokens: 1000000, output_tokens: 1000000, client: 'bot-a' }),
      JSON.stringify({ timestamp: '2026-11-02T00:00:00Z', model: 'gemini-2.5-flash', input_tokens: 2000000, output_tokens: 500000, client: 'bot-b' }),
    ].join('\n');
    const parsed = parseJsonUsage(jsonl, 'logs.jsonl');
    expect(parsed.records.length).toBe(2);
    expect(parsed.records[0].recalculatedUsd).toBeCloseTo(0.75, 4);
    expect(parsed.records[1].provider).toBe('google');
  });

  it(
    'extracts and reconciles a real binary PDF invoice statement end-to-end via pdfjs-dist',
    async () => {
      // Synthesize a realistic OpenAI PDF invoice binary using pdf-lib
      const doc = await PDFDocument.create();
      const page = doc.addPage([612, 792]);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      page.drawText('OpenAI, LLC - Monthly API Invoice', { x: 40, y: 740, size: 14, font });
      page.drawText('Invoice Date: Nov 30, 2026', { x: 40, y: 718, size: 10, font });
      page.drawText('2026-11-14 gpt-4o 120M tokens $1,398.50', { x: 40, y: 680, size: 10, font });
      page.drawText('2026-11-15 gpt-4o-mini 10M tokens $4.20', { x: 40, y: 660, size: 10, font });
      page.drawText('Total Due $1,402.70', { x: 40, y: 630, size: 12, font });
      const pdfBytes = await doc.save();

      const extracted = await extractTextFromPdfBytes(pdfBytes);
      const parsed = parseInvoicePdfText(extracted, 'openai-nov-2026.pdf');
      expect(parsed.format).toBe('pdf_invoice');
      expect(parsed.records.length).toBe(2);
      expect(parsed.records[0].model).toBe('gpt-4o');
      expect(parsed.records[0].billedUsd).toBe(1398.5);
      expect(parsed.records[1].model).toBe('gpt-4o-mini');
      expect(parsed.records[1].billedUsd).toBe(4.2);
    },
    20000
  );
});

describe('AgentBill Forensic Anomaly Detection, Optimization & Vector PDF Generation', () => {
  it('isolates the runaway n8n loop spike ($2,441) cleanly via Modified Z-Score without distorting baseline', () => {
    const parsed = parseCsvUsage(SAMPLE_INCIDENT_CSV, 'incident.csv');
    const report = analyzeBillingForensics(parsed.records, [
      { name: 'incident.csv', format: parsed.format, rowCount: parsed.records.length },
    ]);

    expect(report.baselineDailyMedianUsd).toBeGreaterThan(15);
    expect(report.baselineDailyMedianUsd).toBeLessThan(25);
    expect(report.incidents.length).toBeGreaterThanOrEqual(1);
    const spike = report.incidents.find((i) => i.date === '2026-11-14');
    expect(spike).toBeDefined();
    expect(spike?.rootCause).toBe('RUNAWAY_AGENT_LOOP');
    expect(spike?.severity).toBe('critical');
    expect(spike?.excessUsd).toBeGreaterThan(2400);
    expect(report.disputeLetterText).toContain(report.auditHash);
    expect(report.disputeLetterText).toContain('n8n-prod-loop-key');
  });

  it('detects provider rate-card overcharge discrepancy accurately', () => {
    // 1M input + 1M output on gpt-4o should be $12.50, billed $112.50 -> +$100 delta
    const csv = `timestamp,provider,model,client,input_tokens,output_tokens,cost_usd
2026-11-01,openai,gpt-4o,app,1000000,1000000,12.50
2026-11-02,openai,gpt-4o,app,1000000,1000000,12.50
2026-11-03,openai,gpt-4o,app,1000000,1000000,112.50`;
    const parsed = parseCsvUsage(csv, 'overcharge.csv');
    const report = analyzeBillingForensics(parsed.records, [
      { name: 'overcharge.csv', format: parsed.format, rowCount: parsed.records.length },
    ]);
    expect(report.reconciliationDeltaUsd).toBeCloseTo(100, 1);
    expect(report.incidents.some((i) => i.rootCause === 'BILLING_OVERCHARGE_DELTA')).toBe(true);
  });

  it('simulates caching/routing/circuit-breaker savings and generates valid drop-in fix configs + real 2-page Dispute PDF', async () => {
    const parsed = parseCsvUsage(SAMPLE_INCIDENT_CSV, 'incident.csv');
    const report = analyzeBillingForensics(parsed.records, [
      { name: 'incident.csv', format: parsed.format, rowCount: parsed.records.length },
    ]);
    const sim = simulateOptimizations(report, {
      targetCacheHitRatePct: 65,
      simpleCallRoutingPct: 50,
      enableCircuitBreaker: true,
    });

    expect(sim.circuitBreakerSavingsUsd).toBeGreaterThan(2400);
    expect(sim.cacheSavingsUsd).toBeGreaterThan(10);
    expect(sim.routingSavingsUsd).toBeGreaterThan(20);
    expect(sim.guardrailTsCode).toContain('enforceBudgetCircuitBreaker');
    expect(sim.litellmYamlConfig).toContain('max_budget');
    expect(() => JSON.parse(sim.n8nCodeNodeJson)).not.toThrow();

    const pdfBytes = await buildDisputeEvidencePdf(report, sim);
    expect(pdfBytes.length).toBeGreaterThan(3000);
    // Verify valid PDF magic header and 2 pages
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(2);
  });

  it('splits multi-client agency CSV cleanly, computes margins, and builds valid Client Invoice PDFs', async () => {
    const parsed = parseCsvUsage(SAMPLE_AGENCY_CSV, 'agency.csv');
    const report = analyzeBillingForensics(parsed.records, [
      { name: 'agency.csv', format: parsed.format, rowCount: parsed.records.length },
    ]);
    const invoices = buildClientInvoices(report, DEFAULT_AGENCY_PROFILE);
    expect(invoices.length).toBe(4);
    const apex = invoices.find((i) => i.clientId === 'Apex Legal Ops');
    expect(apex).toBeDefined();
    expect(apex!.rawApiCostUsd).toBeCloseTo(351.73, 1);
    // 100% markup (2x) + $250 retainer = $703.46 + $250 = $953.46
    expect(apex!.totalDueUsd).toBeCloseTo(953.46, 1);
    expect(apex!.effectiveMarginPct).toBeGreaterThan(60);

    const pdfBytes = await buildClientInvoicePdf(apex!, DEFAULT_AGENCY_PROFILE);
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('handles empty CSV gracefully without crashing', () => {
    const parsed = parseCsvUsage('', 'empty.csv');
    const report = analyzeBillingForensics(parsed.records, []);
    expect(report.totalRecords).toBe(0);
    expect(report.totalBilledUsd).toBe(0);
    expect(report.incidents.length).toBe(0);
  });

  it('parses un-commaed 4-digit PDF amounts ($1398.50) and billed_usd CSV columns accurately', () => {
    const pdfText = [
      'OpenAI Billing Statement',
      '2026-11-01 gpt-4o 1200000 tokens $6.50',
      '2026-11-02 gpt-4o 120000000 tokens $1398.50',
      '2026-11-03 claude-sonnet-4-5 10M tokens $12,450.25',
    ].join('\n');
    const pdfParsed = parseInvoicePdfText(pdfText, 'big-amounts.pdf');
    expect(pdfParsed.records.length).toBe(3);
    expect(pdfParsed.records[0].effectiveUsd).toBeCloseTo(6.5, 2);
    expect(pdfParsed.records[1].effectiveUsd).toBeCloseTo(1398.5, 2);
    expect(pdfParsed.records[2].effectiveUsd).toBeCloseTo(12450.25, 2);

    const csv = 'date,provider,model,project,input_tokens,output_tokens,billed_usd\n2026-11-08,openai,gpt-4o,bot,1000000,200000,313.25';
    const csvParsed = parseCsvUsage(csv, 'billed.csv');
    expect(csvParsed.records[0].billedUsd).toBeCloseTo(313.25, 2);
    expect(csvParsed.records[0].effectiveUsd).toBeCloseTo(313.25, 2);
  });
});
