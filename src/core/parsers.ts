import { computeTokenCostUsd, inferProvider, resolveModelPricing } from './pricingCatalog';
import { InputSourceFormat, UsageRecord } from './types';

/**
 * RFC-4180 compliant CSV parser (handles quoted fields, embedded commas, escaped quotes, CRLF, UTF-8 BOM).
 */
export function parseCsvRows(rawText: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      // handled on \n or standalone \r
      if (text[i + 1] !== '\n') {
        row.push(field.trim());
        matrix.push(row);
        row = [];
        field = '';
      }
    } else if (ch === '\n') {
      row.push(field.trim());
      matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((cell) => cell.length > 0));
  if (nonEmpty.length < 2) return { headers: nonEmpty[0] || [], rows: [] };

  const headers = nonEmpty[0].map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < nonEmpty.length; r++) {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = nonEmpty[r][c] ?? '';
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function pickField(row: Record<string, string>, candidates: string[]): string {
  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.toLowerCase().trim(), v);
  }
  for (const key of candidates) {
    const hit = lowerMap.get(key.toLowerCase());
    if (hit !== undefined && hit.trim() !== '') return hit.trim();
  }
  return '';
}

function parseNumber(val: string): number {
  if (!val) return 0;
  const cleaned = val.replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseNullableNumber(val: string): number | null {
  if (!val || val.trim() === '') return null;
  const cleaned = val.replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeTimestamp(raw: string): { iso: string; date: string; hourBucket: string } {
  const cleaned = raw.trim();
  if (!cleaned) {
    const fallback = '2026-11-01T00:00:00Z';
    return { iso: fallback, date: '2026-11-01', hourBucket: '2026-11-01 00:00' };
  }
  // Unix timestamp seconds
  if (/^\d{10}$/.test(cleaned)) {
    const d = new Date(Number(cleaned) * 1000);
    const iso = d.toISOString();
    return { iso, date: iso.slice(0, 10), hourBucket: `${iso.slice(0, 10)} ${iso.slice(11, 13)}:00` };
  }
  // YYYY-MM-DD only
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return { iso: `${cleaned}T00:00:00Z`, date: cleaned, hourBucket: `${cleaned} 00:00` };
  }
  const d = new Date(cleaned);
  if (!Number.isNaN(d.getTime())) {
    const iso = d.toISOString();
    return { iso, date: iso.slice(0, 10), hourBucket: `${iso.slice(0, 10)} ${iso.slice(11, 13)}:00` };
  }
  // Extract YYYY-MM-DD anywhere inside string
  const m = cleaned.match(/(\d{4}-\d{2}-\d{2})/);
  if (m) {
    return { iso: `${m[1]}T00:00:00Z`, date: m[1], hourBucket: `${m[1]} 00:00` };
  }
  return { iso: '2026-11-01T00:00:00Z', date: '2026-11-01', hourBucket: '2026-11-01 00:00' };
}

export function detectCsvFormat(headers: string[]): InputSourceFormat {
  const h = headers.map((x) => x.toLowerCase()).join('|');
  if (h.includes('n_context_tokens_total') || h.includes('snapshot_id') || h.includes('organization_id') || h.includes('line_item')) {
    return 'openai_csv';
  }
  if (h.includes('cache_creation_input_tokens') || h.includes('workspace') || h.includes('anthropic')) {
    return 'anthropic_csv';
  }
  if (h.includes('sku description') || h.includes('usage start time') || h.includes('project name')) {
    return 'gcp_gemini_csv';
  }
  if (h.includes('lineitem/unblendedcost') || h.includes('lineitem/usagestartdate')) {
    return 'aws_bedrock_csv';
  }
  return 'generic_csv';
}

export function parseCsvUsage(rawCsv: string, sourceFile = 'upload.csv'): {
  format: InputSourceFormat;
  records: UsageRecord[];
} {
  const { headers, rows } = parseCsvRows(rawCsv);
  const format = detectCsvFormat(headers);
  const records: UsageRecord[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const tsRaw = pickField(r, [
      'timestamp',
      'start_time',
      'date',
      'usage_date',
      'usage start time',
      'lineitem/usagestartdate',
      'created_at',
      'time',
    ]);
    const modelRaw = pickField(r, [
      'model',
      'snapshot_id',
      'line_item',
      'sku description',
      'product/model',
      'model_id',
      'engine',
    ]);
    const providerRaw = pickField(r, ['provider', 'vendor', 'service', 'service description', 'product/productname']);
    const clientRaw = pickField(r, [
      'client',
      'client_id',
      'client_name',
      'project',
      'project_id',
      'project_name',
      'project name',
      'workspace',
      'resourcetags/user:client',
      'customer',
      'tenant',
    ]);
    const apiKeyRaw = pickField(r, ['api_key', 'api_key_name', 'api_key_id', 'key_name', 'key_id']);

    const inputTokens = parseNumber(
      pickField(r, ['input_tokens', 'n_context_tokens_total', 'prompt_tokens', 'uncached_input_tokens'])
    );
    const outputTokens = parseNumber(
      pickField(r, ['output_tokens', 'n_generated_tokens_total', 'completion_tokens'])
    );
    const cacheReadTokens = parseNumber(
      pickField(r, ['cache_read_tokens', 'cache_read_input_tokens', 'n_cached_context_tokens_total', 'cached_tokens'])
    );
    const cacheWriteTokens = parseNumber(
      pickField(r, ['cache_write_tokens', 'cache_creation_input_tokens', 'cache_write_input_tokens'])
    );
    const requests = Math.max(
      1,
      Math.round(parseNumber(pickField(r, ['requests', 'n_requests', 'num_requests', 'calls', 'count'])) || 1)
    );
    const billedUsd = parseNullableNumber(
      pickField(r, [
        'cost_usd',
        'cost_in_usd',
        'billed_usd',
        'billed',
        'cost',
        'cost ($)',
        'amount',
        'amount_usd',
        'total_cost',
        'spend',
        'lineitem/unblendedcost',
        'usd',
      ])
    );

    // Skip blank summary/non-numeric rows
    if (!modelRaw && billedUsd === null && inputTokens === 0 && outputTokens === 0) {
      continue;
    }

    const model = modelRaw || 'unknown-model';
    const pricing = resolveModelPricing(model, providerRaw);
    const provider = pricing?.provider || inferProvider(providerRaw, model);
    const recalculatedUsd = computeTokenCostUsd(
      pricing,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens
    );
    const effectiveUsd = billedUsd !== null ? billedUsd : recalculatedUsd;
    const deltaUsd =
      billedUsd !== null && recalculatedUsd > 0
        ? Math.round((billedUsd - recalculatedUsd) * 1_000_000) / 1_000_000
        : 0;
    const { iso, date, hourBucket } = normalizeTimestamp(tsRaw);

    records.push({
      id: `${sourceFile}#${i + 1}`,
      timestamp: iso,
      date,
      hourBucket,
      provider,
      model,
      normalizedModel: pricing?.id || model.toLowerCase(),
      client: clientRaw || apiKeyRaw || 'default-workspace',
      apiKey: apiKeyRaw || clientRaw || 'default-key',
      requests,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      billedUsd,
      recalculatedUsd,
      effectiveUsd,
      deltaUsd,
      sourceFile,
      sourceFormat: format,
    });
  }

  return { format, records };
}

export function parseJsonUsage(rawJson: string, sourceFile = 'upload.json'): {
  format: InputSourceFormat;
  records: UsageRecord[];
} {
  const trimmed = rawJson.trim();
  let items: Record<string, unknown>[] = [];
  if (!trimmed) return { format: 'json_logs', records: [] };

  let parsedWhole: unknown = null;
  let parsedAsSingle = false;
  try {
    parsedWhole = JSON.parse(trimmed);
    parsedAsSingle = true;
  } catch {
    parsedAsSingle = false;
  }

  if (parsedAsSingle) {
    if (Array.isArray(parsedWhole)) {
      items = parsedWhole as Record<string, unknown>[];
    } else if (parsedWhole && typeof parsedWhole === 'object') {
      const obj = parsedWhole as Record<string, unknown>;
      if (Array.isArray(obj.data)) items = obj.data as Record<string, unknown>[];
      else if (Array.isArray(obj.records)) items = obj.records as Record<string, unknown>[];
      else if (Array.isArray(obj.usage)) items = obj.usage as Record<string, unknown>[];
      else items = [obj];
    }
  } else {
    // Parse JSONL line by line
    for (const line of trimmed.split(/\r?\n/)) {
      const l = line.trim();
      if (!l) continue;
      items.push(JSON.parse(l) as Record<string, unknown>);
    }
  }

  // Convert normalized objects into string map and reuse CSV row logic cleanly
  const records: UsageRecord[] = [];
  for (let i = 0; i < items.length; i++) {
    const obj = items[i];
    const strRow: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== null && v !== undefined && typeof v !== 'object') {
        strRow[k] = String(v);
      }
    }
    const tsRaw = pickField(strRow, ['timestamp', 'date', 'start_time', 'created_at']);
    const modelRaw = pickField(strRow, ['model', 'snapshot_id', 'model_id']) || 'unknown-model';
    const providerRaw = pickField(strRow, ['provider', 'vendor']);
    const clientRaw = pickField(strRow, ['client', 'client_id', 'project', 'project_id', 'workspace']);
    const apiKeyRaw = pickField(strRow, ['api_key', 'api_key_name', 'key_id']);
    const inputTokens = parseNumber(pickField(strRow, ['input_tokens', 'prompt_tokens']));
    const outputTokens = parseNumber(pickField(strRow, ['output_tokens', 'completion_tokens']));
    const cacheReadTokens = parseNumber(pickField(strRow, ['cache_read_tokens', 'cached_tokens']));
    const cacheWriteTokens = parseNumber(pickField(strRow, ['cache_write_tokens', 'cache_creation_input_tokens']));
    const requests = Math.max(1, Math.round(parseNumber(pickField(strRow, ['requests', 'calls'])) || 1));
    const billedUsd = parseNullableNumber(pickField(strRow, ['cost_usd', 'billed_usd', 'cost', 'amount', 'spend', 'total_cost']));

    const pricing = resolveModelPricing(modelRaw, providerRaw);
    const provider = pricing?.provider || inferProvider(providerRaw, modelRaw);
    const recalculatedUsd = computeTokenCostUsd(pricing, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens);
    const effectiveUsd = billedUsd !== null ? billedUsd : recalculatedUsd;
    const deltaUsd =
      billedUsd !== null && recalculatedUsd > 0
        ? Math.round((billedUsd - recalculatedUsd) * 1_000_000) / 1_000_000
        : 0;
    const { iso, date, hourBucket } = normalizeTimestamp(tsRaw);

    records.push({
      id: `${sourceFile}#${i + 1}`,
      timestamp: iso,
      date,
      hourBucket,
      provider,
      model: modelRaw,
      normalizedModel: pricing?.id || modelRaw.toLowerCase(),
      client: clientRaw || apiKeyRaw || 'default-workspace',
      apiKey: apiKeyRaw || clientRaw || 'default-key',
      requests,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      billedUsd,
      recalculatedUsd,
      effectiveUsd,
      deltaUsd,
      sourceFile,
      sourceFormat: 'json_logs',
    });
  }

  return { format: 'json_logs', records };
}

