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
 * Encoder dibaca penghitung hardware PCNT dengan filter glitch (tahan derau PWM).
 * RPM dihitung dari jendela minimal 50 ms, terpisah dari Ts.
 *
 * Telemetri (TOPIC_PREFIX/telemetry), dikirim berkelompok tiap 100 ms:
 *   {"v":2,"kp","ki","kd","ts","cpr","sp","ffS","ffO","ramp",
 *    "s":[[tMs, runId, runMs, flags, spEff, rpm, duty, p, i, d, ticks, total], ...]}
 *   flags: bit0 motorOn, bit1 arah CW, bit2 mode STEP_DUTY, bit3 gangguan.
 *   Bila pengiriman tertinggal, sampel TERLAMA dibuang agar data tidak basi.
 *
 * Topik perintah (TOPIC_PREFIX/cmd/...):
 *   motor       {"motorOn":true,"dir":"CW"}
 *   mode        {"mode":"PID"|"STEP_DUTY"}
 *   pid         {"kp","ki","kd","setpointRpm","sampleTimeMs",
 *                "rampRpmPerSec","ffSlope","ffOffset"}   (tiga terakhir opsional)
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

// PWM 20 kHz: tidak berdengung dan masih di bawah batas BTS7960 (25 kHz)
const int PWM_FREQ = 20000;
const int PWM_RESOLUTION = 8;

// Kalibrasi encoder: CPR = PPR * rasio gearbox * 4 (quadrature).
// Nilai awal 11 * 21.3 * 4 = 937.2. Rasio 21.3 lazimnya milik varian 280 RPM;
// untuk motor 220 RPM WAJIB dipastikan lewat menu Koneksi ESP32 > Kalibrasi CPR.
const float DEFAULT_ENCODER_CPR = 937.2f;

// Motor dimatikan otomatis bila MQTT terputus selama ini, karena tombol
// E-STOP di website tidak bisa menjangkau ESP32. Isi 0 untuk menonaktifkan.
const unsigned long FAILSAFE_MS = 5000;

// 1 = encoder dibaca penghitung hardware PCNT yang punya filter glitch, sehingga
//     derau dari kabel motor/PWM tidak terhitung sebagai pulsa.
// 0 = interrupt biasa seperti versi lama. Pakai 0 hanya bila bagian PCNT gagal dikompilasi.
#define USE_PCNT 1
// Pulsa encoder yang lebih pendek dari ini dianggap derau
const uint32_t ENCODER_GLITCH_NS = 3000;
// RPM dihitung dari pulsa dalam jendela minimal ini. Dengan Ts = 10 ms satu sampel
// hanya berisi belasan pulsa, sehingga RPM per sampel sangat kasar.
const uint32_t RPM_WINDOW_MS = 50;

const unsigned long TELEMETRY_MS = 50;   // satu sampel telemetri tiap 50 ms
const unsigned long BATCH_MS = 100;      // sampel dikirim berkelompok tiap 100 ms
const int MAX_BATCH_ROWS = 8;            // bila tertinggal, sampel terlama dibuang

// ===================== VARIABEL KENDALI =====================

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
  float ffSlope;          // feedforward: RPM per % duty (0 = mati)
  float ffOffset;         // feedforward: duty (%) saat RPM nol / deadzone
  float rampRps;          // laju perubahan setpoint manual (RPM/s, 0 = langsung)
};
ControlState state = {false, true, false, 0.70f, 1.25f, 0.038f, 160.0f, 50,
                      0.0f, DEFAULT_ENCODER_CPR, false, 0, false, true,
                      0.0f, 0.0f, 100.0f};
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;

// Satu sampel telemetri, dikirim dari task kendali ke loop() lewat antrean.
struct Sample {
  uint32_t ms;
  uint32_t runMs;
  ControlState s;
  float spEff, rpm, duty, error, pTerm, iTerm, dTerm;
  long ticks, totalTicks;
};
QueueHandle_t sampleQueue;

volatile unsigned long lastMqttOkMs = 0;
unsigned long bootMs = 0;

WiFiClientSecure espClient;
PubSubClient mqtt(espClient);
Preferences prefs;

// ===================== ENCODER =====================
#if USE_PCNT
const int PCNT_LIMIT = 30000; // penghitung kembali ke 0 di batas ini
#if ESP_ARDUINO_VERSION_MAJOR >= 3
#include "driver/pulse_cnt.h"
pcnt_unit_handle_t pcntUnit = NULL;
#else
#include "driver/pcnt.h"
#endif
#else
volatile long encoderTicks = 0;
portMUX_TYPE encoderMux = portMUX_INITIALIZER_UNLOCKED;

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
#endif

