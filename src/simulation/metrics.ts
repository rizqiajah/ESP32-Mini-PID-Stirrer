import {
  DisturbanceMetrics,
  MetricReference,
  OpenLoopMetrics,
  RunPoint,
  RunRecord,
  SettlingBandPct,
  TelemetryPoint,
  TransientMetrics,
} from '../types/telemetry';

export interface StepWindowPoint {
  timeSec: number; // relatif terhadap step (t >= 0)
  actualRpm: number;
  setpointRpm: number;
  pwmDutyPct: number;
}

/** Lama minimum RPM harus bertahan di dalam pita agar dianggap menetap. */
const HOLD_SEC = 0.5;
/** Di bawah nilai ini overshoot dianggap derau, sehingga Tp tidak dilaporkan. */
export const MIN_OVERSHOOT_FOR_TP_PCT = 2;

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** Rata-rata RPM pada 20% akhir data (nilai akhir respons). */
export function tailMean(points: { actualRpm: number }[], fraction = 0.2): number {
  const n = Math.max(3, Math.round(points.length * fraction));
  return mean(points.slice(-n).map((p) => p.actualRpm));
}

/** Waktu pertama respons melewati level, dengan interpolasi linear antar sampel. */
function firstCrossing(points: StepWindowPoint[], level: number, sign: number): number | null {
  for (let i = 0; i < points.length; i++) {
    const y = (points[i].actualRpm - level) * sign;
    if (y < 0) continue;
    if (i === 0) return points[0].timeSec;
    const y0 = (points[i - 1].actualRpm - level) * sign;
    const t0 = points[i - 1].timeSec;
    return t0 + ((points[i].timeSec - t0) * -y0) / (y - y0);
  }
  return null;
}

/**
 * Waktu masuk pita terakhir kali (dan bertahan hingga data berakhir).
 * null bila sampai akhir data belum menetap.
 */
function lastEntry(points: StepWindowPoint[], center: number, band: number): number | null {
  const dev = (i: number) => Math.abs(points[i].actualRpm - center);
  let last = points.length - 1;
  while (last >= 0 && dev(last) <= band) last--;
  if (last === points.length - 1) return null;
  let t = points[0].timeSec;
  if (last >= 0) {
    const a = points[last];
    const b = points[last + 1];
    // Titik potong dengan batas pita di sisi asal respons
    const edge = center + (a.actualRpm > center ? band : -band);
    const frac = (edge - a.actualRpm) / (b.actualRpm - a.actualRpm || 1);
    t = a.timeSec + (b.timeSec - a.timeSec) * Math.min(1, Math.max(0, frac));
  }
  return points[points.length - 1].timeSec - t >= HOLD_SEC ? t : null;
}

/**
 * Parameter transien dari satu step response.
 * Td, Tr, Ts, Mp diukur terhadap nilai akhir c(∞) atau setpoint (`reference`);
 * ess selalu terhadap setpoint. setpointRpm null = tidak ada target (open-loop murni).
 */
export function computeTransientMetrics(
  points: StepWindowPoint[],
  setpointRpm: number | null,
  initialRpm: number,
  bandPct: SettlingBandPct = 2,
  reference: MetricReference = 'final'
): TransientMetrics {
  const empty: TransientMetrics = {
    hasStep: false,
    targetRpm: setpointRpm ?? 0,
    initialRpm,
    tdSec: null,
    trSec: null,
    tpSec: null,
    tsSec: null,
    mpPct: null,
    essRpm: null,
    essPct: null,
    finalRpm: null,
    peakRpm: null,
    settled: false,
    bandPct,
  };
  if (points.length < 5) return empty;

  const finalRpm = tailMean(points);
  const essRpm = setpointRpm !== null ? setpointRpm - finalRpm : null;
  const essPct =
    essRpm !== null && setpointRpm ? (Math.abs(essRpm) / Math.abs(setpointRpm)) * 100 : null;
  const target = reference === 'setpoint' && setpointRpm !== null ? setpointRpm : finalRpm;
  const delta = target - initialRpm;
  // Motor praktis tidak bergerak: parameter transien tidak terdefinisi
  if (Math.abs(delta) < 5) return { ...empty, finalRpm, essRpm, essPct };

  const sign = delta > 0 ? 1 : -1;
  const at = (f: number) => firstCrossing(points, initialRpm + f * delta, sign);
  const t10 = at(0.1);
  const t90 = at(0.9);

  let peak = points[0];
  for (const p of points) if ((p.actualRpm - peak.actualRpm) * sign > 0) peak = p;
  const mpPct = Math.max(0, ((peak.actualRpm - target) / delta) * 100);

  const tsSec = lastEntry(points, target, Math.abs(target) * (bandPct / 100));

  return {
    hasStep: true,
    targetRpm: target,
    initialRpm,
    tdSec: at(0.5),
    trSec: t10 !== null && t90 !== null ? t90 - t10 : null,
    tpSec: mpPct >= MIN_OVERSHOOT_FOR_TP_PCT ? peak.timeSec : null,
    tsSec,
    mpPct,
    essRpm,
    essPct,
    finalRpm,
    peakRpm: peak.actualRpm,
    settled: tsSec !== null,
    bandPct,
  };
}

export function toWindow(points: RunPoint[]): StepWindowPoint[] {
  return points.map((p) => ({
    timeSec: p.t,
    actualRpm: p.rpm,
    setpointRpm: 0,
    pwmDutyPct: p.duty,
  }));
}

