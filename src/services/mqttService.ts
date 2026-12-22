import type { IClientOptions, MqttClient } from 'mqtt';
import {
  ControlMode,
  MotorDirection,
  MqttConnectionConfig,
  MqttStatus,
  PidParameters,
  RunPlan,
  TelemetryPoint,
} from '../types/telemetry';

/** Alamat bawaan versi lama yang mungkin masih tersimpan di browser. */
export const OLD_DEFAULT_BROKERS = ['wss://broker.hivemq.com:8884/mqtt'];

export const DEFAULT_MQTT_CONFIG: MqttConnectionConfig = {
  brokerUrl: 'wss://z885afc1.aka.ap-southeast-1.emqxsl.com:8084/mqtt',
  clientId: `skm-pengaduk-web-${Math.random().toString(16).slice(2, 10)}`,
  topicPrefix: 'skm/kel07/pengaduk',
  username: '',
  password: '',
};

export interface MqttHandlers {
  onStatusChange: (status: MqttStatus, detail?: string) => void;
  onTelemetry: (point: TelemetryPoint) => void;
  onDeviceStatus: (online: boolean) => void;
  onLog: (direction: 'PUB' | 'SUB' | 'SYS', topic: string, payload: string) => void;
}

const num = (v: unknown, fallback: number) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? n : fallback;
};

function parseTelemetry(data: Record<string, unknown>, id: number): TelemetryPoint {
  const pwmDutyPct = num(data.pwmDuty, 0);
  const pwmRaw = num(data.pwmRaw, Math.round((pwmDutyPct / 100) * 255));
  const dir: MotorDirection = data.dir === 'CCW' ? 'CCW' : 'CW';
  const motorOn = Boolean(data.motorOn);
  const mode: ControlMode = data.mode === 'STEP_DUTY' ? 'STEP_DUTY' : 'PID';
  const actualRpm = num(data.actualRpm, 0);
  return {
    id,
    elapsedSec: num(data.elapsedSec, id * 0.05),
    timestampMs: Date.now(),
    mode,
    motorOn,
    dir,
    enableHigh: Boolean(data.r_en ?? motorOn),
    setpointRpm: num(data.setpointRpm, 0),
    actualRpm,
    trueRpm: actualRpm,
    pwmDutyPct,
    pwmRaw,
    rpwmRaw: motorOn && dir === 'CW' ? pwmRaw : 0,
    lpwmRaw: motorOn && dir === 'CCW' ? pwmRaw : 0,
    errorRpm: num(data.error, 0),
    pTerm: num(data.pTerm, 0),
    iTerm: num(data.iTerm, 0),
    dTerm: num(data.dTerm, 0),
    sampleTimeMs: num(data.sampleTimeMs, 50),
    kp: num(data.kp, 0),
    ki: num(data.ki, 0),
    kd: num(data.kd, 0),
    disturbanceActive: Boolean(data.disturbance ?? false),
    busVoltageV: num(data.voltage, 12),
    currentMa: data.currentMa == null ? null : num(data.currentMa, 0),
    encoderCountsDelta: num(data.encoderTicks, 0),
    experimentNo: num(data.experimentNo, 1),
    runId: num(data.runId, 0),
    runMs: num(data.runMs, 0),
    encoderTotal: data.encoderTotal == null ? null : num(data.encoderTotal, 0),
    cpr: data.cpr == null ? null : num(data.cpr, 0),
  };
}

export class PengadukMqttClient {
  private client: MqttClient | null = null;
  private config: MqttConnectionConfig = DEFAULT_MQTT_CONFIG;
  private handlers: MqttHandlers | null = null;
  private rxCounter = 0;
  /** Naik tiap connect/disconnect; event dari koneksi lama diabaikan. */
  private session = 0;
  private throttled = new Map<
    string,
    { timer: number | null; next: Record<string, unknown> | null }
  >();

