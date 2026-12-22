import {
  ControlMode,
  JGA25_370_SPEC,
  MetricReference,
  MotorDirection,
  PidParameters,
  RunPlan,
  SettlingBandPct,
  TelemetryPoint,
  TsComparisonSeriesPoint,
  TsComparisonSummary,
  TuningVariants,
} from '../types/telemetry';
import { computeTransientMetrics, StepWindowPoint } from './metrics';

export const DEFAULT_VARIANTS: TuningVariants = {
  var1: { name: 'Variasi 1 · Hanya P', kp: 0.85, ki: 0, kd: 0 },
  var2: { name: 'Variasi 2 · PID Osilasi', kp: 2.2, ki: 6.5, kd: 0.005 },
  var3: { name: 'Variasi 3 · PID Optimal', kp: 0.7, ki: 1.25, kd: 0.038 },
};

// Model pendekatan JGA25-370 12V 220 RPM untuk mode simulasi (bukan hasil ukur)
const ENCODER_CPR = JGA25_370_SPEC.encoderCpr; // 937.2 CPR (11 PPR * 21.3 * 4)
const MOTOR_DEADZONE_PCT = 7.5;
const MAX_RPM_LOADED = JGA25_370_SPEC.maxRpm; // 220 RPM
const TAU_MECH_SEC = 0.26;
const TAU_ELEC_SEC = 0.04;
const PLANT_STEP_SEC = 0.005;

export function dutyToSteadyRpm(dutyPct: number, disturbanceActive: boolean): number {
  const clamped = Math.max(0, Math.min(100, dutyPct));
  if (clamped <= MOTOR_DEADZONE_PCT) return 0;
  const eff = (clamped - MOTOR_DEADZONE_PCT) / (100 - MOTOR_DEADZONE_PCT);
  const baseRpm = MAX_RPM_LOADED * Math.pow(eff, 0.9);
  if (!disturbanceActive) return baseRpm;
  return Math.max(0, baseRpm - 44);
}

export class MotorPidSimulator {
  private elapsedSec = 0;
  private pointId = 0;
  private trueRpm = 0;
  private internalDriveRpm = 0;
  private measuredRpm = 0;
  private encoderRemainder = 0;
  private lastDeltaCounts = 0;

  private mode: ControlMode = 'PID';
  private motorOn = true;
  private dir: MotorDirection = 'CW';
  private pid: PidParameters = {
    kp: DEFAULT_VARIANTS.var3.kp,
    ki: DEFAULT_VARIANTS.var3.ki,
    kd: DEFAULT_VARIANTS.var3.kd,
    setpointRpm: 160,
    sampleTimeMs: 50,
    rampRpmPerSec: 100,
    ffSlope: 0,
    ffOffset: 0,
  };
  /** Setpoint efektif (dilandaikan), sama seperti firmware. */
  private spEff = 0;
  /** Riwayat [waktu, hitungan kumulatif] untuk RPM berjendela minimal 50 ms. */
  private rpmHist: [number, number][] = [];
  private prevRpm = 0;
  private stepPending = false;
  private manualDutyPct = 60;
  private disturbanceActive = false;
  private experimentNo = 1;

  private timeSinceLastPidSec = 0;
  private integralTerm = 0;
  private filteredDerivative = 0;
  private currentDutyPct = 0;
  private lastPTerm = 0;
  private lastITerm = 0;
  private lastDTerm = 0;
  private pidFirstSample = true;
  private runId = 0;
  private runStartSec = 0;
  private encoderTotal = 0;
  /** Variasi beban kecil antar-run agar simulasi tidak identik persis. */
  private loadFactor = 1;

  public setMotorState(motorOn: boolean, dir: MotorDirection) {
    const turningOff = this.motorOn && !motorOn;
    this.motorOn = motorOn;
    this.dir = dir;
    if (turningOff) {
      this.resetPidInternalState();
      this.currentDutyPct = 0;
    }
  }

  public setMode(mode: ControlMode) {
    if (this.mode !== mode) {
      this.mode = mode;
      this.resetPidInternalState();
    }
  }

  public setPidParameters(next: Partial<PidParameters>) {
    this.pid = { ...this.pid, ...next };
  }

  public setManualDutyPct(dutyPct: number) {
    this.manualDutyPct = Math.max(0, Math.min(100, dutyPct));
  }

  public setDisturbance(active: boolean) {
    this.disturbanceActive = active;
  }

