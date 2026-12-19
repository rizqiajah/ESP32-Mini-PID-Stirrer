import React, { useMemo, useState } from 'react';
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
import { CheckCircle2, Clock, Info, Layers, Zap } from 'lucide-react';
import { MetricReference, PidParameters, SettlingBandPct, TuningVariants } from '../types/telemetry';
import { generateTsComparison } from '../simulation/motorPidEngine';

interface TsAnalysisViewProps {
  pid: PidParameters;
  variants: TuningVariants;
  bandPct: SettlingBandPct;
  reference: MetricReference;
  onChangePid: (next: Partial<PidParameters>) => void;
  onChangeBandPct: (band: SettlingBandPct) => void;
  onApplyLiveSampleTime: (sampleTimeMs: number) => void;
}

export const TsAnalysisView: React.FC<TsAnalysisViewProps> = ({
  pid,
  variants,
  bandPct,
  reference,
  onChangePid,
  onChangeBandPct,
  onApplyLiveSampleTime,
}) => {
  const [simKp, setSimKp] = useState(pid.kp);
  const [simKi, setSimKi] = useState(pid.ki);
  const [simKd, setSimKd] = useState(pid.kd);
  const [simSetpoint, setSimSetpoint] = useState(pid.setpointRpm);

  const { series, summaries } = useMemo(
    () =>
      generateTsComparison(
        simKp,
        simKi,
        simKd,
        simSetpoint,
        bandPct,
        reference,
        7
      ),
    [simKp, simKi, simKd, simSetpoint, bandPct, reference]
  );

  const bandMargin = simSetpoint * (bandPct / 100);

  return (
    <div className="space-y-5">
      <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        Halaman ini selalu memakai model simulasi untuk menjelaskan pengaruh sampling, bukan data ukur.
      </p>
      {/* Conceptual Clarification Card: Sampling Time Ts vs Settling Time Ts */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
          <div className="flex items-center gap-2 text-[#60a5fa]">
            <Clock className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              1. Pengaruh Sampling Time (Ts / Δt PID Diskrit)
            </h2>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Pada encoder JGA25-370 (937.2 CPR), ESP32 membaca pulsa{' '}
            <strong>N</strong> selama interval <strong>Ts (ms)</strong> dengan{' '}
            <code className="rounded bg-[#181c23] px-1.5 py-0.5 font-mono-num text-[#60a5fa]">
              RPM = 60 × N / (937.2 × Ts)
            </code>
            . Jika <strong>Ts terlalu kecil (10 ms)</strong>, kuantisasi encoder
            membuat sinyal D bergetar. Jika <strong>Ts terlalu besar
            (150–300 ms)</strong>, muncul <em>phase lag</em> yang memicu
            overshoot &amp; osilasi.
          </p>
        </div>

        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
          <div className="flex items-center gap-2 text-[#4ade80]">
            <Layers className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              2. Pengaruh terhadap Settling Time (Ts Pita ±{bandPct}%)
            </h2>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Di laporan SKM, <strong>Settling Time (Ts)</strong> adalah waktu
            yang dibutuhkan RPM aktual untuk masuk dan bertahan di dalam pita
            toleransi <strong>±2% atau ±5%</strong> dari setpoint. Pemilihan{' '}
            <em>sampling period</em> dan gain PID menentukan seberapa cepat
            sistem mencapai target Ts tersebut tanpa overshoot berlebih.
          </p>
        </div>
      </div>

      {/* Main Comparison Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Controls */}
        <div className="space-y-4 rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">
              Parameter Uji Pengaruh Ts
            </h3>
            <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeBandPct(2)}
                className={`rounded-md px-2 py-0.5 font-semibold ${
                  bandPct === 2
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400'
                }`}
              >
                Pita ±2%
              </button>
              <button
                type="button"
                onClick={() => onChangeBandPct(5)}
                className={`rounded-md px-2 py-0.5 font-semibold ${
                  bandPct === 5
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400'
                }`}
              >
                Pita ±5%
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {Object.entries(variants).map(([key, p]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setSimKp(p.kp);
                  setSimKi(p.ki);
                  setSimKd(p.kd);
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-300"
              >
                {p.name.split(' · ')[0]}
              </button>
            ))}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Setpoint Uji</span>
                <span className="font-mono-num font-bold text-cyan-300">
                  {simSetpoint} RPM
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={220}
                step={10}
                value={simSetpoint}
                onChange={(e) => setSimSetpoint(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Kp</span>
                <span className="font-mono-num font-bold text-emerald-300">
                  {simKp.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={Math.max(2.5, simKp)}
                step={0.05}
                value={simKp}
                onChange={(e) => setSimKp(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Ki</span>
                <span className="font-mono-num font-bold text-amber-300">
                  {simKi.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(7.5, simKi)}
                step={0.05}
                value={simKi}
                onChange={(e) => setSimKi(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Kd</span>
                <span className="font-mono-num font-bold text-violet-300">
                  {simKd.toFixed(3)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.15, simKd)}
                step={0.001}
                value={simKd}
                onChange={(e) => setSimKd(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>
          </div>

          {/* Quick apply to live dashboard */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                Terapkan ke Kontroler Live
              </span>
              <span className="font-mono-num text-[11px] text-cyan-300">
                Aktif: {pid.sampleTimeMs} ms
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {[10, 50, 150, 300].map((ms) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => {
                    onChangePid({
                      kp: simKp,
                      ki: simKi,
                      kd: simKd,
                      setpointRpm: simSetpoint,
                    });
                    onApplyLiveSampleTime(ms);
                  }}
                  className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 font-mono-num text-xs font-semibold transition ${
                    pid.sampleTimeMs === ms
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-cyan-500/40'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  <span>Pakai Ts={ms}ms</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Multi-Curve Chart */}
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                Overlay Respon PID Diskrit: Ts = 10 ms vs 50 ms vs 150 ms vs 300 ms
              </h3>
              <p className="text-xs text-slate-400">
                Gain PID &amp; Setpoint identik ({simSetpoint} RPM, pita ±{bandPct}%), hanya interval sampling Ts yang diubah
              </p>
            </div>
          </div>

          <div style={{ width: '100%', height: 355 }}>
            <ResponsiveContainer>
              <LineChart
                data={series}
                margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timeSec"
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  tickFormatter={(v) => `${Number(v).toFixed(1)}s`}
                  stroke="#334155"
                />
                <YAxis
                  domain={[0, Math.round(simSetpoint * 1.45)]}
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  stroke="#334155"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b111e',
                    borderColor: '#334155',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                  labelFormatter={(l) => `t = ${Number(l).toFixed(2)} s`}
                  formatter={(v: number, name: string) => [
                    `${v.toFixed(1)} RPM`,
                    name,
                  ]}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />

                <ReferenceArea
                  y1={Math.max(0, simSetpoint - bandMargin)}
                  y2={simSetpoint + bandMargin}
                  fill="#06b6d4"
                  fillOpacity={0.1}
                />

                <Line
                  type="stepAfter"
                  dataKey="setpointRpm"
                  name="Setpoint"
                  stroke="#22d3ee"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="ts10"
                  name="Ts = 10 ms (Noise Kuantisasi)"
                  stroke="#f43f5e"
                  strokeWidth={1.8}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="ts50"
                  name="Ts = 50 ms (Optimal)"
                  stroke="#10b981"
                  strokeWidth={2.5}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="ts150"
                  name="Ts = 150 ms (Phase Lag)"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="ts300"
                  name="Ts = 300 ms (Lambat/Osilasi)"
                  stroke="#a855f7"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Comparison Matrix Table */}
      <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">
              Matriks Evaluasi Pengaruh Sampling Time (Ts) terhadap Kinerja Loop
            </h3>
            <p className="text-xs text-slate-400">
              Resolusi kuantisasi encoder JGA25-370 (937.2 CPR): ΔRPM = 60 / (937.2 × Ts)
            </p>
          </div>
          <Info className="h-4 w-4 text-slate-400" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">Sampling Ts</th>
                <th className="px-3 py-2">ΔRPM Kuantisasi</th>
                <th className="px-3 py-2">Rise Time (Tr)</th>
                <th className="px-3 py-2">Settling Time (Ts ±{bandPct}%)</th>
                <th className="px-3 py-2">Overshoot (Mp)</th>
                <th className="px-3 py-2">Ripple Steady</th>
                <th className="px-3 py-2">Galat (ess)</th>
                <th className="pl-3 py-2">Evaluasi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono-num">
              {summaries.map((s) => (
                <tr key={s.sampleTimeMs} className="hover:bg-slate-900/60">
                  <td className="whitespace-nowrap py-2.5 pr-3 font-sans font-bold text-white">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: s.color }}
                      />
                      {s.label}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-300">
                    ±{s.quantizationStepRpm.toFixed(2)} RPM
                  </td>
                  <td className="px-3 py-2.5 text-slate-200">
                    {s.trSec !== null ? `${s.trSec.toFixed(2)} s` : '—'}
                  </td>
                  <td className="px-3 py-2.5 font-bold text-cyan-300">
                    {s.tsSec !== null ? `${s.tsSec.toFixed(2)} s` : 'Tidak Menetap'}
                  </td>
                  <td
                    className={`px-3 py-2.5 font-bold ${
                      s.mpPct !== null && s.mpPct > 12
                        ? 'text-rose-400'
                        : 'text-emerald-300'
                    }`}
                  >
                    {s.mpPct !== null ? `${s.mpPct.toFixed(1)}%` : '0.0%'}
                  </td>
                  <td className="px-3 py-2.5 text-amber-300">
                    {s.rippleRpm.toFixed(1)} RPM
                  </td>
                  <td className="px-3 py-2.5 text-slate-300">
                    {s.essRpm !== null ? `${s.essRpm.toFixed(1)} RPM` : '—'}
                  </td>
                  <td className="whitespace-nowrap pl-3 py-2.5 font-sans">
                    <span
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        s.verdict === 'Optimal'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : s.verdict.includes('Noise')
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {s.verdict === 'Optimal' && (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      {s.verdict}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
