# Pengaduk Mini PID · Monitoring IoT & Kendali Motor DC

Dashboard web untuk memantau, mengendalikan, dan mengambil data uji **Pengaduk Mini PID** (Tugas Besar Sistem Kendali dan Mekanika, Kelompok 07).

## Perangkat keras
- **Mikrokontroler**: ESP32 DevKitC
- **Motor**: JGA25-370 12 V 220 RPM dengan encoder bawaan (A = GPIO 32, B = GPIO 33)
- **Driver**: BTS7960 (RPWM = 25, LPWM = 26, R_EN & L_EN = 27, PWM 20 kHz 8-bit)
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

## Broker MQTT (EMQX Serverless)
- ESP32: `z885afc1.aka.ap-southeast-1.emqxsl.com`, port **8883** (TLS).
- Browser: `wss://z885afc1.aka.ap-southeast-1.emqxsl.com:8084/mqtt` (sudah menjadi bawaan di menu Koneksi ESP32).
- Keduanya wajib memakai username dan password dari dashboard EMQX. Password di website tidak disimpan dan tidak ditulis di kode, karena situs Vercel bisa dibuka siapa saja.

## Firmware
Satu-satunya sketch ada di `firmware/esp32_pengaduk_pid_mqtt/`. Library: PubSubClient dan ArduinoJson v7.

1. Bila `secrets.h` belum ada, salin `secrets.example.h` menjadi `secrets.h` di folder yang sama.
2. Di `secrets.h`, isi `WIFI_SSID`, `WIFI_PASSWORD`, `MQTT_USER`, `MQTT_PASS`, lalu tempel CA certificate dari dashboard EMQX ke `EMQX_CA_CERT`.
3. Buka `esp32_pengaduk_pid_mqtt.ino` di Arduino IDE, lalu Verify dan Upload.

`secrets.h` dikecualikan dari Git, jadi password tidak ikut ter-push ke GitHub.

Motor mati otomatis bila MQTT terputus lebih dari 5 detik (`FAILSAFE_MS`).

Catatan kendali:
- Encoder dibaca penghitung hardware PCNT dengan filter glitch (`USE_PCNT 1`). Bila bagian PCNT gagal dikompilasi di board Anda, ubah menjadi `0` untuk kembali ke interrupt.
- RPM dihitung dari jendela minimal 50 ms. Ts 50 ms adalah nilai yang disarankan; Ts 10–20 ms hanya untuk membandingkan pengaruh Ts.
- Setpoint yang diubah manual dilandaikan (default 100 RPM/s). Tombol uji tetap memakai step murni.
- Feedforward opsional diambil dari hasil uji Open-Loop 10–100% (tombol di halaman PID Tuning).

Telemetri dikirim berkelompok tiap 100 ms dalam format ringkas (`"v":2`, larik `s`). Bila pengiriman tertinggal, sampel terlama dibuang sehingga grafik tidak tertinggal. Website menampilkan keterlambatan data di header dan halaman Koneksi; di atas 1 detik muncul peringatan.

### Cek CPR encoder
1. Di halaman Koneksi ESP32, bagian Kalibrasi CPR, isi Jumlah putaran = 10 dan pastikan motor mati.
2. Tandai poros output, tekan Mulai hitung, putar poros dengan tangan tepat 10 putaran, lalu simpan.
3. Cek hasilnya: dengan CPR benar, duty 100% tanpa beban (mode Step Duty) terbaca sekitar 220 RPM, sedikit di bawahnya bila tegangan turun. Jauh di atas 220 berarti CPR terlalu kecil atau ada pulsa derau.
