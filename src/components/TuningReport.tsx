import React, { useMemo, useState } from 'react';
import { Download, FileDown, Play, Trash2, Wand2 } from 'lucide-react';
import { RunPlan, RunRecord, TransientMetrics, TuningVariants, VariantKey } from '../types/telemetry';
import { MIN_OVERSHOOT_FOR_TP_PCT, runMetrics, tailMean, toWindow } from '../simulation/metrics';
import {
  analyzeOscillation,
  GainRow,
  identifyReactionCurve,
  zieglerNicholsReaction,
  zieglerNicholsUltimate,
} from '../simulation/tuning';
import { usePersistentState } from '../experiments/store';
import { downloadCsv, exportRunsRaw, sourceLabel } from '../utils/csvExport';
import { Btn, Card, CopyTableButton, fmt, LabProps, MetricControls, NumberField, Segmented } from './ui';
import { ReportChart } from './ReportChart';

// Palet tervalidasi untuk buta warna; pola garis menjadi pembeda kedua
const COLUMNS = [
  { key: 'openLoop', label: 'Open-Loop (tanpa PID)', color: '#338ced', printColor: '#257de0', dash: '7 4' },
  { key: 'var1', label: 'Variasi 1 (Hanya P)', color: '#e76624', printColor: '#f47230', dash: undefined },
  { key: 'var2', label: 'Variasi 2 (PID Osilasi)', color: '#00a888', printColor: '#00b894', dash: '2 3' },
  { key: 'var3', label: 'Variasi 3 (PID Optimal)', color: '#d28e05', printColor: '#f2a600', dash: undefined },
] as const;
type ColumnKey = (typeof COLUMNS)[number]['key'];

export interface TuningReportProps extends LabProps {
  setpointRpm: number;
  sampleTimeMs: number;
  variants: TuningVariants;
  onChangeVariants: (v: TuningVariants) => void;
}

