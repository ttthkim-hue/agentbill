import fs from 'node:fs';
import path from 'node:path';
import { buildClientInvoices, DEFAULT_AGENCY_PROFILE } from '../core/agencyBilling';
import { analyzeBillingForensics, simulateOptimizations } from '../core/forensicsEngine';
import {
  parseCsvUsage,
  parseInvoicePdfText,
  parseJsonUsage,
  SAMPLE_AGENCY_CSV,
  SAMPLE_INCIDENT_CSV,
} from '../core/parsers';
import { buildClientInvoicePdf, buildDisputeEvidencePdf } from '../core/pdfGenerator';
import { extractTextFromPdfBytes } from '../core/pdfParser';
import { InputSourceFormat, UsageRecord } from '../core/types';

function printHelp(): void {
  console.log(`
AgentBill CLI v1.0.0 — Local-First AI Billing Forensics & Agency PDF Invoicing (MIT)

USAGE:
  agentbill audit <file...> [options]     Audit CSV/JSON/JSONL/PDF billing files
  agentbill invoice <file...> [options]   Split multi-client spend & generate client PDF invoices
  agentbill demo [incident|agency]        Run built-in forensic or agency billing demo
  agentbill mcp                           Launch stdio MCP server (Claude / Cursor / Antigravity)

AUDIT OPTIONS:
  --z <number>           Modified Z-score anomaly threshold (default: 3.5)
  --dispute-pdf <path>   Write vector Provider Dispute Evidence Pack PDF
  --fix-dir <dir>        Write drop-in guardrail fixes (agentbill-guard.ts, litellm-guard.yaml, n8n JSON)
  --fail-on-anomaly      Exit with code 2 if billing anomalies are detected (CI/CD budget gate)
  --json                 Output structured JSON report

INVOICE OPTIONS:
  --margin <pct>         API markup percentage (default: 100 = 2.0x)
  --retainer <usd>       Flat monthly retainer USD per client (default: 250)
  --tax <pct>            Tax/VAT percentage (default: 0)
  --agency <name>        Agency name for invoice header
  --show-raw-cost        Show raw provider cost + markup on client invoice (default: hidden/bundled)
  --out-dir <dir>        Output directory for generated client invoice PDFs (default: ./invoices)
`);
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function ingestFiles(filePaths: string[]): Promise<{
  records: UsageRecord[];
  sources: { name: string; format: InputSourceFormat; rowCount: number }[];
}> {
  const records: UsageRecord[] = [];
  const sources: { name: string; format: InputSourceFormat; rowCount: number }[] = [];

  for (const fp of filePaths) {
    const abs = path.resolve(fp);
    if (!fs.existsSync(abs)) {
      throw new Error(`Input file not found: ${abs}`);
    }
    const name = path.basename(abs);
    const ext = path.extname(abs).toLowerCase();

    if (ext === '.pdf') {
      const bytes = new Uint8Array(fs.readFileSync(abs));
      const text = await extractTextFromPdfBytes(bytes);
      const parsed = parseInvoicePdfText(text, name);
      records.push(...parsed.records);
      sources.push({ name, format: parsed.format, rowCount: parsed.records.length });
    } else if (ext === '.json' || ext === '.jsonl') {
      const raw = fs.readFileSync(abs, 'utf-8');
      const parsed = parseJsonUsage(raw, name);
      records.push(...parsed.records);
      sources.push({ name, format: parsed.format, rowCount: parsed.records.length });
    } else {
      const raw = fs.readFileSync(abs, 'utf-8');
      const parsed = parseCsvUsage(raw, name);
      records.push(...parsed.records);
      sources.push({ name, format: parsed.format, rowCount: parsed.records.length });
    }
  }

  return { records, sources };
}

function collectPositionalArgs(args: string[]): string[] {
  const flagsWithValue = new Set([
    '--z',
    '--dispute-pdf',
    '--fix-dir',
    '--margin',
    '--markup',
    '--retainer',
    '--tax',
    '--agency',
    '--out-dir',
  ]);
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (flagsWithValue.has(token)) {
      i++;
      continue;
    }
    if (token.startsWith('--')) continue;
    files.push(token);
  }
  return files;
}

