import React, { useState } from 'react';
import { Download, FileDown, Flame, Play, Plus, Save, Trash2 } from 'lucide-react';
import { RunPlan, TuningVariant } from '../types/telemetry';
import { computeDisturbanceMetrics, computeMeanAndStd, runMetrics } from '../simulation/metrics';
import { usePersistentState } from '../experiments/store';
import { downloadCsv, exportRunsRaw, sourceLabel } from '../utils/csvExport';
import { Btn, Card, CopyTableButton, fmt, LabProps, MetricControls, NumberField, Segmented } from './ui';
import { ReportChart } from './ReportChart';

interface ReportTestsViewProps extends LabProps {
  setpointRpm: number;
  sampleTimeMs: number;
  optimal: TuningVariant;
  disturbanceActive: boolean;
  onToggleDisturbance: () => void;
  onFinishRun: () => void;
}

/** Batas aman perekaman uji gangguan; biasanya diakhiri manual lebih cepat. */
const DISTURBANCE_MAX_SEC = 60;

const notNull = (v: number | null): v is number => v !== null;

/** 3.4 Uji konsistensi dan 3.5 uji ketahanan gangguan. */
export const ReportTestsView: React.FC<ReportTestsViewProps> = (p) => {
  const [duration, setDuration] = usePersistentState('repeatDuration', 6);
  const [distLabel, setDistLabel] = usePersistentState(
    'disturbanceLabel',
    'Menahan poros motor secara manual selama 2 detik'
  );
  const [anchor, setAnchor] = useState<'button' | 'auto'>('button');

  const gains = { kp: p.optimal.kp, ki: p.optimal.ki, kd: p.optimal.kd };
  const base = {
    mode: 'PID' as const,
    dutyPct: null,
    baseDutyPct: 0,
    setpointRpm: p.setpointRpm,
    gains,
    sampleTimeMs: p.sampleTimeMs,
  };

  // ---- 3.4 ----
  const trials = p.runs
    .filter((r) => r.kind === 'repeat')
    .map((run) => ({ run, m: runMetrics(run, p.bandPct, p.reference) }));
  const ts = computeMeanAndStd(trials.map((t) => t.m.tsSec).filter(notNull));
  const mp = computeMeanAndStd(trials.map((t) => t.m.mpPct).filter(notNull));
  const ess = computeMeanAndStd(trials.map((t) => t.m.essPct).filter(notNull));
  const configs = new Set(
    trials.map(({ run: r }) => JSON.stringify([r.gains, r.setpointRpm, r.sampleTimeMs, r.durationSec]))
  );
  const repeatPlans = (n: number): RunPlan[] =>
    Array.from({ length: n }, (_, i) => ({
      ...base,
      kind: 'repeat',
      key: 'optimal',
      label: `Pengujian ${trials.length + i + 1}`,
      durationSec: duration,
    }));
  const header = ['Pengujian Ke-', 'Settling Time (Ts) [s]', 'Overshoot (Mp) [%]', 'Steady-State Error (ess) [%]'];
  const summary = [
    ['Rata-rata (μ)', fmt(ts.mean, 3), fmt(mp.mean), fmt(ess.mean)],
    ['Standar Deviasi (σ)', fmt(ts.stdDev, 3), fmt(mp.stdDev, 3), fmt(ess.stdDev, 3)],
  ];
  const trialRows = trials.map(({ m }, i) => [
    `Pengujian ${i + 1}`,
    m.tsSec === null ? 'Belum menetap' : fmt(m.tsSec, 3),
    fmt(m.mpPct),
    fmt(m.essPct),
  ]);
  const notSettled = trials.length - ts.n;

  // ---- 3.5 ----
  const recording =
    p.runner.phase === 'recording' && p.runner.plan?.kind === 'disturbance' ? p.runner : null;
  const saved = p.runs.find((r) => r.kind === 'disturbance');
  const distPoints = recording ? recording.points : saved?.points ?? [];
  const distSetpoint = (recording ? recording.plan!.setpointRpm : saved?.setpointRpm) ?? p.setpointRpm;
  const dist = computeDisturbanceMetrics(distPoints, distSetpoint, p.bandPct, anchor);
  const marked = distPoints.some((q) => q.dist);
  const steadyNow =
    !!recording &&
    recording.tSec > 1.5 &&
    distPoints
      .slice(-10)
      .every((q) => Math.abs(q.rpm - distSetpoint) <= distSetpoint * (p.bandPct / 100));
  const distTable = [
    ['Jenis Gangguan Mekanik', distLabel],
    ['Waktu Pemulihan (Recovery Time)', dist.recovered ? `${fmt(dist.recoveryTimeSec)} detik` : '—'],
    ['Penyimpangan Maksimum Sinyal', dist.hasDisturbance ? `${fmt(dist.maxDeviationPct)} % dari setpoint` : '—'],
  ];

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">Pengujian dengan PID Optimal (Variasi 3)</h2>
          <p className="font-mono-num text-xs text-slate-400">
            Kp = {gains.kp} · Ki = {gains.ki} · Kd = {gains.kd} · Setpoint {p.setpointRpm} RPM · Sampling{' '}
            {p.sampleTimeMs} ms
          </p>
        </div>
        <MetricControls {...p} />
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">Uji Konsistensi (Repeatability Test, N ≥ 5)</h3>
            <p className="text-xs text-slate-400">Motor dihentikan total sebelum setiap pengulangan.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <NumberField label="Durasi rekam" unit="s" value={duration} min={3} max={30} onChange={setDuration} className="w-28" />
            <Btn
              tone="primary"
              disabled={!!p.blocked}
              title={p.blocked ?? undefined}
              onClick={() => p.onStart(repeatPlans(Math.max(1, 5 - trials.length)))}
            >
              <Play className="h-3.5 w-3.5" />
              {trials.length === 0
                ? 'Jalankan 5 pengujian'
                : trials.length < 5
                ? `Lengkapi ${5 - trials.length} lagi`
                : 'Tambah 1 pengujian'}
            </Btn>
            {trials.length >= 5 && (
              <Btn disabled={!!p.blocked} onClick={() => p.onStart(repeatPlans(5))}>
                <Plus className="h-3.5 w-3.5" /> 5 lagi
              </Btn>
            )}
          </div>
        </div>

        {configs.size > 1 && (
          <p className="mb-2 text-xs text-amber-300">
            Baris di bawah direkam dengan parameter berbeda. Hapus lalu ulangi agar μ dan σ bermakna.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#2f3642] text-[11px] font-semibold text-slate-300">
                {header.map((h) => (
                  <th key={h} className="py-2 pr-3">
                    {h}
                  </th>
                ))}
                <th className="w-px" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2c333f]">
              {trials.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Belum ada pengujian.
                  </td>
                </tr>
              )}
              {trialRows.map(([name, ...cells], i) => (
                <tr key={trials[i].run.id}>
                  <td className="py-2 pr-3 font-medium text-slate-200">{name}</td>
                  {cells.map((c, j) => (
                    <td key={j} className="py-2 pr-3 font-mono-num text-slate-100">
                      {c}
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      aria-label={`Hapus pengujian ${i + 1}`}
                      onClick={() => p.onRemoveRuns((r) => r.id === trials[i].run.id)}
                      className="p-1 text-slate-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {trials.length > 0 &&
                summary.map(([name, ...cells]) => (
                  <tr key={name} className="bg-[#1b2028] font-bold text-white">
                    <td className="py-2.5 pr-3">{name}</td>
                    {cells.map((c, i) => (
                      <td key={i} className="py-2.5 pr-3 font-mono-num">
                        {c}
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 space-y-1 rounded-lg border border-[#2f3642] bg-[#1a1f27] p-3 text-xs text-slate-300">
          <div>
            Rata-rata: <span className="font-mono-num text-slate-100">μ = (1/N) · Σ xᵢ</span>
          </div>
          <div>
            Standar deviasi sampel:{' '}
            <span className="font-mono-num text-slate-100">σ = √[ Σ(xᵢ − μ)² / (N − 1) ]</span>
          </div>
          <div>
            N = {trials.length}
            {notSettled > 0 && `. ${notSettled} pengujian belum menetap, jadi Ts dihitung dari ${ts.n} data`}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyTableButton rows={() => [header, ...trialRows, ...summary]} />
          <Btn
            disabled={trials.length === 0}
            onClick={() =>
              downloadCsv(
                'tabel-konsistensi',
                ['Sumber', ...header],
                [...trialRows, ...summary].map((r) => [sourceLabel({ source: p.source }), ...r])
              )
            }
          >
            <Download className="h-3.5 w-3.5" /> CSV hasil
          </Btn>
          <Btn
            disabled={trials.length === 0}
            onClick={() =>
              exportRunsRaw(
                'data-mentah-konsistensi',
                trials.map((t, i) => ({ ...t.run, label: `Pengujian ${i + 1}` }))
              )
            }
          >
            <FileDown className="h-3.5 w-3.5" /> CSV data mentah
          </Btn>
          <Btn
            tone="danger"
            disabled={trials.length === 0 || p.runner.phase !== 'idle'}
            onClick={() => {
              if (window.confirm('Hapus semua pengujian konsistensi dari sumber data ini?')) {
                p.onRemoveRuns((r) => r.kind === 'repeat');
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Hapus semua
          </Btn>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <Card className="space-y-3 xl:col-span-4">
          <h3 className="text-sm font-bold text-white">Uji Ketahanan Gangguan</h3>
          <label className="block text-[11px] text-slate-400">
            Jenis gangguan mekanik
            <textarea
              rows={2}
              value={distLabel}
              onChange={(e) => setDistLabel(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#323a47] bg-[#1a1f27] px-2.5 py-2 text-xs text-slate-100 focus:border-[#60a5fa] focus:outline-none"
            />
          </label>

          {recording ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-200">
                {p.disturbanceActive
                  ? 'Gangguan ditandai. Tekan Lepas beban tepat saat beban dilepas.'
                  : marked
                  ? 'Tunggu RPM kembali stabil di setpoint, lalu simpan.'
                  : steadyNow
                  ? 'Sudah steady-state. Tekan tombol tepat saat gangguan diberikan.'
                  : 'Menunggu RPM stabil di setpoint.'}
              </p>
              <Btn
                tone="danger"
                className="w-full py-2.5"
                disabled={!p.disturbanceActive && (marked || !steadyNow)}
                onClick={p.onToggleDisturbance}
              >
                <Flame className="h-4 w-4" />
                {p.disturbanceActive ? 'Lepas beban' : 'Beri gangguan'}
              </Btn>
              <Btn tone="primary" className="w-full py-2" onClick={p.onFinishRun}>
                <Save className="h-3.5 w-3.5" /> Selesai &amp; simpan
              </Btn>
            </div>
          ) : (
            <Btn
              tone="primary"
              className="w-full py-2"
              disabled={!!p.blocked}
              title={p.blocked ?? undefined}
              onClick={() =>
                p.onStart([
                  {
                    ...base,
                    kind: 'disturbance',
                    key: 'optimal',
                    label: 'Uji gangguan',
                    durationSec: DISTURBANCE_MAX_SEC,
                  },
                ])
              }
            >
              <Play className="h-3.5 w-3.5" /> Mulai uji gangguan
            </Btn>
          )}

          <Segmented
            label="Awal gangguan"
            value={anchor}
            options={[
              { value: 'button', label: 'Tombol' },
              { value: 'auto', label: 'Deteksi otomatis' },
            ]}
            onChange={setAnchor}
          />

          <dl className="space-y-2 rounded-lg border border-[#2f3642] bg-[#1a1f27] p-3 text-xs">
            <div>
              <dt className="text-[11px] text-slate-400">Waktu pemulihan (kembali ke pita ±{p.bandPct}%)</dt>
              <dd className="font-mono-num text-lg font-bold text-white">
                {!dist.hasDisturbance ? '—' : dist.recovered ? `${fmt(dist.recoveryTimeSec)} detik` : 'Belum pulih'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-400">Penyimpangan maksimum sinyal</dt>
              <dd className="font-mono-num text-lg font-bold text-white">
                {dist.hasDisturbance ? `${fmt(dist.maxDeviationPct)} %` : '—'}
                {dist.hasDisturbance && (
                  <span className="text-xs font-normal text-slate-400">
                    {' '}
                    dari setpoint ({fmt(dist.extremeRpm, 1)} RPM)
                  </span>
                )}
              </dd>
            </div>
          </dl>
          {dist.hasDisturbance && !dist.steadyBefore && (
            <p className="text-xs text-amber-300">
              RPM belum berada di pita toleransi saat gangguan dimulai. Sebaiknya uji diulang.
            </p>
          )}
          {!dist.hasDisturbance && !recording && saved && (
            <p className="text-xs text-amber-300">
              {anchor === 'button'
                ? 'Tombol gangguan tidak ditekan pada rekaman ini. Coba deteksi otomatis.'
                : 'Tidak ada penurunan RPM yang keluar dari pita toleransi.'}
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-slate-400">
            Waktu pemulihan dihitung sejak gangguan diberikan, termasuk lama beban ditahan. Deteksi otomatis
            menghindari selisih waktu antara tangan dan tombol.
          </p>
        </Card>

        <div className="space-y-3 xl:col-span-8">
          <ReportChart
            title="Grafik respons sistem terhadap gangguan mekanik"
            filePrefix="grafik-uji-gangguan"
            simulated={p.source === 'DUMMY'}
            emptyText="Belum ada data uji gangguan."
            height={380}
            xLabel="Waktu (detik)"
            yLabel="Kecepatan (RPM)"
            xUnit="s"
            setpoint={distSetpoint}
            bandPct={p.bandPct}
            series={[
              {
                key: 'rpm',
                name: 'RPM terukur',
                color: '#338ced',
                printColor: '#257de0',
                points: distPoints.map((q) => ({ x: q.t, y: q.rpm })),
              },
            ]}
            shade={
              dist.startSec !== null && dist.releaseSec !== null && dist.releaseSec > dist.startSec
                ? { x1: dist.startSec, x2: dist.releaseSec }
                : null
            }
            marks={[
              ...(dist.startSec !== null ? [{ x: dist.startSec, label: 'Gangguan' }] : []),
              ...(dist.startSec !== null && dist.recoveryTimeSec
                ? [{ x: dist.startSec + dist.recoveryTimeSec, label: 'Pulih' }]
                : []),
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <CopyTableButton rows={() => distTable} />
            <Btn
              disabled={!saved}
              onClick={() =>
                downloadCsv(
                  'hasil-gangguan',
                  ['Sumber', 'Parameter', 'Nilai'],
                  distTable.map((r) => [sourceLabel({ source: p.source }), ...r])
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV hasil
            </Btn>
            <Btn disabled={!saved} onClick={() => saved && exportRunsRaw('data-mentah-gangguan', [saved])}>
              <FileDown className="h-3.5 w-3.5" /> CSV data mentah
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
};