export function runMetrics(
  run: RunRecord,
  bandPct: SettlingBandPct,
  reference: MetricReference
): TransientMetrics {
  return computeTransientMetrics(
    toWindow(run.points),
    run.setpointRpm,
    run.initialRpm,
    bandPct,
    reference
  );
}

/** Parameter orde satu dari respons open-loop: RPM tunak, konstanta waktu tau, gain K. */
export function computeOpenLoopMetrics(
  points: StepWindowPoint[],
  baseDutyPct: number,
  targetDutyPct: number,
  initialRpm: number
): OpenLoopMetrics {
  const dutyDelta = targetDutyPct - baseDutyPct;
  if (points.length < 5 || Math.abs(dutyDelta) < 1) {
    return {
      hasStep: false,
      baseDutyPct,
      targetDutyPct,
      initialRpm,
      steadyRpm: null,
      tauSec: null,
      staticGain: null,
    };
  }
  const steadyRpm = tailMean(points);
  const rpmDelta = steadyRpm - initialRpm;
  return {
    hasStep: true,
    baseDutyPct,
    targetDutyPct,
    initialRpm,
    steadyRpm,
    tauSec:
      Math.abs(rpmDelta) > 5
        ? firstCrossing(points, initialRpm + 0.632 * rpmDelta, Math.sign(rpmDelta))
        : null,
    staticGain: rpmDelta / dutyDelta,
  };
}

/** Potongan telemetri live sejak waktu step tertentu (elapsedSec). */
export function extractStepWindow(
  history: TelemetryPoint[],
  stepStartElapsedSec: number | null
): StepWindowPoint[] {
  if (stepStartElapsedSec === null) return [];
  const from = history.filter((p) => p.elapsedSec >= stepStartElapsedSec);
  // Berhenti saat motor mati / mode berganti, supaya fase berhenti tidak ikut dihitung
  const end = from.findIndex((p, i) => i > 0 && (!p.motorOn || p.mode !== from[0].mode));
  return (end < 0 ? from : from.slice(0, end))
    .map((p) => ({
      timeSec: p.elapsedSec - stepStartElapsedSec,
      actualRpm: p.actualRpm,
      setpointRpm: p.setpointRpm,
      pwmDutyPct: p.pwmDutyPct,
    }));
}

/**
 * Uji ketahanan gangguan (3.5).
 * anchor 'button': awal gangguan = saat tombol ditekan.
 * anchor 'auto': sampel terakhir di dalam pita sebelum RPM keluar dua sampel berturut-turut.
 */
export function computeDisturbanceMetrics(
  points: RunPoint[],
  setpointRpm: number,
  bandPct: SettlingBandPct,
  anchor: 'button' | 'auto'
): DisturbanceMetrics {
  const none: DisturbanceMetrics = {
    hasDisturbance: false,
    startSec: null,
    releaseSec: null,
    recoveryTimeSec: null,
    maxDeviationPct: null,
    extremeRpm: null,
    recovered: false,
    steadyBefore: false,
  };
  if (setpointRpm <= 0) return none;
  const band = setpointRpm * (bandPct / 100);
  const inside = (p: RunPoint) => Math.abs(p.rpm - setpointRpm) <= band;

  const marked = points.findIndex((p) => p.dist);
  let start = -1;
  if (anchor === 'button') {
    start = marked;
  } else {
    let insideSince: number | null = null;
    let steady = false;
    for (let i = 0; i < points.length; i++) {
      if (inside(points[i])) {
        insideSince ??= points[i].t;
        if (points[i].t - insideSince >= HOLD_SEC) steady = true;
      } else {
        if (steady && i + 1 < points.length && !inside(points[i + 1])) {
          start = i - 1;
          break;
        }
        insideSince = null;
      }
    }
  }
  if (start < 0) return none;

  const startSec = points[start].t;
  const after = points.slice(start);
  const before = points.filter((p) => p.t < startSec && p.t >= startSec - HOLD_SEC);
  let extreme = after[0];
  for (const p of after) {
    if (Math.abs(p.rpm - setpointRpm) > Math.abs(extreme.rpm - setpointRpm)) extreme = p;
  }
  const entry = lastEntry(toWindow(after), setpointRpm, band);
  const released = marked >= 0 ? points.findIndex((p, i) => i > marked && !p.dist) : -1;

  return {
    hasDisturbance: true,
    startSec,
    releaseSec: released >= 0 ? points[released].t : null,
    recoveryTimeSec: entry !== null ? Math.max(0, entry - startSec) : null,
    maxDeviationPct: (Math.abs(extreme.rpm - setpointRpm) / setpointRpm) * 100,
    extremeRpm: extreme.rpm,
    recovered: entry !== null,
    steadyBefore: before.length > 0 && Math.abs(mean(before.map((p) => p.rpm)) - setpointRpm) <= band,
  };
}

/** Rata-rata dan standar deviasi sampel (pembagi N - 1). Butuh N >= 2 untuk σ. */
export function computeMeanAndStd(values: number[]): {
  n: number;
  mean: number | null;
  stdDev: number | null;
} {
  const n = values.length;
  if (n === 0) return { n, mean: null, stdDev: null };
  const mu = mean(values);
  if (n < 2) return { n, mean: mu, stdDev: null };
  const variance = values.reduce((acc, v) => acc + (v - mu) ** 2, 0) / (n - 1);
  return { n, mean: mu, stdDev: Math.sqrt(variance) };
}