  public setExperimentNo(no: number) {
    this.experimentNo = Math.max(1, no);
  }

  public resetPidInternalState() {
    this.integralTerm = 0;
    this.filteredDerivative = 0;
    this.lastPTerm = 0;
    this.lastITerm = 0;
    this.lastDTerm = 0;
    this.timeSinceLastPidSec = 0;
    this.pidFirstSample = true;
    this.prevRpm = 0;
  }

  /** Menerapkan step secara atomik, setara perintah cmd/test di firmware. */
  public startRun(plan: RunPlan, runId: number) {
    this.resetPidInternalState();
    this.mode = plan.mode;
    this.motorOn = true;
    this.disturbanceActive = false;
    if (plan.gains) this.pid = { ...this.pid, ...plan.gains };
    if (plan.mode === 'PID' && plan.setpointRpm !== null) {
      this.pid.setpointRpm = plan.setpointRpm;
    }
    this.pid.sampleTimeMs = plan.sampleTimeMs;
    if (plan.dutyPct !== null) this.manualDutyPct = plan.dutyPct;
    this.loadFactor = 1 + (Math.random() - 0.5) * 0.03;
    this.runId = runId;
    this.runStartSec = this.elapsedSec;
    this.stepPending = true; // uji memakai step murni, tanpa landai
  }

  public stopRun() {
    this.runId = 0;
    this.setMotorState(false, this.dir);
  }

  public resetAll() {
    this.elapsedSec = 0;
    this.pointId = 0;
    this.trueRpm = 0;
    this.internalDriveRpm = 0;
    this.measuredRpm = 0;
    this.encoderRemainder = 0;
    this.lastDeltaCounts = 0;
    this.currentDutyPct = 0;
    this.runId = 0;
    this.resetPidInternalState();
  }

