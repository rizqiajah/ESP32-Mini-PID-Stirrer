export type ControlMode = 'PID' | 'STEP_DUTY';
export type MotorDirection = 'CW' | 'CCW';
export type DataSourceMode = 'DUMMY' | 'MQTT';
export type SettlingBandPct = 2 | 5;
export type ActiveTab =
  | 'overview'
  | 'step-duty'
  | 'pid'
  | 'report-tests'
  | 'ts-analysis'
  | 'connection';

export interface MotorSpec {
  model: string;
  voltageV: number;
  maxRpm: number;
  reductionRatio: string;
  ratedCurrentA: number;
  stallCurrentA: number;
  ratedTorqueKgCm: number;
  stallTorqueKgCm: number;
  encoderCpr: number;
}

export const JGA25_370_SPEC: MotorSpec = {
  model: 'JGA25-370 12V',
  voltageV: 12,
  maxRpm: 220, // sesuai label motor: JGA25-370 12 V 220 RPM
  reductionRatio: '21.3 : 1',
  ratedCurrentA: 0.45,
  stallCurrentA: 1.3,
  ratedTorqueKgCm: 0.5,
  stallTorqueKgCm: 1.7,
  // 11 PPR * 21.3 * 4 (quadrature). Rasio 21.3 lazimnya milik varian 280 RPM,
  // jadi pastikan lewat kalibrasi CPR di halaman Koneksi ESP32.
  encoderCpr: 937.2,
};

export interface ActivityLogEntry {
  id: string;
  timeStr: string;
  message: string;
  level: 'info' | 'success' | 'warning';
}

export interface GpioPinConfig {
  rpwmPin: number;
  lpwmPin: number;
  rEnPin: number;
  lEnPin: number;
  encoderAPin: number;
  encoderBPin: number;
  pwmFreqHz: number;
  pwmResolutionBits: number;
}

export const HARDWARE_GPIO_CONFIG: GpioPinConfig = {
  rpwmPin: 25,
  lpwmPin: 26,
  rEnPin: 27,
  lEnPin: 27,
  encoderAPin: 32,
  encoderBPin: 33,
  pwmFreqHz: 1000,
  pwmResolutionBits: 8,
};

export interface PidParameters {
  kp: number;
  ki: number;
  kd: number;
  setpointRpm: number;
  sampleTimeMs: number;
  /** Laju perubahan setpoint manual (RPM/s). 0 = langsung. Uji step selalu memakai step murni. */
  rampRpmPerSec: number;
  /** Feedforward: RPM per % duty dari uji open-loop. 0 = feedforward mati. */
  ffSlope: number;
  /** Feedforward: duty (%) saat RPM nol (deadzone). */
  ffOffset: number;
}

export interface StepDutyConfig {
  manualDutyPct: number;
  baseDutyPct: number;
  stepTargetDutyPct: number;
}

export interface TelemetryPoint {
  id: number;
  elapsedSec: number;
  timestampMs: number;
  mode: ControlMode;
  motorOn: boolean;
  dir: MotorDirection;
  enableHigh: boolean;
  setpointRpm: number;
  actualRpm: number;
  trueRpm: number;
  pwmDutyPct: number;
  pwmRaw: number;
  rpwmRaw: number;
  lpwmRaw: number;
  errorRpm: number;
  pTerm: number;
  iTerm: number;
  dTerm: number;
  sampleTimeMs: number;
  kp: number;
  ki: number;
  kd: number;
  disturbanceActive: boolean;
  busVoltageV: number;
  /** null bila tidak ada sensor arus (ESP32 saat ini tidak mengukurnya). */
  currentMa: number | null;
  encoderCountsDelta: number;
  experimentNo: number;
  /** Id pengujian yang sedang berjalan di perangkat (0 = tidak ada). */
  runId: number;
  /** Waktu sejak step diterapkan, menurut jam perangkat (ms). */
  runMs: number;
  /** Hitungan encoder kumulatif, untuk kalibrasi CPR. */
  encoderTotal: number | null;
  cpr: number | null;
  /** Setpoint yang diminta; setpointRpm adalah setpoint efektif (bisa sedang dilandaikan). */
  targetRpm: number;
  /** Pengaturan aktif di perangkat; null bila firmware lama tidak mengirimnya. */
  rampRpmPerSec: number | null;
  ffSlope: number | null;
  ffOffset: number | null;
}

