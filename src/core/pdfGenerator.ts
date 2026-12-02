import { PDFDocument, rgb, StandardFonts, PDFFont, PDFPage } from 'pdf-lib';
import { formatMoney } from './agencyBilling';
import { AgencyProfile, ClientInvoice, ForensicReport, OptimizationSimulation } from './types';

/**
 * Ensures strings are WinAnsi-safe for pdf-lib StandardFonts (never throws on Unicode glyphs).
 */
function safePdfText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022|\u00B7/g, '*')
    .replace(/[^\x20-\x7E\n]/g, '?');
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of safePdfText(text).split('\n')) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    const words = para.split(' ');
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawKpiCard(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  accent: [number, number, number]
): void {
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color: rgb(0.97, 0.98, 0.995),
    borderColor: rgb(0.86, 0.89, 0.93),
    borderWidth: 1,
  });
  page.drawRectangle({
    x,
    y: y + h - 3,
    width: w,
    height: 3,
    color: rgb(accent[0], accent[1], accent[2]),
  });
  page.drawText(safePdfText(label), {
    x: x + 10,
    y: y + h - 18,
    size: 8,
    font,
    color: rgb(0.38, 0.44, 0.53),
  });
  const safeVal = safePdfText(value);
  const valSize = safeVal.length > 16 ? 10.8 : safeVal.length > 12 ? 12.2 : 13.5;
  page.drawText(safeVal, {
    x: x + 10,
    y: y + 12,
    size: valSize,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
  });
}

/**
 * Generates a real multi-page vector Provider Billing Dispute & Forensic Evidence Pack PDF.
 * Runs 100% locally in both Node CLI and Browser (zero server upload).
 */