/**
 * Parses extracted plain text from a provider PDF billing invoice (OpenAI, Anthropic, AWS, GCP)
 * into structured UsageRecord rows so PDF statements feed seamlessly into the exact same forensics engine.
 */
export function parseInvoicePdfText(extractedText: string, sourceFile = 'invoice.pdf'): {
  format: InputSourceFormat;
  records: UsageRecord[];
} {
  const lines = extractedText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);

  // Infer billing date from invoice header if present
  let defaultDate = '2026-11-30';
  const isoMatch = extractedText.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) {
    defaultDate = isoMatch[1];
  } else {
    const monMatch = extractedText.match(
      /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})/i
    );
    if (monMatch) {
      const parsed = new Date(`${monMatch[1]} ${monMatch[2]}, ${monMatch[3]} UTC`);
      if (!Number.isNaN(parsed.getTime())) defaultDate = parsed.toISOString().slice(0, 10);
    }
  }

  const lowerFull = extractedText.toLowerCase();
  const docProvider = lowerFull.includes('anthropic')
    ? 'anthropic'
    : lowerFull.includes('amazon web services') || lowerFull.includes('bedrock')
    ? 'aws_bedrock'
    : lowerFull.includes('google cloud') || lowerFull.includes('gemini')
    ? 'google'
    : lowerFull.includes('openai')
    ? 'openai'
    : '';

  const modelRegex =
    /(gpt-5(?:-mini|-nano)?|gpt-4\.1(?:-mini|-nano)?|gpt-4o(?:-mini)?|gpt-4-turbo|o1(?:-preview)?|o3(?:-mini)?|o4-mini|claude-[a-z0-9.-]+|gemini-[a-z0-9.-]+|deepseek-[a-z0-9.-]+|grok-[a-z0-9.-]+|mistral-[a-z0-9.-]+|nova-(?:pro|lite)|text-embedding-3-(?:large|small))/i;
  const usdRegex = /\$\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,4})?|[0-9]+(?:\.[0-9]{1,4})?)/g;

  const records: UsageRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(subtotal|total|amount due|tax|balance due|invoice total)/i.test(line)) continue;
    const mMatch = line.match(modelRegex);
    const amounts = [...line.matchAll(usdRegex)].map((m) => parseNumber(m[1]));
    if (!mMatch && amounts.length === 0) continue;
    if (!mMatch) continue;

    const billedUsd = amounts.length > 0 ? amounts[amounts.length - 1] : null;
    if (billedUsd === null || billedUsd <= 0) continue;

    const lineDateMatch = line.match(/(\d{4}-\d{2}-\d{2})/);
    const date = lineDateMatch ? lineDateMatch[1] : defaultDate;
    const model = mMatch[1];
    const pricing = resolveModelPricing(model, docProvider);
    const provider = pricing?.provider || inferProvider(docProvider, model);

    // Optional token count hint in line (e.g. "12.4M tokens" or "4,500,000 input")
    let inputTokens = 0;
    let outputTokens = 0;
    const tokM = line.match(/([0-9,.]+)\s*([MK])?\s*(?:input|prompt)?\s*tokens?/i);
    if (tokM) {
      const base = parseNumber(tokM[1]);
      const mult = tokM[2]?.toUpperCase() === 'M' ? 1_000_000 : tokM[2]?.toUpperCase() === 'K' ? 1_000 : 1;
      inputTokens = Math.round(base * mult * 0.75);
      outputTokens = Math.round(base * mult * 0.25);
    }

    const recalculatedUsd = computeTokenCostUsd(pricing, inputTokens, outputTokens, 0, 0);
    records.push({
      id: `${sourceFile}#L${i + 1}`,
      timestamp: `${date}T12:00:00Z`,
      date,
      hourBucket: `${date} 12:00`,
      provider,
      model,
      normalizedModel: pricing?.id || model.toLowerCase(),
      client: 'pdf-statement',
      apiKey: 'pdf-invoice',
      requests: 1,
      inputTokens,
      outputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      billedUsd,
      recalculatedUsd,
      effectiveUsd: billedUsd,
      deltaUsd: recalculatedUsd > 0 ? Math.round((billedUsd - recalculatedUsd) * 1_000_000) / 1_000_000 : 0,
      sourceFile,
      sourceFormat: 'pdf_invoice',
    });
  }

  return { format: 'pdf_invoice', records };
}