async function runAudit(args: string[], overrideData?: { records: UsageRecord[]; sources: { name: string; format: InputSourceFormat; rowCount: number }[] }): Promise<void> {
  const files = collectPositionalArgs(args);
  if (!overrideData && files.length === 0) {
    console.error('Error: Provide at least one CSV, JSON, JSONL, or PDF file path.');
    process.exit(1);
  }
  const { records, sources } = overrideData || (await ingestFiles(files));
  const zThreshold = Number(getFlag(args, '--z') || '3.5');
  const report = analyzeBillingForensics(records, sources, Number.isFinite(zThreshold) ? zThreshold : 3.5);
  const sim = simulateOptimizations(report, {
    targetCacheHitRatePct: 60,
    simpleCallRoutingPct: 50,
    enableCircuitBreaker: true,
  });

  const disputePdfPath = getFlag(args, '--dispute-pdf');
  if (disputePdfPath) {
    const absPdf = path.resolve(disputePdfPath);
    fs.mkdirSync(path.dirname(absPdf), { recursive: true });
    const bytes = await buildDisputeEvidencePdf(report, sim);
    fs.writeFileSync(absPdf, bytes);
    if (!args.includes('--json')) {
      console.log(`[PDF] Saved Dispute Evidence Pack -> ${absPdf} (${bytes.length.toLocaleString()} bytes)`);
    }
  }

  const fixDir = getFlag(args, '--fix-dir');
  if (fixDir) {
    const absFix = path.resolve(fixDir);
    fs.mkdirSync(absFix, { recursive: true });
    fs.writeFileSync(path.join(absFix, 'agentbill-guard.ts'), sim.guardrailTsCode, 'utf-8');
    fs.writeFileSync(path.join(absFix, 'litellm-guard.yaml'), sim.litellmYamlConfig, 'utf-8');
    fs.writeFileSync(path.join(absFix, 'n8n-circuit-breaker.json'), sim.n8nCodeNodeJson, 'utf-8');
    if (!args.includes('--json')) {
      console.log(`[FIX] Wrote drop-in guardrail configs -> ${absFix}`);
    }
  }

  if (args.includes('--json')) {
    console.log(
      JSON.stringify(
        {
          auditHash: report.auditHash,
          dateRange: report.dateRange,
          totalRecords: report.totalRecords,
          totalBilledUsd: report.totalBilledUsd,
          baselineDailyMedianUsd: report.baselineDailyMedianUsd,
          totalExcessAnomalyUsd: report.totalExcessAnomalyUsd,
          reconciliationDeltaUsd: report.reconciliationDeltaUsd,
          incidents: report.incidents,
          providers: report.providers,
          projectedSavings: {
            totalUsd: sim.totalProjectedSavingsUsd,
            savingsPct: sim.savingsPct,
            circuitBreakerUsd: sim.circuitBreakerSavingsUsd,
            promptCachingUsd: sim.cacheSavingsUsd,
            smartRoutingUsd: sim.routingSavingsUsd,
          },
        },
        null,
        2
      )
    );
  } else {
    console.log(`\n=== AGENTBILL FORENSIC AUDIT (${report.auditHash}) ===`);
    console.log(`Window       : ${report.dateRange.start} -> ${report.dateRange.end} (${report.dateRange.days} days, ${report.totalRecords} rows)`);
    console.log(`Total Billed : $${report.totalBilledUsd.toFixed(2)}  |  Normal Baseline: $${report.baselineDailyMedianUsd.toFixed(2)}/day`);
    console.log(`Excess Spike : $${report.totalExcessAnomalyUsd.toFixed(2)}  |  Rate-Card Delta: ${report.reconciliationDeltaUsd >= 0 ? '+' : ''}$${report.reconciliationDeltaUsd.toFixed(2)}`);
    console.log(`Auto-Fix Est : Save $${sim.totalProjectedSavingsUsd.toFixed(2)} (${sim.savingsPct}%) -> Optimized $${sim.optimizedTotalUsd.toFixed(2)}`);

    if (report.incidents.length > 0) {
      console.log(`\n[!] ANOMALIES ISOLATED (${report.incidents.length}):`);
      for (const inc of report.incidents) {
        console.log(`  - [${inc.severity.toUpperCase()}] ${inc.date} | ${inc.rootCause} | $${inc.actualUsd.toFixed(2)} (excess +$${inc.excessUsd.toFixed(2)}, Z=${inc.zScore})`);
        console.log(`    Key/Client: ${inc.topApiKey} (${inc.topClient}) | Model: ${inc.topModel}`);
        console.log(`    Fix: ${inc.recommendedFix}`);
      }
    } else {
      console.log('\n[OK] No billing anomalies detected above Z threshold.');
    }
  }

  if (args.includes('--fail-on-anomaly') && report.incidents.length > 0) {
    process.exit(2);
  }
}

