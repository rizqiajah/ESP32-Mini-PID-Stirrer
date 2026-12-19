# Pengaduk Mini PID · Monitoring IoT & Kendali Motor DC

Dashboard web untuk memantau, mengendalikan, dan mengambil data uji **Pengaduk Mini PID** (Tugas Besar Sistem Kendali dan Mekanika, Kelompok 07).

## Perangkat keras
- **Mikrokontroler**: ESP32 DevKitC
- **Motor**: JGA25-370 12 V 220 RPM dengan encoder bawaan (A = GPIO 32, B = GPIO 33)
- **Driver**: BTS7960 (RPWM = 25, LPWM = 26, R_EN & L_EN = 27, PWM 1 kHz 8-bit)
- **Buck converter**: LM2596

> CPR encoder bawaan firmware adalah 937,2 (rasio 21,3). Rasio itu lazimnya milik varian 280 RPM, jadi **kalibrasi dulu** di menu Koneksi ESP32. Semua nilai RPM bergantung pada angka ini.

## Menu
| Menu | Isi laporan |
|---|---|
| Beranda Utama | Telemetri live, kontrol cepat, log |
| Open-Loop | 3.2: tabel linearitas, Gambar 3.4 (PWM vs RPM), Gambar 3.5 (step open-loop) |
| PID Tuning | 3.3: Ziegler–Nichols, gain tiap variasi, Gambar 3.6, tabel perbandingan |
| Uji Konsistensi & Gangguan | 3.4–3.5: repetisi N ≥ 5 dengan μ dan σ, uji gangguan, Gambar 3.7 |
| Pengaruh Ts | Ilustrasi pengaruh sampling (selalu simulasi) |
| Koneksi ESP32 | Sumber data, broker MQTT, kalibrasi CPR |

Setiap grafik bisa diunduh sebagai PNG berlatar putih, dan setiap tabel bisa disalin ke Word atau diunduh sebagai CSV. Data uji tersimpan di browser. Data **simulasi** dan **ESP32** disimpan terpisah; hanya data ESP32 yang merupakan hasil ukur.

Tombol **Reset Semua Data** di bagian atas menghapus semua hasil uji (simulasi dan ESP32), grafik, serta log, dan mengembalikan pengaturan ke nilai awal. Pengaturan koneksi bisa dipertahankan. CPR yang tersimpan di ESP32 tidak ikut direset.

## Definisi parameter
- Td: waktu mencapai 50%. Tr: 10% ke 90%. Ts: masuk dan bertahan di pita ±2% / ±5%. Mp: overshoot maksimum. Keempatnya terhadap nilai akhir respons (bisa diganti ke setpoint).
- ess: selisih nilai akhir terhadap setpoint, dalam persen setpoint.
- σ: standar deviasi sampel (pembagi N − 1).
- Recovery time: sejak gangguan diberikan sampai RPM kembali dan bertahan di pita toleransi setpoint.

## Menjalankan
```bash
npm install
npm run dev
npm run build
```
Deploy ke Vercel memakai `vercel.json`.

## Firmware
`firmware/esp32_pengaduk_pid_mqtt/esp32_pengaduk_pid_mqtt.ino`, dengan library PubSubClient dan ArduinoJson v7.

1. Isi `WIFI_SSID` dan `WIFI_PASSWORD`.
2. Ganti `TOPIC_PREFIX` dengan teks unik, lalu isi nilai yang sama di menu Koneksi ESP32. Broker bawaan bersifat publik.
3. Unggah, buka website, pilih Koneksi ESP32, lalu Hubungkan.

Motor mati otomatis bila MQTT terputus lebih dari 5 detik (`FAILSAFE_MS`).
