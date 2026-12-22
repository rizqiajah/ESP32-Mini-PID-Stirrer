import { RunRecord } from '../types/telemetry';
import { tailMean, toWindow } from './metrics';

/** Kecepatan tanpa beban motor JGA25-370 12 V 220 RPM. */
export const RATED_NO_LOAD_RPM = 220;
/** RPM di atas ini mustahil untuk motor 220 RPM: hampir pasti CPR salah atau ada pulsa derau. */
export const IMPOSSIBLE_RPM = 300;

export interface FullDutyCheck {
  /** RPM rata-rata pada duty 100% (uji open-loop ESP32), sesuai CPR saat diukur. */
  rpm: number;
  /** RPM yang sama bila dihitung ulang dengan CPR aktif sekarang. */
  rpmAtCurrentCpr: number;
  /** CPR yang aktif saat data itu diukur; null bila rekaman lama tidak mencatatnya. */
  cprUsed: number | null;
  /** Estimasi CPR dengan anggapan duty 100% tanpa beban = 220 RPM. */
  estimatedCpr: number | null;
  tooHigh: boolean;
}

/** Memeriksa hasil uji open-loop 100% dari ESP32 terhadap rating motor. */
export function checkFullDuty(runs: RunRecord[], currentCpr: number | null): FullDutyCheck | null {
  const run = [...runs]
    .filter((r) => r.source === 'MQTT' && r.kind === 'linearity' && Number(r.key) === 100)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!run) return null;
  const rpm = tailMean(toWindow(run.points), 0.25);
  if (!(rpm > 5)) return null;
  const cprUsed = run.cpr ?? currentCpr;
  const scale = run.cpr && currentCpr ? run.cpr / currentCpr : 1;
  return {
    rpm,
    rpmAtCurrentCpr: rpm * scale,
    cprUsed: run.cpr ?? null,
    estimatedCpr: cprUsed ? Number(((cprUsed * rpm) / RATED_NO_LOAD_RPM).toFixed(1)) : null,
    tooHigh: rpm * scale > IMPOSSIBLE_RPM,
  };
}

/** Rekaman ESP32 yang diukur dengan CPR berbeda dari CPR aktif (atau tidak tercatat). */
export function staleCprRuns(runs: RunRecord[], currentCpr: number | null): RunRecord[] {
  if (currentCpr === null) return [];
  return runs.filter(
    (r) => r.source === 'MQTT' && (r.cpr === undefined || r.cpr === null || Math.abs(r.cpr - currentCpr) > 0.05)
  );
}