async function runInvoice(args: string[], overrideData?: { records: UsageRecord[]; sources: { name: string; format: InputSourceFormat; rowCount: number }[] }): Promise<void> {
  const files = collectPositionalArgs(args);
  if (!overrideData && files.length === 0) {
    console.error('Error: Provide at least one CSV or JSON usage file.');
    process.exit(1);
  }
  const { records, sources } = overrideData || (await ingestFiles(files));
  const report = analyzeBillingForensics(records, sources);
  const profile = {
    ...DEFAULT_AGENCY_PROFILE,
    agencyName: getFlag(args, '--agency') || DEFAULT_AGENCY_PROFILE.agencyName,
    defaultMarkupPct: Number(getFlag(args, '--margin') ?? getFlag(args, '--markup') ?? DEFAULT_AGENCY_PROFILE.defaultMarkupPct),
    defaultRetainerUsd: Number(getFlag(args, '--retainer') ?? DEFAULT_AGENCY_PROFILE.defaultRetainerUsd),
    taxRatePct: Number(getFlag(args, '--tax') ?? DEFAULT_AGENCY_PROFILE.taxRatePct),
    hideRawApiCost: !args.includes('--show-raw-cost'),
  };

  const invoices = buildClientInvoices(report, profile);
  const outDir = path.resolve(getFlag(args, '--out-dir') || './invoices');
  fs.mkdirSync(outDir, { recursive: true });

  const written: { client: string; invoiceNumber: string; rawCostUsd: number; totalDueUsd: number; marginPct: number; file: string }[] = [];
  for (const inv of invoices) {
    const safeName = inv.clientId.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const outPath = path.join(outDir, `${inv.invoiceNumber}_${safeName}.pdf`);
    const bytes = await buildClientInvoicePdf(inv, profile);
    fs.writeFileSync(outPath, bytes);
    written.push({
      client: inv.displayName,
      invoiceNumber: inv.invoiceNumber,
      rawCostUsd: inv.rawApiCostUsd,
      totalDueUsd: inv.totalDueUsd,
      marginPct: inv.effectiveMarginPct,
      file: outPath,
    });
  }

  if (args.includes('--json')) {
    console.log(JSON.stringify({ generated: written.length, outDir, invoices: written }, null, 2));
  } else {
    console.log(`\n=== AGENTBILL AGENCY INVOICES GENERATED (${written.length}) ===`);
    for (const w of written) {
      console.log(`  - ${w.invoiceNumber} | ${w.client} | Raw $${w.rawCostUsd.toFixed(2)} -> Billed $${w.totalDueUsd.toFixed(2)} (Margin ${w.marginPct}%)`);
      console.log(`    PDF: ${w.file}`);
    }
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'mcp') {
    await import('../mcp/server');
    return;
  }

  if (cmd === 'demo') {
    const mode = rest[0] === 'agency' ? 'agency' : 'incident';
    if (mode === 'agency') {
      const parsed = parseCsvUsage(SAMPLE_AGENCY_CSV, 'demo-agency.csv');
      await runInvoice(rest.slice(1), {
        records: parsed.records,
        sources: [{ name: 'demo-agency.csv', format: parsed.format, rowCount: parsed.records.length }],
      });
    } else {
      const parsed = parseCsvUsage(SAMPLE_INCIDENT_CSV, 'demo-incident.csv');
      await runAudit(rest.slice(1), {
        records: parsed.records,
        sources: [{ name: 'demo-incident.csv', format: parsed.format, rowCount: parsed.records.length }],
      });
    }
    return;
  }

  if (cmd === 'audit') {
    await runAudit(rest);
    return;
  }

  if (cmd === 'invoice') {
    await runInvoice(rest);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error('[AgentBill Error]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
