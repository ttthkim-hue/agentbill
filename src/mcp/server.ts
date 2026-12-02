/**
 * AgentBill Stdio MCP Server (Zero External Runtime Dependencies)
 * Connects Claude Code, Cursor, Antigravity, Codex, and custom AI agents directly
 * to local AI billing forensics, PDF dispute evidence packs, auto-fix configs, and agency client invoicing.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { buildClientInvoices, DEFAULT_AGENCY_PROFILE } from '../core/agencyBilling';
import { analyzeBillingForensics, simulateOptimizations } from '../core/forensicsEngine';
import { parseCsvUsage, parseInvoicePdfText, parseJsonUsage } from '../core/parsers';
import { buildClientInvoicePdf, buildDisputeEvidencePdf } from '../core/pdfGenerator';
import { extractTextFromPdfBytes } from '../core/pdfParser';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'agentbill_audit_file',
    description:
      'Audit a local OpenAI, Anthropic, Gemini, AWS Bedrock CSV/JSON/JSONL or PDF billing statement. Detects runaway agent loops (Modified Z-Score), reconciles token rate-card overcharges, and estimates prompt-caching/routing savings.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute or relative path to .csv, .json, .jsonl, or .pdf billing file' },
        zThreshold: { type: 'number', description: 'Modified Z-score threshold for spike detection (default 3.5)' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'agentbill_generate_dispute_pdf',
    description:
      'Generate a vector multi-page Provider Billing Dispute & Refund Evidence Pack PDF (with embedded spend chart, incident table, reconciliation summary, and ready-to-send support ticket letter).',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to billing CSV/JSON/PDF file' },
        outputPdfPath: { type: 'string', description: 'Destination path for generated vector PDF' },
      },
      required: ['filePath', 'outputPdfPath'],
    },
  },
  {
    name: 'agentbill_generate_client_invoices',
    description:
      'Split an AI agency usage CSV/JSON file by client/project/API key, apply custom markup and monthly retainer, and generate individual client-ready vector PDF invoices.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to agency CSV/JSON usage file' },
        outputDir: { type: 'string', description: 'Directory where client invoice PDFs will be saved' },
        markupPct: { type: 'number', description: 'Markup percentage applied to raw API cost (default 100 = 2.0x)' },
        retainerUsd: { type: 'number', description: 'Flat monthly retainer USD per client (default 250)' },
        agencyName: { type: 'string', description: 'Agency display name for invoice header' },
        hideRawApiCost: { type: 'boolean', description: 'Hide raw provider cost and display bundled AI compute (default true)' },
      },
      required: ['filePath', 'outputDir'],
    },
  },
  {
    name: 'agentbill_generate_fix_configs',
    description:
      'Generate drop-in preventive circuit-breaker and model-routing guardrail files (agentbill-guard.ts, litellm-guard.yaml, n8n-circuit-breaker.json) calibrated to the audited billing baseline.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Path to billing CSV/JSON/PDF file' },
        outputDir: { type: 'string', description: 'Directory where fix files will be written' },
      },
      required: ['filePath', 'outputDir'],
    },
  },
];

async function loadSingleFile(filePath: string) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(`File not found: ${abs}`);
  const name = path.basename(abs);
  const ext = path.extname(abs).toLowerCase();
  if (ext === '.pdf') {
    const text = await extractTextFromPdfBytes(new Uint8Array(fs.readFileSync(abs)));
    const parsed = parseInvoicePdfText(text, name);
    return { records: parsed.records, sources: [{ name, format: parsed.format, rowCount: parsed.records.length }] };
  }
  const raw = fs.readFileSync(abs, 'utf-8');
  const parsed = ext === '.json' || ext === '.jsonl' ? parseJsonUsage(raw, name) : parseCsvUsage(raw, name);
  return { records: parsed.records, sources: [{ name, format: parsed.format, rowCount: parsed.records.length }] };
}

async function handleToolCall(name: string, args: Record<string, unknown>) {
  const filePath = String(args.filePath || '');
  const { records, sources } = await loadSingleFile(filePath);

  if (name === 'agentbill_audit_file') {
    const z = typeof args.zThreshold === 'number' ? args.zThreshold : 3.5;
    const report = analyzeBillingForensics(records, sources, z);
    const sim = simulateOptimizations(report, {
      targetCacheHitRatePct: 60,
      simpleCallRoutingPct: 50,
      enableCircuitBreaker: true,
    });
    return {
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
        annualizedUsd: sim.annualizedSavingsUsd,
      },
      disputeLetterText: report.disputeLetterText,
    };
  }

  if (name === 'agentbill_generate_dispute_pdf') {
    const report = analyzeBillingForensics(records, sources);
    const sim = simulateOptimizations(report, {
      targetCacheHitRatePct: 60,
      simpleCallRoutingPct: 50,
      enableCircuitBreaker: true,
    });
    const outPdf = path.resolve(String(args.outputPdfPath || 'dispute-evidence-pack.pdf'));
    fs.mkdirSync(path.dirname(outPdf), { recursive: true });
    const bytes = await buildDisputeEvidencePdf(report, sim);
    fs.writeFileSync(outPdf, bytes);
    return {
      status: 'created',
      outputPdfPath: outPdf,
      bytes: bytes.length,
      auditHash: report.auditHash,
      incidentsCount: report.incidents.length,
      totalExcessAnomalyUsd: report.totalExcessAnomalyUsd,
    };
  }

  if (name === 'agentbill_generate_client_invoices') {
    const report = analyzeBillingForensics(records, sources);
    const profile = {
      ...DEFAULT_AGENCY_PROFILE,
      agencyName: typeof args.agencyName === 'string' && args.agencyName ? args.agencyName : DEFAULT_AGENCY_PROFILE.agencyName,
      defaultMarkupPct: typeof args.markupPct === 'number' ? args.markupPct : DEFAULT_AGENCY_PROFILE.defaultMarkupPct,
      defaultRetainerUsd: typeof args.retainerUsd === 'number' ? args.retainerUsd : DEFAULT_AGENCY_PROFILE.defaultRetainerUsd,
      hideRawApiCost: typeof args.hideRawApiCost === 'boolean' ? args.hideRawApiCost : true,
    };
    const outDir = path.resolve(String(args.outputDir || './invoices'));
    fs.mkdirSync(outDir, { recursive: true });
    const invoices = buildClientInvoices(report, profile);
    const created = [];
    for (const inv of invoices) {
      const safe = inv.clientId.replace(/[^a-zA-Z0-9_-]+/g, '_');
      const file = path.join(outDir, `${inv.invoiceNumber}_${safe}.pdf`);
      const bytes = await buildClientInvoicePdf(inv, profile);
      fs.writeFileSync(file, bytes);
      created.push({
        client: inv.displayName,
        invoiceNumber: inv.invoiceNumber,
        rawApiCostUsd: inv.rawApiCostUsd,
        totalDueUsd: inv.totalDueUsd,
        effectiveMarginPct: inv.effectiveMarginPct,
        pdfPath: file,
        bytes: bytes.length,
      });
    }
    return { status: 'created', outputDir: outDir, count: created.length, invoices: created };
  }

  if (name === 'agentbill_generate_fix_configs') {
    const report = analyzeBillingForensics(records, sources);
    const sim = simulateOptimizations(report, {
      targetCacheHitRatePct: 60,
      simpleCallRoutingPct: 50,
      enableCircuitBreaker: true,
    });
    const outDir = path.resolve(String(args.outputDir || './fixes'));
    fs.mkdirSync(outDir, { recursive: true });
    const files = [
      { name: 'agentbill-guard.ts', content: sim.guardrailTsCode },
      { name: 'litellm-guard.yaml', content: sim.litellmYamlConfig },
      { name: 'n8n-circuit-breaker.json', content: sim.n8nCodeNodeJson },
    ];
    for (const f of files) {
      fs.writeFileSync(path.join(outDir, f.name), f.content, 'utf-8');
    }
    return {
      status: 'created',
      outputDir: outDir,
      files: files.map((f) => path.join(outDir, f.name)),
      projectedSavingsUsd: sim.totalProjectedSavingsUsd,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function send(msg: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let requestQueue: Promise<void> = Promise.resolve();

async function processLine(line: string): Promise<void> {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    return;
  }

  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'agentbill', version: '1.0.0' },
        capabilities: { tools: {} },
      },
    });
    return;
  }

  if (req.method === 'notifications/initialized') return;

  if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
    return;
  }

  if (req.method === 'tools/call') {
    const params = req.params || {};
    const toolName = String(params.name || '');
    const toolArgs = (params.arguments || {}) as Record<string, unknown>;
    try {
      const data = await handleToolCall(toolName, toolArgs);
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
    return;
  }

  if (req.id !== undefined) {
    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    });
  }
}

rl.on('line', (line) => {
  requestQueue = requestQueue.then(() => processLine(line));
});
