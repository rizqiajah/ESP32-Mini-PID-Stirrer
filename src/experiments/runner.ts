import { DataSourceMode, RunPlan, RunPoint, RunRecord, TelemetryPoint } from '../types/telemetry';

export interface RunDriver {
  source: () => DataSourceMode;
  stopMotor: () => void;
  /** Memutar motor open-loop pada duty awal sebelum step. */
  holdDuty: (dutyPct: number) => void;
  startRun: (plan: RunPlan, runId: number) => void;
}

export interface RunnerView {
  phase: 'idle' | 'settling' | 'starting' | 'recording';
  plan: RunPlan | null;
  index: number;
  total: number;
  tSec: number;
  points: RunPoint[];
}

export interface RunnerEvents {
  onStart: (plan: RunPlan, pt: TelemetryPoint, initialRpm: number) => void;
  onRecord: (run: RunRecord) => void;
  onFinish: () => void;
  onAbort: (reason: string) => void;
}

const REST_RPM = 2;
const REST_HOLD_SEC = 0.5;
const SETTLE_TIMEOUT_MS = 20000;
const START_TIMEOUT_MS = 5000;

/**
 * Menjalankan antrean pengujian: hentikan motor → tunggu diam (atau tunak di duty awal)
 * → terapkan step → rekam. Waktu memakai runMs dari perangkat, sehingga latensi jaringan
 * tidak memengaruhi Td/Tr/Ts.
 */
export class ExperimentRunner {
  private queue: RunPlan[] = [];
  private index = 0;
  private phase: RunnerView['phase'] = 'idle';
  private phaseSince = 0;
  private recent: { sec: number; rpm: number }[] = [];
  private runId = 0;
  private initialRpm = 0;
  private points: RunPoint[] = [];

  constructor(
    private driver: RunDriver,
    private events: RunnerEvents
  ) {}

  get active() {
    return this.phase !== 'idle';
  }

  view(): RunnerView {
    return {
      phase: this.phase,
      plan: this.active ? this.queue[this.index] : null,
      index: this.index,
      total: this.queue.length,
      tSec: this.points.length ? this.points[this.points.length - 1].t : 0,
      points: this.points,
    };
  }

  start(plans: RunPlan[]) {
    if (this.active || plans.length === 0) return;
    this.queue = plans;
    this.index = 0;
    this.beginSettling();
  }

  /** Mengakhiri perekaman lebih awal dan menyimpan datanya (dipakai uji gangguan). */
  finishCurrent() {
    if (this.phase === 'recording') this.complete();
  }

  abort(reason: string) {
    if (!this.active) return;
    this.phase = 'idle';
    this.points = [];
    this.driver.stopMotor();
    this.events.onAbort(reason);
  }

  feed(pt: TelemetryPoint) {
    if (this.phase === 'settling') this.settle(pt);
    else if (this.phase === 'starting' || this.phase === 'recording') this.record(pt);
  }

  private setPhase(p: RunnerView['phase']) {
    this.phase = p;
    this.phaseSince = Date.now();
  }

  private beginSettling() {
    this.points = [];
    this.recent = [];
    const base = this.queue[this.index].baseDutyPct;
    if (base > 0) this.driver.holdDuty(base);
    else this.driver.stopMotor();
    this.setPhase('settling');
  }

  private settle(pt: TelemetryPoint) {
    const plan = this.queue[this.index];
    if (Date.now() - this.phaseSince > SETTLE_TIMEOUT_MS) {
      this.abort(
        plan.baseDutyPct > 0
          ? 'RPM tidak kunjung tunak pada duty awal'
          : 'Motor tidak berhenti. Periksa pembacaan encoder'
      );
      return;
    }
    const holdSec = plan.baseDutyPct > 0 ? 1 : REST_HOLD_SEC;
    this.recent.push({ sec: pt.elapsedSec, rpm: pt.actualRpm });
    const from = pt.elapsedSec - holdSec;
    // Sisakan satu sampel sebelum jendela agar rentang waktunya benar-benar penuh
    while (this.recent.length > 1 && this.recent[1].sec <= from) this.recent.shift();
    const full = this.recent[0].sec <= from;
    const v = this.recent.map((r) => r.rpm);
    const hi = Math.max(...v);
    const ready =
      plan.baseDutyPct > 0
        ? pt.motorOn && Date.now() - this.phaseSince > 1500 && hi - Math.min(...v) < Math.max(3, hi * 0.03)
        : !pt.motorOn && hi < REST_RPM;
    if (!full || !ready) return;

    this.initialRpm = plan.baseDutyPct > 0 ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    this.runId = (Date.now() % 1_000_000_000) + 1;
    this.driver.startRun(plan, this.runId);
    this.setPhase('starting');
  }

  private record(pt: TelemetryPoint) {
    const plan = this.queue[this.index];
    if (pt.runId !== this.runId) {
      if (this.phase === 'recording') this.abort('Pengujian dihentikan dari perangkat');
      else if (Date.now() - this.phaseSince > START_TIMEOUT_MS) {
        this.abort('ESP32 tidak merespons perintah uji. Pastikan firmware terbaru sudah diunggah');
      }
      return;
    }
    if (!pt.motorOn) {
      this.abort('Motor mati saat pengujian berlangsung');
      return;
    }
    const t = pt.runMs / 1000;
    if (this.phase === 'starting') {
      this.setPhase('recording');
      this.events.onStart(plan, pt, this.initialRpm);
      if (t > 0) this.points.push({ t: 0, rpm: this.initialRpm, duty: plan.baseDutyPct, dist: false });
    }
    const prev = this.points[this.points.length - 1];
    if (prev && t <= prev.t) return; // pesan ganda atau tidak berurutan
    this.points.push({
      t: Number(t.toFixed(3)),
      rpm: Number(pt.actualRpm.toFixed(2)),
      duty: Number(pt.pwmDutyPct.toFixed(1)),
      dist: pt.disturbanceActive,
    });
    if (t >= plan.durationSec) this.complete();
  }

  private complete() {
    const plan = this.queue[this.index];
    this.events.onRecord({
      ...plan,
      id: `${Date.now()}-${this.runId}`,
      source: this.driver.source(),
      startedAt: Date.now(),
      initialRpm: Number(this.initialRpm.toFixed(2)),
      points: this.points,
    });
    if (this.index + 1 < this.queue.length) {
      this.index += 1;
      this.beginSettling();
      return;
    }
    this.phase = 'idle';
    this.points = [];
    this.driver.stopMotor();
    this.events.onFinish();
  }
}