export interface TransientMetrics {
  hasStep: boolean;
  targetRpm: number;
  initialRpm: number;
  tdSec: number | null;
  trSec: number | null;
  tpSec: number | null;
  tsSec: number | null;
  mpPct: number | null;
  essRpm: number | null;
  essPct: number | null;
  finalRpm: number | null;
  peakRpm: number | null;
  settled: boolean;
  bandPct: SettlingBandPct;
}

export interface OpenLoopMetrics {
  hasStep: boolean;
  baseDutyPct: number;
  targetDutyPct: number;
  initialRpm: number;
  steadyRpm: number | null;
  tauSec: number | null;
  staticGain: number | null;
}

/** Acuan Td/Tr/Ts/Mp: nilai akhir respons c(∞) atau setpoint. ess selalu terhadap setpoint. */
export type MetricReference = 'final' | 'setpoint';

export type RunKind =
  | 'linearity' // 3.2 tabel PWM vs RPM, key = duty
  | 'openloop' // 3.2 step response open-loop
  | 'variant' // 3.3 perbandingan, key = openLoop | var1 | var2 | var3
  | 'ultimate' // 3.3.1 pencarian Ku & Pu
  | 'repeat' // 3.4 repetisi PID optimal
  | 'disturbance' // 3.5 uji gangguan
  | 'pidlive'; // uji step PID cepat (tidak masuk tabel laporan)

export interface RunPoint {
  t: number; // detik sejak step
  rpm: number;
  duty: number;
  dist: boolean;
}

export interface RunPlan {
  kind: RunKind;
  key: string;
  label: string;
  mode: ControlMode;
  /** Duty step untuk open-loop. */
  dutyPct: number | null;
  /** Duty awal sebelum step (0 = mulai dari diam). */
  baseDutyPct: number;
  /** Setpoint PID, atau target pembanding ess untuk open-loop. */
  setpointRpm: number | null;
  gains: { kp: number; ki: number; kd: number } | null;
  sampleTimeMs: number;
  durationSec: number;
}

export interface RunRecord extends RunPlan {
  id: string;
  source: DataSourceMode;
  startedAt: number;
  initialRpm: number;
  points: RunPoint[];
  /** true bila titik dicatat manual dari telemetri live, bukan dari step. */
  manual?: boolean;
  /** CPR encoder yang aktif di ESP32 saat data diukur (hanya sumber ESP32). */
  cpr?: number | null;
}

export type VariantKey = 'var1' | 'var2' | 'var3';

export interface TuningVariant {
  name: string;
  kp: number;
  ki: number;
  kd: number;
}

export type TuningVariants = Record<VariantKey, TuningVariant>;

export interface DisturbanceMetrics {
  hasDisturbance: boolean;
  startSec: number | null;
  releaseSec: number | null;
  recoveryTimeSec: number | null;
  maxDeviationPct: number | null;
  extremeRpm: number | null;
  recovered: boolean;
  /** RPM sudah di dalam pita sesaat sebelum gangguan. */
  steadyBefore: boolean;
}

export interface TsComparisonSeriesPoint {
  timeSec: number;
  setpointRpm: number;
  ts10: number;
  ts50: number;
  ts150: number;
  ts300: number;
}

export interface TsComparisonSummary {
  sampleTimeMs: number;
  label: string;
  color: string;
  trSec: number | null;
  tsSec: number | null;
  mpPct: number | null;
  essRpm: number | null;
  quantizationStepRpm: number;
  rippleRpm: number;
  verdict: 'Terlalu Cepat (Noise D)' | 'Optimal' | 'Lambat (Phase Lag)' | 'Osilasi / Tidak Stabil';
}

export interface MqttConnectionConfig {
  brokerUrl: string;
  clientId: string;
  topicPrefix: string;
  username: string;
  password: string;
}

export type MqttStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface MqttLogEntry {
  id: string;
  timeStr: string;
  direction: 'PUB' | 'SUB' | 'SYS';
  topic: string;
  payload: string;
}