  public async connect(config: MqttConnectionConfig, handlers: MqttHandlers) {
    this.disconnect();
    const session = ++this.session;
    const alive = () => session === this.session;
    this.config = config;
    this.handlers = handlers;

    handlers.onStatusChange('connecting', `Menghubungkan ke ${config.brokerUrl}`);
    if (window.location.protocol === 'https:' && config.brokerUrl.startsWith('ws://')) {
      handlers.onStatusChange('error', 'Halaman HTTPS hanya boleh memakai broker wss://');
      return;
    }

    try {
      // Dimuat saat dibutuhkan saja agar halaman awal lebih ringan
      const { default: mqtt } = await import('mqtt');
      if (!alive()) return;
      const options: IClientOptions = {
        clientId: config.clientId || `skm-web-${Date.now()}`,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 3000,
        keepalive: 20,
      };
      if (config.username.trim()) {
        options.username = config.username.trim();
        options.password = config.password;
      }

      const client = mqtt.connect(config.brokerUrl, options);
      this.client = client;
      const topics = [`${config.topicPrefix}/telemetry`, `${config.topicPrefix}/status`];

      client.on('connect', () => {
        if (!alive()) return;
        handlers.onStatusChange('connected', 'Terhubung ke broker MQTT');
        client.subscribe(topics, (err) => {
          if (!alive()) return;
          handlers.onLog('SYS', topics.join(', '), err ? `Gagal subscribe: ${err.message}` : 'Subscribed');
        });
      });

      client.on('message', (topic, buffer) => {
        if (!alive()) return;
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(buffer.toString());
        } catch {
          handlers.onLog('SYS', topic, 'Payload JSON tidak valid');
          return;
        }
        if (!data || typeof data !== 'object') return;
        if (topic.endsWith('/status')) {
          handlers.onLog('SUB', topic, buffer.toString());
          handlers.onDeviceStatus(Boolean(data.online));
        } else if (topic.endsWith('/telemetry')) {
          // Telemetri 20 Hz sengaja tidak dicatat ke log
          this.rxCounter += 1;
          handlers.onTelemetry(parseTelemetry(data, this.rxCounter));
        }
      });

      client.on('reconnect', () => {
        if (alive()) handlers.onStatusChange('connecting', 'Koneksi putus, mencoba lagi');
      });
      client.on('error', (err) => {
        if (!alive()) return;
        handlers.onStatusChange('error', err.message);
        handlers.onLog('SYS', config.brokerUrl, `Error: ${err.message}`);
      });
      client.on('close', () => {
        if (alive()) handlers.onStatusChange('disconnected', 'Koneksi tertutup, akan dicoba lagi');
      });
    } catch (err) {
      if (alive()) handlers.onStatusChange('error', err instanceof Error ? err.message : String(err));
    }
  }

  public disconnect() {
    this.session += 1;
    for (const t of this.throttled.values()) if (t.timer !== null) window.clearTimeout(t.timer);
    this.throttled.clear();
    // end(false) memberi kesempatan perintah terakhir (motor OFF) terkirim
    this.client?.end(false);
    this.client = null;
    this.handlers?.onStatusChange('disconnected', 'Terputus');
    this.handlers = null;
  }

  private publish(subtopic: string, payloadObj: Record<string, unknown>, qos: 0 | 1 = 0): boolean {
    const topic = `${this.config.topicPrefix}/${subtopic}`;
    const payload = JSON.stringify(payloadObj);
    if (!this.client?.connected) {
      this.handlers?.onLog('SYS', topic, 'Tidak terkirim: broker belum terhubung');
      return false;
    }
    this.client.publish(topic, payload, { qos });
    this.handlers?.onLog('PUB', topic, payload);
    return true;
  }

  /** Slider mengirim banyak perubahan; kirim paling sering tiap 120 ms, nilai terakhir pasti terkirim. */
  private publishThrottled(subtopic: string, payload: Record<string, unknown>) {
    const slot = this.throttled.get(subtopic) ?? { timer: null, next: null };
    this.throttled.set(subtopic, slot);
    if (slot.timer !== null) {
      slot.next = payload;
      return;
    }
    this.publish(subtopic, payload);
    const arm = () => {
      slot.timer = window.setTimeout(() => {
        slot.timer = null;
        if (slot.next) {
          const p = slot.next;
          slot.next = null;
          this.publish(subtopic, p);
          arm();
        }
      }, 120);
    };
    arm();
  }

  public sendMotorCommand(motorOn: boolean, dir: MotorDirection) {
    return this.publish('cmd/motor', { motorOn, dir }, 1);
  }

  public sendModeCommand(mode: ControlMode) {
    return this.publish('cmd/mode', { mode }, 1);
  }

  public sendPidCommand(pid: PidParameters) {
    this.publishThrottled('cmd/pid', { ...pid });
  }

  public sendStepDutyCommand(manualDutyPct: number) {
    this.publishThrottled('cmd/step', { dutyPct: manualDutyPct });
  }

  public sendDisturbanceCommand(active: boolean) {
    return this.publish('cmd/disturbance', { active }, 1);
  }

  /** Step atomik: semua parameter dan penanda waktu diterapkan pada satu siklus kendali. */
  public sendTestStart(plan: RunPlan, runId: number) {
    return this.publish(
      'cmd/test',
      {
        action: 'start',
        runId,
        mode: plan.mode,
        sampleTimeMs: plan.sampleTimeMs,
        ...(plan.gains ?? {}),
        ...(plan.mode === 'PID' ? { setpointRpm: plan.setpointRpm } : { dutyPct: plan.dutyPct }),
      },
      1
    );
  }

  public sendTestStop() {
    return this.publish('cmd/test', { action: 'stop' }, 1);
  }

  public sendCprConfig(cpr: number) {
    return this.publish('cmd/config', { cpr }, 1);
  }
}
