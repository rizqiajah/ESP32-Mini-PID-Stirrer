import React, { useState } from 'react';
import { Check, Copy, FlaskConical } from 'lucide-react';
import {
  DataSourceMode,
  MetricReference,
  RunPlan,
  RunRecord,
  SettlingBandPct,
} from '../types/telemetry';
import { RunnerView } from '../experiments/runner';

/** Hal yang dibutuhkan semua halaman pengujian laporan. */
export interface LabProps {
  source: DataSourceMode;
  /** Pengujian dari sumber data yang sedang aktif saja; simulasi & ESP32 tidak pernah tercampur. */
  runs: RunRecord[];
  runner: RunnerView;
  /** Alasan pengujian belum bisa dimulai, atau null bila siap. */
  blocked: string | null;
  bandPct: SettlingBandPct;
  reference: MetricReference;
  onChangeBandPct: (b: SettlingBandPct) => void;
  onChangeReference: (r: MetricReference) => void;
  onStart: (plans: RunPlan[]) => void;
  onRemoveRuns: (match: (r: RunRecord) => boolean) => void;
}

const TONES = {
  default: 'border-[#323a47] bg-[#1a1f27] text-slate-200 hover:border-[#475263]',
  primary: 'border-[#3b82f6]/50 bg-[#2563eb]/20 text-[#93c5fd] hover:bg-[#2563eb]/30',
  danger: 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25',
};

export const Btn: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES }
> = ({ tone = 'default', className = '', ...rest }) => (
  <button
    type="button"
    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${TONES[tone]} ${className}`}
    {...rest}
  />
);

export const Card: React.FC<{ className?: string; children: React.ReactNode }> = ({
  className = '',
  children,
}) => (
  <div className={`rounded-xl border border-[#2f3642] bg-[#222730] p-4 ${className}`}>{children}</div>
);

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-slate-400">{label}</span>
      <div className="flex rounded-lg border border-[#2f3642] bg-[#1a1f27] p-0.5" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`rounded-md px-2.5 py-1 font-semibold ${
              o.value === value ? 'bg-[#2563eb]/25 text-[#93c5fd]' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export const MetricControls: React.FC<
  Pick<LabProps, 'bandPct' | 'reference' | 'onChangeBandPct' | 'onChangeReference'>
> = ({ bandPct, reference, onChangeBandPct, onChangeReference }) => (
  <div className="flex flex-wrap items-center gap-3">
    <Segmented
      label="Pita toleransi"
      value={bandPct}
      options={[
        { value: 2 as SettlingBandPct, label: '±2%' },
        { value: 5 as SettlingBandPct, label: '±5%' },
      ]}
      onChange={onChangeBandPct}
    />
    <Segmented
      label="Acuan Td, Tr, Ts, Mp"
      value={reference}
      options={[
        { value: 'final' as MetricReference, label: 'Nilai akhir' },
        { value: 'setpoint' as MetricReference, label: 'Setpoint' },
      ]}
      onChange={onChangeReference}
    />
  </div>
);

export const NumberField: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  className?: string;
}> = ({ label, value, onChange, min = 0, max, step = 1, unit, className = '' }) => {
  // Teks sementara agar pengguna bisa mengosongkan / mengetik "0." tanpa nilainya melompat
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className={`block text-[11px] text-slate-400 ${className}`}>
      <span>
        {label}
        {unit ? ` (${unit})` : ''}
      </span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft ?? String(Number(value.toFixed(4)))}
        onChange={(e) => {
          setDraft(e.target.value);
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v)) onChange(Math.min(max ?? Infinity, Math.max(min, v)));
        }}
        onBlur={() => setDraft(null)}
        className="mt-1 w-full rounded-lg border border-[#323a47] bg-[#1a1f27] px-2.5 py-1.5 font-mono-num text-xs text-slate-100 focus:border-[#60a5fa] focus:outline-none"
      />
    </label>
  );
};

/** Menyalin tabel sebagai teks ber-tab, langsung menjadi tabel saat ditempel di Word/Excel. */
export const CopyTableButton: React.FC<{ rows: () => (string | number)[][] }> = ({ rows }) => {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <Btn
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(rows().map((r) => r.join('\t')).join('\n'));
          setState('ok');
        } catch {
          setState('fail');
        }
        window.setTimeout(() => setState('idle'), 1800);
      }}
    >
      {state === 'ok' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{state === 'ok' ? 'Tersalin' : state === 'fail' ? 'Gagal menyalin' : 'Salin tabel'}</span>
    </Btn>
  );
};

export const SimulationNotice: React.FC<{ source: DataSourceMode }> = ({ source }) =>
  source === 'DUMMY' ? (
    <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        <strong>Mode simulasi.</strong> Angka di halaman ini berasal dari model matematis, bukan hasil
        ukur, jadi jangan dipakai sebagai data laporan. Hubungkan ESP32 di menu{' '}
        <strong>Koneksi ESP32</strong> untuk mengambil data hardware. Data simulasi dan ESP32 disimpan
        terpisah.
      </span>
    </div>
  ) : null;

export const fmt = (v: number | null | undefined, digits = 2, unit = '') =>
  v === null || v === undefined ? '—' : `${v.toFixed(digits)}${unit}`;
