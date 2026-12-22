import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActiveTab,
  ActivityLogEntry,
  ControlMode,
  DataSourceMode,
  MetricReference,
  MotorDirection,
  MqttConnectionConfig,
  MqttLogEntry,
  MqttStatus,
  PidParameters,
  RunPlan,
  SettlingBandPct,
  StepDutyConfig,
  TelemetryPoint,
  TuningVariants,
} from './types/telemetry';
import { DEFAULT_VARIANTS, MotorPidSimulator } from './simulation/motorPidEngine';
import {
  computeOpenLoopMetrics,
  computeTransientMetrics,
  extractStepWindow,
  tailMean,
  toWindow,
} from './simulation/metrics';
import { ExperimentRunner, RunnerView } from './experiments/runner';
import { fitLinearity } from './simulation/tuning';
import { checkFullDuty, staleCprRuns } from './simulation/cprCheck';
import { clearPersistedState, usePersistentState, useRunStore } from './experiments/store';
import { DEFAULT_MQTT_CONFIG, OLD_DEFAULT_BROKERS, PengadukMqttClient } from './services/mqttService';
import { exportTelemetryToCsv } from './utils/csvExport';
import { Sidebar } from './components/Sidebar';
import { HeaderBar } from './components/HeaderBar';
import { OverviewView } from './components/OverviewView';
import { RunBanner } from './components/RunBanner';
import { ResetDialog } from './components/ResetDialog';
import { LabProps, SimulationNotice } from './components/ui';

const PidClosedLoopView = lazy(() =>
  import('./components/PidClosedLoopView').then((m) => ({ default: m.PidClosedLoopView }))
);
const TuningReport = lazy(() =>
  import('./components/TuningReport').then((m) => ({ default: m.TuningReport }))
);
const StepDutyView = lazy(() =>
  import('./components/StepDutyView').then((m) => ({ default: m.StepDutyView }))
);
const OpenLoopReport = lazy(() =>
  import('./components/OpenLoopReport').then((m) => ({ default: m.OpenLoopReport }))
);
const ReportTestsView = lazy(() =>
  import('./components/ReportTestsView').then((m) => ({ default: m.ReportTestsView }))
);
const TsAnalysisView = lazy(() =>
  import('./components/TsAnalysisView').then((m) => ({ default: m.TsAnalysisView }))
);
const ConnectionView = lazy(() =>
  import('./components/ConnectionView').then((m) => ({ default: m.ConnectionView }))
);

const TICK_MS = 50; // telemetri 20 Hz
const FLUSH_MS = 100; // tampilan diperbarui 10 Hz agar grafik tetap ringan
const MAX_HISTORY_POINTS = 400;
const STALE_MS = 2000;
/** Selama ini setelah perintah dikirim, telemetri lama tidak menimpa tombol di layar. */
const COMMAND_GRACE_MS = 1000;

