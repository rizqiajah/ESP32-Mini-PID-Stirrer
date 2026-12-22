import React, { useEffect, useState } from 'react';
import { Download, Power, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { DataSourceMode, MqttStatus, TelemetryPoint } from '../types/telemetry';

interface HeaderBarProps {
  latest: TelemetryPoint;
  /** Tambahan tunda telemetri ESP32 (ms); null bila tidak ada data. */
  latencyMs: number | null;
  source: DataSourceMode;
  mqttStatus: MqttStatus;
  telemetryFresh: boolean;
  motorOn: boolean;
  disturbanceActive: boolean;
  historyCount: number;
  onOpenConnection: () => void;
  onToggleMotor: () => void;
  onEmergencyStop: () => void;
  onExportCsv: () => void;
  onClearHistory: () => void;
  onReset: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  latest,
  latencyMs,
  source,
  mqttStatus,
  telemetryFresh,
  motorOn,
  disturbanceActive,
  historyCount,
  onOpenConnection,
  onToggleMotor,
  onEmergencyStop,
  onExportCsv,
  onClearHistory,
  onReset,
}) => {
  const [clockStr, setClockStr] = useState(() =>
    new Date().toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockStr(
        new Date().toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const linkText =
    source === 'DUMMY'
      ? 'Simulasi (bukan data ukur)'
      : telemetryFresh
      ? `ESP32 terhubung · ${latest.actualRpm.toFixed(1)} RPM${
          latencyMs !== null ? ` · tunda ${(latencyMs / 1000).toFixed(1)} s` : ''
        }`
      : mqttStatus === 'connected'
      ? 'Broker terhubung, menunggu ESP32'
      : mqttStatus === 'connecting'
      ? 'Menghubungkan ke broker'
      : 'ESP32 terputus';
  const lagging = source === 'MQTT' && telemetryFresh && latencyMs !== null && latencyMs > 1000;
  const linkTone =
    source === 'DUMMY' || lagging ? 'text-amber-300' : telemetryFresh ? 'text-[#4ade80]' : 'text-rose-300';

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2c333f] bg-[#1b2028] px-5 py-3.5">
      {/* Left System Status */}
      <div>
        <div className="flex items-center gap-2 text-sm font-medium text-slate-300">
          <span>Status Sistem:</span>
          {source === 'MQTT' && !telemetryFresh ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-rose-300">
              Tidak ada telemetri
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
            </span>
          ) : !motorOn ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
              Motor Standby (OFF)
              <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
            </span>
          ) : disturbanceActive ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
              Gangguan Beban Terdeteksi
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400 animate-pulse" />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#4ade80]">
              Aktif &amp; Normal
              <span className="h-2.5 w-2.5 rounded-full bg-[#4ade80]" />
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
          <span>{clockStr}</span>
          <span>·</span>
          <button type="button" onClick={onOpenConnection} className={`font-semibold underline-offset-2 hover:underline ${linkTone}`}>
            {linkText}
          </button>
          {lagging && (
            <span className="font-semibold text-amber-300">
              Data tertinggal {(latencyMs! / 1000).toFixed(1)} detik. Periksa sinyal WiFi ESP32.
            </span>
          )}
        </div>
      </div>

      {/* Right Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onReset}
          className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Semua Data</span>
        </button>
        <button
          type="button"
          onClick={onExportCsv}
          disabled={historyCount === 0}
          className="flex items-center gap-1.5 rounded-lg border border-[#323a47] bg-[#222730] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-[#475263] hover:bg-[#2a303b] disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5 text-[#60a5fa]" />
          <span>Unduh CSV</span>
        </button>

        <button
          type="button"
          onClick={onClearHistory}
          title="Bersihkan riwayat grafik"
          className="flex items-center gap-1 rounded-lg border border-[#323a47] bg-[#222730] p-1.5 text-xs text-slate-400 transition hover:text-slate-200"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleMotor}
          className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
            motorOn
              ? 'border border-[#3fb950]/40 bg-[#238636]/25 text-[#4ade80] hover:bg-[#238636]/40'
              : 'border border-[#3b82f6]/40 bg-[#2563eb]/20 text-[#93c5fd] hover:bg-[#2563eb]/35'
          }`}
        >
          <Power className="h-3.5 w-3.5" />
          <span>{motorOn ? 'Matikan Motor' : 'Nyalakan Motor'}</span>
        </button>

        <button
          type="button"
          onClick={onEmergencyStop}
          className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25"
        >
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>E-STOP</span>
        </button>
      </div>
    </header>
  );
};
