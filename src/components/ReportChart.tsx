import React, { useMemo, useRef } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ImageDown } from 'lucide-react';
import { downloadChartPng, LegendItem } from '../utils/chartImage';

export interface ChartSeries {
  key: string;
  name: string;
  color: string;
  printColor: string;
  dash?: string;
  points: { x: number; y: number }[];
  showDots?: boolean;
}

interface ReportChartProps {
  title: string;
  subtitle?: string;
  series: ChartSeries[];
  xLabel: string;
  yLabel: string;
  xUnit: string;
  filePrefix: string;
  simulated: boolean;
  emptyText: string;
  height?: number;
  xDomain?: [number, number];
  xTicks?: number[];
  /** Jarak sampel bersama agar tooltip sejajar antar kurva (detik). */
  resampleStep?: number;
  setpoint?: number | null;
  bandPct?: number;
  marks?: { x: number; label: string }[];
  shade?: { x1: number; x2: number } | null;
  actions?: React.ReactNode;
}

const INK = '#9ca6b5';
const GRID = '#2f3642';
const AXIS = '#4a5362';
const SETPOINT = '#dfe5ee';

// Warna layar → warna cetak di atas kertas putih
const CHROME_PRINT: Record<string, string> = {
  [INK]: '#444444',
  [GRID]: '#e1e1e1',
  [AXIS]: '#999999',
  [SETPOINT]: '#555555',
};

function interpolate(points: { x: number; y: number }[], x: number): number | null {
  if (points.length === 0 || x < points[0].x || x > points[points.length - 1].x) return null;
  let i = points.findIndex((p) => p.x >= x);
  if (i <= 0) i = 1;
  const a = points[i - 1];
  const b = points[i] ?? a;
  return b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
}

export const ReportChart: React.FC<ReportChartProps> = ({
  title,
  subtitle,
  series,
  xLabel,
  yLabel,
  xUnit,
  filePrefix,
  simulated,
  emptyText,
  height = 320,
  xDomain,
  xTicks,
  resampleStep,
  setpoint,
  bandPct,
  marks = [],
  shade,
  actions,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const visible = series.filter((s) => s.points.length > 0);

  const data = useMemo(() => {
    const withData = series.filter((s) => s.points.length > 0);
    const rows = new Map<number, Record<string, number | null>>();
    if (resampleStep) {
      const end = Math.max(0, ...withData.map((s) => s.points[s.points.length - 1].x));
      for (let k = 0; k * resampleStep <= end + 1e-9; k++) {
        const x = Number((k * resampleStep).toFixed(3));
        const row: Record<string, number | null> = { x };
        for (const s of withData) row[s.key] = interpolate(s.points, x);
        rows.set(x, row);
      }
    } else {
      for (const s of withData) {
        for (const p of s.points) rows.set(p.x, { ...(rows.get(p.x) ?? { x: p.x }), [s.key]: p.y });
      }
    }
    return [...rows.values()].sort((a, b) => a.x! - b.x!);
  }, [series, resampleStep]);

  const maxY = Math.max(setpoint ?? 0, ...visible.flatMap((s) => s.points.map((p) => p.y)));
  const yMax = Math.max(50, Math.ceil((maxY * 1.1) / 50) * 50);

  const legend: LegendItem[] = [
    ...(setpoint
      ? [{ name: `Setpoint ${setpoint} RPM`, color: SETPOINT, printColor: CHROME_PRINT[SETPOINT], dash: '5 4' }]
      : []),
    ...visible.map(({ name, color, printColor, dash }) => ({ name, color, printColor, dash })),
  ];

  const exportPng = () => {
    if (!boxRef.current) return;
    void downloadChartPng(
      boxRef.current,
      simulated ? `${title} [DATA SIMULASI]` : title,
      legend,
      { ...CHROME_PRINT, ...Object.fromEntries(series.map((s) => [s.color, s.printColor])) },
      filePrefix
    );
  };

  return (
    <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <button
            type="button"
            onClick={exportPng}
            disabled={visible.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-[#323a47] bg-[#1a1f27] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-[#475263] disabled:opacity-40"
          >
            <ImageDown className="h-3.5 w-3.5" />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded-lg border border-dashed border-[#3b4658] px-6 text-center text-xs text-slate-400"
        >
          {emptyText}
        </div>
      ) : (
        <>
          <div ref={boxRef} style={{ width: '100%', height }}>
            <ResponsiveContainer>
              <LineChart data={data} margin={{ top: 18, right: 18, left: 6, bottom: 18 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="x"
                  type="number"
                  domain={xDomain ?? [0, 'dataMax']}
                  ticks={xTicks}
                  tickCount={9}
                  allowDataOverflow={false}
                  tick={{ fill: INK, fontSize: 11 }}
                  tickFormatter={(v) => String(Number(Number(v).toFixed(2)))}
                  stroke={AXIS}
                  label={{ value: xLabel, position: 'insideBottom', offset: -10, fill: INK, fontSize: 12 }}
                />
                <YAxis
                  domain={[0, yMax]}
                  tick={{ fill: INK, fontSize: 11 }}
                  stroke={AXIS}
                  label={{
                    value: yLabel,
                    angle: -90,
                    position: 'insideLeft',
                    style: { textAnchor: 'middle' },
                    fill: INK,
                    fontSize: 12,
                  }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#181c23',
                    borderColor: '#30363d',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: '#e6edf3' }}
                  labelFormatter={(l) => `${xLabel.split(' (')[0]}: ${Number(Number(l).toFixed(2))} ${xUnit}`}
                  formatter={(v: number, name: string) => [`${v.toFixed(1)} RPM`, name]}
                />
                {setpoint && bandPct ? (
                  <ReferenceArea
                    y1={setpoint * (1 - bandPct / 100)}
                    y2={setpoint * (1 + bandPct / 100)}
                    fill={SETPOINT}
                    fillOpacity={0.12}
                  />
                ) : null}
                {shade && <ReferenceArea x1={shade.x1} x2={shade.x2} fill="#dc3c3d" fillOpacity={0.14} />}
                {setpoint ? <ReferenceLine y={setpoint} stroke={SETPOINT} strokeDasharray="5 4" /> : null}
                {marks.map((m) => (
                  <ReferenceLine
                    key={m.label}
                    x={m.x}
                    stroke={INK}
                    strokeDasharray="2 3"
                    label={{ value: m.label, position: 'top', fill: INK, fontSize: 11 }}
                  />
                ))}
                {visible.map((s) => (
                  <Line
                    key={s.key}
                    type="linear"
                    dataKey={s.key}
                    name={s.name}
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray={s.dash}
                    dot={s.showDots ? { r: 4, fill: s.color, strokeWidth: 0 } : false}
                    connectNulls
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          {legend.length > 1 && (
            <ul className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
              {legend.map((l) => (
                <li key={l.name} className="flex items-center gap-1.5">
                  <svg width="24" height="6" aria-hidden>
                    <line x1="0" y1="3" x2="24" y2="3" stroke={l.color} strokeWidth="2" strokeDasharray={l.dash} />
                  </svg>
                  {l.name}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};
