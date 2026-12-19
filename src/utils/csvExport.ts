import { RunRecord, TelemetryPoint } from '../types/telemetry';

export type CsvCell = string | number | null;

const escapeCell = (c: CsvCell) => {
  const s = c === null ? '' : String(c);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Beri waktu browser memulai unduhan sebelum URL dilepas
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function fileStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

export function downloadCsv(prefix: string, headers: string[], rows: CsvCell[][]) {
  const text = [headers, ...rows].map((r) => r.map(escapeCell).join(',')).join('\n');
  // BOM agar Excel membaca karakter seperti σ dan ° dengan benar
  downloadBlob(
    new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8;' }),
    `${prefix}-${fileStamp()}.csv`
  );
}

export const sourceLabel = (r: Pick<RunRecord, 'source'>) =>
  r.source === 'MQTT' ? 'ESP32' : 'SIMULASI';

/** Data mentah tiap sampel dari satu atau beberapa pengujian. */
export function exportRunsRaw(prefix: string, runs: RunRecord[]) {
  downloadCsv(
    prefix,
    ['sumber', 'pengujian', 'kp', 'ki', 'kd', 'setpoint_rpm', 'duty_step_pct', 'sampling_ms', 'waktu_s', 'rpm', 'duty_pct', 'gangguan'],
    runs.flatMap((r) =>
      r.points.map((p) => [
        sourceLabel(r), r.label, r.gains?.kp ?? null, r.gains?.ki ?? null, r.gains?.kd ?? null,
        r.setpointRpm, r.dutyPct, r.sampleTimeMs, p.t, p.rpm, p.duty, p.dist ? 1 : 0,
      ])
    )
  );
}

export function exportTelemetryToCsv(points: TelemetryPoint[], filenamePrefix = 'pengaduk-mini-pid') {
  if (points.length === 0) return;

  const headers = [
    'waktu_s',
    'timestamp_ms',
    'mode',
    'motor_on',
    'arah',
    'setpoint_rpm',
    'rpm_aktual',
    'duty_pwm_pct',
    'pwm_raw_8bit',
    'error_rpm',
    'kp',
    'ki',
    'kd',
    'ts_sampling_ms',
    'gangguan_beban',
    'tegangan_lm2596_v',
    'arus_ma',
    'no_percobaan',
  ];

  const rows = points.map((p) =>
    [
      p.elapsedSec.toFixed(3),
      p.timestampMs,
      p.mode,
      p.motorOn ? 1 : 0,
      p.dir,
      p.setpointRpm.toFixed(1),
      p.actualRpm.toFixed(1),
      p.pwmDutyPct.toFixed(1),
      p.pwmRaw,
      p.errorRpm.toFixed(1),
      p.kp.toFixed(3),
      p.ki.toFixed(3),
      p.kd.toFixed(4),
      p.sampleTimeMs,
      p.disturbanceActive ? 1 : 0,
      p.busVoltageV.toFixed(2),
      p.currentMa ?? '',
      p.experimentNo,
    ]
  );

  downloadCsv(filenamePrefix, headers, rows);
}