function nowTimeStr() {
  return new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

const newId = () => `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

const INITIAL_PID: PidParameters = {
  kp: DEFAULT_VARIANTS.var3.kp,
  ki: DEFAULT_VARIANTS.var3.ki,
  kd: DEFAULT_VARIANTS.var3.kd,
  setpointRpm: 160,
  sampleTimeMs: 50,
  rampRpmPerSec: 100,
  ffSlope: 0,
  ffOffset: 0,
};
/** Di atas ini data dianggap tertinggal dan pengguna diberi peringatan. */
export const LAG_WARN_MS = 1000;

const INITIAL_STEP: StepDutyConfig = { manualDutyPct: 50, baseDutyPct: 0, stepTargetDutyPct: 65 };
const INITIAL_CONNECTION = {
  brokerUrl: DEFAULT_MQTT_CONFIG.brokerUrl,
  topicPrefix: DEFAULT_MQTT_CONFIG.topicPrefix,
  username: '',
};

const EMPTY_POINT: TelemetryPoint = {
  id: 0,
  elapsedSec: 0,
  timestampMs: 0,
  mode: 'PID',
  motorOn: false,
  dir: 'CW',
  enableHigh: false,
  setpointRpm: 0,
  actualRpm: 0,
  trueRpm: 0,
  pwmDutyPct: 0,
  pwmRaw: 0,
  rpwmRaw: 0,
  lpwmRaw: 0,
  errorRpm: 0,
  pTerm: 0,
  iTerm: 0,
  dTerm: 0,
  sampleTimeMs: 50,
  kp: 0,
  ki: 0,
  kd: 0,
  disturbanceActive: false,
  busVoltageV: 12,
  currentMa: null,
  encoderCountsDelta: 0,
  experimentNo: 1,
  runId: 0,
  runMs: 0,
  encoderTotal: null,
  cpr: null,
  targetRpm: 0,
  rampRpmPerSec: null,
  ffSlope: null,
  ffOffset: null,
};

const IDLE_RUNNER: RunnerView = { phase: 'idle', plan: null, index: 0, total: 0, tSec: 0, points: [] };

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [source, setSource] = usePersistentState<DataSourceMode>('source', 'DUMMY');
  const [savedConfig, setSavedConfig] = usePersistentState('mqtt', INITIAL_CONNECTION);
  // Browser yang pernah memakai alamat bawaan lama dipindah ke broker EMQX
  useEffect(() => {
    if (OLD_DEFAULT_BROKERS.includes(savedConfig.brokerUrl)) {
      setSavedConfig((c) => ({ ...c, brokerUrl: DEFAULT_MQTT_CONFIG.brokerUrl }));
    }
  }, [savedConfig.brokerUrl, setSavedConfig]);
  // Password sengaja tidak ditulis ke localStorage
  const [password, setPassword] = useState('');
  const [connectNonce, setConnectNonce] = useState(0);
  const mqttConfig = useMemo<MqttConnectionConfig>(
    () => ({ ...savedConfig, password, clientId: DEFAULT_MQTT_CONFIG.clientId }),
    [savedConfig, password]
  );

  const [storedPid, setPid] = usePersistentState<PidParameters>('pid', INITIAL_PID);
  // Data dari versi lama belum punya ramp & feedforward; lengkapi dengan nilai awal
  const pid = useMemo(() => ({ ...INITIAL_PID, ...storedPid }), [storedPid]);
  const [variants, setVariants] = usePersistentState<TuningVariants>('variants', DEFAULT_VARIANTS);
  const [bandPct, setBandPct] = usePersistentState<SettlingBandPct>('band', 2);
  const [reference, setReference] = usePersistentState<MetricReference>('reference', 'final');
  const { runs, addRun, removeRuns, saveFailed } = useRunStore();

  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [runnerView, setRunnerView] = useState<RunnerView>(IDLE_RUNNER);
  const [motorOn, setMotorOn] = useState(false);
  const [dir, setDir] = useState<MotorDirection>('CW');
  const [mode, setMode] = useState<ControlMode>('PID');
  const [stepConfig, setStepConfig] = useState<StepDutyConfig>(INITIAL_STEP);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const [toast, setToast] = useState<{ text: string; warn: boolean } | null>(null);
  const [disturbanceActive, setDisturbanceActive] = useState(false);
  const [mqttStatus, setMqttStatus] = useState<{ status: MqttStatus; detail: string }>({
    status: 'disconnected',
    detail: '',
  });
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [telemetryFresh, setTelemetryFresh] = useState(false);
  const [mqttLog, setMqttLog] = useState<MqttLogEntry[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [pidStepWindow, setPidStepWindow] = useState({
    startSec: null as number | null,
    initialRpm: 0,
    targetRpm: 160,
  });
  const [openLoopStepWindow, setOpenLoopStepWindow] = useState({
    startSec: null as number | null,
    initialRpm: 0,
    baseDuty: 0,
    targetDuty: 65,
  });

  const addLog = useCallback((message: string, level: ActivityLogEntry['level'] = 'info') => {
    setActivityLogs((prev) => [
      { id: newId(), timeStr: nowTimeStr(), message, level },
      ...prev.slice(0, 19),
    ]);
  }, []);

  // Objek berumur panjang; state terbaru dibaca lewat `ui` agar callback tidak basi
  const [sim] = useState(() => new MotorPidSimulator());
  const [client] = useState(() => new PengadukMqttClient());
  const ui = useRef({ source, dir, pid, motorOn, mode });
  ui.current = { source, dir, pid, motorOn, mode };
  const pending = useRef<TelemetryPoint[]>([]);
  const lastPoint = useRef<TelemetryPoint>(EMPTY_POINT);
  const lastRxMs = useRef(0);
  /** Selisih jam terkecil (terima - jam ESP32); keterlambatan = selisih saat ini - nilai ini. */
  const clockOffsetMs = useRef<number | null>(null);
  const lagMs = useRef(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const lastCommandMs = useRef(0);
  const adoptDevice = useRef(false);

  /** Satu pintu perintah: diteruskan ke simulator atau ESP32 sesuai sumber data aktif. */
  const link = useMemo(() => {
    const live = () => {
      lastCommandMs.current = Date.now();
      return ui.current.source === 'MQTT';
    };
    return {
      motor: (on: boolean, d: MotorDirection) =>
        live() ? void client.sendMotorCommand(on, d) : sim.setMotorState(on, d),
      mode: (m: ControlMode) => (live() ? void client.sendModeCommand(m) : sim.setMode(m)),
      pid: (p: PidParameters) => (live() ? client.sendPidCommand(p) : sim.setPidParameters(p)),
      duty: (d: number) => (live() ? client.sendStepDutyCommand(d) : sim.setManualDutyPct(d)),
      disturbance: (a: boolean) =>
        live() ? void client.sendDisturbanceCommand(a) : sim.setDisturbance(a),
      startRun: (plan: RunPlan, id: number) =>
        live() ? void client.sendTestStart(plan, id) : sim.startRun(plan, id),
      stopRun: () => (live() ? void client.sendTestStop() : sim.stopRun()),
    };
  }, [client, sim]);

  const [runner] = useState(
    () =>
      new ExperimentRunner(
        {
          source: () => ui.current.source,
          stopMotor: () => {
            link.stopRun();
            setMotorOn(false);
            setDisturbanceActive(false);
          },
          holdDuty: (duty) => {
            link.mode('STEP_DUTY');
            link.duty(duty);
            link.motor(true, ui.current.dir);
            setMode('STEP_DUTY');
            setMotorOn(true);
          },
          startRun: (plan, id) => {
            link.startRun(plan, id);
            setMode(plan.mode);
            setMotorOn(true);
          },
        },
        {
          onStart: (plan, pt, initialRpm) => {
            const startSec = pt.elapsedSec - pt.runMs / 1000;
            if (plan.mode === 'PID') {
              setPidStepWindow({ startSec, initialRpm, targetRpm: plan.setpointRpm ?? 0 });
            } else {
              setOpenLoopStepWindow({
                startSec,
                initialRpm,
                baseDuty: plan.baseDutyPct,
                targetDuty: plan.dutyPct ?? 0,
              });
              setStepConfig((prev) => ({ ...prev, manualDutyPct: plan.dutyPct ?? 0 }));
            }
          },
          onRecord: (run) => {
            addRun(run.source === 'MQTT' ? { ...run, cpr: lastPoint.current.cpr } : run);
            addLog(`${run.label}: data tersimpan`, 'success');
          },
          onFinish: () => {
            // Kembalikan gain kontroler ke nilai yang tampil di panel live
            link.pid(ui.current.pid);
            addLog('Pengujian selesai, motor dimatikan', 'success');
          },
          onAbort: (reason) => {
            link.pid(ui.current.pid);
            addLog(`Pengujian dibatalkan: ${reason}`, 'warning');
          },
        }
      )
  );

  const ingest = useCallback(
    (pt: TelemetryPoint) => {
      lastPoint.current = pt;
      pending.current.push(pt);
      runner.feed(pt);
    },
    [runner]
  );

  // Pembaruan layar digabung; pengolahan data uji tetap per sampel di runner.feed
  useEffect(() => {
    let wasActive = false;
    const timer = window.setInterval(() => {
      if (ui.current.source === 'MQTT') {
        const fresh = Date.now() - lastRxMs.current < STALE_MS;
        setTelemetryFresh(fresh);
        const lag = fresh ? Math.round(lagMs.current / 50) * 50 : null;
        setLatencyMs((prev) => (prev === lag ? prev : lag));
        if (!fresh && runner.active && Date.now() - lastRxMs.current > STALE_MS * 2) {
          runner.abort('Telemetri ESP32 terputus');
        }
      }
      if (runner.active || wasActive) {
        const v = runner.view();
        setRunnerView({ ...v, points: v.points.slice() });
      }
      wasActive = runner.active;
      if (pending.current.length === 0) return;
      const batch = pending.current;
      pending.current = [];
      setHistory((prev) => [...prev, ...batch].slice(-MAX_HISTORY_POINTS));
    }, FLUSH_MS);
    return () => window.clearInterval(timer);
  }, [runner]);

  const clearLive = useCallback(() => {
    pending.current = [];
    lastPoint.current = EMPTY_POINT;
    clockOffsetMs.current = null;
    lagMs.current = 0;
    setLatencyMs(null);
    setHistory([]);
    setPidStepWindow((w) => ({ ...w, startSec: null }));
    setOpenLoopStepWindow((w) => ({ ...w, startSec: null }));
  }, []);

  // Sumber simulasi
  useEffect(() => {
    if (source !== 'DUMMY') return;
    clearLive();
    sim.resetAll();
    sim.setMode('PID');
    sim.setPidParameters(ui.current.pid);
    sim.setDisturbance(false);
    sim.setMotorState(true, ui.current.dir);
    setMode('PID');
    setMotorOn(true);
    setDisturbanceActive(false);
    setPidStepWindow({ startSec: 0, initialRpm: 0, targetRpm: ui.current.pid.setpointRpm });
    const timer = window.setInterval(() => ingest(sim.step(TICK_MS / 1000)), TICK_MS);
    return () => window.clearInterval(timer);
  }, [source, sim, ingest, clearLive]);

  // Sumber ESP32 lewat MQTT
  useEffect(() => {
    if (source !== 'MQTT') return;
    clearLive();
    lastRxMs.current = 0;
    adoptDevice.current = true;
    setMotorOn(false);
    setDisturbanceActive(false);
    setDeviceOnline(false);

    void client.connect(mqttConfig, {
      onStatusChange: (status, detail = '') => {
        setMqttStatus({ status, detail });
        if (status !== 'connected') setDeviceOnline(false);
      },
      onDeviceStatus: (online) => {
        setDeviceOnline(online);
        if (online) adoptDevice.current = true;
        addLog(online ? 'ESP32 online' : 'ESP32 offline', online ? 'success' : 'warning');
      },
      onLog: (direction, topic, payload) =>
        setMqttLog((prev) => [
          { id: newId(), timeStr: nowTimeStr(), direction, topic, payload },
          ...prev.slice(0, 49),
        ]),
      onTelemetry: (pt) => {
        lastRxMs.current = Date.now();
        // Jam ESP32 dan jam browser berbeda; yang diukur adalah tambahan tunda di atas
        // tunda terkecil yang pernah terlihat. Sampel terakhir dalam satu kiriman = terbaru.
        const skew = pt.timestampMs - pt.elapsedSec * 1000;
        if (clockOffsetMs.current === null || skew < clockOffsetMs.current) clockOffsetMs.current = skew;
        lagMs.current = skew - clockOffsetMs.current;
        setDeviceOnline(true);
        if (pt.elapsedSec < lastPoint.current.elapsedSec - 1) {
          // Jam perangkat mundur = ESP32 baru saja restart
          runner.abort('ESP32 restart');
          clearLive();
          adoptDevice.current = true;
        }
        if (adoptDevice.current && !runner.active) {
          // Tampilkan parameter yang benar-benar aktif di perangkat
          adoptDevice.current = false;
          setPid((prev) => ({
            ...INITIAL_PID,
            ...prev,
            kp: Number(pt.kp.toFixed(4)),
            ki: Number(pt.ki.toFixed(4)),
            kd: Number(pt.kd.toFixed(5)),
            setpointRpm: pt.targetRpm,
            sampleTimeMs: pt.sampleTimeMs,
            ...(pt.rampRpmPerSec !== null ? { rampRpmPerSec: pt.rampRpmPerSec } : {}),
            ...(pt.ffSlope !== null ? { ffSlope: pt.ffSlope } : {}),
            ...(pt.ffOffset !== null ? { ffOffset: pt.ffOffset } : {}),
          }));
        }
        if (Date.now() - lastCommandMs.current > COMMAND_GRACE_MS) {
          if (pt.motorOn !== ui.current.motorOn) setMotorOn(pt.motorOn);
          if (pt.mode !== ui.current.mode) setMode(pt.mode);
          if (pt.dir !== ui.current.dir) setDir(pt.dir);
          setDisturbanceActive(pt.disturbanceActive);
        }
        ingest(pt);
      },
    });
    return () => {
      // Jangan tinggalkan motor berputar tanpa pengawasan saat koneksi dilepas
      if (runner.active) runner.abort('Sumber data diganti');
      if (lastPoint.current.motorOn) client.sendMotorCommand(false, ui.current.dir);
      client.disconnect();
      setTelemetryFresh(false);
      setDeviceOnline(false);
    };
    // connectNonce memaksa sambung ulang walaupun konfigurasi tidak berubah
  }, [source, mqttConfig, connectNonce, client, runner, ingest, clearLive, addLog, setPid]);

  const latest = history[history.length - 1] ?? EMPTY_POINT;
  const testing = runnerView.phase !== 'idle';
  const blocked = testing
    ? 'Pengujian lain sedang berjalan'
    : source === 'MQTT' && !telemetryFresh
    ? 'ESP32 belum mengirim telemetri'
    : null;

  const transientMetrics = useMemo(
    () =>
      computeTransientMetrics(
        extractStepWindow(history, pidStepWindow.startSec),
        pidStepWindow.targetRpm,
        pidStepWindow.initialRpm,
        bandPct,
        reference
      ),
    [history, pidStepWindow, bandPct, reference]
  );
  const openLoopMetrics = useMemo(
    () =>
      computeOpenLoopMetrics(
        extractStepWindow(history, openLoopStepWindow.startSec),
        openLoopStepWindow.baseDuty,
        openLoopStepWindow.targetDuty,
        openLoopStepWindow.initialRpm
      ),
    [history, openLoopStepWindow]
  );

  /** Kontrol manual dikunci selama pengujian agar data tidak tercampur. */
  const manualAllowed = useCallback(() => {
    if (!runner.active) return true;
    addLog('Kontrol manual dikunci selama pengujian', 'warning');
    return false;
  }, [runner, addLog]);

  const markPidStep = useCallback((targetRpm: number) => {
    setPidStepWindow({
      startSec: lastPoint.current.elapsedSec,
      initialRpm: lastPoint.current.actualRpm,
      targetRpm,
    });
  }, []);

  const handleToggleMotor = useCallback(() => {
    if (runner.active) {
      runner.abort('Motor dimatikan pengguna');
      return;
    }
    const nextOn = !motorOn;
    setMotorOn(nextOn);
    link.motor(nextOn, dir);
    addLog(nextOn ? `Motor DC dinyalakan (${dir})` : 'Motor DC dimatikan', nextOn ? 'success' : 'warning');
    if (nextOn && mode === 'PID') markPidStep(pid.setpointRpm);
  }, [runner, motorOn, dir, mode, pid.setpointRpm, link, addLog, markPidStep]);

  const handleEmergencyStop = useCallback(() => {
    runner.abort('E-STOP');
    setMotorOn(false);
    setDisturbanceActive(false);
    link.motor(false, dir);
    link.disturbance(false);
    const unreachable = source === 'MQTT' && mqttStatus.status !== 'connected';
    addLog(
      unreachable
        ? 'E-STOP TIDAK TERKIRIM: broker terputus. Putuskan daya motor secara langsung!'
        : 'E-STOP ditekan: perintah motor OFF dikirim',
      'warning'
    );
  }, [runner, dir, link, source, mqttStatus.status, addLog]);

  const handleChangeDir = useCallback(
    (nextDir: MotorDirection) => {
      if (!manualAllowed()) return;
      setDir(nextDir);
      link.motor(motorOn, nextDir);
      addLog(`Arah putar motor diubah ke ${nextDir}`);
    },
    [manualAllowed, motorOn, link, addLog]
  );

  const handleChangeMode = useCallback(
    (nextMode: ControlMode) => {
      if (!manualAllowed()) return;
      setMode(nextMode);
      // Duty di layar dikirim lebih dulu agar motor tidak meloncat ke nilai lama
      if (nextMode === 'STEP_DUTY') link.duty(stepConfig.manualDutyPct);
      link.mode(nextMode);
      addLog(nextMode === 'PID' ? 'Mode diubah ke PID Closed-Loop' : 'Mode diubah ke Step Duty Open-Loop');
    },
    [manualAllowed, link, stepConfig.manualDutyPct, addLog]
  );

  const handleChangePid = useCallback(
    (partial: Partial<PidParameters>) => {
      if (!manualAllowed()) return;
      const prev = ui.current.pid;
      const next = { ...prev, ...partial };
      ui.current.pid = next;
      setPid(next);
      link.pid(next);
      if (next.setpointRpm !== prev.setpointRpm && motorOn && mode === 'PID') {
        markPidStep(next.setpointRpm);
      }
      if (next.sampleTimeMs !== prev.sampleTimeMs) {
        addLog(`Sampling Time Ts diubah ke ${next.sampleTimeMs} ms`);
      }
    },
    [manualAllowed, motorOn, mode, link, setPid, markPidStep, addLog]
  );

  const handleChangeManualDuty = useCallback(
    (duty: number) => {
      if (!manualAllowed()) return;
      setStepConfig((prev) => ({ ...prev, manualDutyPct: duty }));
      link.duty(duty);
    },
    [manualAllowed, link]
  );

  const handleToggleDisturbance = useCallback(() => {
    const next = !disturbanceActive;
    setDisturbanceActive(next);
    link.disturbance(next);
    addLog(next ? 'Gangguan beban ditandai' : 'Gangguan beban dilepas', next ? 'warning' : 'success');
  }, [disturbanceActive, link, addLog]);

  const startRuns = useCallback(
    (plans: RunPlan[]) => {
      if (blocked) return;
      runner.start(plans);
      setRunnerView(runner.view());
      addLog(plans.length > 1 ? `${plans.length} pengujian dimulai` : `${plans[0].label} dimulai`);
    },
    [blocked, runner, addLog]
  );

  const handleRunPidStepTest = () =>
    startRuns([
      {
        kind: 'pidlive',
        key: 'live',
        label: `Uji step PID 0 → ${pid.setpointRpm} RPM`,
        mode: 'PID',
        dutyPct: null,
        baseDutyPct: 0,
        setpointRpm: pid.setpointRpm,
        gains: { kp: pid.kp, ki: pid.ki, kd: pid.kd },
        sampleTimeMs: pid.sampleTimeMs,
        durationSec: 6,
      },
    ]);

  const handleRunStepDuty = (baseDutyPct: number, targetDutyPct: number) =>
    startRuns([
      {
        kind: 'openloop',
        key: 'step',
        label: `Step open-loop ${baseDutyPct}% → ${targetDutyPct}%`,
        mode: 'STEP_DUTY',
        dutyPct: targetDutyPct,
        baseDutyPct,
        setpointRpm: null,
        gains: null,
        sampleTimeMs: pid.sampleTimeMs,
        durationSec: 5,
      },
    ]);

  const changeSource = (next: DataSourceMode) => {
    if (next === source) return;
    runner.abort('Sumber data diganti');
    setSource(next);
    addLog(next === 'MQTT' ? 'Beralih ke data ESP32' : 'Beralih ke mode simulasi');
  };

  const handleReset = (keepConnection: boolean) => {
    const unreachable = source === 'MQTT' && mqttStatus.status !== 'connected';
    // Diisi lebih dulu agar runner.abort mengirim gain awal, bukan gain lama
    ui.current.pid = INITIAL_PID;
    link.motor(false, 'CW');
    link.disturbance(false);
    link.mode('PID');
    // abort sudah mengirim gain; jangan dua kali agar tidak muncul di log setelah dikosongkan
    if (runner.active) runner.abort('Reset semua data');
    else link.pid(INITIAL_PID);
    if (source === 'DUMMY') {
      sim.resetAll();
      sim.setManualDutyPct(INITIAL_STEP.manualDutyPct);
    }

    clearPersistedState(keepConnection ? ['mqtt', 'source'] : []);
    removeRuns(() => true);
    setPid(INITIAL_PID);
    setVariants(DEFAULT_VARIANTS);
    setBandPct(2);
    setReference('final');
    setStepConfig(INITIAL_STEP);
    setMode('PID');
    setDir('CW');
    setMotorOn(false);
    setDisturbanceActive(false);
    setRunnerView(IDLE_RUNNER);
    clearLive();
    setMqttLog([]);
    setActivityLogs([]);
    if (!keepConnection) {
      setSavedConfig(INITIAL_CONNECTION);
      setPassword('');
      setSource('DUMMY');
    }
    // Halaman dipasang ulang supaya isian di dalamnya ikut kembali ke nilai awal
    setResetCount((n) => n + 1);
    setResetOpen(false);
    setToast(
      unreachable
        ? {
            text: 'Data berhasil direset, tetapi perintah motor OFF TIDAK TERKIRIM karena broker terputus. Periksa motor secara langsung.',
            warn: true,
          }
        : { text: 'Data berhasil direset', warn: false }
    );
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.warn ? 12000 : 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const sourceRuns = useMemo(() => runs.filter((r) => r.source === source), [runs, source]);
  /** CPR aktif di ESP32, dari telemetri terakhir yang diterima. */
  const deviceCpr = source === 'MQTT' && latest.cpr !== null && latest.cpr > 0 ? latest.cpr : null;
  const fullDuty = useMemo(() => checkFullDuty(sourceRuns, deviceCpr), [sourceRuns, deviceCpr]);
  const staleRuns = useMemo(() => staleCprRuns(sourceRuns, deviceCpr), [sourceRuns, deviceCpr]);
  /** Feedforward diambil dari garis linear hasil uji 10–100% pada sumber data aktif. */
  const ffFit = useMemo(() => {
    const fit = fitLinearity(
      sourceRuns
        .filter((r) => r.kind === 'linearity')
        .map((r) => ({ duty: Number(r.key), rpm: tailMean(toWindow(r.points), 0.25) }))
    );
    return fit && fit.slope > 0.05
      ? { slope: Number(fit.slope.toFixed(3)), offset: Number((-fit.intercept / fit.slope).toFixed(2)) }
      : null;
  }, [sourceRuns]);
  const lab: LabProps = {
    source,
    runs: sourceRuns,
    runner: runnerView,
    blocked,
    bandPct,
    reference,
    onChangeBandPct: setBandPct,
    onChangeReference: setReference,
    onStart: startRuns,
    onRemoveRuns: (match) => removeRuns((r) => r.source === source && match(r)),
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#161a20] text-[#e6edf3] lg:flex-row">
      <Sidebar activeTab={activeTab} onTabChange={setActiveTab} />

      <div className="flex min-w-0 flex-1 flex-col">
        <HeaderBar
          latest={latest}
          latencyMs={latencyMs}
          source={source}
          mqttStatus={mqttStatus.status}
          telemetryFresh={telemetryFresh}
          motorOn={motorOn}
          disturbanceActive={disturbanceActive}
          historyCount={history.length}
          onOpenConnection={() => setActiveTab('connection')}
          onToggleMotor={handleToggleMotor}
          onEmergencyStop={handleEmergencyStop}
          onExportCsv={() => exportTelemetryToCsv(history, source === 'MQTT' ? 'telemetri-esp32' : 'telemetri-simulasi')}
          onClearHistory={() => {
            clearLive();
            addLog('Riwayat grafik dibersihkan');
          }}
          onReset={() => setResetOpen(true)}
        />
        <RunBanner runner={runnerView} onAbort={() => runner.abort('Dibatalkan pengguna')} />

        <main className="flex-1 space-y-5 p-4 sm:p-5">
          {saveFailed && (
            <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              Penyimpanan browser penuh atau diblokir. Unduh CSV sekarang, karena data uji akan hilang saat
              halaman ditutup.
            </p>
          )}
          {activeTab !== 'connection' && activeTab !== 'ts-analysis' && <SimulationNotice source={source} />}
          {source === 'MQTT' && (fullDuty?.tooHigh || staleRuns.length > 0) && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs leading-relaxed text-rose-100">
              <div className="max-w-4xl space-y-1">
                {fullDuty?.tooHigh && (
                  <p>
                    <strong>RPM tidak masuk akal.</strong> Pada duty 100% terbaca {fullDuty.rpmAtCurrentCpr.toFixed(0)} RPM,
                    padahal motor ini maksimal sekitar 220 RPM. CPR encoder hampir pasti salah, jadi semua angka
                    RPM ikut salah. Kalibrasi CPR di menu <strong>Koneksi ESP32</strong>.
                  </p>
                )}
                {staleRuns.length > 0 && (
                  <p>
                    {staleRuns.length} rekaman ESP32 diukur dengan CPR yang berbeda dari CPR aktif sekarang (
                    {deviceCpr}) atau belum tercatat CPR-nya. Angka RPM-nya tidak bisa dipakai; hapus lalu ulangi
                    pengujiannya.
                  </p>
                )}
              </div>
              <div className="flex gap-2">
                {activeTab !== 'connection' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('connection')}
                    className="rounded-lg border border-rose-400/50 px-3 py-1.5 font-semibold text-rose-100 hover:bg-rose-500/20"
                  >
                    Buka Kalibrasi CPR
                  </button>
                )}
                {staleRuns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = new Set(staleRuns.map((r) => r.id));
                      removeRuns((r) => ids.has(r.id));
                      addLog(`${ids.size} rekaman dengan CPR lama dihapus`, 'warning');
                    }}
                    className="rounded-lg bg-rose-500 px-3 py-1.5 font-semibold text-white hover:bg-rose-400"
                  >
                    Hapus {staleRuns.length} rekaman lama
                  </button>
                )}
              </div>
            </div>
          )}

          <Suspense key={resetCount} fallback={<p className="text-xs text-slate-400">Memuat halaman…</p>}>
            {activeTab === 'overview' && (
              <OverviewView
                history={history}
                latest={latest}
                source={source}
                mode={mode}
                dir={dir}
                pid={pid}
                manualDutyPct={stepConfig.manualDutyPct}
                disturbanceActive={disturbanceActive}
                bandPct={bandPct}
                metrics={transientMetrics}
                activityLogs={activityLogs}
                onToggleMotor={handleToggleMotor}
                onChangeMode={handleChangeMode}
                onChangeDir={handleChangeDir}
                onChangePid={handleChangePid}
                onChangeManualDuty={handleChangeManualDuty}
                onToggleDisturbance={handleToggleDisturbance}
              />
            )}

            {activeTab === 'step-duty' && (
              <>
                <StepDutyView
                  history={history}
                  latest={latest}
                  mode={mode}
                  stepConfig={stepConfig}
                  openLoopMetrics={openLoopMetrics}
                  disturbanceActive={disturbanceActive}
                  onChangeMode={handleChangeMode}
                  onChangeStepConfig={(next) => setStepConfig((prev) => ({ ...prev, ...next }))}
                  onChangeManualDuty={handleChangeManualDuty}
                  onRunStepDuty={handleRunStepDuty}
                  onToggleDisturbance={handleToggleDisturbance}
                />
                <OpenLoopReport
                  {...lab}
                  sampleTimeMs={pid.sampleTimeMs}
                  history={history}
                  onRecordManual={addRun}
                />
              </>
            )}

            {activeTab === 'pid' && (
              <>
                <PidClosedLoopView
                  history={history}
                  latest={latest}
                  mode={mode}
                  pid={pid}
                  variants={variants}
                  bandPct={bandPct}
                  disturbanceActive={disturbanceActive}
                  metrics={transientMetrics}
                  onChangeMode={handleChangeMode}
                  onChangePid={handleChangePid}
                  onRunPidStepTest={handleRunPidStepTest}
                  onToggleDisturbance={handleToggleDisturbance}
                  onChangeBandPct={setBandPct}
                  ffFit={ffFit}
                />
                <TuningReport
                  {...lab}
                  setpointRpm={pid.setpointRpm}
                  sampleTimeMs={pid.sampleTimeMs}
                  variants={variants}
                  onChangeVariants={setVariants}
                />
              </>
            )}

            {activeTab === 'report-tests' && (
              <ReportTestsView
                {...lab}
                setpointRpm={pid.setpointRpm}
                sampleTimeMs={pid.sampleTimeMs}
                optimal={variants.var3}
                disturbanceActive={disturbanceActive}
                onToggleDisturbance={handleToggleDisturbance}
                onFinishRun={() => runner.finishCurrent()}
              />
            )}

            {activeTab === 'ts-analysis' && (
              <TsAnalysisView
                pid={pid}
                variants={variants}
                bandPct={bandPct}
                reference={reference}
                onChangePid={handleChangePid}
                onChangeBandPct={setBandPct}
                onApplyLiveSampleTime={(ms) => {
                  handleChangePid({ sampleTimeMs: ms });
                  setActiveTab('pid');
                }}
              />
            )}

            {activeTab === 'connection' && (
              <ConnectionView
                source={source}
                latencyMs={latencyMs}
                config={mqttConfig}
                status={mqttStatus.status}
                statusDetail={mqttStatus.detail}
                deviceOnline={deviceOnline}
                telemetryFresh={telemetryFresh}
                latest={latest}
                log={mqttLog}
                fullDuty={fullDuty}
                onChangeSource={changeSource}
                onConnect={(c) => {
                  setSavedConfig({ brokerUrl: c.brokerUrl.trim(), topicPrefix: c.topicPrefix, username: c.username });
                  setPassword(c.password);
                  setConnectNonce((n) => n + 1);
                  changeSource('MQTT');
                }}
                onSendCpr={(cpr) => {
                  client.sendCprConfig(cpr);
                  addLog(`CPR encoder dikirim: ${cpr}`, 'success');
                }}
              />
            )}
          </Suspense>
        </main>
      </div>

      {resetOpen && (
        <ResetDialog
          simulationRuns={runs.filter((r) => r.source === 'DUMMY').length}
          deviceRuns={runs.filter((r) => r.source === 'MQTT').length}
          onCancel={() => setResetOpen(false)}
          onConfirm={handleReset}
        />
      )}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 z-50 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg border px-4 py-3 text-xs font-semibold shadow-xl ${
            toast.warn
              ? 'border-rose-500/60 bg-[#3a1d25] text-rose-100'
              : 'border-emerald-500/50 bg-[#17352a] text-emerald-100'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default App;
