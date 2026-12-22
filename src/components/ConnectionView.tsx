import React, { useState } from 'react';
import { Cable, RotateCcw, Wifi } from 'lucide-react';
import {
  DataSourceMode,
  MqttConnectionConfig,
  MqttLogEntry,
  MqttStatus,
  TelemetryPoint,
} from '../types/telemetry';
import { Btn, Card, NumberField, Segmented } from './ui';

interface ConnectionViewProps {
  source: DataSourceMode;
  config: MqttConnectionConfig;
  status: MqttStatus;
  statusDetail: string;
  deviceOnline: boolean;
  telemetryFresh: boolean;
  latest: TelemetryPoint;
  log: MqttLogEntry[];
  onChangeSource: (s: DataSourceMode) => void;
  onConnect: (c: MqttConnectionConfig) => void;
  onSendCpr: (cpr: number) => void;
}

export const STATUS_TEXT: Record<MqttStatus, string> = {
  disconnected: 'Terputus',
  connecting: 'Menghubungkan',
  connected: 'Terhubung',
  error: 'Gagal',
};

const Dot: React.FC<{ ok: boolean }> = ({ ok }) => (
  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${ok ? 'bg-[#4ade80]' : 'bg-slate-500'}`} />
);

export const ConnectionView: React.FC<ConnectionViewProps> = ({
  source,
  config,
  status,
  statusDetail,
  deviceOnline,
  telemetryFresh,
  latest,
  log,
  onChangeSource,
  onConnect,
  onSendCpr,
}) => {
  const [form, setForm] = useState(config);
  const [turns, setTurns] = useState(10);
  const [startTicks, setStartTicks] = useState<number | null>(null);

  const field = (key: keyof MqttConnectionConfig, label: string, type = 'text') => (
    <label className="block text-[11px] text-slate-400">
      {label}
      <input
        type={type}
        value={form[key]}
        autoComplete="off"
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 w-full rounded-lg border border-[#323a47] bg-[#1a1f27] px-2.5 py-1.5 font-mono-num text-xs text-slate-100 focus:border-[#60a5fa] focus:outline-none"
      />
    </label>
  );

  const ticks =
    startTicks !== null && latest.encoderTotal !== null ? Math.abs(latest.encoderTotal - startTicks) : null;
  const newCpr = ticks !== null && turns > 0 ? ticks / turns : null;
  const canCalibrate = source === 'MQTT' && telemetryFresh && latest.encoderTotal !== null;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <Card className="space-y-4 lg:col-span-5">
        <div className="flex items-center gap-2">
          <Cable className="h-4 w-4 text-[#60a5fa]" />
          <h2 className="text-sm font-bold text-white">Sumber data</h2>
        </div>
        <Segmented
          label="Gunakan"
          value={source}
          options={[
            { value: 'DUMMY' as DataSourceMode, label: 'Simulasi' },
            { value: 'MQTT' as DataSourceMode, label: 'ESP32 (MQTT)' },
          ]}
          onChange={onChangeSource}
        />
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onConnect({ ...form, topicPrefix: form.topicPrefix.trim().replace(/\/+$/, '') });
          }}
        >
          {field('brokerUrl', 'Alamat broker (wss://)')}
          {field('topicPrefix', 'Awalan topik (harus sama dengan TOPIC_PREFIX di firmware)')}
          <div className="grid grid-cols-2 gap-3">
            {field('username', 'Username EMQX')}
            {field('password', 'Password (tidak disimpan)', 'password')}
          </div>
          <Btn tone="primary" type="submit" className="w-full py-2">
            <Wifi className="h-3.5 w-3.5" />
            {source === 'MQTT' ? 'Simpan & hubungkan ulang' : 'Hubungkan ke ESP32'}
          </Btn>
        </form>
        <p className="text-[11px] leading-relaxed text-slate-400">
          EMQX Serverless wajib memakai username dan password (menu Access Control › Authentication di
          dashboard EMQX). Password hanya dipakai selama halaman terbuka dan tidak disimpan, jadi ketik ulang
          setelah halaman dimuat ulang. Sebaiknya buat pengguna khusus browser yang hanya boleh mengakses topik
          awalan di atas.
        </p>
      </Card>

      <div className="space-y-5 lg:col-span-7">
        <Card>
          <h2 className="mb-3 text-sm font-bold text-white">Status</h2>
          <ul className="space-y-2 text-xs text-slate-200">
            <li className="flex items-center gap-2.5">
              <Dot ok={status === 'connected'} />
              Broker MQTT: {STATUS_TEXT[status]}
              {statusDetail && <span className="text-slate-400">({statusDetail})</span>}
            </li>
            <li className="flex items-center gap-2.5">
              <Dot ok={deviceOnline} />
              ESP32: {deviceOnline ? 'Online' : 'Offline / belum terdeteksi'}
            </li>
            <li className="flex items-center gap-2.5">
              <Dot ok={telemetryFresh} />
              Telemetri: {telemetryFresh ? 'Diterima' : 'Tidak ada data dalam 2 detik terakhir'}
            </li>
          </ul>
        </Card>

        <Card>
          <h2 className="text-sm font-bold text-white">Kalibrasi CPR encoder</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Semua nilai RPM bergantung pada CPR. Matikan motor, tekan <strong>Mulai hitung</strong>, putar
            poros output dengan tangan tepat sejumlah putaran di bawah, lalu simpan.
          </p>
          <div className="mt-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
            <NumberField label="Jumlah putaran" value={turns} min={1} max={100} onChange={setTurns} />
            <Btn
              disabled={!canCalibrate || latest.motorOn}
              onClick={() => setStartTicks(latest.encoderTotal)}
              className="py-2"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Mulai hitung
            </Btn>
            <div className="text-[11px] text-slate-400">
              Hitungan / CPR baru
              <div className="mt-1 font-mono-num text-sm font-bold text-slate-100">
                {ticks ?? '—'} / {newCpr !== null ? newCpr.toFixed(1) : '—'}
              </div>
            </div>
            <Btn
              tone="primary"
              disabled={!canCalibrate || newCpr === null || newCpr < 10}
              onClick={() => {
                onSendCpr(Number(newCpr!.toFixed(1)));
                setStartTicks(null);
              }}
              className="py-2"
            >
              Simpan ke ESP32
            </Btn>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            CPR aktif di perangkat:{' '}
            <span className="font-mono-num text-slate-200">
              {source === 'MQTT' && latest.cpr !== null ? latest.cpr : '—'}
            </span>
          </p>
        </Card>

        <Card>
          <h2 className="mb-2 text-sm font-bold text-white">Log MQTT</h2>
          <div className="max-h-56 space-y-1 overflow-y-auto font-mono-num text-[11px] text-slate-300">
            {log.length === 0 && <p className="text-slate-500">Belum ada pesan.</p>}
            {log.map((l) => (
              <div key={l.id} className="break-all">
                <span className="text-slate-500">{l.timeStr}</span> <strong>{l.direction}</strong> {l.topic}{' '}
                <span className="text-slate-400">{l.payload}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
};