export const SAMPLE_INCIDENT_CSV = `timestamp,provider,model,client,api_key_name,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd
2026-11-01T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1420,4200000,680000,120000,0,17.45
2026-11-02T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1380,4050000,640000,110000,0,16.66
2026-11-03T10:00:00Z,anthropic,claude-sonnet-4,acme-rag-agent,prod-rag-key,890,3200000,510000,400000,50000,17.56
2026-11-04T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1510,4400000,710000,150000,0,18.29
2026-11-05T10:00:00Z,google,gemini-2.5-pro,acme-doc-parser,prod-gcp-key,640,5100000,420000,0,0,10.58
2026-11-06T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1490,4320000,695000,130000,0,17.91
2026-11-07T10:00:00Z,anthropic,claude-sonnet-4,acme-rag-agent,prod-rag-key,910,3350000,540000,420000,40000,18.43
2026-11-08T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1440,4180000,660000,140000,0,17.23
2026-11-09T10:00:00Z,openai,gpt-4o-mini,acme-classifier,prod-mini-key,8400,6200000,980000,300000,0,1.54
2026-11-10T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1530,4460000,720000,120000,0,18.50
2026-11-11T10:00:00Z,anthropic,claude-sonnet-4,acme-rag-agent,prod-rag-key,930,3420000,530000,410000,35000,18.46
2026-11-12T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1470,4250000,670000,125000,0,17.48
2026-11-13T10:00:00Z,google,gemini-2.5-pro,acme-doc-parser,prod-gcp-key,670,5300000,450000,0,0,11.13
2026-11-14T03:00:00Z,openai,gpt-4o,n8n-webhook-worker,n8n-prod-loop-key,48200,312000000,58400000,0,0,1398.50
2026-11-14T15:00:00Z,anthropic,claude-opus-4,n8n-webhook-worker,n8n-fallback-key,6100,28500000,8200000,0,0,1042.50
2026-11-15T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1610,4680000,750000,140000,0,19.38
2026-11-16T10:00:00Z,anthropic,claude-sonnet-4,acme-rag-agent,prod-rag-key,880,3180000,505000,390000,42000,17.39
2026-11-17T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1520,4410000,705000,130000,0,18.24
2026-11-18T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1495,4350000,690000,135000,0,17.94
2026-11-19T10:00:00Z,google,gemini-2.5-pro,acme-doc-parser,prod-gcp-key,690,5450000,460000,0,0,11.41
2026-11-20T10:00:00Z,openai,gpt-4o,acme-support-bot,prod-acme-key,1550,4520000,725000,145000,0,18.73
2026-11-21T10:00:00Z,anthropic,claude-sonnet-4,acme-rag-agent,prod-rag-key,940,3480000,555000,430000,45000,19.06`;

