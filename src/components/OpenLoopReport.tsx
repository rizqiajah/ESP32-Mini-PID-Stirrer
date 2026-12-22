import React, { useMemo, useState } from 'react';
import { BookmarkPlus, Download, FileDown, Play, Trash2 } from 'lucide-react';
import { RunPlan, RunRecord, TelemetryPoint } from '../types/telemetry';
import { tailMean, toWindow } from '../simulation/metrics';
import { fitLinearity, suggestNote } from '../simulation/tuning';
import { usePersistentState } from '../experiments/store';
import { downloadCsv, exportRunsRaw, sourceLabel } from '../utils/csvExport';
import { Btn, Card, CopyTableButton, fmt, LabProps, NumberField } from './ui';
import { ReportChart } from './ReportChart';

const REPORT_DUTIES = [10, 25, 50, 75, 100];
const BLUE = { color: '#338ced', printColor: '#257de0' };

interface RowEdit {
  note?: string;
  voltage?: string;
}

interface OpenLoopReportProps extends LabProps {
  sampleTimeMs: number;
  history: TelemetryPoint[];
  onRecordManual: (run: RunRecord) => void;
}

/** Tabel 3.2, Gambar 3.4 dan Gambar 3.5. */
export const OpenLoopReport: React.FC<OpenLoopReportProps> = (p) => {
  const [supplyV, setSupplyV] = usePersistentState('supplyV', 12);
  const [duration, setDuration] = usePersistentState('linearityDuration', 4);
  const [edits, setEdits] = usePersistentState<Record<string, RowEdit>>('linearityEdits', {});
  const [pick, setPick] = useState<string>('');

  const measured = useMemo(
    () =>
      p.runs
        .filter((r) => r.kind === 'linearity')
        .map((run) => ({ duty: Number(run.key), rpm: tailMean(toWindow(run.points), 0.25), run }))
        .sort((a, b) => a.duty - b.duty),
    [p.runs]
  );
  const fit = useMemo(() => fitLinearity(measured), [measured]);

  const duties = [...new Set([...REPORT_DUTIES, ...measured.map((m) => m.duty)])].sort((a, b) => a - b);
  const rows = duties.map((duty) => {
    const m = measured.find((x) => x.duty === duty);
    const key = `${p.source}:${duty}`;
    const edit = edits[key] ?? {};
    const estimated = (duty / 100) * supplyV;
    return {
      duty,
      key,
      rpm: m?.rpm ?? null,
      estimated,
      voltage: edit.voltage ?? '',
      voltageText: edit.voltage?.trim() ? `${edit.voltage} (ukur)` : `${estimated.toFixed(2)} (hitung)`,
      note: edit.note ?? (m ? suggestNote(m, measured, fit) : ''),
    };
  });
  const setEdit = (key: string, e: RowEdit) =>
    setEdits((prev) => ({ ...prev, [key]: { ...prev[key], ...e } }));

  const sweep = (list: number[]): RunPlan[] =>
    list.map((duty) => ({
      kind: 'linearity',
      key: String(duty),
      label: `Open-loop ${duty}%`,
      mode: 'STEP_DUTY',
      dutyPct: duty,
      baseDutyPct: 0,
      setpointRpm: null,
      gains: null,
      sampleTimeMs: p.sampleTimeMs,
      durationSec: duration,
    }));

  const recordLive = () => {
    const last = p.history[p.history.length - 1];
    if (!last) return;
    const win = p.history.filter(
      (h) =>
        h.elapsedSec >= last.elapsedSec - 1 &&
        h.mode === 'STEP_DUTY' &&
        h.motorOn &&
        Math.abs(h.pwmDutyPct - last.pwmDutyPct) < 0.5
    );
    if (win.length < 3) return;
    const duty = Math.round(last.pwmDutyPct);
    p.onRecordManual({
      ...sweep([duty])[0],
      id: `manual-${Date.now()}`,
      source: p.source,
      startedAt: Date.now(),
      initialRpm: 0,
      manual: true,
      cpr: p.source === 'MQTT' ? last.cpr : undefined,
      points: win.map((h) => ({
        t: Number((h.elapsedSec - win[0].elapsedSec).toFixed(3)),
        rpm: h.actualRpm,
        duty: h.pwmDutyPct,
        dist: false,
      })),
    });
  };
  const latest = p.history[p.history.length - 1];
  const canRecordLive = Boolean(latest?.motorOn && latest.mode === 'STEP_DUTY');

  const stepRuns = p.runs.filter((r) => (r.kind === 'linearity' && !r.manual) || r.kind === 'openloop');
  const recording =
    p.runner.phase === 'recording' && p.runner.plan?.mode === 'STEP_DUTY' ? p.runner : null;
  const selected =
    stepRuns.find((r) => r.id === pick) ??
    stepRuns.find((r) => r.kind === 'openloop') ??
    stepRuns.find((r) => r.key === '50') ??
    stepRuns[0];
  const stepPoints = recording ? recording.points : selected?.points ?? [];
  const stepPlan = recording ? recording.plan! : selected;

  const header = ['Duty Cycle / PWM (%)', 'Sinyal Tegangan (V)', 'Output Terukur (RPM)', 'Catatan Pengamatan'];
  const tableRows = () =>
    rows.map((r) => [r.duty, r.voltageText, r.rpm === null ? '' : r.rpm.toFixed(1), r.note]);

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">
              Tabel Karakteristik Open-Loop (Linearitas Plant)
            </h3>
            <p className="text-xs text-slate-400">
              Tiap duty dimulai dari motor diam. RPM adalah rata-rata 25% akhir rekaman.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <NumberField label="Tegangan suplai" unit="V" value={supplyV} min={1} max={24} step={0.1} onChange={setSupplyV} className="w-32" />
            <NumberField label="Durasi per duty" unit="s" value={duration} min={2} max={20} onChange={setDuration} className="w-28" />
            <Btn
              tone="primary"
              disabled={!!p.blocked}
              title={p.blocked ?? undefined}
              onClick={() => p.onStart(sweep(REPORT_DUTIES))}
            >
              <Play className="h-3.5 w-3.5" />
              Uji 10–100% otomatis
            </Btn>
            <Btn
              disabled={!canRecordLive || !!p.blocked}
              onClick={recordLive}
              title="Catat rata-rata 1 detik terakhir dari telemetri live"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Catat titik live
            </Btn>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#2f3642] text-[11px] font-semibold text-slate-300">
                <th className="py-2 pr-3">Duty Cycle / PWM</th>
                <th className="px-3 py-2">Sinyal Tegangan (V)</th>
                <th className="px-3 py-2">Output Terukur (RPM)</th>
                <th className="px-3 py-2">Catatan Pengamatan</th>
                <th className="w-px" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2c333f]">
              {rows.map((r) => (
                <tr key={r.duty}>
                  <td className="py-2 pr-3 font-mono-num font-semibold text-slate-100">{r.duty} %</td>
                  <td className="px-3 py-2">
                    <input
                      aria-label={`Tegangan terukur pada duty ${r.duty}%`}
                      value={r.voltage}
                      placeholder={`≈ ${r.estimated.toFixed(2)}`}
                      inputMode="decimal"
                      onChange={(e) => setEdit(r.key, { voltage: e.target.value })}
                      className="w-24 rounded border border-[#323a47] bg-[#1a1f27] px-2 py-1 font-mono-num text-slate-100 placeholder:text-slate-400"
                    />
                  </td>
                  <td className="px-3 py-2 font-mono-num font-bold text-slate-100">{fmt(r.rpm, 1)}</td>
                  <td className="px-3 py-2">
                    <input
                      aria-label={`Catatan pengamatan duty ${r.duty}%`}
                      value={r.note}
                      placeholder="Belum diuji"
                      onChange={(e) => setEdit(r.key, { note: e.target.value })}
                      className="w-full min-w-[220px] rounded border border-[#323a47] bg-[#1a1f27] px-2 py-1 text-slate-100 placeholder:text-slate-500"
                    />
                  </td>
                  <td className="py-2">
                    <Btn disabled={!!p.blocked} onClick={() => p.onStart(sweep([r.duty]))}>
                      Uji
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
          Tegangan: V = duty × {supplyV} V (hitungan). Isi kolomnya bila diukur dengan multimeter.{' '}
          {fit &&
            `Garis linear: RPM = ${fit.slope.toFixed(2)} × duty ${fit.intercept < 0 ? '−' : '+'} ${Math.abs(
              fit.intercept
            ).toFixed(1)}, R² = ${fit.r2.toFixed(4)}, perkiraan deadzone ${fit.deadzonePct.toFixed(1)}%.`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyTableButton rows={() => [header, ...tableRows()]} />
          <Btn
            disabled={measured.length === 0}
            onClick={() =>
              downloadCsv(
                'tabel-linearitas',
                ['Sumber', ...header],
                tableRows().map((r) => [sourceLabel({ source: p.source }), ...r])
              )
            }
          >
            <Download className="h-3.5 w-3.5" /> CSV hasil
          </Btn>
          <Btn disabled={stepRuns.length === 0} onClick={() => exportRunsRaw('data-mentah-open-loop', stepRuns)}>
            <FileDown className="h-3.5 w-3.5" /> CSV data mentah
          </Btn>
          <Btn
            tone="danger"
            disabled={measured.length === 0 || p.runner.phase !== 'idle'}
            onClick={() => {
              if (!window.confirm('Hapus semua hasil uji linearitas dari sumber data ini?')) return;
              p.onRemoveRuns((r) => r.kind === 'linearity');
              setEdits((prev) =>
                Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(`${p.source}:`)))
              );
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> Hapus
          </Btn>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <ReportChart
          title="Grafik hubungan duty cycle PWM terhadap keluaran terukur"
          filePrefix="grafik-pwm-vs-rpm"
          simulated={p.source === 'DUMMY'}
          emptyText="Belum ada data. Jalankan uji 10–100% otomatis."
          xLabel="Duty cycle PWM (%)"
          yLabel="Kecepatan (RPM)"
          xUnit="%"
          xDomain={[0, 100]}
          xTicks={[0, 10, 25, 50, 75, 100]}
          series={[
            {
              key: 'rpm',
              name: 'RPM terukur',
              ...BLUE,
              showDots: true,
              points: measured.map((m) => ({ x: m.duty, y: m.rpm })),
            },
            ...(fit
              ? [
                  {
                    key: 'fit',
                    name: 'Garis linear',
                    color: '#e76624',
                    printColor: '#f47230',
                    dash: '6 4',
                    points: duties
                      .map((x) => ({ x, y: fit.slope * x + fit.intercept }))
                      .filter((q) => q.y >= 0),
                  },
                ]
              : []),
          ]}
        />
        <ReportChart
          title={`Grafik step response open-loop (tanpa PID)${
            stepPlan ? `, duty ${stepPlan.baseDutyPct}% → ${stepPlan.dutyPct}%` : ''
          }`}
          filePrefix="grafik-step-open-loop"
          simulated={p.source === 'DUMMY'}
          emptyText="Belum ada step response open-loop."
          xLabel="Waktu (detik)"
          yLabel="Kecepatan (RPM)"
          xUnit="s"
          series={[
            {
              key: 'rpm',
              name: 'RPM terukur',
              ...BLUE,
              points: stepPoints.map((q) => ({ x: q.t, y: q.rpm })),
            },
          ]}
          actions={
            stepRuns.length > 1 ? (
              <select
                aria-label="Pilih data step response"
                value={selected?.id ?? ''}
                onChange={(e) => setPick(e.target.value)}
                className="rounded-lg border border-[#323a47] bg-[#1a1f27] px-2 py-1.5 text-[11px] text-slate-200"
              >
                {stepRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.baseDutyPct}% → {r.dutyPct}%
                  </option>
                ))}
              </select>
            ) : undefined
          }
        />
      </div>
    </div>
  );
};
