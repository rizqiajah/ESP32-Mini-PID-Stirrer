import { RunPoint, RunRecord } from '../types/telemetry';

export interface GainRow {
  type: 'P' | 'PI' | 'PID';
  kp: number;
  ki: number;
  kd: number;
}

const row = (type: GainRow['type'], kp: number, ti: number, td: number): GainRow => ({
  type,
  kp,
  ki: Number.isFinite(ti) ? kp / ti : 0,
  kd: kp * td,
});

/** Ziegler–Nichols metode 2 (continuous cycle): dari Ku [%/RPM] dan Pu [s]. */
export function zieglerNicholsUltimate(ku: number, pu: number): GainRow[] | null {
  if (!(ku > 0 && pu > 0)) return null;
  return [
    row('P', 0.5 * ku, Infinity, 0),
    row('PI', 0.45 * ku, pu / 1.2, 0),
    row('PID', 0.6 * ku, pu / 2, pu / 8),
  ];
}

/** Ziegler–Nichols metode 1 (reaction curve): gain K [RPM/%], L [s], T [s]. */
export function zieglerNicholsReaction(k: number, l: number, t: number): GainRow[] | null {
  if (!(k > 0 && l > 0 && t > 0)) return null;
  const a = t / (k * l);
  return [
    row('P', a, Infinity, 0),
    row('PI', 0.9 * a, l / 0.3, 0),
    row('PID', 1.2 * a, 2 * l, 0.5 * l),
  ];
}

/** Identifikasi K, L, T dari step open-loop dengan metode dua titik (28,3% & 63,2%). */
export function identifyReactionCurve(
  run: RunRecord
): { k: number; l: number; t: number } | null {
  if (run.dutyPct === null || run.points.length < 10) return null;
  const n = Math.max(3, Math.round(run.points.length * 0.2));
  const final = run.points.slice(-n).reduce((a, p) => a + p.rpm, 0) / n;
  const delta = final - run.initialRpm;
  const dutyDelta = run.dutyPct - run.baseDutyPct;
  if (delta < 5 || dutyDelta <= 0) return null;
  const cross = (f: number) => {
    const level = run.initialRpm + f * delta;
    const i = run.points.findIndex((p) => p.rpm >= level);
    if (i <= 0) return null;
    const a = run.points[i - 1];
    const b = run.points[i];
    return a.t + ((b.t - a.t) * (level - a.rpm)) / (b.rpm - a.rpm);
  };
  const t28 = cross(0.283);
  const t63 = cross(0.632);
  if (t28 === null || t63 === null) return null;
  const t = 1.5 * (t63 - t28);
  return { k: delta / dutyDelta, l: t63 - t, t };
}

export interface OscillationResult {
  periodSec: number | null;
  cycles: number;
  amplitudeRpm: number;
  verdict: 'berkelanjutan' | 'meredam' | 'membesar' | 'tidak berosilasi';
}

/** Mengukur periode & kestabilan amplitudo osilasi untuk mencari Ku dan Pu. */
export function analyzeOscillation(points: RunPoint[]): OscillationResult {
  const none: OscillationResult = {
    periodSec: null,
    cycles: 0,
    amplitudeRpm: 0,
    verdict: 'tidak berosilasi',
  };
  if (points.length < 20) return none;
  const end = points[points.length - 1].t;
  // Buang 25% awal agar transien naik tidak ikut terhitung
  const seg = points.filter((p) => p.t >= end * 0.25);
  const avg = seg.reduce((a, p) => a + p.rpm, 0) / seg.length;
  const hyst = Math.max(2, avg * 0.02);

  const ups: number[] = [];
  const amps: number[] = [];
  let armed = false;
  let hi = -Infinity;
  let lo = Infinity;
  for (const p of seg) {
    hi = Math.max(hi, p.rpm);
    lo = Math.min(lo, p.rpm);
    if (p.rpm < avg - hyst) armed = true;
    if (armed && p.rpm > avg + hyst) {
      if (ups.length > 0) amps.push((hi - lo) / 2);
      ups.push(p.t);
      armed = false;
      hi = -Infinity;
      lo = Infinity;
    }
  }
  if (ups.length < 2) return none;
  const half = Math.max(1, Math.floor(amps.length / 2));
  const avgOf = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const ratio = avgOf(amps.slice(-half)) / avgOf(amps.slice(0, half));
  // Osilasi yang sudah hilang sebelum data berakhir juga berarti meredam
  const period = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
  const diedOut = end - ups[ups.length - 1] > 1.8 * period;
  return {
    periodSec: period,
    cycles: ups.length - 1,
    amplitudeRpm: avgOf(amps),
    verdict: diedOut || ratio < 0.85 ? 'meredam' : ratio > 1.15 ? 'membesar' : 'berkelanjutan',
  };
}

export interface LinearityRow {
  duty: number;
  rpm: number;
}

export interface LinearityFit {
  slope: number;
  intercept: number;
  r2: number;
  deadzonePct: number;
}

/** Regresi linear RPM = a·duty + b dari titik saat motor sudah berputar. */
export function fitLinearity(rows: LinearityRow[]): LinearityFit | null {
  const all = rows.filter((r) => r.rpm >= 5);
  // Daerah tengah dipakai sebagai acuan agar deadzone/saturasi tidak menggeser garis
  const mid = all.filter((r) => r.duty >= 20 && r.duty <= 80);
  const pts = mid.length >= 3 ? mid : all;
  if (pts.length < 3) return null;
  const mx = pts.reduce((a, p) => a + p.duty, 0) / pts.length;
  const my = pts.reduce((a, p) => a + p.rpm, 0) / pts.length;
  const sxx = pts.reduce((a, p) => a + (p.duty - mx) ** 2, 0);
  const sxy = pts.reduce((a, p) => a + (p.duty - mx) * (p.rpm - my), 0);
  const syy = pts.reduce((a, p) => a + (p.rpm - my) ** 2, 0);
  if (sxx === 0 || syy === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  return { slope, intercept, r2: sxy ** 2 / (sxx * syy), deadzonePct: Math.max(0, -intercept / slope) };
}

/** Usulan catatan pengamatan, dihitung dari hasil ukur (bukan dari nilai duty saja). */
export function suggestNote(r: LinearityRow, rows: LinearityRow[], fit: LinearityFit | null): string {
  if (r.rpm < 5) return 'Deadzone (motor belum berputar)';
  if (!fit) return 'Motor berputar (data belum cukup untuk uji linearitas)';
  const max = Math.max(...rows.map((x) => x.rpm));
  const dev = (r.rpm - (fit.slope * r.duty + fit.intercept)) / max;
  if (Math.abs(dev) <= 0.05) return 'Linear';
  if (dev < 0 && r.duty > 50) return 'Mulai saturasi';
  if (r.duty < 25) return 'Non-linear (dekat deadzone)';
  return 'Menyimpang dari garis linear';
}
