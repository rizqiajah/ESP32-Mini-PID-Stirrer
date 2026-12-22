#pragma once
// Data rahasia Pengaduk Mini PID. File secrets.h TIDAK ikut ke Git (lihat .gitignore).
// Salin file ini menjadi secrets.h di folder yang sama, lalu isi nilainya.

// WiFi 2,4 GHz (ESP32 tidak mendukung 5 GHz)
const char* WIFI_SSID     = "NAMA_WIFI_ANDA";
const char* WIFI_PASSWORD = "PASSWORD_WIFI_ANDA";

// Pengguna MQTT dari dashboard EMQX: Access Control > Authentication
const char* MQTT_USER     = "USERNAME_EMQX";
const char* MQTT_PASS     = "PASSWORD_EMQX";

// CA certificate EMQX: unduh dari halaman Overview deployment di dashboard EMQX,
// buka file .crt/.pem dengan Notepad, lalu tempel SELURUH isinya di antara
// R"EOF( dan )EOF", termasuk baris BEGIN CERTIFICATE dan END CERTIFICATE.
// Bila dibiarkan kosong, ESP32 tetap tersambung tanpa verifikasi server (tidak disarankan).
const char* EMQX_CA_CERT = R"EOF()EOF";
// Contoh bentuk setelah diisi:
// const char* EMQX_CA_CERT = R"EOF(
// -----BEGIN CERTIFICATE-----
// MIIDjjCCAnagAwIBAgIQ...
// -----END CERTIFICATE-----
// )EOF";
