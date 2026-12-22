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
import { Flame, Play, SlidersHorizontal } from 'lucide-react';
import {
  ControlMode,
  PidParameters,
  SettlingBandPct,
  TelemetryPoint,
  TransientMetrics,
  TuningVariants,
} from '../types/telemetry';
import { RealtimeChart } from './RealtimeChart';

interface PidClosedLoopViewProps {
  history: TelemetryPoint[];
  latest: TelemetryPoint;
  mode: ControlMode;
  pid: PidParameters;
  variants: TuningVariants;
  bandPct: SettlingBandPct;
  disturbanceActive: boolean;
  metrics: TransientMetrics;
  onChangeMode: (mode: ControlMode) => void;
  onChangePid: (next: Partial<PidParameters>) => void;
  onRunPidStepTest: () => void;
  onToggleDisturbance: () => void;
  onChangeBandPct: (band: SettlingBandPct) => void;
  /** Garis linear dari uji Open-Loop, dipakai sebagai feedforward; null bila belum diuji. */
  ffFit: { slope: number; offset: number } | null;
}

export const PidClosedLoopView: React.FC<PidClosedLoopViewProps> = ({
  history,
  latest,
  mode,
  pid,
  variants,
  bandPct,
  disturbanceActive,
  metrics,
  onChangeMode,
  onChangePid,
  onRunPidStepTest,
  onToggleDisturbance,
  onChangeBandPct,
  ffFit,
}) => {
  const ffOn = pid.ffSlope > 0;
  const visibleData = history.slice(-160);

  return (
    <div className="space-y-5">
      {mode !== 'PID' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span>
            Mode aktif saat ini adalah <strong>Step Duty (Open-Loop)</strong>.
            Aktifkan mode Closed-Loop PID untuk pengujian tuning.
          </span>
          <button
            type="button"
            onClick={() => onChangeMode('PID')}
            className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-slate-950 transition hover:bg-amber-400"
          >
            Aktifkan Mode PID
          </button>
        </div>
      )}

      {/* Top Grid: Live Tuning Controls & Real-time Telemetry */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#60a5fa]" />
              <h2 className="text-sm font-semibold text-white">
                Tuning PID Diskrit Live
              </h2>
            </div>
            <span className="font-mono-num text-[11px] text-slate-400">
              Ts = {pid.sampleTimeMs} ms
            </span>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Terapkan gain variasi ke motor
            </div>
            <div className="grid grid-cols-1 gap-2">
              {Object.entries(variants).map(([key, preset]) => {
                const isSelected =
                  Math.abs(pid.kp - preset.kp) < 0.005 &&
                  Math.abs(pid.ki - preset.ki) < 0.005 &&
                  Math.abs(pid.kd - preset.kd) < 0.002;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onChangePid({ kp: preset.kp, ki: preset.ki, kd: preset.kd })}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      isSelected
                        ? 'border-[#3b82f6]/50 bg-[#2563eb]/15'
                        : 'border-[#2f3642] bg-[#1a1f27] hover:border-[#3d4656]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">
                        {preset.name}
                      </span>
                      <span className="rounded bg-[#222730] px-1.5 py-0.5 font-mono-num text-[10px] text-[#60a5fa]">
                        {preset.kp}/{preset.ki}/{preset.kd}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[#2f3642] bg-[#1a1f27] p-3">
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Setpoint RPM (Maks 220)</span>
                <span className="font-mono-num font-bold text-[#60a5fa]">
                  {pid.setpointRpm} RPM
                </span>
              </div>
              <input
                type="range"
                min={40}
                max={220}
                step={5}
                value={pid.setpointRpm}
                onChange={(e) => onChangePid({ setpointRpm: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Proportional (Kp)</span>
                <span className="font-mono-num font-bold text-[#4ade80]">
                  {pid.kp.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(3, Math.ceil(pid.kp * 1.5))}
                step={0.05}
                value={pid.kp}
                onChange={(e) => onChangePid({ kp: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Integral (Ki)</span>
                <span className="font-mono-num font-bold text-amber-300">
                  {pid.ki.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(7.5, Math.ceil(pid.ki * 1.5))}
                step={0.05}
                value={pid.ki}
                onChange={(e) => onChangePid({ ki: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Derivative (Kd)</span>
                <span className="font-mono-num font-bold text-violet-300">
                  {pid.kd.toFixed(3)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.2, pid.kd * 1.5)}
                step={0.001}
                value={pid.kd}
                onChange={(e) => onChangePid({ kd: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-300">Sampling Time (Ts / Δt)</span>
                <span className="font-mono-num font-bold text-[#60a5fa]">
                  {pid.sampleTimeMs} ms
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[10, 20, 50, 100, 150, 300].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => onChangePid({ sampleTimeMs: ms })}
                    className={`rounded-md border px-2 py-1 font-mono-num text-[11px] font-semibold transition ${
                      pid.sampleTimeMs === ms
                        ? 'border-[#3b82f6]/50 bg-[#2563eb]/20 text-[#93c5fd]'
                        : 'border-[#323a47] bg-[#222730] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {ms}ms
                  </button>
                ))}
              </div>
            </div>
          </div>

          {pid.sampleTimeMs < 50 && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
              Ts di bawah 50 ms: tiap sampel hanya berisi sedikit pulsa encoder, jadi firmware menghitung RPM
              dari jendela 50 ms. Pakai Ts 50 ms untuk pemakaian biasa; Ts kecil hanya untuk membandingkan
              pengaruh Ts.
            </p>
          )}

          <div className="space-y-3 rounded-xl border border-[#2f3642] bg-[#1a1f27] p-3">
            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-300">Landai setpoint (RPM/s)</span>
                <span className="font-mono-num font-bold text-[#60a5fa]">
                  {pid.rampRpmPerSec > 0 ? pid.rampRpmPerSec : 'Mati'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[0, 50, 100, 200].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onChangePid({ rampRpmPerSec: r })}
                    className={`rounded-md border px-2 py-1 font-mono-num text-[11px] font-semibold transition ${
                      pid.rampRpmPerSec === r
                        ? 'border-[#3b82f6]/50 bg-[#2563eb]/20 text-[#93c5fd]'
                        : 'border-[#323a47] bg-[#222730] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {r === 0 ? 'Mati' : r}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                Setpoint yang diubah manual naik/turun bertahap agar motor tidak menyentak. Tombol uji tetap
                memakai step murni.
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-300">Feedforward dari uji Open-Loop</span>
                <button
                  type="button"
                  disabled={!ffOn && !ffFit}
                  onClick={() =>
                    onChangePid(
                      ffOn || !ffFit ? { ffSlope: 0, ffOffset: 0 } : { ffSlope: ffFit.slope, ffOffset: ffFit.offset }
                    )
                  }
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    ffOn
                      ? 'border-[#3b82f6]/50 bg-[#2563eb]/20 text-[#93c5fd]'
                      : 'border-[#323a47] bg-[#222730] text-slate-300 hover:text-white'
                  }`}
                >
                  {ffOn ? 'Aktif' : 'Mati'}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                {ffOn
                  ? `Duty dasar = ${pid.ffOffset.toFixed(1)}% + setpoint / ${pid.ffSlope.toFixed(2)}. PID hanya mengoreksi sisanya. Ikut terpakai saat uji, jadi matikan bila laporan meminta PID murni.`
                  : ffFit
                  ? 'Membuat duty tidak jatuh ke 0 saat RPM sedikit melewati setpoint, sehingga putaran lebih halus.'
                  : 'Jalankan uji 10–100% di halaman Open-Loop dulu untuk mengaktifkannya.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRunPidStepTest}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-[#3b82f6]/50 bg-[#2563eb]/20 px-3 py-2.5 text-xs font-bold text-[#93c5fd] transition hover:bg-[#2563eb]/30"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Uji Step PID</span>
            </button>
            <button
              type="button"
              onClick={onToggleDisturbance}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                disturbanceActive
                  ? 'border-rose-500/60 bg-rose-500/25 text-rose-200 animate-pulse'
                  : 'border-[#323a47] bg-[#1a1f27] text-slate-300 hover:border-rose-500/40'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span>{disturbanceActive ? 'Lepas Beban' : 'Gangguan Beban'}</span>
            </button>
          </div>
        </div>

        {/* Right Charts */}
        <div className="space-y-4 lg:col-span-8">
          <RealtimeChart
            data={history}
            mode="PID"
            setpointRpm={pid.setpointRpm}
            bandPct={bandPct}
            height={270}
            title="Kurva Respon Closed-Loop PID Live"
            subtitle={`Pita toleransi ±${bandPct}% · Error saat ini: ${
              latest.errorRpm >= 0 ? '+' : ''
            }${latest.errorRpm.toFixed(1)} RPM · Encoder: ${latest.encoderCountsDelta} pulsa/Ts`}
          />

          <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Dekomposisi Sinyal Kontrol PID (P, I, D → PWM %)
                </h3>
                <p className="text-xs text-slate-400">
                  Kontribusi proporsional, integral, dan derivatif secara real-time
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono-num text-xs">
                <span className="text-[#4ade80]">P: {latest.pTerm.toFixed(1)}%</span>
                <span className="text-amber-300">I: {latest.iTerm.toFixed(1)}%</span>
                <span className="text-violet-300">D: {latest.dTerm.toFixed(1)}%</span>
              </div>
            </div>

            <div style={{ width: '100%', height: 170 }}>
              <ResponsiveContainer>
                <LineChart
                  data={visibleData}
                  margin={{ top: 5, right: 10, left: -14, bottom: 2 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#2f3642" />
                  <XAxis
                    dataKey="elapsedSec"
                    tick={{ fill: '#8b949e', fontSize: 10 }}
                    tickFormatter={(v) => `${Number(v).toFixed(1)}s`}
                    stroke="#30363d"
                    minTickGap={26}
                  />
                  <YAxis
                    tick={{ fill: '#8b949e', fontSize: 10 }}
                    stroke="#30363d"
                    unit="%"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#181c23',
                      borderColor: '#30363d',
                      borderRadius: '8px',
                      fontSize: '11px',
                    }}
                    labelFormatter={(label) => `Waktu: ${Number(label).toFixed(2)} s`}
                    formatter={(val: number, name: string) => [
                      `${val.toFixed(1)}%`,
                      name,
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line
                    type="monotone"
                    dataKey="pTerm"
                    name="P Term (%)"
                    stroke="#4ade80"
                    strokeWidth={1.8}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="iTerm"
                    name="I Term (%)"
                    stroke="#f59e0b"
                    strokeWidth={1.8}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="dTerm"
                    name="D Term (%)"
                    stroke="#a855f7"
                    strokeWidth={1.6}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="stepAfter"
                    dataKey="pwmDutyPct"
                    name="Total PWM (%)"
                    stroke="#60a5fa"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Metrik Step Response Live (Uji Aktif)
              </h3>
              <div className="flex rounded-lg border border-[#2f3642] bg-[#1a1f27] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onChangeBandPct(2)}
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    bandPct === 2
                      ? 'bg-[#2563eb]/25 text-[#93c5fd]'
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
                      ? 'bg-[#2563eb]/25 text-[#93c5fd]'
                      : 'text-slate-400'
                  }`}
                >
                  Pita ±5%
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {[
                {
                  k: 'Td (Delay)',
                  v: metrics.tdSec !== null ? `${metrics.tdSec.toFixed(2)} s` : '—',
                },
                {
                  k: 'Tr (Rise)',
                  v: metrics.trSec !== null ? `${metrics.trSec.toFixed(2)} s` : '—',
                },
                {
                  k: 'Tp (Peak)',
                  v: metrics.tpSec !== null ? `${metrics.tpSec.toFixed(2)} s` : '—',
                },
                {
                  k: `Ts (±${bandPct}%)`,
                  v: metrics.tsSec !== null ? `${metrics.tsSec.toFixed(2)} s` : '—',
                },
                {
                  k: 'Mp (%)',
                  v: metrics.mpPct !== null ? `${metrics.mpPct.toFixed(2)} %` : '—',
                },
                {
                  k: 'ess (%)',
                  v: metrics.essPct !== null ? `${metrics.essPct.toFixed(2)} %` : '—',
                },
              ].map((m) => (
                <div
                  key={m.k}
                  className="rounded-xl border border-[#2f3642] bg-[#1a1f27] px-3 py-2 text-center"
                >
                  <div className="text-[10px] text-slate-400">{m.k}</div>
                  <div className="mt-1 font-mono-num text-sm font-bold text-slate-100">
                    {m.v}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
