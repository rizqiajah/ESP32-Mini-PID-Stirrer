/*
 * Pengaduk Mini PID - ESP32 + JGA25-370 12V + BTS7960 + LM2596 + MQTT
 * Tugas Besar Sistem Kendali dan Mekanika (SKM) - Kelompok 07
 *
 * Library yang dibutuhkan (Arduino Library Manager):
 * - PubSubClient (by Nick O'Leary)
 * - ArduinoJson v7 (by Benoit Blanchon)
 *
 * Kendali motor berjalan di task FreeRTOS sendiri, sehingga periode sampling
 * Ts tetap teratur walaupun WiFi/MQTT sedang menyambung ulang.
 *
 * Topik perintah (TOPIC_PREFIX/cmd/...):
 *   motor       {"motorOn":true,"dir":"CW"}
 *   mode        {"mode":"PID"|"STEP_DUTY"}
 *   pid         {"kp","ki","kd","setpointRpm","sampleTimeMs"}
 *   step        {"dutyPct":50}
 *   test        {"action":"start","runId":1,"mode":...,"dutyPct"|"setpointRpm",...}
 *               {"action":"stop"}
 *   disturbance {"active":true}   -> hanya penanda waktu gangguan di telemetri
 *   config      {"cpr":937.2}     -> kalibrasi encoder, tersimpan di flash
 *
 * Broker: EMQX Serverless (TLS). ESP32 memakai port 8883 dengan sertifikat CA
 * dari dashboard EMQX; browser memakai wss://<alamat>:8084/mqtt.
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>

// ===================== KONFIGURASI WIFI & MQTT =====================
// WIFI_SSID, WIFI_PASSWORD, MQTT_USER, MQTT_PASS dan EMQX_CA_CERT ada di secrets.h
// (satu folder dengan file ini). secrets.h tidak ikut ke Git; salin dari
// secrets.example.h bila belum ada.
#include "secrets.h"

// EMQX Serverless: hanya menerima koneksi TLS (port 8883 untuk ESP32,
// wss://...:8084/mqtt untuk browser) dan wajib username & password.
const char* MQTT_BROKER   = "z885afc1.aka.ap-southeast-1.emqxsl.com";
const int   MQTT_PORT     = 8883;
const char* TOPIC_PREFIX  = "skm/kel07/pengaduk";

// ===================== KONFIGURASI PIN GPIO =====================
// BTS7960
const int RPWM_PIN = 25;
const int LPWM_PIN = 26;
const int R_EN_PIN = 27;
const int L_EN_PIN = 27;

// Encoder JGA25-370
const int ENCODER_A_PIN = 32;
const int ENCODER_B_PIN = 33;

// PWM
const int PWM_FREQ = 1000;
const int PWM_RESOLUTION = 8;

// Kalibrasi encoder: CPR = PPR * rasio gearbox * 4 (quadrature).
// Nilai awal 11 * 21.3 * 4 = 937.2. Rasio 21.3 lazimnya milik varian 280 RPM;
// untuk motor 220 RPM WAJIB dipastikan lewat menu Koneksi ESP32 > Kalibrasi CPR.
const float DEFAULT_ENCODER_CPR = 937.2f;

// Motor dimatikan otomatis bila MQTT terputus selama ini, karena tombol
// E-STOP di website tidak bisa menjangkau ESP32. Isi 0 untuk menonaktifkan.
const unsigned long FAILSAFE_MS = 5000;

const unsigned long TELEMETRY_MS = 50;

// ===================== VARIABEL KENDALI =====================
volatile long encoderTicks = 0;
portMUX_TYPE encoderMux = portMUX_INITIALIZER_UNLOCKED;

// Ditulis oleh callback MQTT, dibaca task kendali; akses selalu lewat stateMux.
struct ControlState {
  bool motorOn;
  bool dirCW;
  bool stepMode;          // true = open-loop (STEP_DUTY), false = PID
  float kp, ki, kd;
  float setpointRpm;
  uint32_t sampleTimeMs;
  float manualDutyPct;
  float cpr;
  bool disturbance;
  uint32_t runId;         // 0 = tidak ada pengujian
  bool runPending;        // step baru menunggu siklus kendali berikutnya
  bool resetPid;
};
ControlState state = {false, true, false, 0.70f, 1.25f, 0.038f, 160.0f, 50,
                      0.0f, DEFAULT_ENCODER_CPR, false, 0, false, true};
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;

// Satu sampel telemetri, dikirim dari task kendali ke loop() lewat antrean.
struct Sample {
  uint32_t ms;
  uint32_t runMs;
  ControlState s;
  float rpm, duty, error, pTerm, iTerm, dTerm;
  long ticks, totalTicks;
};
QueueHandle_t sampleQueue;

volatile unsigned long lastMqttOkMs = 0;
unsigned long bootMs = 0;

WiFiClientSecure espClient;
PubSubClient mqtt(espClient);
Preferences prefs;

// ===================== INTERRUPT ENCODER =====================
void IRAM_ATTR onEncoderA() {
  int a = digitalRead(ENCODER_A_PIN);
  int b = digitalRead(ENCODER_B_PIN);
  portENTER_CRITICAL_ISR(&encoderMux);
  encoderTicks += (a == b) ? 1 : -1;
  portEXIT_CRITICAL_ISR(&encoderMux);
}

void IRAM_ATTR onEncoderB() {
  int a = digitalRead(ENCODER_A_PIN);
  int b = digitalRead(ENCODER_B_PIN);
  portENTER_CRITICAL_ISR(&encoderMux);
  encoderTicks += (a != b) ? 1 : -1;
  portEXIT_CRITICAL_ISR(&encoderMux);
}

// ===================== HELPER PWM BTS7960 =====================
void writePwmChannel(int pin, int legacyCh, uint8_t duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  (void)legacyCh;
  ledcWrite(pin, duty);
#else
  (void)pin;
  ledcWrite(legacyCh, duty);
#endif
}

// Hanya dipanggil dari task kendali
void applyMotorOutput(bool on, bool cw, float dutyPct) {
  if (!on) {
    digitalWrite(R_EN_PIN, LOW);
    digitalWrite(L_EN_PIN, LOW);
    writePwmChannel(RPWM_PIN, 0, 0);
    writePwmChannel(LPWM_PIN, 1, 0);
    return;
  }
  uint8_t pwmRaw = (uint8_t)lroundf(constrain(dutyPct, 0.0f, 100.0f) * 2.55f);
  writePwmChannel(RPWM_PIN, 0, cw ? pwmRaw : 0);
  writePwmChannel(LPWM_PIN, 1, cw ? 0 : pwmRaw);
  digitalWrite(R_EN_PIN, HIGH);
  digitalWrite(L_EN_PIN, HIGH);
}

// ===================== TASK KENDALI =====================
void controlTask(void*) {
  float integralTerm = 0.0f, prevError = 0.0f, filteredDeriv = 0.0f;
  bool firstSample = true;
  bool appliedCW = true;
  long totalTicks = 0;
  uint32_t runStartMs = 0;
  uint32_t telemetryCount = 0;
  uint32_t lastUs = micros();
  TickType_t wake = xTaskGetTickCount();

  for (;;) {
    portENTER_CRITICAL(&stateMux);
    uint32_t periodMs = state.sampleTimeMs;
    portEXIT_CRITICAL(&stateMux);
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(periodMs));

    uint32_t nowMs = millis();
    bool linkLost = FAILSAFE_MS > 0 && (int32_t)(nowMs - lastMqttOkMs) > (int32_t)FAILSAFE_MS;

    portENTER_CRITICAL(&stateMux);
    if (linkLost && state.motorOn) {
      state.motorOn = false;
      state.runId = 0;
    }
    ControlState c = state;
    state.runPending = false;
    state.resetPid = false;
    portEXIT_CRITICAL(&stateMux);

    portENTER_CRITICAL(&encoderMux);
    long ticks = encoderTicks;
    encoderTicks = 0;
    portEXIT_CRITICAL(&encoderMux);
    totalTicks += ticks;

    uint32_t nowUs = micros();
    float dtSec = (nowUs - lastUs) / 1000000.0f;
    lastUs = nowUs;
    if (dtSec <= 0.0f) continue;

    // Rumus SKM Hal. 14: RPM = 60 * N / (C * delta_t)
    float rpm = (60.0f * labs(ticks)) / (c.cpr * dtSec);

    if (c.runPending) runStartMs = nowMs; // t = 0: step diterapkan pada siklus ini
    if (c.runPending || c.resetPid || !c.motorOn) {
      integralTerm = 0.0f;
      filteredDeriv = 0.0f;
      firstSample = true;
    }

    // Ganti arah hanya setelah motor hampir berhenti agar tidak ada lonjakan arus
    bool reversing = false;
    if (c.dirCW != appliedCW) {
      if (!c.motorOn || rpm < 10.0f) appliedCW = c.dirCW;
      else reversing = true;
    }

    float duty = 0.0f, error = 0.0f, pTerm = 0.0f, dTerm = 0.0f;
    if (c.motorOn && reversing) {
      integralTerm = 0.0f;
      firstSample = true;
    } else if (c.motorOn && c.stepMode) {
      duty = c.manualDutyPct;
    } else if (c.motorOn) {
      error = c.setpointRpm - rpm;
      if (firstSample) { // cegah lonjakan derivatif semu setelah reset
        prevError = error;
        firstSample = false;
      }
      pTerm = c.kp * error;
      float rawDeriv = (error - prevError) / dtSec;
      float alpha = dtSec / (0.015f + dtSec);
      filteredDeriv = alpha * rawDeriv + (1.0f - alpha) * filteredDeriv;
      dTerm = c.kd * filteredDeriv;

      // Anti-windup: integral dibekukan saat output jenuh
      float candidate = pTerm + integralTerm + dTerm;
      bool satHigh = (candidate >= 100.0f && error > 0);
      bool satLow  = (candidate <= 0.0f && error < 0);
      if (!satHigh && !satLow) {
        integralTerm = constrain(integralTerm + c.ki * error * dtSec, -20.0f, 95.0f);
      }
      duty = constrain(pTerm + integralTerm + dTerm, 0.0f, 100.0f);
      prevError = error;
    }

    applyMotorOutput(c.motorOn, appliedCW, duty);

    uint32_t every = (TELEMETRY_MS + periodMs - 1) / periodMs;
    if (c.runPending || ++telemetryCount >= every) {
      telemetryCount = 0;
      Sample smp = {nowMs, c.runId ? nowMs - runStartMs : 0, c, rpm, duty, error,
                    pTerm, integralTerm, dTerm, ticks, totalTicks};
      xQueueSend(sampleQueue, &smp, 0); // penuh = sampel dibuang, kendali tidak menunggu
    }
  }
}

// ===================== CALLBACK MQTT =====================
void readGains(JsonDocument& doc, ControlState& n) {
  if (!doc["kp"].isNull()) n.kp = doc["kp"];
  if (!doc["ki"].isNull()) n.ki = doc["ki"];
  if (!doc["kd"].isNull()) n.kd = doc["kd"];
  if (!doc["setpointRpm"].isNull()) n.setpointRpm = doc["setpointRpm"];
  if (!doc["sampleTimeMs"].isNull()) {
    long ts = doc["sampleTimeMs"] | 50L;
    n.sampleTimeMs = (uint32_t)constrain(ts, 10L, 1000L);
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) return;
  String t = String(topic);

  // Hanya loop() yang menulis perintah, jadi salinan ini aman diubah dulu.
  portENTER_CRITICAL(&stateMux);
  ControlState n = state;
  portEXIT_CRITICAL(&stateMux);
  bool startRun = false, resetPid = false;

  if (t.endsWith("/cmd/motor")) {
    n.motorOn = doc["motorOn"] | false;
    n.dirCW = strcmp(doc["dir"] | "CW", "CCW") != 0;
    if (!n.motorOn) n.runId = 0;
  } else if (t.endsWith("/cmd/mode")) {
    bool step = strcmp(doc["mode"] | "PID", "STEP_DUTY") == 0;
    resetPid = step != n.stepMode;
    n.stepMode = step;
  } else if (t.endsWith("/cmd/pid")) {
    readGains(doc, n);
  } else if (t.endsWith("/cmd/step")) {
    if (!doc["dutyPct"].isNull()) n.manualDutyPct = constrain((float)doc["dutyPct"], 0.0f, 100.0f);
  } else if (t.endsWith("/cmd/disturbance")) {
    n.disturbance = doc["active"] | false;
  } else if (t.endsWith("/cmd/test")) {
    n.disturbance = false;
    if (strcmp(doc["action"] | "", "start") == 0) {
      readGains(doc, n);
      if (!doc["dutyPct"].isNull()) n.manualDutyPct = constrain((float)doc["dutyPct"], 0.0f, 100.0f);
      n.stepMode = strcmp(doc["mode"] | "PID", "STEP_DUTY") == 0;
      n.runId = doc["runId"] | 0UL;
      n.motorOn = true;
      startRun = true;
    } else {
      n.runId = 0;
      n.motorOn = false;
    }
  } else if (t.endsWith("/cmd/config")) {
    float cpr = doc["cpr"] | 0.0f;
    if (cpr >= 10.0f && cpr <= 20000.0f) {
      n.cpr = cpr;
      prefs.putFloat("cpr", cpr);
    }
  } else {
    return;
  }

  portENTER_CRITICAL(&stateMux);
  n.runPending = state.runPending || startRun;
  n.resetPid = state.resetPid || resetPid;
  state = n;
  portEXIT_CRITICAL(&stateMux);

  // E-STOP: putuskan driver sekarang juga, jangan menunggu periode Ts berikutnya
  if (!n.motorOn) digitalWrite(R_EN_PIN, LOW);
}

// ===================== KONEKSI =====================
void maintainWifi() {
  static unsigned long lastTry = 0;
  if (WiFi.status() == WL_CONNECTED || millis() - lastTry < 10000) return;
  lastTry = millis();
  Serial.println("WiFi terputus, menyambung ulang...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void maintainMqtt() {
  static unsigned long lastTry = 0;
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED || millis() - lastTry < 3000) return;
  lastTry = millis();
  String clientId = "esp32-pengaduk-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String statusTopic = String(TOPIC_PREFIX) + "/status";

  bool ok = strlen(MQTT_USER) > 0
    ? mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS, statusTopic.c_str(), 0, true, "{\"online\":false}")
    : mqtt.connect(clientId.c_str(), statusTopic.c_str(), 0, true, "{\"online\":false}");

  if (ok) {
    mqtt.publish(statusTopic.c_str(), "{\"online\":true}", true);
    mqtt.subscribe((String(TOPIC_PREFIX) + "/cmd/#").c_str());
    Serial.println("MQTT terhubung");
  } else {
    Serial.printf("MQTT gagal, rc=%d\n", mqtt.state());
  }
}

double round2(float v) { return round(v * 100.0) / 100.0; }

void publishSample(const Sample& p) {
  JsonDocument doc;
  doc["elapsedSec"]   = (p.ms - bootMs) / 1000.0;
  doc["mode"]         = p.s.stepMode ? "STEP_DUTY" : "PID";
  doc["motorOn"]      = p.s.motorOn;
  doc["dir"]          = p.s.dirCW ? "CW" : "CCW";
  doc["r_en"]         = p.s.motorOn;
  doc["setpointRpm"]  = round2(p.s.setpointRpm);
  doc["actualRpm"]    = round2(p.rpm);
  doc["pwmDuty"]      = round2(p.duty);
  doc["pwmRaw"]       = (int)lroundf(p.duty * 2.55f);
  doc["error"]        = round2(p.error);
  doc["pTerm"]        = round2(p.pTerm);
  doc["iTerm"]        = round2(p.iTerm);
  doc["dTerm"]        = round2(p.dTerm);
  doc["sampleTimeMs"] = p.s.sampleTimeMs;
  doc["kp"]           = p.s.kp;
  doc["ki"]           = p.s.ki;
  doc["kd"]           = p.s.kd;
  doc["voltage"]      = 12.0; // nominal, tidak ada sensor tegangan
  doc["encoderTicks"] = p.ticks;
  doc["encoderTotal"] = p.totalTicks;
  doc["cpr"]          = p.s.cpr;
  doc["disturbance"]  = p.s.disturbance;
  doc["runId"]        = p.s.runId;
  doc["runMs"]        = p.runMs;

  char buf[768];
  serializeJson(doc, buf, sizeof(buf));
  mqtt.publish((String(TOPIC_PREFIX) + "/telemetry").c_str(), buf);
}

// ===================== SETUP & LOOP =====================
void setup() {
  Serial.begin(115200);

  pinMode(R_EN_PIN, OUTPUT);
  pinMode(L_EN_PIN, OUTPUT);
  digitalWrite(R_EN_PIN, LOW);
  digitalWrite(L_EN_PIN, LOW);

#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(RPWM_PIN, PWM_FREQ, PWM_RESOLUTION);
  ledcAttach(LPWM_PIN, PWM_FREQ, PWM_RESOLUTION);
#else
  ledcSetup(0, PWM_FREQ, PWM_RESOLUTION);
  ledcSetup(1, PWM_FREQ, PWM_RESOLUTION);
  ledcAttachPin(RPWM_PIN, 0);
  ledcAttachPin(LPWM_PIN, 1);
#endif

  pinMode(ENCODER_A_PIN, INPUT_PULLUP);
  pinMode(ENCODER_B_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(ENCODER_A_PIN), onEncoderA, CHANGE);
  attachInterrupt(digitalPinToInterrupt(ENCODER_B_PIN), onEncoderB, CHANGE);

  prefs.begin("pengaduk", false);
  state.cpr = prefs.getFloat("cpr", DEFAULT_ENCODER_CPR);

  bootMs = millis();
  lastMqttOkMs = bootMs;
  sampleQueue = xQueueCreate(40, sizeof(Sample));
  xTaskCreatePinnedToCore(controlTask, "kendali", 4096, NULL, 5, NULL, 1);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false); // latensi MQTT lebih stabil
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  // Batas bawaan PubSubClient 256 byte lebih kecil dari paket telemetri,
  // sehingga publish selalu gagal tanpa baris ini.
  mqtt.setBufferSize(1024);
  mqtt.setSocketTimeout(4);
  mqtt.setKeepAlive(15);
  // Sertifikat CA membuktikan bahwa ESP32 benar-benar terhubung ke broker EMQX.
  if (strlen(EMQX_CA_CERT) > 0) {
    espClient.setCACert(EMQX_CA_CERT);
  } else {
    espClient.setInsecure();
    Serial.println();
    Serial.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
    Serial.println("PERINGATAN: EMQX_CA_CERT di secrets.h masih kosong.");
    Serial.println("Koneksi TLS tetap terenkripsi, tetapi server TIDAK diverifikasi.");
    Serial.println("Tempel CA certificate dari dashboard EMQX ke secrets.h.");
    Serial.println("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!");
  }
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
}

void loop() {
  maintainWifi();
  maintainMqtt();
  if (mqtt.loop()) {
    lastMqttOkMs = millis();
    Sample smp;
    while (xQueueReceive(sampleQueue, &smp, 0) == pdTRUE) publishSample(smp);
  }
  delay(2);
}