export const SAMPLE_AGENCY_CSV = `timestamp,provider,model,client,api_key_name,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd
2026-11-02T09:00:00Z,openai,gpt-4o,Nordic Skin Co.,key-nordic-cs,6400,28500000,4800000,2100000,0,121.88
2026-11-10T09:00:00Z,anthropic,claude-sonnet-4,Nordic Skin Co.,key-nordic-copy,2100,14200000,3100000,1800000,250000,90.58
2026-11-18T09:00:00Z,openai,gpt-4o-mini,Nordic Skin Co.,key-nordic-tag,34000,42000000,6400000,5000000,0,10.52
2026-11-04T11:00:00Z,anthropic,claude-sonnet-4,Apex Legal Ops,key-apex-doc,5200,48000000,9200000,8500000,900000,287.93
2026-11-15T11:00:00Z,openai,o3,Apex Legal Ops,key-apex-reason,1150,12400000,4800000,1200000,0,63.80
2026-11-06T14:00:00Z,google,gemini-2.5-pro,K-Commerce Hub,key-kcom-catalog,9800,65000000,8400000,4000000,0,166.50
2026-11-19T14:00:00Z,google,gemini-2.5-flash,K-Commerce Hub,key-kcom-ocr,29000,88000000,12500000,9500000,0,58.36
2026-11-08T16:00:00Z,openai,gpt-4.1,Velo Logistics AI,key-velo-route,7300,36000000,5900000,3200000,0,120.80
2026-11-22T16:00:00Z,anthropic,claude-3-5-haiku,Velo Logistics AI,key-velo-dispatch,18500,31000000,7200000,4500000,300000,54.26`;