  public step(dtSec: number): TelemetryPoint {
    const substeps = Math.max(1, Math.round(dtSec / PLANT_STEP_SEC));
    const h = dtSec / substeps;
    const tsSec = Math.max(0.01, this.pid.sampleTimeMs / 1000);

    for (let i = 0; i < substeps; i++) {
      this.elapsedSec += h;
      this.timeSinceLastPidSec += h;

      const countsPerSec = (this.trueRpm / 60) * ENCODER_CPR;
      this.encoderRemainder += countsPerSec * h;

      if (this.timeSinceLastPidSec >= tsSec - 1e-6) {
        const actualDt = this.timeSinceLastPidSec;
        this.timeSinceLastPidSec = 0;

        const integerCounts = Math.floor(this.encoderRemainder);
        this.encoderRemainder -= integerCounts;
        this.lastDeltaCounts = integerCounts;
        this.encoderTotal += integerCounts;

        // RPM dari jendela minimal 50 ms, sama seperti firmware
        this.rpmHist.push([this.elapsedSec, this.encoderTotal]);
        while (this.rpmHist.length > 2 && this.elapsedSec - this.rpmHist[1][0] >= 0.05 - 1e-6) {
          this.rpmHist.shift();
        }
        const [t0, c0] = this.rpmHist[0];
        const span = this.elapsedSec - t0;
        const quantizedRpm =
          this.rpmHist.length > 1 && span > 0
            ? (60 * (this.encoderTotal - c0)) / (ENCODER_CPR * span)
            : (60 * integerCounts) / (ENCODER_CPR * actualDt);
        const jitter =
          this.trueRpm > 5 ? Math.sin(this.elapsedSec * 37) * 0.4 : 0;
        this.measuredRpm = Math.max(0, quantizedRpm + jitter);

        if (!this.motorOn || this.mode !== 'PID') {
          this.spEff = this.measuredRpm;
        } else if (this.stepPending || this.pid.rampRpmPerSec <= 0) {
          this.spEff = this.pid.setpointRpm;
        } else {
          const maxStep = this.pid.rampRpmPerSec * actualDt;
          this.spEff += Math.max(-maxStep, Math.min(maxStep, this.pid.setpointRpm - this.spEff));
        }
        this.stepPending = false;

        if (!this.motorOn) {
          this.currentDutyPct = 0;
          this.lastPTerm = 0;
          this.lastITerm = 0;
          this.lastDTerm = 0;
        } else if (this.mode === 'STEP_DUTY') {
          this.currentDutyPct = this.manualDutyPct;
          this.lastPTerm = 0;
          this.lastITerm = 0;
          this.lastDTerm = 0;
        } else {
          const error = this.spEff - this.measuredRpm;
          // Cegah lonjakan derivatif semu pada sampel pertama setelah reset
          if (this.pidFirstSample) {
            this.prevRpm = this.measuredRpm;
            this.pidFirstSample = false;
          }
          const ff =
            this.pid.ffSlope > 0.01 && this.spEff > 0
              ? Math.max(0, Math.min(100, this.pid.ffOffset + this.spEff / this.pid.ffSlope))
              : 0;
          const pTerm = this.pid.kp * error;

          // Derivatif dari pengukuran: perubahan setpoint tidak menimbulkan lonjakan
          const rawDeriv = -(this.measuredRpm - this.prevRpm) / actualDt;
          const alpha = actualDt / (0.015 + actualDt);
          this.filteredDerivative =
            alpha * rawDeriv + (1 - alpha) * this.filteredDerivative;
          const dTerm = this.pid.kd * this.filteredDerivative;

          const candidateOutput = ff + pTerm + this.integralTerm + dTerm;
          const saturatingHigh = candidateOutput >= 100 && error > 0;
          const saturatingLow = candidateOutput <= 0 && error < 0;

          if (!saturatingHigh && !saturatingLow) {
            this.integralTerm += this.pid.ki * error * actualDt;
            this.integralTerm = Math.max(-60, Math.min(100, this.integralTerm));
          }

          const rawOut = ff + pTerm + this.integralTerm + dTerm;
          this.currentDutyPct = Math.max(0, Math.min(100, rawOut));
          this.prevRpm = this.measuredRpm;

          this.lastPTerm = pTerm;
          this.lastITerm = this.integralTerm;
          this.lastDTerm = dTerm;
        }
      }

      const effectiveDuty = this.motorOn ? this.currentDutyPct : 0;
      const targetSteadyRpm =
        dutyToSteadyRpm(effectiveDuty, this.disturbanceActive) * this.loadFactor;

      this.internalDriveRpm +=
        ((targetSteadyRpm - this.internalDriveRpm) / TAU_ELEC_SEC) * h;
      const effectiveTauMech = this.motorOn ? TAU_MECH_SEC : TAU_MECH_SEC * 1.45;
      this.trueRpm +=
        ((this.internalDriveRpm - this.trueRpm) / effectiveTauMech) * h;
      if (this.trueRpm < 0.05 && !this.motorOn) {
        this.trueRpm = 0;
      }
    }

    const pwmRaw = this.motorOn
      ? Math.round((this.currentDutyPct / 100) * 255)
      : 0;
    const rpwmRaw = this.motorOn && this.dir === 'CW' ? pwmRaw : 0;
    const lpwmRaw = this.motorOn && this.dir === 'CCW' ? pwmRaw : 0;

    // Realistic current curve aligned with Rated 0.45A (450mA) and Stall 1.3A (1300mA)
    const loadRatio = pwmRaw / 255;
    const disturbanceCurrent = this.disturbanceActive && this.motorOn ? 320 : 0;
    const currentMa = this.motorOn
      ? Math.min(1300, Math.round(90 + loadRatio * 360 + disturbanceCurrent))
      : 0;
    const busVoltageV = Number(
      (12.02 - (currentMa / 1000) * 0.12).toFixed(2)
    );

    this.pointId += 1;

    return {
      id: this.pointId,
      elapsedSec: Number(this.elapsedSec.toFixed(3)),
      timestampMs: Date.now(),
      mode: this.mode,
      motorOn: this.motorOn,
      dir: this.dir,
      enableHigh: this.motorOn,
      setpointRpm: this.mode === 'PID' ? Number(this.spEff.toFixed(1)) : 0,
      actualRpm: Number(this.measuredRpm.toFixed(1)),
      trueRpm: Number(this.trueRpm.toFixed(1)),
      pwmDutyPct: Number(this.currentDutyPct.toFixed(1)),
      pwmRaw,
      rpwmRaw,
      lpwmRaw,
      errorRpm: Number(
        (this.mode === 'PID'
          ? this.spEff - this.measuredRpm
          : 0
        ).toFixed(1)
      ),
      pTerm: Number(this.lastPTerm.toFixed(1)),
      iTerm: Number(this.lastITerm.toFixed(1)),
      dTerm: Number(this.lastDTerm.toFixed(1)),
      sampleTimeMs: this.pid.sampleTimeMs,
      kp: this.pid.kp,
      ki: this.pid.ki,
      kd: this.pid.kd,
      disturbanceActive: this.disturbanceActive,
      busVoltageV,
      currentMa,
      encoderCountsDelta: this.lastDeltaCounts,
      experimentNo: this.experimentNo,
      runId: this.runId,
      runMs: this.runId ? Math.round((this.elapsedSec - this.runStartSec) * 1000) : 0,
      encoderTotal: this.encoderTotal,
      cpr: ENCODER_CPR,
      targetRpm: this.pid.setpointRpm,
      rampRpmPerSec: this.pid.rampRpmPerSec,
      ffSlope: this.pid.ffSlope,
      ffOffset: this.pid.ffOffset,
    };
  }
}