void setupEncoder() {
#if USE_PCNT && ESP_ARDUINO_VERSION_MAJOR >= 3
  // Decoder kuadratur x4 dengan dua kanal, sesuai contoh rotary encoder ESP-IDF
  pcnt_unit_config_t unitCfg = {};
  unitCfg.low_limit = -PCNT_LIMIT;
  unitCfg.high_limit = PCNT_LIMIT;
  bool ok = pcnt_new_unit(&unitCfg, &pcntUnit) == ESP_OK;
  pcnt_glitch_filter_config_t filterCfg = {};
  filterCfg.max_glitch_ns = ENCODER_GLITCH_NS;
  ok = ok && pcnt_unit_set_glitch_filter(pcntUnit, &filterCfg) == ESP_OK;
  pcnt_chan_config_t aCfg = {};
  aCfg.edge_gpio_num = ENCODER_A_PIN;
  aCfg.level_gpio_num = ENCODER_B_PIN;
  pcnt_chan_config_t bCfg = {};
  bCfg.edge_gpio_num = ENCODER_B_PIN;
  bCfg.level_gpio_num = ENCODER_A_PIN;
  pcnt_channel_handle_t chA = NULL, chB = NULL;
  ok = ok && pcnt_new_channel(pcntUnit, &aCfg, &chA) == ESP_OK;
  ok = ok && pcnt_new_channel(pcntUnit, &bCfg, &chB) == ESP_OK;
  ok = ok && pcnt_channel_set_edge_action(chA, PCNT_CHANNEL_EDGE_ACTION_DECREASE, PCNT_CHANNEL_EDGE_ACTION_INCREASE) == ESP_OK;
  ok = ok && pcnt_channel_set_level_action(chA, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE) == ESP_OK;
  ok = ok && pcnt_channel_set_edge_action(chB, PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_DECREASE) == ESP_OK;
  ok = ok && pcnt_channel_set_level_action(chB, PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE) == ESP_OK;
  ok = ok && pcnt_unit_enable(pcntUnit) == ESP_OK;
  ok = ok && pcnt_unit_clear_count(pcntUnit) == ESP_OK;
  ok = ok && pcnt_unit_start(pcntUnit) == ESP_OK;
  Serial.println(ok ? "Encoder: PCNT aktif" : "Encoder: PCNT GAGAL, ubah USE_PCNT menjadi 0");
#elif USE_PCNT
  pcnt_config_t cfg = {};
  cfg.pulse_gpio_num = ENCODER_A_PIN;
  cfg.ctrl_gpio_num = ENCODER_B_PIN;
  cfg.channel = PCNT_CHANNEL_0;
  cfg.unit = PCNT_UNIT_0;
  cfg.pos_mode = PCNT_COUNT_DEC;
  cfg.neg_mode = PCNT_COUNT_INC;
  cfg.lctrl_mode = PCNT_MODE_REVERSE;
  cfg.hctrl_mode = PCNT_MODE_KEEP;
  cfg.counter_h_lim = PCNT_LIMIT;
  cfg.counter_l_lim = -PCNT_LIMIT;
  pcnt_unit_config(&cfg);
  cfg.pulse_gpio_num = ENCODER_B_PIN;
  cfg.ctrl_gpio_num = ENCODER_A_PIN;
  cfg.channel = PCNT_CHANNEL_1;
  cfg.pos_mode = PCNT_COUNT_INC;
  cfg.neg_mode = PCNT_COUNT_DEC;
  pcnt_unit_config(&cfg);
  // Filter dihitung dalam siklus clock APB 80 MHz, maksimal 1023
  uint32_t cycles = ENCODER_GLITCH_NS * 80UL / 1000UL;
  pcnt_set_filter_value(PCNT_UNIT_0, (uint16_t)(cycles > 1023 ? 1023 : cycles));
  pcnt_filter_enable(PCNT_UNIT_0);
  pcnt_counter_pause(PCNT_UNIT_0);
  pcnt_counter_clear(PCNT_UNIT_0);
  pcnt_counter_resume(PCNT_UNIT_0);
  Serial.println("Encoder: PCNT aktif");
#else
  pinMode(ENCODER_A_PIN, INPUT_PULLUP);
  pinMode(ENCODER_B_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(ENCODER_A_PIN), onEncoderA, CHANGE);
  attachInterrupt(digitalPinToInterrupt(ENCODER_B_PIN), onEncoderB, CHANGE);
  Serial.println("Encoder: interrupt");
#endif
}