/** 3.3.1 Metode tuning: Ziegler–Nichols dari Ku & Pu atau K, L & T. */
const TuningMethod: React.FC<TuningReportProps> = (p) => {
  const [method, setMethod] = usePersistentState<'cycle' | 'reaction'>('znMethod', 'cycle');
  const [ku, setKu] = usePersistentState('znKu', 2);
  const [pu, setPu] = usePersistentState('znPu', 0);
  const [plant, setPlant] = usePersistentState('znPlant', { k: 0, l: 0, t: 0 });
  const [message, setMessage] = useState('');

  const ultimateRun = p.runs.find((r) => r.kind === 'ultimate');
  const osc = useMemo(() => (ultimateRun ? analyzeOscillation(ultimateRun.points) : null), [ultimateRun]);
  const rows: GainRow[] | null =
    method === 'cycle' ? zieglerNicholsUltimate(ku, pu) : zieglerNicholsReaction(plant.k, plant.l, plant.t);

  const runKu = () =>
    p.onStart([
      {
        kind: 'ultimate',
        key: 'ku',
        label: `Uji Ku, Kp = ${ku}`,
        mode: 'PID',
        dutyPct: null,
        baseDutyPct: 0,
        setpointRpm: p.setpointRpm,
        gains: { kp: ku, ki: 0, kd: 0 },
        sampleTimeMs: p.sampleTimeMs,
        durationSec: 8,
      },
    ]);

  const openLoopRuns = p.runs.filter(
    (r) => r.mode === 'STEP_DUTY' && !r.manual && r.baseDutyPct === 0 && (r.dutyPct ?? 0) >= 25
  );
  const identify = () => {
    const run =
      openLoopRuns.find((r) => r.kind === 'variant') ??
      openLoopRuns.find((r) => r.key === '50') ??
      openLoopRuns[0];
    const id = run && identifyReactionCurve(run);
    if (!id) {
      setMessage('Belum ada step open-loop yang bisa dianalisis. Jalankan uji 10–100% di halaman Open-Loop atau kolom Open-Loop dulu.');
      return;
    }
    setPlant({
      k: Number(id.k.toFixed(3)),
      l: Number(Math.max(0, id.l).toFixed(3)),
      t: Number(id.t.toFixed(3)),
    });
    setMessage(
      id.l < p.sampleTimeMs / 1000
        ? `Dari ${run.label}: L lebih kecil dari satu periode sampling (${p.sampleTimeMs} ms), jadi nilainya tidak andal. Gunakan metode Continuous cycle, atau ukur L dari grafik.`
        : `Diambil dari ${run.label}.`
    );
  };

  const apply = (key: VariantKey, g: GainRow) =>
    p.onChangeVariants({
      ...p.variants,
      [key]: {
        ...p.variants[key],
        kp: Number(g.kp.toFixed(3)),
        ki: Number(g.ki.toFixed(3)),
        kd: Number(g.kd.toFixed(4)),
      },
    });

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">Metode Tuning Ziegler–Nichols</h3>
          <p className="text-xs text-slate-400">
            Kp dalam % duty per RPM, Ki = Kp/Ti, Kd = Kp·Td (bentuk paralel, sama dengan firmware).
          </p>
        </div>
        <Segmented
          label="Metode"
          value={method}
          options={[
            { value: 'cycle', label: 'Continuous cycle (Ku, Pu)' },
            { value: 'reaction', label: 'Reaction curve (L, T)' },
          ]}
          onChange={setMethod}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {method === 'cycle' ? (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-slate-300">
              Naikkan Kp (Ki = Kd = 0) sedikit demi sedikit dan tekan Uji Kp sampai RPM berosilasi dengan
              amplitudo tetap. Kp <strong>terkecil</strong> yang menghasilkan osilasi itu adalah Ku, dan periodenya
              Pu. Di atas Ku osilasi juga tampak tetap karena duty sudah jenuh, jadi jangan mulai dari Kp besar.
            </p>
            <div className="grid grid-cols-3 items-end gap-3">
              <NumberField label="Kp uji / Ku" value={ku} step={0.1} max={100} onChange={setKu} />
              <NumberField label="Pu" unit="s" value={pu} step={0.01} onChange={setPu} />
              <Btn
                tone="primary"
                disabled={!!p.blocked || ku <= 0}
                title={p.blocked ?? undefined}
                onClick={runKu}
                className="py-2"
              >
                <Play className="h-3.5 w-3.5" /> Uji Kp
              </Btn>
            </div>
            {osc && ultimateRun && (
              <div className="rounded-lg border border-[#2f3642] bg-[#1a1f27] p-3 text-xs text-slate-200">
                Kp = {ultimateRun.gains!.kp}: osilasi <strong>{osc.verdict}</strong>
                {osc.periodSec !== null &&
                  `, periode ${osc.periodSec.toFixed(3)} s dari ${osc.cycles} siklus, amplitudo ±${osc.amplitudeRpm.toFixed(1)} RPM`}
                .{(osc.verdict === 'meredam' || osc.verdict === 'tidak berosilasi') && ' Naikkan Kp.'}
                {osc.verdict === 'membesar' && ' Turunkan Kp.'}
                {osc.verdict === 'berkelanjutan' && osc.periodSec !== null && (
                  <Btn
                    className="mt-2"
                    onClick={() => {
                      setKu(ultimateRun.gains!.kp);
                      setPu(Number(osc.periodSec!.toFixed(3)));
                    }}
                  >
                    Pakai sebagai Ku &amp; Pu
                  </Btn>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-slate-300">
              Dari step response open-loop: K = ΔRPM/Δduty, L = waktu tunda, T = konstanta waktu. Tombol
              Identifikasi memakai metode dua titik (28,3% dan 63,2%).
            </p>
            <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-4">
              <NumberField label="K" unit="RPM/%" value={plant.k} step={0.01} onChange={(k) => setPlant({ ...plant, k })} />
              <NumberField label="L" unit="s" value={plant.l} step={0.01} onChange={(l) => setPlant({ ...plant, l })} />
              <NumberField label="T" unit="s" value={plant.t} step={0.01} onChange={(t) => setPlant({ ...plant, t })} />
              <Btn onClick={identify} className="py-2">
                <Wand2 className="h-3.5 w-3.5" /> Identifikasi
              </Btn>
            </div>
            {message && <p className="text-xs text-slate-300">{message}</p>}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#2f3642] text-[11px] text-slate-300">
                <th className="py-2 pr-2">Kontroler</th>
                <th className="px-2">Kp</th>
                <th className="px-2">Ki</th>
                <th className="px-2">Kd</th>
                <th className="px-2">Pakai untuk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2c333f]">
              {(['P', 'PI', 'PID'] as const).map((type) => {
                const g = rows?.find((r) => r.type === type);
                return (
                  <tr key={type}>
                    <td className="py-2 pr-2 font-semibold text-slate-100">{type}</td>
                    <td className="px-2 font-mono-num">{fmt(g?.kp, 3)}</td>
                    <td className="px-2 font-mono-num">{fmt(g?.ki, 3)}</td>
                    <td className="px-2 font-mono-num">{fmt(g?.kd, 4)}</td>
                    <td className="px-2 py-1">
                      <div className="flex gap-1">
                        {(type === 'P' ? (['var1'] as const) : (['var2', 'var3'] as const)).map((k) => (
                          <Btn key={k} disabled={!g} onClick={() => g && apply(k, g)}>
                            Var {k.slice(3)}
                          </Btn>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
            {method === 'cycle'
              ? 'P: 0,5Ku. PI: 0,45Ku, Ti = Pu/1,2. PID: 0,6Ku, Ti = Pu/2, Td = Pu/8.'
              : 'P: T/(K·L). PI: 0,9T/(K·L), Ti = L/0,3. PID: 1,2T/(K·L), Ti = 2L, Td = 0,5L.'}{' '}
            Hasil Ziegler–Nichols biasanya masih overshoot; haluskan lagi untuk Variasi 3.
          </p>
        </div>
      </div>
    </Card>
  );
};

const METRIC_ROWS: { label: string; unit: string; get: (m: TransientMetrics) => number | null }[] = [
  { label: 'Delay Time (Td)', unit: 'detik', get: (m) => m.tdSec },
  { label: 'Rise Time (Tr)', unit: 'detik', get: (m) => m.trSec },
  { label: 'Peak Time (Tp)', unit: 'detik', get: (m) => m.tpSec },
  { label: 'Settling Time (Ts)', unit: 'detik', get: (m) => m.tsSec },
  { label: 'Maximum Overshoot (Mp)', unit: '%', get: (m) => m.mpPct },
  { label: 'Steady-State Error (ess)', unit: '%', get: (m) => m.essPct },
];

/** 3.3: metode tuning, gain per variasi, Gambar 3.6 dan tabel perbandingan. */
export const TuningReport: React.FC<TuningReportProps> = (p) => {
  const [openDuty, setOpenDuty] = usePersistentState('compareOpenDuty', 70);
  const [duration, setDuration] = usePersistentState('compareDuration', 6);

  const byKey = (key: ColumnKey): RunRecord | undefined =>
    p.runs.find((r) => r.kind === 'variant' && r.key === key);
  const recorded = COLUMNS.map((c) => byKey(c.key)).filter((r): r is RunRecord => !!r);

  const plan = (key: ColumnKey): RunPlan => {
    const v = key === 'openLoop' ? null : p.variants[key];
    return {
      kind: 'variant',
      key,
      label: COLUMNS.find((c) => c.key === key)!.label,
      mode: v ? 'PID' : 'STEP_DUTY',
      dutyPct: v ? null : openDuty,
      baseDutyPct: 0,
      setpointRpm: p.setpointRpm,
      gains: v && { kp: v.kp, ki: v.ki, kd: v.kd },
      sampleTimeMs: p.sampleTimeMs,
      durationSec: duration,
    };
  };

  // Duty yang menghasilkan RPM ≈ setpoint, diinterpolasi dari hasil uji 3.2
  const suggestedDuty = useMemo(() => {
    const pts = p.runs
      .filter((r) => r.kind === 'linearity')
      .map((r) => ({ duty: Number(r.key), rpm: tailMean(toWindow(r.points), 0.25) }))
      .sort((a, b) => a.duty - b.duty);
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      if (a.rpm < p.setpointRpm && b.rpm >= p.setpointRpm) {
        return Math.round(a.duty + ((b.duty - a.duty) * (p.setpointRpm - a.rpm)) / (b.rpm - a.rpm));
      }
    }
    return null;
  }, [p.runs, p.setpointRpm]);

  const metrics = COLUMNS.map((c) => {
    const run = byKey(c.key);
    return run ? runMetrics(run, p.bandPct, p.reference) : null;
  });

  const table: string[][] = [
    ['Parameter', ...COLUMNS.map((c) => c.label)],
    ...(['kp', 'ki', 'kd'] as const).map((g) => [
      `K${g[1]}`,
      ...COLUMNS.map((c) => String(byKey(c.key)?.gains?.[g] ?? '—')),
    ]),
    ...METRIC_ROWS.map((r) => [
      r.label,
      ...metrics.map((m) => fmt(m ? r.get(m) : null, 2, ` ${r.unit}`)),
    ]),
  ];

  const setpoints = new Set(recorded.map((r) => r.setpointRpm));
  const live = p.runner.phase === 'recording' && p.runner.plan?.kind === 'variant' ? p.runner : null;
  const chartSetpoint = live?.plan?.setpointRpm ?? recorded[0]?.setpointRpm ?? p.setpointRpm;

  const setGain = (key: VariantKey, g: 'kp' | 'ki' | 'kd', value: number) =>
    p.onChangeVariants({ ...p.variants, [key]: { ...p.variants[key], [g]: value } });

  return (
    <div className="space-y-5">
      <TuningMethod {...p} />

      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Pengambilan Data Perbandingan</h3>
            <p className="text-xs text-slate-400">
              Setpoint {p.setpointRpm} RPM, sampling {p.sampleTimeMs} ms. Variasi 3 juga dipakai untuk uji
              konsistensi dan uji gangguan.
            </p>
          </div>
          <div className="flex items-end gap-2">
            <NumberField label="Durasi rekam" unit="s" value={duration} min={3} max={30} onChange={setDuration} className="w-28" />
            <Btn
              tone="primary"
              disabled={!!p.blocked}
              title={p.blocked ?? undefined}
              onClick={() => p.onStart(COLUMNS.map((c) => plan(c.key)))}
            >
              <Play className="h-3.5 w-3.5" /> Uji keempatnya
            </Btn>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-2 rounded-lg border border-[#2f3642] bg-[#1b2028] p-3">
            <div className="text-xs font-semibold text-white">Open-Loop (tanpa PID)</div>
            <NumberField label="Duty step" unit="%" value={openDuty} min={1} max={100} onChange={setOpenDuty} />
            <div className="grid grid-cols-2 gap-2">
              <Btn
                disabled={suggestedDuty === null}
                title={suggestedDuty === null ? 'Selesaikan uji 10–100% di halaman Open-Loop dulu' : 'Duty yang menghasilkan RPM mendekati setpoint'}
                onClick={() => suggestedDuty !== null && setOpenDuty(suggestedDuty)}
              >
                {suggestedDuty === null ? 'Saran duty' : `Saran ${suggestedDuty}%`}
              </Btn>
              <Btn disabled={!!p.blocked} onClick={() => p.onStart([plan('openLoop')])}>
                <Play className="h-3.5 w-3.5" /> Uji
              </Btn>
            </div>
          </div>
          {(['var1', 'var2', 'var3'] as const).map((k) => (
            <div key={k} className="space-y-2 rounded-lg border border-[#2f3642] bg-[#1b2028] p-3">
              <div className="text-xs font-semibold text-white">{COLUMNS.find((c) => c.key === k)!.label}</div>
              <div className="grid grid-cols-3 gap-2">
                <NumberField label="Kp" value={p.variants[k].kp} step={0.05} onChange={(v) => setGain(k, 'kp', v)} />
                <NumberField label="Ki" value={p.variants[k].ki} step={0.05} onChange={(v) => setGain(k, 'ki', v)} />
                <NumberField label="Kd" value={p.variants[k].kd} step={0.001} onChange={(v) => setGain(k, 'kd', v)} />
              </div>
              <Btn className="w-full" disabled={!!p.blocked} onClick={() => p.onStart([plan(k)])}>
                <Play className="h-3.5 w-3.5" /> Uji
              </Btn>
            </div>
          ))}
        </div>
      </Card>

      <ReportChart
        title="Grafik step response hasil tuning untuk setiap variasi"
        filePrefix="grafik-variasi-tuning"
        simulated={p.source === 'DUMMY'}
        emptyText="Belum ada data perbandingan. Tekan Uji keempatnya."
        height={360}
        xLabel="Waktu (detik)"
        yLabel="Kecepatan (RPM)"
        xUnit="s"
        resampleStep={0.05}
        setpoint={chartSetpoint}
        bandPct={p.bandPct}
        series={COLUMNS.map((c) => ({
          key: c.key,
          name: c.label,
          color: c.color,
          printColor: c.printColor,
          dash: c.dash,
          points: (live?.plan?.key === c.key ? live.points : byKey(c.key)?.points ?? []).map((q) => ({
            x: q.t,
            y: q.rpm,
          })),
        }))}
      />

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white">Tabel Hasil Perbandingan</h3>
          <MetricControls {...p} />
        </div>
        {setpoints.size > 1 && (
          <p className="mb-2 text-xs text-amber-300">
            Data direkam pada setpoint berbeda ({[...setpoints].join(', ')} RPM). Ulangi uji agar
            perbandingannya adil.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#2f3642] text-[11px] font-semibold text-slate-300">
                {table[0].map((h) => (
                  <th key={h} className="py-2 pr-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2c333f]">
              {table.slice(1).map(([name, ...cells]) => (
                <tr key={name}>
                  <td className="py-2 pr-3 font-medium text-slate-200">{name}</td>
                  {cells.map((c, i) => (
                    <td key={COLUMNS[i].key} className="py-2 pr-3 font-mono-num text-slate-100">
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
          Td = waktu mencapai 50%, Tr = 10% ke 90%, Ts = waktu masuk dan bertahan di pita ±{p.bandPct}%,
          semuanya terhadap {p.reference === 'final' ? 'nilai akhir respons' : 'setpoint'}. ess terhadap
          setpoint. Tp hanya ditampilkan bila Mp ≥ {MIN_OVERSHOOT_FOR_TP_PCT}%. Tanda — berarti parameter tidak
          tercapai selama perekaman, misalnya Ts saat respons masih berosilasi.
        </p>
        <p className="mt-1 text-[11px] text-slate-400">
          Nilai akhir: {COLUMNS.map((c, i) => `${c.label} ${fmt(metrics[i]?.finalRpm, 1)} RPM`).join(' · ')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyTableButton rows={() => table} />
          <Btn
            disabled={recorded.length === 0}
            onClick={() =>
              downloadCsv(
                'tabel-perbandingan',
                ['Sumber', ...table[0]],
                table.slice(1).map((r) => [sourceLabel({ source: p.source }), ...r])
              )
            }
          >
            <Download className="h-3.5 w-3.5" /> CSV hasil
          </Btn>
          <Btn disabled={recorded.length === 0} onClick={() => exportRunsRaw('data-mentah-tuning', recorded)}>
            <FileDown className="h-3.5 w-3.5" /> CSV data mentah
          </Btn>
          <Btn
            tone="danger"
            disabled={recorded.length === 0 || p.runner.phase !== 'idle'}
            onClick={() => {
              if (window.confirm('Hapus data perbandingan dari sumber data ini?')) {
                p.onRemoveRuns((r) => r.kind === 'variant');
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Hapus
          </Btn>
        </div>
      </Card>
    </div>
  );
};