export async function buildDisputeEvidencePdf(
  report: ForensicReport,
  sim: OptimizationSimulation
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`AgentBill Forensic Dispute Evidence Pack - ${report.auditHash}`);
  doc.setAuthor('AgentBill Open-Source Forensics Engine (MIT)');
  doc.setCreator('AgentBill v1.0');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  // === PAGE 1: EXECUTIVE SUMMARY, VECTOR TIMELINE CHART & INCIDENT TABLE ===
  const p1 = doc.addPage([612, 792]); // US Letter
  const W = 612;
  const M = 40;

  // Obsidian Header Band
  p1.drawRectangle({ x: 0, y: 710, width: W, height: 82, color: rgb(0.03, 0.06, 0.13) });
  p1.drawText('AGENTBILL // AI BILLING FORENSICS & DISPUTE EVIDENCE PACK', {
    x: M,
    y: 758,
    size: 13.5,
    font: bold,
    color: rgb(1, 1, 1),
  });
  p1.drawText(
    safePdfText(
      `Audit Ref: ${report.auditHash}  |  Window: ${report.dateRange.start}..${report.dateRange.end} (${report.dateRange.days}d)  |  Date: ${report.generatedAtUtc.slice(0, 10)}`
    ),
    { x: M, y: 737, size: 8, font: mono, color: rgb(0.74, 0.82, 0.94) }
  );
  p1.drawText('100% Local-First Deterministic Reconciliation (MIT Open-Source) - Zero Server Transmission', {
    x: M,
    y: 722,
    size: 8,
    font,
    color: rgb(0.55, 0.68, 0.86),
  });

  // 4 KPI Cards
  const cardY = 640;
  const cardW = (W - M * 2 - 24) / 4;
  drawKpiCard(p1, font, bold, M, cardY, cardW, 54, 'TOTAL BILLED SPEND', `$${report.totalBilledUsd.toFixed(2)}`, [0.15, 0.39, 0.92]);
  drawKpiCard(p1, font, bold, M + cardW + 8, cardY, cardW, 54, 'NORMAL DAILY BASELINE', `$${report.baselineDailyMedianUsd.toFixed(2)}/d`, [0.06, 0.56, 0.45]);
  drawKpiCard(p1, font, bold, M + (cardW + 8) * 2, cardY, cardW, 54, 'ANOMALOUS EXCESS', `$${report.totalExcessAnomalyUsd.toFixed(2)}`, [0.86, 0.15, 0.15]);
  drawKpiCard(p1, font, bold, M + (cardW + 8) * 3, cardY, cardW, 54, 'PROJECTED SAVINGS', `$${sim.totalProjectedSavingsUsd.toFixed(2)} (${sim.savingsPct}%)`, [0.31, 0.27, 0.9]);

  // Vector Time-Series Daily Spend Bar Chart
  const chartX = M;
  const chartY = 485;
  const chartW = W - M * 2;
  const chartH = 128;
  p1.drawText('1. DAILY SPEND FORENSIC TIMELINE (RED = MODIFIED Z-SCORE ANOMALY)', {
    x: chartX,
    y: chartY + chartH + 10,
    size: 9.5,
    font: bold,
    color: rgb(0.08, 0.12, 0.22),
  });
  p1.drawRectangle({
    x: chartX,
    y: chartY,
    width: chartW,
    height: chartH,
    color: rgb(0.985, 0.99, 0.998),
    borderColor: rgb(0.86, 0.89, 0.93),
    borderWidth: 1,
  });

  const series = report.dailySeries.slice(-31);
  const maxSpend = Math.max(...series.map((d) => d.spendUsd), report.baselineDailyMedianUsd * 2, 1);
  const innerPadL = 44;
  const innerPadR = 14;
  const innerPadB = 22;
  const innerPadT = 16;
  const plotW = chartW - innerPadL - innerPadR;
  const plotH = chartH - innerPadB - innerPadT;

  // Baseline horizontal reference line
  const baseLineY = chartY + innerPadB + (report.baselineDailyMedianUsd / maxSpend) * plotH;
  p1.drawLine({
    start: { x: chartX + innerPadL, y: baseLineY },
    end: { x: chartX + chartW - innerPadR, y: baseLineY },
    color: rgb(0.06, 0.56, 0.45),
    thickness: 0.9,
    dashArray: [4, 3],
  });
  p1.drawText(`$${Math.round(maxSpend)}`, {
    x: chartX + 6,
    y: chartY + chartH - innerPadT - 4,
    size: 7.5,
    font: mono,
    color: rgb(0.45, 0.5, 0.58),
  });
  p1.drawText(`Base $${report.baselineDailyMedianUsd.toFixed(0)}`, {
    x: chartX + 4,
    y: Math.min(chartY + chartH - 24, Math.max(chartY + innerPadB, baseLineY - 2)),
    size: 6.5,
    font: mono,
    color: rgb(0.06, 0.5, 0.4),
  });

  if (series.length > 0) {
    const slotW = plotW / series.length;
    const barW = Math.max(4, Math.min(18, slotW * 0.72));
    series.forEach((pt, idx) => {
      const barH = Math.max(2, (pt.spendUsd / maxSpend) * plotH);
      const bx = chartX + innerPadL + idx * slotW + (slotW - barW) / 2;
      const by = chartY + innerPadB;
      p1.drawRectangle({
        x: bx,
        y: by,
        width: barW,
        height: barH,
        color: pt.isAnomaly ? rgb(0.86, 0.15, 0.15) : rgb(0.15, 0.39, 0.92),
      });
      if (series.length <= 14 || idx % Math.ceil(series.length / 8) === 0 || pt.isAnomaly) {
        p1.drawText(pt.date.slice(5), {
          x: Math.max(chartX + innerPadL, bx - 4),
          y: chartY + 7,
          size: 6.5,
          font: mono,
          color: pt.isAnomaly ? rgb(0.8, 0.1, 0.1) : rgb(0.42, 0.48, 0.56),
        });
      }
    });
  }

  // Section 2: Isolated Anomaly Incidents Table
  let curY = 458;
  p1.drawText('2. ISOLATED ANOMALOUS INCIDENTS & ROOT-CAUSE EVIDENCE', {
    x: M,
    y: curY,
    size: 9.5,
    font: bold,
    color: rgb(0.08, 0.12, 0.22),
  });
  curY -= 16;

  // Table header
  p1.drawRectangle({ x: M, y: curY - 4, width: W - M * 2, height: 18, color: rgb(0.93, 0.95, 0.98) });
  const cols = [M + 6, M + 74, M + 184, M + 286, M + 368, M + 448];
  ['DATE', 'ROOT CAUSE', 'KEY / PROJECT', 'MODEL', 'BILLED', 'EXCESS (Z)'].forEach((h, i) => {
    p1.drawText(h, { x: cols[i], y: curY + 1, size: 7.5, font: bold, color: rgb(0.22, 0.28, 0.38) });
  });
  curY -= 20;

  if (report.incidents.length === 0) {
    p1.drawText('No statistical anomalies exceeded Z >= 3.5 during this billing window.', {
      x: M + 6,
      y: curY,
      size: 8.5,
      font,
      color: rgb(0.35, 0.42, 0.52),
    });
    curY -= 20;
  } else {
    for (const inc of report.incidents.slice(0, 6)) {
      p1.drawText(inc.date, { x: cols[0], y: curY, size: 8, font: mono, color: rgb(0.1, 0.14, 0.22) });
      p1.drawText(safePdfText(inc.rootCause.slice(0, 20)), { x: cols[1], y: curY, size: 7.5, font: bold, color: rgb(0.75, 0.12, 0.12) });
      p1.drawText(safePdfText(inc.topApiKey.slice(0, 18)), { x: cols[2], y: curY, size: 7.5, font: mono, color: rgb(0.2, 0.25, 0.35) });
      p1.drawText(safePdfText(inc.topModel.slice(0, 15)), { x: cols[3], y: curY, size: 7.5, font, color: rgb(0.2, 0.25, 0.35) });
      p1.drawText(`$${inc.actualUsd.toFixed(2)}`, { x: cols[4], y: curY, size: 8, font: mono, color: rgb(0.1, 0.14, 0.22) });
      p1.drawText(`+$${inc.excessUsd.toFixed(2)} (${inc.zScore})`, { x: cols[5], y: curY, size: 8, font: bold, color: rgb(0.8, 0.1, 0.1) });
      curY -= 16;
    }
  }

  // Section 3: Provider Rate-Card Reconciliation
  curY -= 14;
  p1.drawText('3. PROVIDER RATE-CARD RECONCILIATION SUMMARY', {
    x: M,
    y: curY,
    size: 9.5,
    font: bold,
    color: rgb(0.08, 0.12, 0.22),
  });
  curY -= 16;
  p1.drawRectangle({ x: M, y: curY - 4, width: W - M * 2, height: 18, color: rgb(0.93, 0.95, 0.98) });
  const pCols = [M + 6, M + 110, M + 210, M + 315, M + 420];
  ['PROVIDER', 'REQUESTS', 'BILLED USD', 'RECALC USD', 'DELTA USD'].forEach((h, i) => {
    p1.drawText(h, { x: pCols[i], y: curY + 1, size: 7.5, font: bold, color: rgb(0.22, 0.28, 0.38) });
  });
  curY -= 20;

  for (const prov of report.providers.slice(0, 6)) {
    p1.drawText(prov.provider.toUpperCase(), { x: pCols[0], y: curY, size: 8, font: bold, color: rgb(0.1, 0.14, 0.22) });
    p1.drawText(prov.requests.toLocaleString('en-US'), { x: pCols[1], y: curY, size: 8, font: mono, color: rgb(0.2, 0.25, 0.35) });
    p1.drawText(`$${prov.spendUsd.toFixed(2)}`, { x: pCols[2], y: curY, size: 8, font: mono, color: rgb(0.1, 0.14, 0.22) });
    p1.drawText(`$${prov.recalculatedUsd.toFixed(2)}`, { x: pCols[3], y: curY, size: 8, font: mono, color: rgb(0.2, 0.25, 0.35) });
    p1.drawText(`${prov.deltaUsd >= 0 ? '+' : ''}$${prov.deltaUsd.toFixed(2)}`, {
      x: pCols[4],
      y: curY,
      size: 8,
      font: bold,
      color: Math.abs(prov.deltaUsd) > 1 ? rgb(0.8, 0.1, 0.1) : rgb(0.06, 0.56, 0.45),
    });
    curY -= 16;
  }

  // Footer P1
  p1.drawLine({ start: { x: M, y: 42 }, end: { x: W - M, y: 42 }, color: rgb(0.86, 0.89, 0.93), thickness: 0.8 });
  p1.drawText(`AgentBill Open-Source Forensic Report  |  Audit Digest: ${report.auditHash}  |  Page 1 of 2`, {
    x: M,
    y: 26,
    size: 7.5,
    font: mono,
    color: rgb(0.45, 0.5, 0.58),
  });

  // === PAGE 2: READY-TO-SUBMIT PROVIDER DISPUTE SUPPORT LETTER ===
  const p2 = doc.addPage([612, 792]);
  p2.drawRectangle({ x: 0, y: 742, width: W, height: 50, color: rgb(0.03, 0.06, 0.13) });
  p2.drawText('4. PROVIDER BILLING SUPPORT DISPUTE LETTER (READY TO SUBMIT)', {
    x: M,
    y: 762,
    size: 11,
    font: bold,
    color: rgb(1, 1, 1),
  });

  const letterLines = wrapText(report.disputeLetterText, font, 9.5, W - M * 2);
  let y2 = 716;
  for (const line of letterLines) {
    if (y2 < 110) break;
    p2.drawText(line, {
      x: M,
      y: y2,
      size: 9.5,
      font: line.startsWith('Subject:') || /^\d\./.test(line) ? bold : font,
      color: rgb(0.1, 0.14, 0.22),
    });
    y2 -= line === '' ? 9 : 13.5;
  }

  // Optimization Summary Box at bottom of Page 2
  p2.drawRectangle({
    x: M,
    y: 58,
    width: W - M * 2,
    height: 44,
    color: rgb(0.94, 0.97, 1),
    borderColor: rgb(0.75, 0.85, 0.98),
    borderWidth: 1,
  });
  p2.drawText('PREVENTIVE AUTO-FIX SAVINGS SUMMARY', {
    x: M + 10,
    y: 86,
    size: 8.5,
    font: bold,
    color: rgb(0.11, 0.3, 0.78),
  });
  p2.drawText(
    safePdfText(
      `Breaker: $${sim.circuitBreakerSavingsUsd.toFixed(2)}  |  Cache: $${sim.cacheSavingsUsd.toFixed(2)}  |  Routing: $${sim.routingSavingsUsd.toFixed(2)}  |  Total: $${sim.totalProjectedSavingsUsd.toFixed(2)} (${sim.savingsPct}%)`
    ),
    { x: M + 10, y: 70, size: 7.5, font: mono, color: rgb(0.12, 0.18, 0.3) }
  );

  p2.drawText(`AgentBill Open-Source Forensic Report  |  Audit Digest: ${report.auditHash}  |  Page 2 of 2`, {
    x: M,
    y: 26,
    size: 7.5,
    font: mono,
    color: rgb(0.45, 0.5, 0.58),
  });

  return doc.save();
}

