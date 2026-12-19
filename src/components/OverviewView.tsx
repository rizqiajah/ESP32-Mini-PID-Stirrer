import React, { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Cloud,
  Cpu,
  Gauge,
  MessageSquare,
  Sliders,
} from 'lucide-react';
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
  ActivityLogEntry,
  ControlMode,
  DataSourceMode,
  JGA25_370_SPEC,
  MotorDirection,
  PidParameters,
  SettlingBandPct,
  TelemetryPoint,
  TransientMetrics,
} from '../types/telemetry';

interface OverviewViewProps {
  history: TelemetryPoint[];
  latest: TelemetryPoint;
  source: DataSourceMode;
  mode: ControlMode;
  dir: MotorDirection;
  pid: PidParameters;
  manualDutyPct: number;
  disturbanceActive: boolean;
  bandPct: SettlingBandPct;
  metrics: TransientMetrics;
  activityLogs: ActivityLogEntry[];
  onToggleMotor: () => void;
  onChangeMode: (mode: ControlMode) => void;
  onChangeDir: (dir: MotorDirection) => void;
  onChangePid: (next: Partial<PidParameters>) => void;
  onChangeManualDuty: (duty: number) => void;
  onToggleDisturbance: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  history,
  latest,
  source,
  mode,
  dir,
  pid,
  manualDutyPct,
  disturbanceActive,
  bandPct,
  metrics,
  activityLogs,
  onToggleMotor,
  onChangeMode,
  onChangeDir,
  onChangePid,
  onChangeManualDuty,
  onToggleDisturbance,
}) => {
  const rotorRef = useRef<SVGGElement | null>(null);
  const angleRef = useRef(0);
  const rpmRef = useRef(latest.actualRpm);
  const dirRef = useRef(latest.dir);

  useEffect(() => {
    rpmRef.current = latest.actualRpm;
    dirRef.current = latest.dir;
  }, [latest.actualRpm, latest.dir]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const sign = dirRef.current === 'CW' ? 1 : -1;
      angleRef.current = (angleRef.current + sign * (rpmRef.current / 60) * 360 * dt) % 360;
      if (rotorRef.current) {
        rotorRef.current.setAttribute(
          'transform',
          `rotate(${angleRef.current.toFixed(1)} 40 40)`
        );
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const visibleData = history.slice(-120);
  const motorOn = latest.motorOn;
  const currentText =
    latest.currentMa === null ? 'tidak diukur' : `${(latest.currentMa / 1000).toFixed(2)} A`;
  const highError = mode === 'PID' && motorOn && Math.abs(latest.errorRpm) > 12;

  return (
    <div className="space-y-5">
      {/* Row 1: 4 Clean KPI Cards (matching reference image top strip) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1 */}
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
          <div className="text-xs font-medium text-slate-300">
            Kecepatan Motor DC
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-[#4ade80]">
            {latest.actualRpm.toFixed(1)} RPM
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Maks {JGA25_370_SPEC.maxRpm} RPM
          </div>
        </div>

        {/* Card 2 */}
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
          <div className="text-xs font-medium text-slate-300">
            Duty Cycle &amp; Mode
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-white">
            {latest.pwmDutyPct.toFixed(1)}%
            <span className="ml-2 text-sm font-semibold text-[#60a5fa]">
              ({mode === 'PID' ? 'PID' : 'Step'})
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-400">
            PWM 8-bit: {latest.pwmRaw}/255 · {dir}
          </div>
        </div>

        {/* Card 3 */}
        <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
          <div className="text-xs font-medium text-slate-300">
            Arus &amp; Tegangan LM2596
          </div>
          <div className="mt-2 font-mono-num text-2xl font-bold text-white">
            {currentText}{' '}
            <span className="text-sm font-medium text-slate-400">
              / {latest.busVoltageV.toFixed(1)}V{source === 'MQTT' && ' nominal'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Rated {JGA25_370_SPEC.ratedCurrentA}A · Stall {JGA25_370_SPEC.stallCurrentA}A
          </div>
        </div>

        {/* Card 4 (Tinted warning style when disturbance active, mirroring Image 2) */}
        <div
          className={`rounded-xl border p-4 transition ${
            disturbanceActive || !motorOn
              ? 'border-rose-500/45 bg-rose-950/20'
              : 'border-[#2f3642] bg-[#222730]'
          }`}
        >
          <div className="text-xs font-medium text-slate-300">
            Status &amp; Settling Time (Ts)
          </div>
          <div
            className={`mt-2 font-mono-num text-2xl font-bold ${
              disturbanceActive
                ? 'text-rose-400'
                : !motorOn
                ? 'text-slate-300'
                : 'text-[#60a5fa]'
            }`}
          >
            {disturbanceActive
              ? '1 Gangguan'
              : !motorOn
              ? 'Motor OFF'
              : metrics.tsSec !== null
              ? `${metrics.tsSec.toFixed(2)} detik`
              : `Ts ${pid.sampleTimeMs} ms`}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {disturbanceActive
              ? 'Beban gangguan aktif pada pengaduk'
              : `Sampling ${pid.sampleTimeMs} ms · Pita ±${bandPct}%`}
          </div>
        </div>
      </div>

      {/* Row 2: 3-Column Body Grid matching Image 2 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Column: Live Chart + 3 Toggle Switch Cards */}
        <div className="flex flex-col justify-between rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-5">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">
                Aktivitas Motor Live ({source === 'MQTT' ? 'ESP32' : 'Simulasi'})
              </h2>
              <span className="font-mono-num text-xs text-slate-400">
                {mode === 'PID'
                  ? `Target: ${pid.setpointRpm} RPM`
                  : `Duty: ${manualDutyPct}%`}
              </span>
            </div>

            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <LineChart
                  data={visibleData}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#2f3642" />
                  <XAxis
                    dataKey="elapsedSec"
                    tick={{ fill: '#8b949e', fontSize: 10 }}
                    tickFormatter={(v) => `${Number(v).toFixed(0)}s`}
                    stroke="#30363d"
                    minTickGap={22}
                  />
                  <YAxis
                    domain={[0, 250]}
                    tick={{ fill: '#8b949e', fontSize: 10 }}
                    stroke="#30363d"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#181c23',
                      borderColor: '#30363d',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    labelFormatter={(l) => `t = ${Number(l).toFixed(2)} s`}
                    formatter={(val: number, name: string) =>
                      name.includes('Duty')
                        ? [`${val.toFixed(1)}%`, name]
                        : [`${val.toFixed(1)} RPM`, name]
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />

                  {mode === 'PID' && (
                    <Line
                      type="stepAfter"
                      dataKey="setpointRpm"
                      name="Setpoint"
                      stroke="#60a5fa"
                      strokeWidth={1.8}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}
                  <Line
                    type="monotone"
                    dataKey="actualRpm"
                    name="RPM Aktual"
                    stroke="#4ade80"
                    strokeWidth={2.2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="stepAfter"
                    dataKey="pwmDutyPct"
                    name="Duty PWM (%)"
                    stroke="#94a3b8"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Quick Setpoint / Duty Slider */}
          <div className="my-3 rounded-lg border border-[#2f3642] bg-[#1a1f27] px-3 py-2.5">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {mode === 'PID' ? 'Setpoint Kecepatan (RPM)' : 'Manual Step Duty (%)'}
              </span>
              <span className="font-mono-num font-semibold text-[#60a5fa]">
                {mode === 'PID' ? `${pid.setpointRpm} RPM` : `${manualDutyPct}%`}
              </span>
            </div>
            {mode === 'PID' ? (
              <input
                type="range"
                min={40}
                max={220}
                step={5}
                value={pid.setpointRpm}
                onChange={(e) => onChangePid({ setpointRpm: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            ) : (
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={manualDutyPct}
                onChange={(e) => onChangeManualDuty(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            )}
          </div>

          {/* 3 Toggle Cards matching PLC 01 / PLC 02 / PLC 03 in Image 2 */}
          <div className="grid grid-cols-3 gap-2.5">
            {/* Switch 1: Motor DC ON/OFF */}
            <div className="flex flex-col items-center rounded-xl border border-[#2f3642] bg-[#1b2028] p-2.5 text-center">
              <span className="text-xs font-bold text-slate-200">MOTOR DC</span>
              <span className="mt-0.5 text-[10px] text-slate-400">
                JGA25-370
              </span>
              <button
                type="button"
                onClick={onToggleMotor}
                aria-label="Nyalakan atau Matikan Motor DC"
                className={`mt-2 flex h-7 w-12 items-center rounded-full p-1 transition ${
                  motorOn ? 'bg-[#3b82f6]' : 'bg-slate-600'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    motorOn ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-300">
                <span>{motorOn ? 'ON' : 'OFF'}</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    motorOn ? 'bg-[#4ade80]' : 'bg-slate-500'
                  }`}
                />
              </div>
            </div>

            {/* Switch 2: Mode PID / Step */}
            <div className="flex flex-col items-center rounded-xl border border-[#2f3642] bg-[#1b2028] p-2.5 text-center">
              <span className="text-xs font-bold text-slate-200">KONTROL</span>
              <span className="mt-0.5 text-[10px] text-slate-400">
                {mode === 'PID' ? 'PID Loop' : 'Step Duty'}
              </span>
              <button
                type="button"
                onClick={() =>
                  onChangeMode(mode === 'PID' ? 'STEP_DUTY' : 'PID')
                }
                aria-label="Ubah Mode PID atau Step Duty"
                className={`mt-2 flex h-7 w-12 items-center rounded-full p-1 transition ${
                  mode === 'PID' ? 'bg-[#3b82f6]' : 'bg-amber-500'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    mode === 'PID' ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-300">
                <span>{mode === 'PID' ? 'PID' : 'STEP'}</span>
                <span className="h-2 w-2 rounded-full bg-[#4ade80]" />
              </div>
            </div>

            {/* Switch 3: Disturbance Load */}
            <div className="flex flex-col items-center rounded-xl border border-[#2f3642] bg-[#1b2028] p-2.5 text-center">
              <span className="text-xs font-bold text-slate-200">GANGGUAN</span>
              <span className="mt-0.5 text-[10px] text-slate-400">
                Beban Aduk
              </span>
              <button
                type="button"
                onClick={onToggleDisturbance}
                aria-label="Aktifkan atau Matikan Gangguan Beban"
                className={`mt-2 flex h-7 w-12 items-center rounded-full p-1 transition ${
                  disturbanceActive ? 'bg-rose-500' : 'bg-slate-600'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    disturbanceActive ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-300">
                <span>{disturbanceActive ? 'Aktif' : 'Normal'}</span>
                <span
                  className={`h-2 w-2 rounded-full ${
                    disturbanceActive ? 'bg-rose-400' : 'bg-[#4ade80]'
                  }`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Center Column: Visualisasi Aliran Data & Impeller Live */}
        <div className="flex flex-col justify-between rounded-xl border border-[#2f3642] bg-[#222730] p-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Visualisasi Aliran Data &amp; Pengaduk
            </h2>
            <button
              type="button"
              onClick={() => onChangeDir(dir === 'CW' ? 'CCW' : 'CW')}
              className="flex items-center gap-1 rounded-md border border-[#323a47] bg-[#1a1f27] px-2 py-1 text-[11px] text-slate-300 hover:text-white"
              title="Ubah arah putar motor"
            >
              <ArrowLeftRight className="h-3 w-3 text-[#60a5fa]" />
              <span>{dir}</span>
            </button>
          </div>

          {/* Clean Telemetry Flow Diagram mirroring Image 2 center panel */}
          <div className="my-4 flex flex-1 flex-col justify-center gap-5 rounded-xl border border-[#2f3642] bg-[#1b2028] p-4">
            {/* Top row: ESP32 -> Broker */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-[#333c4a] bg-[#222730] text-slate-200">
                  <Cpu className="h-7 w-7 text-[#60a5fa]" />
                </div>
                <span className="mt-1.5 text-[11px] font-medium text-slate-300">
                  ESP32
                </span>
                <span className="text-[10px] text-slate-500">GPIO 25/26/27</span>
              </div>

              {/* Dotted data flow */}
              <div className="flex flex-1 flex-col items-center">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      motorOn ? 'bg-[#4ade80] animate-ping' : 'bg-slate-600'
                    }`}
                  />
                  <span className="h-0.5 w-12 bg-[#60a5fa]/60" />
                  <span className="text-[10px] font-mono-num text-[#60a5fa]">
                    MQTT
                  </span>
                  <span className="h-0.5 w-12 bg-[#60a5fa]/60" />
                </div>
                <span className="mt-1 text-[10px] text-slate-500">
                  Ts = {pid.sampleTimeMs} ms
                </span>
              </div>

              <div className="flex flex-col items-center text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-[#333c4a] bg-[#222730]">
                  <Cloud className="h-7 w-7 text-[#60a5fa]" />
                </div>
                <span className="mt-1.5 text-[11px] font-medium text-slate-300">
                  Cloud / Vercel
                </span>
                <span className="text-[10px] text-slate-500">{source === 'MQTT' ? 'Data ESP32' : 'Simulasi'}</span>
              </div>
            </div>

            {/* Middle Divider & Impeller Rotor Visual */}
            <div className="flex items-center justify-between gap-4 rounded-xl border border-[#2f3642] bg-[#222730] px-4 py-3">
              <div className="flex items-center gap-3">
                <svg viewBox="0 0 80 80" className="h-16 w-16 shrink-0">
                  <circle
                    cx="40"
                    cy="40"
                    r="34"
                    fill="#161a20"
                    stroke={motorOn ? '#4ade80' : '#30363d'}
                    strokeWidth="2.5"
                    strokeDasharray={motorOn ? '6 4' : 'none'}
                  />
                  <g ref={rotorRef} transform="rotate(0 40 40)">
                    <rect x="36" y="10" width="8" height="60" rx="4" fill="#60a5fa" />
                    <rect x="10" y="36" width="60" height="8" rx="4" fill="#3b82f6" />
                    <circle cx="40" cy="40" r="7" fill="#e6edf3" />
                  </g>
                </svg>
                <div>
                  <div className="text-xs font-semibold text-white">
                    Impeller Pengaduk
                  </div>
                  <div className="font-mono-num text-lg font-bold text-[#4ade80]">
                    {latest.actualRpm.toFixed(1)} RPM
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Encoder {latest.cpr ?? JGA25_370_SPEC.encoderCpr} CPR · {latest.encoderCountsDelta} pulsa/Ts
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Row: BTS7960 + LM2596 */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 rounded-lg border border-[#2f3642] bg-[#222730] px-3 py-2">
                <Sliders className="h-4 w-4 text-amber-400" />
                <div>
                  <div className="font-medium text-slate-200">BTS7960</div>
                  <div className="font-mono-num text-[10px] text-slate-400">
                    PWM {latest.pwmRaw}/255
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-lg border border-[#2f3642] bg-[#222730] px-3 py-2">
                <Gauge className="h-4 w-4 text-[#4ade80]" />
                <div>
                  <div className="font-medium text-slate-200">LM2596</div>
                  <div className="font-mono-num text-[10px] text-slate-400">
                    {latest.busVoltageV.toFixed(1)}V · {currentText}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Status Perangkat + Log Aktivitas Terbaru */}
        <div className="flex flex-col gap-4 lg:col-span-3">
          {/* Status Perangkat */}
          <div className="rounded-xl border border-[#2f3642] bg-[#222730] p-4">
            <h2 className="mb-3 text-sm font-semibold text-white">
              Status Perangkat
            </h2>
            <div className="space-y-2.5 text-xs">
              <div
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 ${
                  motorOn
                    ? 'border-[#3fb950]/30 bg-[#1a2e22] text-[#4ade80]'
                    : 'border-[#30363d] bg-[#1a1f27] text-slate-400'
                }`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    motorOn ? 'bg-[#4ade80]' : 'bg-slate-500'
                  }`}
                />
                <span className="font-medium">
                  Motor JGA25-370 - {motorOn ? 'Aktif' : 'Standby'}
                </span>
              </div>

              <div
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 ${
                  motorOn
                    ? 'border-[#3fb950]/30 bg-[#1a2e22] text-[#4ade80]'
                    : 'border-[#30363d] bg-[#1a1f27] text-slate-400'
                }`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    motorOn ? 'bg-[#4ade80]' : 'bg-slate-500'
                  }`}
                />
                <span className="font-medium">
                  Driver BTS7960 - {motorOn ? 'Aktif' : 'Disabled'}
                </span>
              </div>

              <div
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 ${
                  disturbanceActive || highError
                    ? 'border-rose-500/40 bg-rose-950/25 text-rose-300'
                    : 'border-[#3fb950]/30 bg-[#1a2e22] text-[#4ade80]'
                }`}
              >
                {disturbanceActive || highError ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <span className="h-2.5 w-2.5 rounded-full bg-[#4ade80]" />
                )}
                <span className="font-medium">
                  Kontrol PID -{' '}
                  {disturbanceActive
                    ? 'Perhatian (Gangguan)'
                    : highError
                    ? 'Menuju Setpoint'
                    : 'Stabil'}
                </span>
              </div>
            </div>
          </div>

          {/* Log Aktivitas Terbaru */}
          <div className="flex-1 rounded-xl border border-[#2f3642] bg-[#222730] p-4">
            <h2 className="mb-3 text-sm font-semibold text-white">
              Log Aktivitas Terbaru
            </h2>
            <div className="space-y-2.5 text-xs">
              {activityLogs.slice(0, 5).map((log) => (
                <div
                  key={log.id}
                  className="flex items-start gap-2.5 border-b border-[#2c333f] pb-2 last:border-b-0 last:pb-0"
                >
                  <MessageSquare
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      log.level === 'warning'
                        ? 'text-rose-400'
                        : log.level === 'success'
                        ? 'text-[#4ade80]'
                        : 'text-slate-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="leading-snug text-slate-200">{log.message}</p>
                    <span className="font-mono-num text-[10px] text-slate-500">
                      {log.timeStr}
                    </span>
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
