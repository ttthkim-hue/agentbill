'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Terminal,
  Upload,
  Wrench,
} from 'lucide-react';
import { buildClientInvoices, DEFAULT_AGENCY_PROFILE, formatMoney } from '@/core/agencyBilling';
import { analyzeBillingForensics, simulateOptimizations } from '@/core/forensicsEngine';
import {
  parseCsvUsage,
  parseInvoicePdfText,
  parseJsonUsage,
  SAMPLE_AGENCY_CSV,
  SAMPLE_INCIDENT_CSV,
} from '@/core/parsers';
import { buildClientInvoicePdf, buildDisputeEvidencePdf } from '@/core/pdfGenerator';
import { extractTextFromPdfBytes } from '@/core/pdfParser';
import {
  AgencyProfile,
  ClientBillingOverride,
  InputSourceFormat,
  UsageRecord,
} from '@/core/types';
import { AnomalyTimelineChart } from './AnomalyTimelineChart';

type WorkspaceTab = 'forensics' | 'optimizer' | 'agency' | 'cli_mcp';

interface LoadedFileState {
  name: string;
  format: InputSourceFormat;
  rowCount: number;
  records: UsageRecord[];
}

function downloadBlob(bytes: Uint8Array | string, filename: string, mime: string): void {
  const blob =
    typeof bytes === 'string'
      ? new Blob([bytes], { type: mime })
      : new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AgentBillWorkbench() {
  const initial = useMemo(() => {
    const parsed = parseCsvUsage(SAMPLE_INCIDENT_CSV, 'demo-runaway-n8n-incident.csv');
    return [
      {
        name: 'demo-runaway-n8n-incident.csv',
        format: parsed.format,
        rowCount: parsed.records.length,
        records: parsed.records,
      },
    ];
  }, []);

  const [tab, setTab] = useState<WorkspaceTab>('forensics');
  const [loadedFiles, setLoadedFiles] = useState<LoadedFileState[]>(initial);
  const [zThreshold, setZThreshold] = useState<number>(3.5);
  const [dragActive, setDragActive] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [buildingPdf, setBuildingPdf] = useState<string | null>(null);

  // Optimizer sliders
  const [cacheTargetPct, setCacheTargetPct] = useState<number>(60);
  const [routingPct, setRoutingPct] = useState<number>(50);
  const [circuitBreakerOn, setCircuitBreakerOn] = useState<boolean>(true);
  const [activeFixTab, setActiveFixTab] = useState<'ts' | 'litellm' | 'n8n'>('ts');

  // Agency profile & per-client overrides
  const [agency, setAgency] = useState<AgencyProfile>(DEFAULT_AGENCY_PROFILE);
  const [clientOverrides, setClientOverrides] = useState<Record<string, Partial<ClientBillingOverride>>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allRecords = useMemo(() => loadedFiles.flatMap((f) => f.records), [loadedFiles]);
  const sourceMeta = useMemo(
    () => loadedFiles.map((f) => ({ name: f.name, format: f.format, rowCount: f.rowCount })),
    [loadedFiles]
  );

  const report = useMemo(
    () => analyzeBillingForensics(allRecords, sourceMeta, zThreshold),
    [allRecords, sourceMeta, zThreshold]
  );

  const sim = useMemo(
    () =>
      simulateOptimizations(report, {
        targetCacheHitRatePct: cacheTargetPct,
        simpleCallRoutingPct: routingPct,
        enableCircuitBreaker: circuitBreakerOn,
      }),
    [report, cacheTargetPct, routingPct, circuitBreakerOn]
  );

  const clientInvoices = useMemo(
    () => buildClientInvoices(report, agency, clientOverrides),
    [report, agency, clientOverrides]
  );

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const loadDemo = (mode: 'incident' | 'agency') => {
    setIngestError(null);
    if (mode === 'agency') {
      const parsed = parseCsvUsage(SAMPLE_AGENCY_CSV, 'demo-agency-4clients.csv');
      setLoadedFiles([
        {
          name: 'demo-agency-4clients.csv',
          format: parsed.format,
          rowCount: parsed.records.length,
          records: parsed.records,
        },
      ]);
      setTab('agency');
    } else {
      const parsed = parseCsvUsage(SAMPLE_INCIDENT_CSV, 'demo-runaway-n8n-incident.csv');
      setLoadedFiles([
        {
          name: 'demo-runaway-n8n-incident.csv',
          format: parsed.format,
          rowCount: parsed.records.length,
          records: parsed.records,
        },
      ]);
      setTab('forensics');
    }
  };

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIngesting(true);
    setIngestError(null);
    const nextLoaded: LoadedFileState[] = [];

    try {
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.pdf')) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const extracted = await extractTextFromPdfBytes(buf);
          const parsed = parseInvoicePdfText(extracted, file.name);
          if (parsed.records.length === 0) {
            throw new Error(
              `Could not detect model line items with USD amounts inside "${file.name}". Ensure it is a text-based OpenAI/Anthropic/AWS/GCP billing PDF.`
            );
          }
          nextLoaded.push({
            name: file.name,
            format: parsed.format,
            rowCount: parsed.records.length,
            records: parsed.records,
          });
        } else if (lower.endsWith('.json') || lower.endsWith('.jsonl')) {
          const text = await file.text();
          const parsed = parseJsonUsage(text, file.name);
          nextLoaded.push({
            name: file.name,
            format: parsed.format,
            rowCount: parsed.records.length,
            records: parsed.records,
          });
        } else {
          const text = await file.text();
          const parsed = parseCsvUsage(text, file.name);
          if (parsed.records.length === 0) {
            throw new Error(`No parseable usage rows found in "${file.name}".`);
          }
          nextLoaded.push({
            name: file.name,
            format: parsed.format,
            rowCount: parsed.records.length,
            records: parsed.records,
          });
        }
      }

      if (nextLoaded.length > 0) {
        setLoadedFiles(nextLoaded);
        setClientOverrides({});
      }
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'Failed to parse dropped file.');
    } finally {
      setIngesting(false);
    }
  };

  const handleDownloadDisputePdf = async () => {
    setBuildingPdf('dispute');
    try {
      const bytes = await buildDisputeEvidencePdf(report, sim);
      downloadBlob(bytes, `AgentBill_Dispute_Pack_${report.auditHash}.pdf`, 'application/pdf');
    } finally {
      setBuildingPdf(null);
    }
  };

  const handleDownloadClientPdf = async (clientId: string) => {
    const inv = clientInvoices.find((i) => i.clientId === clientId);
    if (!inv) return;
    setBuildingPdf(clientId);
    try {
      const bytes = await buildClientInvoicePdf(inv, agency);
      const safe = inv.clientId.replace(/[^a-zA-Z0-9_-]+/g, '_');
      downloadBlob(bytes, `${inv.invoiceNumber}_${safe}.pdf`, 'application/pdf');
    } finally {
      setBuildingPdf(null);
    }
  };

  const handleDownloadAllInvoices = async () => {
    setBuildingPdf('all_invoices');
    try {
      for (const inv of clientInvoices) {
        const bytes = await buildClientInvoicePdf(inv, agency);
        const safe = inv.clientId.replace(/[^a-zA-Z0-9_-]+/g, '_');
        downloadBlob(bytes, `${inv.invoiceNumber}_${safe}.pdf`, 'application/pdf');
      }
    } finally {
      setBuildingPdf(null);
    }
  };

  const totalAgencyRevenueUsd = clientInvoices.reduce((s, i) => s + i.totalDueUsd, 0);
  const totalAgencyCostUsd = clientInvoices.reduce((s, i) => s + i.rawApiCostUsd, 0);
  const totalAgencyProfitUsd = totalAgencyRevenueUsd - totalAgencyCostUsd;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Precision Instrument Bar (Obsidian) */}
      <header className="sticky top-0 z-40 bg-[#090E1A] text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <span className="w-8 h-8 rounded-lg bg-[#2563EB] flex items-center justify-center shadow-[0_0_20px_rgba(37,99,235,0.45)]">
              <ShieldCheck className="w-4 h-4 text-white" strokeWidth={2.4} />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[16px] font-extrabold tracking-[-0.03em]">AgentBill</span>
                <span className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                  v1.0 MIT
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                Local-First AI Billing Forensics, Auto-Fix &amp; Client PDF Invoicing
              </p>
            </div>
          </div>

          <nav aria-label="Workstation Views" className="hidden lg:flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10">
            {[
              { id: 'forensics' as const, label: 'Forensics & Dispute PDF', icon: ShieldAlert },
              { id: 'optimizer' as const, label: 'Auto-Fix Optimizer', icon: Wrench },
              { id: 'agency' as const, label: 'Agency Client Invoices', icon: Receipt },
              { id: 'cli_mcp' as const, label: 'CLI & MCP Install', icon: Terminal },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-semibold whitespace-nowrap ${
                    active ? 'bg-[#2563EB] text-white' : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#090E1A] text-[13px] font-bold hover:bg-slate-100"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload CSV / PDF</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".csv,.json,.jsonl,.pdf"
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="lg:hidden border-t border-white/10 px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'forensics' as const, label: 'Forensics & PDF' },
            { id: 'optimizer' as const, label: 'Auto-Fix' },
            { id: 'agency' as const, label: 'Agency Invoices' },
            { id: 'cli_mcp' as const, label: 'CLI & MCP' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap ${
                tab === item.id ? 'bg-[#2563EB] text-white' : 'bg-white/5 text-slate-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Universal Multi-Format File Drop & Active Session Strip */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-4 sm:p-5 transition-colors ${
            dragActive
              ? 'border-[#2563EB] bg-blue-50/70'
              : 'border-[var(--border-strong)] bg-white'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[15px] font-bold text-[var(--ink-primary)]">
                    Drop OpenAI, Anthropic, Gemini, AWS Bedrock CSV / JSON / PDF Invoices
                  </h1>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--safe-bg)] text-[var(--safe)] border border-[var(--safe-border)]">
                    100% Browser-Local · 0 KB Uploaded
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--ink-muted)] font-mono-num">
                  {loadedFiles.map((f) => (
                    <span
                      key={f.name}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border border-[var(--border-hairline)]"
                    >
                      <FileText className="w-3 h-3 text-[#2563EB]" />
                      {f.name} ({f.format.toUpperCase()} · {f.rowCount} rows)
                    </span>
                  ))}
                  <span className="text-[var(--ink-muted)]">
                    Ref: <strong className="text-[var(--ink-primary)]">{report.auditHash}</strong>
                  </span>
                  <span>
                    Window: {report.dateRange.start} to {report.dateRange.end}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => loadDemo('incident')}
                className="px-3 py-1.5 rounded-lg text-[12px] font-semibold border border-[var(--border-strong)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Demo: Runaway Loop ($2.8k)
              </button>
              <button
                type="button"
                onClick={() => loadDemo('agency')}
                className="px-3 py-1.5 rounded-lg text-[12px] font-semibold border border-[var(--border-strong)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Demo: 4-Client Agency CSV
              </button>
            </div>
          </div>

          {ingesting && (
            <p className="mt-3 text-[13px] font-semibold text-[#2563EB]">
              Extracting text &amp; reconciling token pricing locally in browser memory...
            </p>
          )}
          {ingestError && (
            <p className="mt-3 text-[13px] font-semibold text-[var(--danger)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg px-3 py-2">
              {ingestError}
            </p>
          )}
        </section>

        {/* TAB 1: FORENSICS & DISPUTE PACK */}
        {tab === 'forensics' && (
          <div className="space-y-6">
            {/* 4 KPI Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5">
                <p className="text-[12px] font-semibold text-[var(--ink-muted)] uppercase tracking-wide">
                  Total Cycle Spend
                </p>
                <p className="mt-2 text-[28px] font-extrabold font-mono-num text-[var(--ink-primary)]">
                  ${report.totalBilledUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="mt-1 text-[12px] text-[var(--ink-muted)] font-mono-num">
                  {report.totalRequests.toLocaleString()} calls · {(report.totalInputTokens / 1_000_000).toFixed(1)}M in
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5">
                <p className="text-[12px] font-semibold text-[var(--ink-muted)] uppercase tracking-wide">
                  Normal Daily Baseline
                </p>
                <p className="mt-2 text-[28px] font-extrabold font-mono-num text-[var(--safe)]">
                  ${report.baselineDailyMedianUsd.toFixed(2)}
                  <span className="text-[14px] font-medium text-[var(--ink-muted)]">/day</span>
                </p>
                <p className="mt-1 text-[12px] text-[var(--ink-muted)] font-mono-num">
                  Cache hit: {report.overallCacheHitPct}% · Rate delta: {report.reconciliationDeltaUsd >= 0 ? '+' : ''}${report.reconciliationDeltaUsd.toFixed(2)}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5">
                <p className="text-[12px] font-semibold text-[var(--ink-muted)] uppercase tracking-wide">
                  Anomalous Excess Spend
                </p>
                <p
                  className={`mt-2 text-[28px] font-extrabold font-mono-num ${
                    report.totalExcessAnomalyUsd > 0 ? 'text-[var(--danger)]' : 'text-[var(--safe)]'
                  }`}
                >
                  ${report.totalExcessAnomalyUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="mt-1 text-[12px] text-[var(--ink-muted)]">
                  {report.incidents.length} isolated incident(s) at Z &ge; {zThreshold}
                </p>
              </div>

              <div className="bg-[#090E1A] text-white rounded-2xl p-5 flex flex-col justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold text-blue-300 uppercase tracking-wide">
                    Dispute Evidence Pack (Vector PDF)
                  </p>
                  <p className="mt-1 text-[13px] text-slate-300 leading-snug">
                    2-page forensic chart, incident table &amp; ready-to-send support ticket letter.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={buildingPdf === 'dispute'}
                  onClick={() => void handleDownloadDisputePdf()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[13px] font-bold disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{buildingPdf === 'dispute' ? 'Building PDF...' : 'Download Dispute PDF'}</span>
                </button>
              </div>
            </section>

            {/* Anomaly Timeline Chart */}
            <section className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-bold text-[var(--ink-primary)]">
                    Daily Spend Forensic Timeline (Modified Z-Score / MAD)
                  </h2>
                  <p className="text-[13px] text-[var(--ink-muted)]">
                    Robust median-based anomaly detection isolates runaway loops without letting spike days distort normal baselines.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-[var(--ink-secondary)]">
                  <span>Z-Threshold</span>
                  <input
                    type="range"
                    min={1.5}
                    max={8}
                    step={0.5}
                    value={zThreshold}
                    onChange={(e) => setZThreshold(Number(e.target.value))}
                    className="w-24 accent-[#2563EB]"
                  />
                  <span className="font-mono-num w-8">{zThreshold.toFixed(1)}</span>
                </label>
              </div>
              <AnomalyTimelineChart
                series={report.dailySeries}
                baselineMedianUsd={report.baselineDailyMedianUsd}
              />
            </section>

            {/* Isolated Incidents + Ready-to-Send Support Ticket */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className="lg:col-span-7 bg-white rounded-2xl border border-[var(--border-hairline)] p-5 sm:p-6 space-y-4">
                <h2 className="text-[16px] font-bold text-[var(--ink-primary)]">
                  Isolated Incidents &amp; Root-Cause Diagnostics
                </h2>
                {report.incidents.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[var(--safe-bg)] border border-[var(--safe-border)] text-[var(--safe)] text-[14px] font-medium">
                    No billing anomalies exceeded Modified Z &ge; {zThreshold}. Try lowering the Z-Threshold or open the Auto-Fix Optimizer to reduce steady-state spend.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {report.incidents.map((inc) => (
                      <div
                        key={inc.id}
                        className="p-4 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)]/50 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-[var(--danger)] shrink-0" />
                            <span className="text-[14px] font-bold text-[var(--ink-primary)]">
                              {inc.title}
                            </span>
                          </div>
                          <span className="font-mono-num text-[12px] font-bold px-2 py-0.5 rounded bg-[var(--danger)] text-white">
                            +${inc.excessUsd.toFixed(2)} excess
                          </span>
                        </div>
                        <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
                          {inc.detail}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[12px] font-mono-num text-[var(--ink-muted)]">
                          <span className="px-2 py-0.5 rounded bg-white border border-[var(--border-hairline)]">
                            {inc.rootCause}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-[var(--border-hairline)]">
                            Key: {inc.topApiKey}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white border border-[var(--border-hairline)]">
                            Model: {inc.topModel}
                          </span>
                        </div>
                        <p className="text-[12.5px] font-medium text-[#1D4ED8] pt-1">
                          Fix: {inc.recommendedFix}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Provider Reconciliation Table */}
                <div className="pt-2">
                  <h3 className="text-[14px] font-bold text-[var(--ink-primary)] mb-2.5">
                    Provider Rate-Card Reconciliation
                  </h3>
                  <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-xl">
                    <table className="w-full text-left text-[13px]">
                      <thead className="bg-[var(--bg-subtle)] text-[var(--ink-muted)] text-[11px] uppercase">
                        <tr>
                          <th className="px-3.5 py-2.5">Provider</th>
                          <th className="px-3.5 py-2.5 text-right">Calls</th>
                          <th className="px-3.5 py-2.5 text-right">Billed</th>
                          <th className="px-3.5 py-2.5 text-right">Rate-Card</th>
                          <th className="px-3.5 py-2.5 text-right">Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-hairline)] font-mono-num">
                        {report.providers.map((p) => (
                          <tr key={p.provider}>
                            <td className="px-3.5 py-2.5 font-sans font-semibold uppercase text-[var(--ink-primary)]">
                              {p.provider}
                            </td>
                            <td className="px-3.5 py-2.5 text-right">{p.requests.toLocaleString()}</td>
                            <td className="px-3.5 py-2.5 text-right font-semibold">${p.spendUsd.toFixed(2)}</td>
                            <td className="px-3.5 py-2.5 text-right text-[var(--ink-muted)]">${p.recalculatedUsd.toFixed(2)}</td>
                            <td
                              className={`px-3.5 py-2.5 text-right font-semibold ${
                                Math.abs(p.deltaUsd) > 1 ? 'text-[var(--danger)]' : 'text-[var(--safe)]'
                              }`}
                            >
                              {p.deltaUsd >= 0 ? '+' : ''}${p.deltaUsd.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>

              {/* Ready-to-Send Provider Dispute Support Letter */}
              <section className="lg:col-span-5 bg-white rounded-2xl border border-[var(--border-hairline)] p-5 sm:p-6 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[16px] font-bold text-[var(--ink-primary)]">
                    Support Dispute Ticket Draft
                  </h2>
                  <button
                    type="button"
                    onClick={() => void copyText('dispute_letter', report.disputeLetterText)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-strong)] text-[12px] font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {copiedId === 'dispute_letter' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--safe)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Ticket</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="flex-1 p-4 rounded-xl bg-[#0B101B] text-slate-200 text-[12px] leading-relaxed whitespace-pre-wrap font-mono-num overflow-y-auto max-h-[460px]">
                  {report.disputeLetterText}
                </pre>
              </section>
            </div>
          </div>
        )}

        {/* TAB 2: AUTO-FIX OPTIMIZER & GUARDRAIL CODE GENERATOR */}
        {tab === 'optimizer' && (
          <div className="space-y-6">
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Sliders */}
              <div className="lg:col-span-5 bg-white rounded-2xl border border-[var(--border-hairline)] p-6 space-y-5">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-[16px] font-bold text-[var(--ink-primary)]">
                    Interactive Cost-Leak Simulator
                  </h2>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span>Hourly Budget Circuit Breaker</span>
                    <button
                      type="button"
                      onClick={() => setCircuitBreakerOn((v) => !v)}
                      className={`px-2.5 py-0.5 rounded-md text-[12px] font-bold ${
                        circuitBreakerOn ? 'bg-[var(--safe)] text-white' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {circuitBreakerOn ? 'ENABLED' : 'OFF'}
                    </button>
                  </div>
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    Halts runaway agent loops above 50% of normal daily baseline (${Math.max(5, report.baselineDailyMedianUsd * 0.5).toFixed(2)}/hr).
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span>Prompt Caching Hit Target</span>
                    <span className="font-mono-num text-[#2563EB]">{cacheTargetPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={85}
                    step={5}
                    value={cacheTargetPct}
                    onChange={(e) => setCacheTargetPct(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    Current cache hit: {report.overallCacheHitPct}%. Caching cuts repeated system/context token rates by 50-90%.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span>Smart Model Routing (Flagship &rarr; Mini/Flash/Haiku)</span>
                    <span className="font-mono-num text-[#2563EB]">{routingPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={85}
                    step={5}
                    value={routingPct}
                    onChange={(e) => setRoutingPct(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                  <p className="text-[12px] text-[var(--ink-muted)]">
                    Routes short-output extraction/classification calls away from flagship tiers.
                  </p>
                </div>

                {/* Live Savings Breakdown */}
                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2 text-[13px] font-mono-num">
                  <div className="flex justify-between">
                    <span className="font-sans text-[var(--ink-muted)]">Circuit Breaker Saved</span>
                    <span className="font-bold text-[var(--safe)]">-${sim.circuitBreakerSavingsUsd.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-[var(--ink-muted)]">Prompt Caching Saved</span>
                    <span className="font-bold text-[var(--safe)]">-${sim.cacheSavingsUsd.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-[var(--ink-muted)]">Model Routing Saved</span>
                    <span className="font-bold text-[var(--safe)]">-${sim.routingSavingsUsd.toFixed(2)}</span>
                  </div>
                  <div className="pt-2 border-t border-[var(--border-hairline)] flex justify-between text-[15px]">
                    <span className="font-sans font-bold text-[var(--ink-primary)]">Optimized Cycle Spend</span>
                    <span className="font-extrabold text-[#2563EB]">
                      ${sim.optimizedTotalUsd.toFixed(2)} (-{sim.savingsPct}%)
                    </span>
                  </div>
                </div>
              </div>

              {/* Drop-In Auto-Fix Code Artifacts */}
              <div className="lg:col-span-7 bg-[#090E1A] text-white rounded-2xl p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Code2 className="w-4 h-4 text-blue-400" />
                    <h2 className="text-[16px] font-bold">Drop-In Auto-Fix Guardrail Code</h2>
                  </div>
                  <div className="flex items-center gap-1 bg-white/10 p-1 rounded-lg text-[12px] font-semibold">
                    {[
                      { id: 'ts' as const, label: 'agentbill-guard.ts' },
                      { id: 'litellm' as const, label: 'litellm-guard.yaml' },
                      { id: 'n8n' as const, label: 'n8n-node.json' },
                    ].map((ft) => (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() => setActiveFixTab(ft.id)}
                        className={`px-2.5 py-1 rounded-md ${
                          activeFixTab === ft.id ? 'bg-[#2563EB] text-white' : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {ft.label}
                      </button>
                    ))}
                  </div>
                </div>

                <pre className="flex-1 p-4 rounded-xl bg-[#050811] border border-white/10 text-slate-200 text-[12px] leading-relaxed font-mono-num overflow-auto max-h-[380px]">
                  {activeFixTab === 'ts'
                    ? sim.guardrailTsCode
                    : activeFixTab === 'litellm'
                    ? sim.litellmYamlConfig
                    : sim.n8nCodeNodeJson}
                </pre>

                <div className="flex flex-wrap items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'fix_code',
                        activeFixTab === 'ts'
                          ? sim.guardrailTsCode
                          : activeFixTab === 'litellm'
                          ? sim.litellmYamlConfig
                          : sim.n8nCodeNodeJson
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-[13px] font-semibold"
                  >
                    {copiedId === 'fix_code' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedId === 'fix_code' ? 'Copied' : 'Copy Code'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeFixTab === 'ts') {
                        downloadBlob(sim.guardrailTsCode, 'agentbill-guard.ts', 'text/typescript');
                      } else if (activeFixTab === 'litellm') {
                        downloadBlob(sim.litellmYamlConfig, 'litellm-guard.yaml', 'text/yaml');
                      } else {
                        downloadBlob(sim.n8nCodeNodeJson, 'n8n-circuit-breaker.json', 'application/json');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-[13px] font-bold"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Fix File</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: AGENCY CLIENT MARGIN INVOICES */}
        {tab === 'agency' && (
          <div className="space-y-6">
            {/* Agency Config Bar */}
            <section className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-bold text-[var(--ink-primary)]">
                    Multi-Client AI Agency Cost + Margin Invoicing
                  </h2>
                  <p className="text-[13px] text-[var(--ink-muted)]">
                    Automatically splits uploaded usage CSVs by client/project/API key and exports clean vector PDF invoices.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={buildingPdf === 'all_invoices' || clientInvoices.length === 0}
                  onClick={() => void handleDownloadAllInvoices()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#090E1A] hover:bg-slate-800 text-white text-[13px] font-bold disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {buildingPdf === 'all_invoices'
                      ? 'Generating PDFs...'
                      : `Download All ${clientInvoices.length} Client PDFs`}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <label className="lg:col-span-2 block">
                  <span className="text-[11px] font-bold uppercase text-[var(--ink-muted)]">Agency Name</span>
                  <input
                    type="text"
                    value={agency.agencyName}
                    onChange={(e) => setAgency({ ...agency, agencyName: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] text-[13px]"
                  />
                </label>

                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-[var(--ink-muted)]">Markup % (100 = 2x)</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={agency.defaultMarkupPct}
                    onChange={(e) => setAgency({ ...agency, defaultMarkupPct: Number(e.target.value) || 0 })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] text-[13px] font-mono-num"
                  />
                </label>

                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-[var(--ink-muted)]">Retainer ($/mo)</span>
                  <input
                    type="number"
                    min={0}
                    value={agency.defaultRetainerUsd}
                    onChange={(e) => setAgency({ ...agency, defaultRetainerUsd: Number(e.target.value) || 0 })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] text-[13px] font-mono-num"
                  />
                </label>

                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-[var(--ink-muted)]">Currency</span>
                  <select
                    value={agency.currency}
                    onChange={(e) => {
                      const c = e.target.value as AgencyProfile['currency'];
                      const fx = c === 'KRW' ? 1380 : c === 'EUR' ? 0.92 : 1;
                      setAgency({ ...agency, currency: c, fxRateFromUsd: fx });
                    }}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--border-strong)] text-[13px] bg-white"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="KRW">KRW (1,380x)</option>
                    <option value="EUR">EUR (0.92x)</option>
                  </select>
                </label>

                <label className="flex items-end pb-2 gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={agency.hideRawApiCost}
                    onChange={(e) => setAgency({ ...agency, hideRawApiCost: e.target.checked })}
                    className="w-4 h-4 accent-[#2563EB]"
                  />
                  <span className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    Hide raw API cost on PDF
                  </span>
                </label>
              </div>

              {/* Agency Portfolio Margin Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="p-3.5 rounded-xl bg-[var(--bg-page)] border border-[var(--border-hairline)]">
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)] uppercase">Total Raw API Cost</p>
                  <p className="mt-1 text-[20px] font-extrabold font-mono-num">
                    {formatMoney(totalAgencyCostUsd, agency)}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[var(--bg-page)] border border-[var(--border-hairline)]">
                  <p className="text-[11px] font-semibold text-[var(--ink-muted)] uppercase">Total Client Billing</p>
                  <p className="mt-1 text-[20px] font-extrabold font-mono-num text-[#2563EB]">
                    {formatMoney(totalAgencyRevenueUsd, agency)}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[var(--safe-bg)] border border-[var(--safe-border)]">
                  <p className="text-[11px] font-semibold text-[var(--safe)] uppercase">Estimated Gross Margin</p>
                  <p className="mt-1 text-[20px] font-extrabold font-mono-num text-[var(--safe)]">
                    {formatMoney(totalAgencyProfitUsd, agency)}{' '}
                    <span className="text-[13px]">
                      ({totalAgencyRevenueUsd > 0 ? Math.round((totalAgencyProfitUsd / totalAgencyRevenueUsd) * 100) : 0}%)
                    </span>
                  </p>
                </div>
              </div>
            </section>

            {/* Client Invoice Cards */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {clientInvoices.map((inv) => (
                <div
                  key={inv.clientId}
                  className="bg-white rounded-2xl border border-[var(--border-hairline)] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-[11px] font-mono-num text-[var(--ink-muted)]">{inv.invoiceNumber}</p>
                        <h3 className="text-[17px] font-extrabold text-[var(--ink-primary)]">{inv.displayName}</h3>
                        <p className="text-[12px] text-[var(--ink-muted)] font-mono-num">
                          {inv.periodStart} to {inv.periodEnd} · {inv.totalRequests.toLocaleString()} calls
                        </p>
                      </div>
                      <div className="text-right font-mono-num">
                        <p className="text-[20px] font-extrabold text-[#2563EB]">
                          {formatMoney(inv.totalDueUsd, agency)}
                        </p>
                        <p className="text-[11px] font-semibold text-[var(--safe)]">
                          Gross Margin {inv.effectiveMarginPct}%
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-b border-[var(--border-hairline)] py-2.5 space-y-1.5 text-[12.5px] font-mono-num">
                      {inv.lines.map((l) => (
                        <div key={`${l.provider}-${l.model}`} className="flex items-center justify-between gap-2">
                          <span className="font-sans text-[var(--ink-secondary)] truncate">
                            {l.model} ({(l.totalTokens / 1_000_000).toFixed(1)}M tok)
                          </span>
                          <span className="shrink-0">
                            <span className="text-[var(--ink-muted)] mr-2">raw ${l.rawCostUsd.toFixed(2)}</span>
                            <strong className="text-[var(--ink-primary)]">{formatMoney(l.billedUsd, agency)}</strong>
                          </span>
                        </div>
                      ))}
                      {inv.retainerUsd > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-sans text-[var(--ink-secondary)]">Monthly Operations Retainer</span>
                          <strong className="text-[var(--ink-primary)]">{formatMoney(inv.retainerUsd, agency)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-[12px]">
                      <label className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
                        <span>Markup%</span>
                        <input
                          type="number"
                          value={clientOverrides[inv.clientId]?.markupPct ?? inv.markupPct}
                          onChange={(e) =>
                            setClientOverrides((prev) => ({
                              ...prev,
                              [inv.clientId]: { ...prev[inv.clientId], markupPct: Number(e.target.value) || 0 },
                            }))
                          }
                          className="w-16 px-2 py-1 rounded border border-[var(--border-strong)] font-mono-num text-[var(--ink-primary)]"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={buildingPdf === inv.clientId}
                      onClick={() => void handleDownloadClientPdf(inv.clientId)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[13px] font-bold disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{buildingPdf === inv.clientId ? 'Building...' : 'Download Invoice PDF'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </section>
          </div>
        )}

        {/* TAB 4: REAL INSTALLABLE CLI & MCP AGENT SERVER */}
        {tab === 'cli_mcp' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-[#090E1A] text-white rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-blue-400" />
                  <h2 className="text-[16px] font-bold">Installable CLI (Terminal &amp; CI/CD Gate)</h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'cli_cmds',
                      `# 1. Audit any OpenAI/Anthropic/Gemini/AWS CSV or PDF invoice & export vector Dispute PDF + fix configs\nagentbill audit ./openai-usage.csv --dispute-pdf ./dispute-pack.pdf --fix-dir ./fixes\n\n# 2. Split agency multi-client billing & batch-generate Client Invoice PDFs\nagentbill invoice ./agency-nov.csv --margin 100 --retainer 250 --out-dir ./invoices\n\n# 3. CI/CD Budget Gate (exits code 2 if billing spike anomaly is detected)\nagentbill audit ./daily-usage.csv --fail-on-anomaly --json`
                    )
                  }
                  className="text-[12px] font-semibold text-blue-300 hover:text-white"
                >
                  {copiedId === 'cli_cmds' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-[#050811] border border-white/10 text-[12.5px] leading-relaxed font-mono-num text-slate-200 overflow-x-auto">
{`# 1. Audit CSV/JSON/PDF & generate Dispute PDF + auto-fix configs
agentbill audit ./openai-usage.csv \\
  --dispute-pdf ./dispute-pack.pdf \\
  --fix-dir ./fixes

# 2. Batch-generate Client Margin Invoice PDFs from agency CSV
agentbill invoice ./agency-nov.csv \\
  --margin 100 --retainer 250 --out-dir ./invoices

# 3. CI/CD Budget Gate (exits code 2 on anomaly)
agentbill audit ./daily-usage.csv --fail-on-anomaly --json`}
              </pre>
            </section>

            <section className="bg-[#090E1A] text-white rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-[16px] font-bold">MCP Server (Claude · Cursor · Antigravity)</h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'mcp_cfg',
                      JSON.stringify(
                        {
                          mcpServers: {
                            agentbill: {
                              command: 'node',
                              args: ['path/to/agentbill/bin/agentbill.mjs', 'mcp'],
                            },
                          },
                        },
                        null,
                        2
                      )
                    )
                  }
                  className="text-[12px] font-semibold text-emerald-300 hover:text-white"
                >
                  {copiedId === 'mcp_cfg' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-[#050811] border border-white/10 text-[12.5px] leading-relaxed font-mono-num text-slate-200 overflow-x-auto">
{`{
  "mcpServers": {
    "agentbill": {
      "command": "node",
      "args": ["path/to/agentbill/bin/agentbill.mjs", "mcp"]
    }
  }
}

// Exposed MCP Tools (Zero External Runtime Deps):
// 1. agentbill_audit_file            (CSV / JSON / JSONL / PDF)
// 2. agentbill_generate_dispute_pdf  (2-page vector Dispute Pack PDF)
// 3. agentbill_generate_client_invoices (Per-client vector PDFs)
// 4. agentbill_generate_fix_configs  (TS / LiteLLM / n8n circuit-breakers)`}
              </pre>
            </section>
          </div>
        )}
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-white py-5 mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12.5px] text-[var(--ink-muted)]">
          <p>
            <strong>AgentBill</strong> is 100% free, non-commercial MIT open-source software. All CSV, JSON, and PDF files are processed locally inside your machine/browser with zero server transmission.
          </p>
          <a
            href="https://github.com/ttthkim-hue/agentbill"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#2563EB] hover:underline shrink-0"
          >
            GitHub Repository (MIT)
          </a>
        </div>
      </footer>
    </div>
  );
}
