import React, { useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ControlMode, SettlingBandPct, TelemetryPoint } from '../types/telemetry';

interface RealtimeChartProps {
  data: TelemetryPoint[];
  mode: ControlMode;
  setpointRpm: number;
  bandPct: SettlingBandPct;
  height?: number;
  title?: string;
  subtitle?: string;
}

export const RealtimeChart: React.FC<RealtimeChartProps> = ({
  data,
  mode,
  setpointRpm,
  bandPct,
  height = 330,
  title = 'Telemetri Real-Time RPM & Duty PWM',
  subtitle,
}) => {
  const [showPwm, setShowPwm] = useState(true);
  const [showBand, setShowBand] = useState(true);

  const visibleData = data.slice(-160);
  const bandMargin = setpointRpm * (bandPct / 100);
  const bandLow = Math.max(0, setpointRpm - bandMargin);
  const bandHigh = setpointRpm + bandMargin;

  // Group contiguous disturbance intervals for visual shading
  const disturbanceRanges: { start: number; end: number }[] = [];
  let activeStart: number | null = null;
  for (let i = 0; i < visibleData.length; i++) {
    const pt = visibleData[i];
    if (pt.disturbanceActive && activeStart === null) {
      activeStart = pt.elapsedSec;
    } else if (!pt.disturbanceActive && activeStart !== null) {
      disturbanceRanges.push({ start: activeStart, end: pt.elapsedSec });
      activeStart = null;
    }
  }
  if (activeStart !== null && visibleData.length > 0) {
    disturbanceRanges.push({
      start: activeStart,
      end: visibleData[visibleData.length - 1].elapsedSec,
    });
  }

  return (
    <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>

        <div className="flex items-center gap-2">
          {mode === 'PID' && (
            <button
              type="button"
              onClick={() => setShowBand((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                showBand
                  ? 'border-[#3b82f6]/40 bg-[#2563eb]/20 text-[#93c5fd]'
                  : 'border-[#323a47] bg-[#1a1f27] text-slate-400'
              }`}
            >
              Pita ±{bandPct}%
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowPwm((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              showPwm
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-[#323a47] bg-[#1a1f27] text-slate-400'
            }`}
          >
            Kurva PWM %
          </button>
        </div>
      </div>

      <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <LineChart
            data={visibleData}
            margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#2f3642" />
            <XAxis
              dataKey="elapsedSec"
              tick={{ fill: '#8b949e', fontSize: 11 }}
              tickFormatter={(v) => `${Number(v).toFixed(1)}s`}
              stroke="#30363d"
              minTickGap={24}
            />
            <YAxis
              yAxisId="rpm"
              domain={[0, 250]}
              tick={{ fill: '#8b949e', fontSize: 11 }}
              stroke="#30363d"
              unit=" "
            />
            <YAxis
              yAxisId="pwm"
              orientation="right"
              domain={[0, 100]}
              tick={{ fill: '#f59e0b', fontSize: 11 }}
              stroke="#334155"
              hide={!showPwm}
              unit="%"
            />

            <Tooltip
              contentStyle={{
                backgroundColor: '#0b111e',
                borderColor: '#334155',
                borderRadius: '10px',
                fontSize: '12px',
              }}
              labelFormatter={(label) => `Waktu: ${Number(label).toFixed(2)} s`}
              formatter={(value: number, name: string) => {
                if (name.includes('PWM')) return [`${value.toFixed(1)}%`, name];
                return [`${value.toFixed(1)} RPM`, name];
              }}
            />
            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />

            {/* Tolerance Band (+/- 2% or +/- 5%) in PID mode */}
            {mode === 'PID' && showBand && setpointRpm > 0 && (
              <ReferenceArea
                yAxisId="rpm"
                y1={bandLow}
                y2={bandHigh}
                fill="#06b6d4"
                fillOpacity={0.1}
                stroke="#06b6d4"
                strokeOpacity={0.25}
                strokeDasharray="2 2"
              />
            )}

            {/* Disturbance active overlays */}
            {disturbanceRanges.map((r, idx) => (
              <ReferenceArea
                key={`${r.start}-${idx}`}
                yAxisId="rpm"
                x1={r.start}
                x2={r.end}
                fill="#f43f5e"
                fillOpacity={0.14}
              />
            ))}

            {mode === 'PID' && (
              <Line
                yAxisId="rpm"
                type="stepAfter"
                dataKey="setpointRpm"
                name="Setpoint RPM"
                stroke="#22d3ee"
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={false}
                isAnimationActive={false}
              />
            )}

            <Line
              yAxisId="rpm"
              type="monotone"
              dataKey="actualRpm"
              name="RPM Aktual"
              stroke="#10b981"
              strokeWidth={2.5}
              dot={false}
              isAnimationActive={false}
            />

            {showPwm && (
              <Line
                yAxisId="pwm"
                type="stepAfter"
                dataKey="pwmDutyPct"
                name="Duty PWM (%)"
                stroke="#f59e0b"
                strokeWidth={1.8}
                strokeOpacity={0.85}
                dot={false}
                isAnimationActive={false}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
