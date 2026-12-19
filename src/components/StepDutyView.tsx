import React from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Flame,
  Play,
  Sliders,
} from 'lucide-react';
import {
  ControlMode,
  OpenLoopMetrics,
  StepDutyConfig,
  TelemetryPoint,
} from '../types/telemetry';

interface StepDutyViewProps {
  history: TelemetryPoint[];
  latest: TelemetryPoint;
  mode: ControlMode;
  stepConfig: StepDutyConfig;
  openLoopMetrics: OpenLoopMetrics;
  disturbanceActive: boolean;
  onChangeMode: (mode: ControlMode) => void;
  onChangeStepConfig: (next: Partial<StepDutyConfig>) => void;
  onChangeManualDuty: (duty: number) => void;
  onRunStepDuty: (baseDutyPct: number, targetDutyPct: number) => void;
  onToggleDisturbance: () => void;
}

export const StepDutyView: React.FC<StepDutyViewProps> = ({
  history,
  latest,
  mode,
  stepConfig,
  openLoopMetrics,
  disturbanceActive,
  onChangeMode,
  onChangeStepConfig,
  onChangeManualDuty,
  onRunStepDuty,
  onToggleDisturbance,
}) => {
  const visibleData = history.slice(-160);

  return (
    <div className="space-y-5">
      {mode !== 'STEP_DUTY' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span>
            Mode aktif saat ini adalah <strong>PID Closed-Loop</strong>. Aktifkan
            mode Open-Loop atau tekan <strong>Jalankan Step Duty</strong> untuk
            pengujian open-loop.
          </span>
          <button
            type="button"
            onClick={() => onChangeMode('STEP_DUTY')}
            className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 transition hover:bg-amber-400"
          >
            Aktifkan Mode Open-Loop
          </button>
        </div>
      )}

      {/* Top Row: Controls + Gambar 3.5 Step Response Open-Loop */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-bold text-white">
                Kontrol Open-Loop &amp; Step Duty
              </h2>
            </div>
            <span className="font-mono-num text-[11px] text-amber-300">
              1000 Hz · 8-bit
            </span>
          </div>

          <div className="rounded-xl border border-[#2f3642] bg-[#1a1f27] p-3.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                Duty Cycle PWM Manual
              </span>
              <span className="font-mono-num font-bold text-amber-300">
                {stepConfig.manualDutyPct.toFixed(0)}% (
                {((stepConfig.manualDutyPct / 100) * 12).toFixed(2)}V)
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={stepConfig.manualDutyPct}
              onChange={(e) => onChangeManualDuty(Number(e.target.value))}
              className="w-full cursor-pointer"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[10, 25, 50, 75, 100].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => onChangeManualDuty(d)}
                  className={`rounded-md border px-2.5 py-1 font-mono-num text-[11px] font-semibold transition ${
                    Math.round(stepConfig.manualDutyPct) === d
                      ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                      : 'border-[#323a47] bg-[#222730] text-slate-300 hover:text-white'
                  }`}
                >
                  {d}%
                </button>
              ))}
            </div>
          </div>

          {/* Step Duty Test Generator */}
          <div className="space-y-3 rounded-xl border border-[#2f3642] bg-[#1a1f27] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Uji Step Response Open-Loop
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Duty Awal (Base)</span>
                <span className="font-mono-num font-bold text-slate-200">
                  {stepConfig.baseDutyPct}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={75}
                step={5}
                value={stepConfig.baseDutyPct}
                onChange={(e) =>
                  onChangeStepConfig({ baseDutyPct: Number(e.target.value) })
                }
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Duty Target Step</span>
                <span className="font-mono-num font-bold text-amber-300">
                  {stepConfig.stepTargetDutyPct}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={stepConfig.stepTargetDutyPct}
                onChange={(e) =>
                  onChangeStepConfig({ stepTargetDutyPct: Number(e.target.value) })
                }
                className="w-full cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  onRunStepDuty(
                    stepConfig.baseDutyPct,
                    stepConfig.stepTargetDutyPct
                  )
                }
                className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/20 px-3 py-2.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/30"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Jalankan Step Duty</span>
              </button>

              <button
                type="button"
                onClick={onToggleDisturbance}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                  disturbanceActive
                    ? 'border-rose-500/60 bg-rose-500/25 text-rose-200 animate-pulse'
                    : 'border-[#323a47] bg-[#222730] text-slate-300 hover:border-rose-500/40'
                }`}
              >
                <Flame className="h-3.5 w-3.5" />
                <span>{disturbanceActive ? 'Lepas Beban' : 'Gangguan'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-[#2f3642] bg-[#1a1f27] p-2.5 text-center">
              <div className="text-[10px] text-slate-400">RPM Steady</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#4ade80]">
                {openLoopMetrics.steadyRpm !== null
                  ? `${openLoopMetrics.steadyRpm.toFixed(1)}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#2f3642] bg-[#1a1f27] p-2.5 text-center">
              <div className="text-[10px] text-slate-400">Konstanta τ</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#60a5fa]">
                {openLoopMetrics.tauSec !== null
                  ? `${openLoopMetrics.tauSec.toFixed(2)}s`
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#2f3642] bg-[#1a1f27] p-2.5 text-center">
              <div className="text-[10px] text-slate-400">Gain K</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-amber-300">
                {openLoopMetrics.staticGain !== null
                  ? `${openLoopMetrics.staticGain.toFixed(2)}`
                  : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Telemetri live open-loop */}
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                Telemetri Live Open-Loop
              </h3>
              <p className="text-xs text-slate-400">
                Duty:{' '}
                {latest.pwmDutyPct.toFixed(0)}% · Output: {latest.actualRpm.toFixed(1)} RPM
              </p>
            </div>
          </div>

          <div style={{ width: '100%', height: 345 }}>
            <ResponsiveContainer>
              <LineChart
                data={visibleData}
                margin={{ top: 10, right: 18, left: 6, bottom: 18 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#2f3642" />
                <XAxis
                  dataKey="elapsedSec"
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  tickFormatter={(v) => `${Number(v).toFixed(1)}`}
                  stroke="#30363d"
                  minTickGap={24}
                  label={{
                    value: 'Waktu (detik)',
                    position: 'insideBottom',
                    offset: -10,
                    fill: '#94a3b8',
                    fontSize: 11,
                  }}
                />
                <YAxis
                  yAxisId="rpm"
                  domain={[0, 250]}
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  stroke="#30363d"
                  label={{
                    value: 'Kecepatan (RPM)',
                    angle: -90,
                    position: 'insideLeft',
                    fill: '#4ade80',
                    fontSize: 11,
                  }}
                />
                <YAxis
                  yAxisId="pwm"
                  orientation="right"
                  domain={[0, 100]}
                  tick={{ fill: '#f59e0b', fontSize: 11 }}
                  stroke="#30363d"
                  label={{
                    value: 'Duty PWM (%)',
                    angle: 90,
                    position: 'insideRight',
                    fill: '#f59e0b',
                    fontSize: 11,
                  }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#181c23',
                    borderColor: '#30363d',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  labelFormatter={(label) => `Waktu: ${Number(label).toFixed(2)} s`}
                  formatter={(value: number, name: string) =>
                    name.includes('Duty')
                      ? [`${value.toFixed(1)}%`, name]
                      : [`${value.toFixed(1)} RPM`, name]
                  }
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />

                <Line
                  yAxisId="pwm"
                  type="stepAfter"
                  dataKey="pwmDutyPct"
                  name="Step Duty PWM (%)"
                  stroke="#f59e0b"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="rpm"
                  type="monotone"
                  dataKey="actualRpm"
                  name="Output Terukur (RPM)"
                  stroke="#4ade80"
                  strokeWidth={2.6}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