/**
 * Generates a crisp Stripe/Linear-grade Agency Client Invoice PDF (vector PDF via pdf-lib).
 */
export async function buildClientInvoicePdf(
  invoice: ClientInvoice,
  agency: AgencyProfile
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${invoice.invoiceNumber} - ${invoice.displayName}`);
  doc.setAuthor(safePdfText(agency.agencyName));
  doc.setCreator('AgentBill Open-Source Agency Billing (MIT)');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const page = doc.addPage([612, 792]);
  const W = 612;
  const M = 44;

  // Top crisp accent strip
  page.drawRectangle({ x: 0, y: 784, width: W, height: 8, color: rgb(0.15, 0.39, 0.92) });

  // Agency header (left) & INVOICE title (right)
  page.drawText(safePdfText(agency.agencyName), {
    x: M,
    y: 744,
    size: 16,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
  });
  page.drawText(safePdfText(agency.agencyAddress), {
    x: M,
    y: 726,
    size: 8.5,
    font,
    color: rgb(0.38, 0.44, 0.53),
  });
  page.drawText(safePdfText(`${agency.agencyEmail}  |  ${agency.taxId}`), {
    x: M,
    y: 713,
    size: 8.5,
    font,
    color: rgb(0.38, 0.44, 0.53),
  });

  page.drawText('INVOICE', {
    x: W - M - 95,
    y: 742,
    size: 22,
    font: bold,
    color: rgb(0.15, 0.39, 0.92),
  });
  page.drawText(safePdfText(`# ${invoice.invoiceNumber}`), {
    x: W - M - 95,
    y: 724,
    size: 9.5,
    font: mono,
    color: rgb(0.1, 0.14, 0.22),
  });

  // Divider
  page.drawLine({ start: { x: M, y: 696 }, end: { x: W - M, y: 696 }, color: rgb(0.88, 0.9, 0.94), thickness: 1 });

  // Bill To & Metadata columns
  page.drawText('BILL TO', { x: M, y: 676, size: 8, font: bold, color: rgb(0.45, 0.5, 0.58) });
  page.drawText(safePdfText(invoice.displayName), { x: M, y: 660, size: 12.5, font: bold, color: rgb(0.06, 0.09, 0.16) });
  page.drawText(safePdfText(invoice.clientEmail), { x: M, y: 645, size: 9, font, color: rgb(0.32, 0.38, 0.48) });
  page.drawText(safePdfText(`Usage Period: ${invoice.periodStart} to ${invoice.periodEnd}`), {
    x: M,
    y: 630,
    size: 8.5,
    font: mono,
    color: rgb(0.32, 0.38, 0.48),
  });

  const metaX = 370;
  page.drawRectangle({
    x: metaX,
    y: 622,
    width: W - M - metaX,
    height: 62,
    color: rgb(0.97, 0.98, 0.995),
    borderColor: rgb(0.88, 0.9, 0.94),
    borderWidth: 1,
  });
  page.drawText(`Issue Date:  ${invoice.issueDate}`, { x: metaX + 10, y: 666, size: 8.5, font: mono, color: rgb(0.2, 0.26, 0.36) });
  page.drawText(`Due Date:    ${invoice.dueDate}`, { x: metaX + 10, y: 651, size: 8.5, font: mono, color: rgb(0.2, 0.26, 0.36) });
  page.drawText(`Amount Due:  ${formatMoney(invoice.totalDueUsd, agency)}`, {
    x: metaX + 10,
    y: 633,
    size: 9.5,
    font: bold,
    color: rgb(0.15, 0.39, 0.92),
  });

  // Itemized Table Header
  let y = 588;
  page.drawRectangle({ x: M, y: y - 5, width: W - M * 2, height: 22, color: rgb(0.06, 0.09, 0.16) });
  const cDesc = M + 8;
  const cReq = M + 255;
  const cTok = M + 325;
  const cAmt = W - M - 88;
  page.drawText('DESCRIPTION', { x: cDesc, y: y + 2, size: 8, font: bold, color: rgb(1, 1, 1) });
  page.drawText('CALLS', { x: cReq, y: y + 2, size: 8, font: bold, color: rgb(1, 1, 1) });
  page.drawText('TOKENS', { x: cTok, y: y + 2, size: 8, font: bold, color: rgb(1, 1, 1) });
  page.drawText('AMOUNT', { x: cAmt, y: y + 2, size: 8, font: bold, color: rgb(1, 1, 1) });
  y -= 24;

  // Usage lines
  for (const line of invoice.lines.slice(0, 14)) {
    const label = agency.hideRawApiCost
      ? `Managed AI Compute (${line.model})`
      : `${line.provider.toUpperCase()} ${line.model} (Raw $${line.rawCostUsd.toFixed(2)} + ${invoice.markupPct}%)`;
    page.drawText(safePdfText(label.slice(0, 44)), { x: cDesc, y, size: 9, font, color: rgb(0.1, 0.14, 0.22) });
    page.drawText(line.requests.toLocaleString('en-US'), { x: cReq, y, size: 8.5, font: mono, color: rgb(0.32, 0.38, 0.48) });
    page.drawText(`${(line.totalTokens / 1_000_000).toFixed(2)}M`, { x: cTok, y, size: 8.5, font: mono, color: rgb(0.32, 0.38, 0.48) });
    page.drawText(formatMoney(line.billedUsd, agency), { x: cAmt, y, size: 9, font: bold, color: rgb(0.06, 0.09, 0.16) });
    page.drawLine({ start: { x: M, y: y - 7 }, end: { x: W - M, y: y - 7 }, color: rgb(0.92, 0.94, 0.96), thickness: 0.7 });
    y -= 22;
  }

  // Optional Monthly Retainer line
  if (invoice.retainerUsd > 0) {
    page.drawText('Monthly AI Automation Operations & Monitoring Retainer', {
      x: cDesc,
      y,
      size: 9,
      font,
      color: rgb(0.1, 0.14, 0.22),
    });
    page.drawText('1 mo', { x: cReq, y, size: 8.5, font: mono, color: rgb(0.32, 0.38, 0.48) });
    page.drawText('-', { x: cTok, y, size: 8.5, font: mono, color: rgb(0.32, 0.38, 0.48) });
    page.drawText(formatMoney(invoice.retainerUsd, agency), { x: cAmt, y, size: 9, font: bold, color: rgb(0.06, 0.09, 0.16) });
    page.drawLine({ start: { x: M, y: y - 7 }, end: { x: W - M, y: y - 7 }, color: rgb(0.92, 0.94, 0.96), thickness: 0.7 });
    y -= 26;
  }

  // Totals block (right aligned)
  const totX = 350;
  y -= 10;
  page.drawText('Subtotal', { x: totX, y, size: 9.5, font, color: rgb(0.35, 0.42, 0.52) });
  page.drawText(formatMoney(invoice.subtotalUsd, agency), { x: cAmt, y, size: 9.5, font: mono, color: rgb(0.1, 0.14, 0.22) });
  y -= 18;
  page.drawText(`Tax (${invoice.taxRatePct}%)`, { x: totX, y, size: 9.5, font, color: rgb(0.35, 0.42, 0.52) });
  page.drawText(formatMoney(invoice.taxAmountUsd, agency), { x: cAmt, y, size: 9.5, font: mono, color: rgb(0.1, 0.14, 0.22) });
  y -= 24;

  page.drawRectangle({ x: totX - 8, y: y - 8, width: W - M - totX + 8, height: 28, color: rgb(0.94, 0.97, 1) });
  page.drawText('TOTAL DUE', { x: totX, y: y + 2, size: 11, font: bold, color: rgb(0.11, 0.3, 0.78) });
  page.drawText(formatMoney(invoice.totalDueUsd, agency), { x: cAmt - 6, y: y + 2, size: 11.5, font: bold, color: rgb(0.11, 0.3, 0.78) });

  // Payment terms & verification footer
  page.drawText('PAYMENT TERMS & NOTES', { x: M, y: 110, size: 8, font: bold, color: rgb(0.45, 0.5, 0.58) });
  page.drawText(safePdfText(agency.paymentTerms), { x: M, y: 95, size: 9, font, color: rgb(0.18, 0.24, 0.34) });
  page.drawLine({ start: { x: M, y: 46 }, end: { x: W - M, y: 46 }, color: rgb(0.88, 0.9, 0.94), thickness: 0.8 });
  page.drawText(
    safePdfText(`Generated locally via AgentBill (MIT Open-Source)  |  Invoice ${invoice.invoiceNumber}  |  Total Calls: ${invoice.totalRequests.toLocaleString('en-US')}`),
    { x: M, y: 30, size: 7.5, font: mono, color: rgb(0.45, 0.5, 0.58) }
  );

  return doc.save();
}
