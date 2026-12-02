'use client';

import { useState } from 'react';
import { DailySpendPoint } from '@/core/types';

interface Props {
  series: DailySpendPoint[];
  baselineMedianUsd: number;
}

export function AnomalyTimelineChart({ series, baselineMedianUsd }: Props) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (series.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-[var(--ink-muted)] bg-[var(--bg-page)] rounded-xl border border-dashed border-[var(--border-strong)]">
        Drop a CSV, JSON, or PDF billing statement to visualize daily spend and anomalies.
      </div>
    );
  }

  const visible = series.slice(-31);
  const maxVal = Math.max(...visible.map((d) => d.spendUsd), baselineMedianUsd * 2, 1);

  const W = 820;
  const H = 230;
  const padL = 58;
  const padR = 16;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const baseY = padT + plotH - (baselineMedianUsd / maxVal) * plotH;
  const slotW = plotW / visible.length;
  const barW = Math.max(8, Math.min(24, slotW * 0.68));
  const active = hoveredIdx !== null ? visible[hoveredIdx] : visible.find((d) => d.isAnomaly) || visible[visible.length - 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB]" />
            Normal Daily Spend
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" />
            Z-Score Anomaly Spike
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-t-2 border-dashed border-[#059669]" />
            Median Baseline (${baselineMedianUsd.toFixed(2)}/d)
          </span>
        </div>

        {active && (
          <div className="font-mono-num text-[12px] px-3 py-1 rounded-lg bg-[var(--bg-subtle)] text-[var(--ink-primary)] border border-[var(--border-hairline)]">
            <span className="font-bold">{active.date}</span>
            <span className="mx-2 text-[var(--ink-muted)]">|</span>
            <span className={active.isAnomaly ? 'text-[var(--danger)] font-bold' : 'font-semibold'}>
              ${active.spendUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="mx-2 text-[var(--ink-muted)]">|</span>
            <span>Z={active.zScore}</span>
            <span className="mx-2 text-[var(--ink-muted)]">|</span>
            <span className="text-[var(--ink-secondary)]">
              {active.topModel} ({active.topClient})
            </span>
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full min-w-[540px] h-auto select-none"
          role="img"
          aria-label="Daily AI API Spend Forensic Anomaly Timeline"
        >
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padT + plotH * (1 - ratio);
            const labelVal = maxVal * ratio;
            return (
              <g key={ratio}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2E8F0" strokeWidth={1} />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="#64748B"
                  fontFamily="JetBrains Mono, monospace"
                >
                  ${labelVal >= 1000 ? `${(labelVal / 1000).toFixed(1)}k` : Math.round(labelVal)}
                </text>
              </g>
            );
          })}

          {/* Baseline dashed reference line */}
          <line
            x1={padL}
            y1={baseY}
            x2={W - padR}
            y2={baseY}
            stroke="#059669"
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />

          {/* Bars */}
          {visible.map((pt, idx) => {
            const h = Math.max(3, (pt.spendUsd / maxVal) * plotH);
            const x = padL + idx * slotW + (slotW - barW) / 2;
            const y = padT + plotH - h;
            const isHovered = hoveredIdx === idx;
            const showDate =
              visible.length <= 14 || idx % Math.ceil(visible.length / 8) === 0 || pt.isAnomaly;

            return (
              <g
                key={pt.date}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {/* Invisible hit target */}
                <rect x={padL + idx * slotW} y={padT} width={slotW} height={plotH + padB} fill="transparent" />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={3}
                  fill={pt.isAnomaly ? '#DC2626' : isHovered ? '#1D4ED8' : '#2563EB'}
                  opacity={hoveredIdx === null || isHovered ? 1 : 0.72}
                />
                {pt.isAnomaly && (
                  <text
                    x={x + barW / 2}
                    y={Math.max(13, y - 5)}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#DC2626"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    +${Math.round(pt.excessUsd)}
                  </text>
                )}
                {showDate && (
                  <text
                    x={x + barW / 2}
                    y={H - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight={pt.isAnomaly ? '700' : '500'}
                    fill={pt.isAnomaly ? '#DC2626' : '#64748B'}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {pt.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