export function generateTsComparison(
  kp: number,
  ki: number,
  kd: number,
  setpointRpm: number,
  bandPct: SettlingBandPct,
  reference: MetricReference,
  durationSec = 7
): {
  series: TsComparisonSeriesPoint[];
  summaries: TsComparisonSummary[];
} {
  const sampleTimes = [
    { ms: 10, label: 'Ts = 10 ms', color: '#f87171' },
    { ms: 50, label: 'Ts = 50 ms', color: '#4ade80' },
    { ms: 150, label: 'Ts = 150 ms', color: '#fbbf24' },
    { ms: 300, label: 'Ts = 300 ms', color: '#c084fc' },
  ];

  const dtPlot = 0.05;
  const totalSteps = Math.round(durationSec / dtPlot);

  const perTsTrajectories: Record<number, StepWindowPoint[]> = {};
  const summaries: TsComparisonSummary[] = [];

  for (const cfg of sampleTimes) {
    const sim = new MotorPidSimulator();
    sim.setMotorState(true, 'CW');
    sim.setMode('PID');
    sim.setPidParameters({
      kp,
      ki,
      kd,
      setpointRpm,
      sampleTimeMs: cfg.ms,
    });

    const traj: StepWindowPoint[] = [
      { timeSec: 0, actualRpm: 0, setpointRpm, pwmDutyPct: 0 },
    ];
    for (let k = 1; k <= totalSteps; k++) {
      const pt = sim.step(dtPlot);
      traj.push({
        timeSec: Number((k * dtPlot).toFixed(2)),
        actualRpm: pt.actualRpm,
        setpointRpm,
        pwmDutyPct: pt.pwmDutyPct,
      });
    }
    perTsTrajectories[cfg.ms] = traj;

    const metrics = computeTransientMetrics(traj, setpointRpm, 0, bandPct, reference);

    const quantStepRpm = Number(
      (60 / (ENCODER_CPR * (cfg.ms / 1000))).toFixed(2)
    );

    const tail = traj.slice(-Math.floor(traj.length * 0.3));
    const maxTail = Math.max(...tail.map((p) => p.actualRpm));
    const minTail = Math.min(...tail.map((p) => p.actualRpm));
    const rippleRpm = Number((maxTail - minTail).toFixed(1));

    let verdict: TsComparisonSummary['verdict'] = 'Optimal';
    if (cfg.ms <= 15 && (quantStepRpm > 3 || rippleRpm > 7)) {
      verdict = 'Terlalu Cepat (Noise D)';
    } else if (
      !metrics.settled ||
      (metrics.mpPct !== null && metrics.mpPct > 28) ||
      rippleRpm > 18
    ) {
      verdict = 'Osilasi / Tidak Stabil';
    } else if (cfg.ms >= 150) {
      verdict = 'Lambat (Phase Lag)';
    }

    summaries.push({
      sampleTimeMs: cfg.ms,
      label: cfg.label,
      color: cfg.color,
      trSec: metrics.trSec,
      tsSec: metrics.tsSec,
      mpPct: metrics.mpPct,
      essRpm: metrics.essRpm,
      quantizationStepRpm: quantStepRpm,
      rippleRpm,
      verdict,
    });
  }

  const series: TsComparisonSeriesPoint[] = [];
  for (let k = 0; k <= totalSteps; k++) {
    series.push({
      timeSec: Number((k * dtPlot).toFixed(2)),
      setpointRpm,
      ts10: perTsTrajectories[10][k].actualRpm,
      ts50: perTsTrajectories[50][k].actualRpm,
      ts150: perTsTrajectories[150][k].actualRpm,
      ts300: perTsTrajectories[300][k].actualRpm,
    });
  }

  return { series, summaries };
}