// Nilai mentah penghitung; selisihnya dihitung di readEncoderDelta()
long readEncoderRaw() {
#if USE_PCNT && ESP_ARDUINO_VERSION_MAJOR >= 3
  int v = 0;
  pcnt_unit_get_count(pcntUnit, &v);
  return v;
#elif USE_PCNT
  int16_t v = 0;
  pcnt_get_counter_value(PCNT_UNIT_0, &v);
  return v;
#else
  portENTER_CRITICAL(&encoderMux);
  long v = encoderTicks;
  portEXIT_CRITICAL(&encoderMux);
  return v;
#endif
}

long readEncoderDelta() {
  static long lastRaw = 0;
  long raw = readEncoderRaw();
  long d = raw - lastRaw;
  lastRaw = raw;
#if USE_PCNT
  // Penghitung kembali ke 0 saat mencapai batas; koreksi lompatannya
  if (d > PCNT_LIMIT / 2) d -= PCNT_LIMIT;
  else if (d < -PCNT_LIMIT / 2) d += PCNT_LIMIT;
#endif
  return d;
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
const int RPM_HIST = 16;

void controlTask(void*) {
  float integralTerm = 0.0f, prevRpm = 0.0f, filteredDeriv = 0.0f, spEff = 0.0f;
  bool firstSample = true;
  bool appliedCW = true;
  long totalTicks = 0;
  uint32_t runStartMs = 0;
  uint32_t telemetryCount = 0;
  uint32_t lastUs = micros();
  uint32_t histUs[RPM_HIST];
  long histTicks[RPM_HIST];
  int histHead = 0, histCount = 0;
  TickType_t wake = xTaskGetTickCount();
  readEncoderDelta(); // buang hitungan sebelum task mulai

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

    long ticks = readEncoderDelta();
    totalTicks += ticks;

    uint32_t nowUs = micros();
    float dtSec = (nowUs - lastUs) / 1000000.0f;
    lastUs = nowUs;
    if (dtSec <= 0.0f) continue;

    // Rumus SKM Hal. 14: RPM = 60 * N / (C * delta_t), dengan delta_t minimal
    // RPM_WINDOW_MS. Untuk Ts >= 50 ms hasilnya sama dengan satu periode Ts.
    histUs[histHead] = nowUs;
    histTicks[histHead] = totalTicks;
    histHead = (histHead + 1) % RPM_HIST;
    if (histCount < RPM_HIST) histCount++;
    int ref = (histHead - 1 + RPM_HIST) % RPM_HIST;
    for (int k = 1; k < histCount; k++) {
      ref = (histHead - 1 - k + 2 * RPM_HIST) % RPM_HIST;
      if (nowUs - histUs[ref] >= RPM_WINDOW_MS * 1000UL) break;
    }
    float spanSec = (nowUs - histUs[ref]) / 1000000.0f;
    if (spanSec <= 0.0f) spanSec = dtSec;
    float rpm = (60.0f * labs(totalTicks - histTicks[ref])) / (c.cpr * spanSec);
    if (histCount < 2) rpm = (60.0f * labs(ticks)) / (c.cpr * dtSec);

    if (c.runPending) runStartMs = nowMs; // t = 0: step diterapkan pada siklus ini
    if (c.runPending || c.resetPid || !c.motorOn) {
      integralTerm = 0.0f;
      filteredDeriv = 0.0f;
      firstSample = true;
    }

    // Setpoint efektif: pengujian memakai step murni, perubahan manual dilandaikan
    // dengan laju rampRps agar motor tidak menyentak.
    if (!c.motorOn || c.stepMode) {
      spEff = rpm;
    } else if (c.runPending || c.rampRps <= 0.0f) {
      spEff = c.setpointRpm;
    } else {
      float maxStep = c.rampRps * dtSec;
      spEff += constrain(c.setpointRpm - spEff, -maxStep, maxStep);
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
      error = spEff - rpm;
      if (firstSample) {
        prevRpm = rpm;
        firstSample = false;
      }
      // Feedforward dari karakteristik open-loop: PID tinggal mengoreksi sisanya,
      // sehingga duty tidak jatuh ke 0 setiap kali RPM sedikit melewati setpoint.
      float ff = (c.ffSlope > 0.01f && spEff > 0.0f)
                   ? constrain(c.ffOffset + spEff / c.ffSlope, 0.0f, 100.0f) : 0.0f;
      pTerm = c.kp * error;
      // Derivatif dari pengukuran, bukan dari error: perubahan setpoint tidak
      // menimbulkan lonjakan (derivative kick).
      float rawDeriv = -(rpm - prevRpm) / dtSec;
      float alpha = dtSec / (0.015f + dtSec);
      filteredDeriv = alpha * rawDeriv + (1.0f - alpha) * filteredDeriv;
      dTerm = c.kd * filteredDeriv;

      // Anti-windup: integral dibekukan saat output jenuh
      float candidate = ff + pTerm + integralTerm + dTerm;
      bool satHigh = (candidate >= 100.0f && error > 0);
      bool satLow  = (candidate <= 0.0f && error < 0);
      if (!satHigh && !satLow) {
        integralTerm = constrain(integralTerm + c.ki * error * dtSec, -60.0f, 100.0f);
      }
      duty = constrain(ff + pTerm + integralTerm + dTerm, 0.0f, 100.0f);
      prevRpm = rpm;
    }

    applyMotorOutput(c.motorOn, appliedCW, duty);

    uint32_t every = (TELEMETRY_MS + periodMs - 1) / periodMs;
    if (c.runPending || ++telemetryCount >= every) {
      telemetryCount = 0;
      Sample smp = {nowMs, c.runId ? nowMs - runStartMs : 0, c, spEff, rpm, duty, error,
                    pTerm, integralTerm, dTerm, ticks, totalTicks};
      // Antrean penuh = pengiriman tertinggal: buang sampel terlama, bukan yang terbaru
      if (xQueueSend(sampleQueue, &smp, 0) != pdTRUE) {
        Sample old;
        xQueueReceive(sampleQueue, &old, 0);
        xQueueSend(sampleQueue, &smp, 0);
      }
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
  if (!doc["rampRpmPerSec"].isNull()) n.rampRps = constrain((float)doc["rampRpmPerSec"], 0.0f, 10000.0f);
  if (!doc["ffSlope"].isNull()) n.ffSlope = constrain((float)doc["ffSlope"], 0.0f, 100.0f);
  if (!doc["ffOffset"].isNull()) n.ffOffset = constrain((float)doc["ffOffset"], -50.0f, 100.0f);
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
Sample batch[MAX_BATCH_ROWS];
int batchCount = 0;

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
    // Sampel yang menumpuk selama terputus sudah basi; mulai lagi dari data baru
    xQueueReset(sampleQueue);
    batchCount = 0;
    mqtt.publish(statusTopic.c_str(), "{\"online\":true}", true);
    mqtt.subscribe((String(TOPIC_PREFIX) + "/cmd/#").c_str());
    Serial.println("MQTT terhubung");
  } else {
    Serial.printf("MQTT gagal, rc=%d\n", mqtt.state());
  }
}

double round2(float v) { return round(v * 100.0) / 100.0; }


void publishBatch() {
  if (batchCount == 0) return;
  const Sample& last = batch[batchCount - 1];
  JsonDocument doc;
  doc["v"]    = 2;
  doc["kp"]   = last.s.kp;
  doc["ki"]   = last.s.ki;
  doc["kd"]   = last.s.kd;
  doc["ts"]   = last.s.sampleTimeMs;
  doc["cpr"]  = last.s.cpr;
  doc["sp"]   = round2(last.s.setpointRpm);
  doc["ffS"]  = round2(last.s.ffSlope);
  doc["ffO"]  = round2(last.s.ffOffset);
  doc["ramp"] = round2(last.s.rampRps);
  JsonArray rows = doc["s"].to<JsonArray>();
  for (int k = 0; k < batchCount; k++) {
    const Sample& p = batch[k];
    uint8_t flags = (p.s.motorOn ? 1 : 0) | (p.s.dirCW ? 2 : 0) | (p.s.stepMode ? 4 : 0) |
                    (p.s.disturbance ? 8 : 0);
    JsonArray r = rows.add<JsonArray>();
    r.add(p.ms - bootMs);
    r.add(p.s.runId);
    r.add(p.runMs);
    r.add(flags);
    r.add(round2(p.spEff));
    r.add(round2(p.rpm));
    r.add(round2(p.duty));
    r.add(round2(p.pTerm));
    r.add(round2(p.iTerm));
    r.add(round2(p.dTerm));
    r.add(p.ticks);
    r.add(p.totalTicks);
  }
  static char buf[1600];
  size_t len = serializeJson(doc, buf, sizeof(buf));
  mqtt.publish((String(TOPIC_PREFIX) + "/telemetry").c_str(), (const uint8_t*)buf, len, false);
  batchCount = 0;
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

  setupEncoder();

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
  mqtt.setBufferSize(2048);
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
    while (xQueueReceive(sampleQueue, &smp, 0) == pdTRUE) {
      if (batchCount == MAX_BATCH_ROWS) { // tertinggal: geser, buang yang terlama
        memmove(batch, batch + 1, sizeof(Sample) * (MAX_BATCH_ROWS - 1));
        batchCount--;
      }
      batch[batchCount++] = smp;
    }
    static unsigned long lastBatchMs = 0;
    if (batchCount > 0 && millis() - lastBatchMs >= BATCH_MS) {
      lastBatchMs = millis();
      publishBatch();
    }
  }
  delay(2);
}
