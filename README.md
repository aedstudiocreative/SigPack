# SigPack — Penandatangan APK Batch

Aplikasi web dan Android lokal untuk menandatangani banyak file APK secara otomatis (**batch processing**) menggunakan sertifikat default **`AED.RSA`** maupun sertifikat kustom (`.p12`/`.pfx`, pasangan `.pem`/`.key`, atau sertifikat RSA baru). Seluruh proses kriptografi berjalan 100% lokal di perangkat Anda tanpa mengunggah file APK atau kunci privat ke server mana pun.

---

## Fitur Utama

- **Penandatanganan Batch Otomatis**: Seret dan lepas banyak file `.apk` atau pilih langsung satu folder sumber untuk menandatangani seluruh antrean secara berurutan dengan progres real-time dan tombol hentikan.
- **Sertifikat Default Siap Pakai (`AED.RSA`)**: Saat pertama kali dibuka, aplikasi langsung menyiapkan dan mengaktifkan sertifikat default:
  - **File tanda tangan v1**: `META-INF/AED.SF` dan `META-INF/AED.RSA`
  - **Subject DN**: `CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID`
  - **Kunci**: RSA 2048-bit (berlaku 25 tahun, disimpan lokal agar fingerprint konsisten)
- **Dukungan Sertifikat Kustom**:
  - Impor keystore **PKCS#12** (`.p12` / `.pfx`) lengkap dengan pemilihan alias kunci.
  - Deteksi otomatis file `.jks` lama beserta perintah konversi ke `.p12`.
  - Impor pasangan sertifikat **X.509** (`.pem` / `.crt`) dan private key **RSA** (`.key` / `.pem`), termasuk kunci terenkripsi.
  - Buat sertifikat self-signed **RSA 2048 / 3072 / 4096-bit** baru dan ekspor kembali ke `.p12` atau `.crt.pem` + `.key.pem`.
- **Skema Tanda Tangan & Optimasi Asli**:
  - **Skema v1** (JAR Signature / PKCS#7 SHA256withRSA) untuk kompatibilitas Android 5+.
  - **Skema v2** (`APK Signature Scheme v2` / `APK Sig Block 42`) dengan digest chunked SHA-256 1 MB untuk Android 7–15+.
  - **Skema v3** (`APK Signature Scheme v3` / `0xf05368c0`) untuk Android 9+ (API 28+) lengkap dengan proteksi anti-stripping pada v1 dan v2.
  - **Zipalign 4-byte** dan opsi **page-align 4 KB** untuk file library native `.so`.
  - Hapus tanda tangan lama (`META-INF/*` dan blok signature sebelumnya) secara otomatis sebelum menandatangani ulang.
- **Opsi Penyimpanan Output Fleksibel**:
  - Simpan langsung ke **folder lokal pilihan** (melalui File System Access API di browser Chromium), lengkap dengan subfolder dan opsi timpa file.
  - Kemas seluruh hasil ke dalam satu **arsip ZIP** terstruktur.
  - Unduh otomatis **satu per satu** per file APK.
  - Pola penamaan file dinamis dengan variabel `{name}`, `{date}`, dan `{time}`.
- **Verifikasi & Inspeksi APK**: Periksa integritas tanda tangan v1, v2, dan v3, kecocokan digest SHA-256 & tanda tangan RSA, detail sertifikat penandatangan lengkap (`CN, OU, O, C`), status zipalign 4-byte, serta daftar isi arsip APK.
- **Antarmuka Bersih & Responsif**:
  - **Mode Terang / Gelap** yang tersimpan otomatis.
  - **Menu 3 garis** berisi sakelar tema, navigasi, **Tentang Aplikasi**, **Syarat dan Ketentuan**, dan **Kebijakan dan Privasi**.
  - **Dialog konfirmasi keluar** saat menekan tombol Kembali (baik di browser maupun di aplikasi Android native).
  - Tombol **Coba APK Contoh** untuk menguji seluruh alur penandatanganan dan verifikasi secara instan.

---

## Struktur Proyek

```text
├── .github/
│   └── workflows/
│       ├── build-apk.yml          # Workflow GitHub Actions build & sign APK
│       └── deploy-pages.yml       # Workflow GitHub Actions deploy ke GitHub Pages
├── android-templates/
│   └── MainActivity.java          # Activity Android dengan dialog konfirmasi keluar
├── src/
│   ├── components/
│   │   ├── BatchQueueView.tsx     # Antrean batch, dropzone, filter & riwayat
│   │   ├── CertificatesView.tsx   # Impor/buat/ekspor sertifikat kustom & AED.RSA
│   │   ├── ExitConfirmDialog.tsx  # Dialog konfirmasi keluar aplikasi
│   │   ├── InfoModal.tsx          # Tentang Aplikasi, Syarat & Ketentuan, Privasi
│   │   ├── OutputSettingsView.tsx # Tujuan folder/ZIP, nama file, skema v1/v2/v3
│   │   └── VerifyApkView.tsx      # Verifikator tanda tangan & inspeksi ZIP/APK
│   ├── lib/
│   │   ├── apkSigner.ts           # Mesin signing v1 (JAR/PKCS#7), v2 & v3 (binary block)
│   │   ├── apkVerifier.ts         # Verifikator kriptografi v1/v2/v3 & cek zipalign
│   │   ├── certManager.ts         # Parser PKCS#12/PEM, generator RSA & default AED.RSA
│   │   ├── format.ts              # Utilitas format ukuran, tanggal, CRC-32, SHA-256
│   │   ├── storage.ts             # File System Access API, bundler ZIP & localStorage
│   │   └── zipBinary.ts           # Parser/writer ZIP biner & injeksi APK Sig Block 42
│   ├── App.tsx                    # Shell utama, sidebar, menu 3 garis & tema
│   ├── index.css                  # Konfigurasi Tailwind CSS v4 & varian dark mode
│   ├── main.tsx                   # Entry point React
│   └── types.ts                   # Definisi tipe TypeScript bersama
├── capacitor.config.json          # Konfigurasi Capacitor Android (HTTPS WebCrypto)
├── index.html                     # Entry HTML & metadata aplikasi
├── package.json                   # Dependensi & skrip npm
└── vite.config.ts                 # Konfigurasi Vite
```

---

## Menjalankan Secara Lokal

### Prasyarat

- **Node.js** versi 20 atau lebih baru (disarankan Node.js 22)
- **npm**

### Langkah Instalasi

```bash
# 1. Instal seluruh dependensi
npm install

# 2. Jalankan server pengembangan (port 3000)
npm run dev

# 3. Pemeriksaan tipe TypeScript
npm run lint

# 4. Bangun bundel produksi
npm run build
```

---

## Build APK Android via GitHub Actions

Repositori ini sudah dilengkapi konfigurasi **Capacitor 8** dan workflow **GitHub Actions** untuk membangun APK Android siap pasang secara otomatis dengan **Target SDK mengikuti versi Android stabil terbaru** (default **Android 16 / API 36**).

### Langkah Build

1. Push proyek ini ke repositori GitHub Anda (branch `main` atau `master`).
2. Buka tab **Actions** di repositori GitHub.
3. Workflow **Build Android APK (SigPack)** akan berjalan otomatis (atau klik **Run workflow** untuk menjalankannya secara manual).
4. Setelah proses selesai, unduh hasil APK dari bagian **Artifacts** dengan nama **`SigPack-AED-signed-apk`** (`SigPack-AED-signed.apk`).

### Alur Otomatis di Workflow

Workflow `.github/workflows/build-apk.yml` menjalankan tahapan berikut:

1. Menyiapkan Node.js 22, Java 21 (Temurin), dan mendeteksi otomatis **Android SDK stabil terbaru** (minimal **Android 16 / API 36**) beserta `build-tools` stabil yang sesuai (dapat di-override manual melalui input `target_sdk` saat menjalankan workflow secara manual).
2. Membangun bundel produksi Vite (`npm run build`).
3. Menyiapkan proyek Android menggunakan **Capacitor 8**, menghasilkan seluruh ukuran icon adaptif (`ic_launcher`, `ic_launcher_round`, `ic_launcher_foreground`) dan splash screen portrait/landscape via `scripts/generate-android-assets.mjs`, serta menyalin `android-templates/MainActivity.java` yang sudah dilengkapi pemilih folder native Android (`ACTION_OPEN_DOCUMENT_TREE`), penyimpanan chunked ke folder pilihan/Download, dan dialog konfirmasi keluar native (`AlertDialog` melalui `OnBackPressedDispatcher`).
4. Memperbarui `compileSdkVersion` & `targetSdkVersion` pada `android/variables.gradle` dan `android/app/build.gradle` ke SDK stabil terbaru, serta menaikkan **`versionCode`** (`100 + github.run_number`) dan **`versionName`** (`1.0.<run_number>`) secara otomatis dengan `applicationId` tetap (`com.aedstudiocreative.sigpack`).
5. Menyiapkan keystore PKCS#12 bertanda **`AED.RSA`** (`CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID`). Jika GitHub Secrets belum diisi, keystore default otomatis disimpan ke **GitHub Actions Cache** agar build berikutnya tetap memakai tanda tangan yang sama sehingga **APK dapat langsung di-update tanpa menghapus versi lama**.
6. Menjalankan `./gradlew assembleRelease` (dengan fallback otomatis ke API 36 apabila SDK baru belum didukung penuh oleh versi AGP).
7. Melakukan perataan **`zipalign -p -f 4`**, menandatangani APK dengan **`apksigner`** (skema **v1 + v2 + v3**), serta memverifikasi sertifikat dan nilai `targetSdkVersion` APK menggunakan `apksigner verify` dan `aapt2 dump badging`.
8. Mengunggah file APK bertanda tangan (`SigPack-v1.0.<run_number>-API<targetSdk>-AED-signed.apk`) ke Artifacts selama 30 hari.

### Menggunakan Keystore Permanen (Sangat Disarankan)

Agar tanda tangan aplikasi tetap permanen meskipun cache GitHub Actions kedaluwarsa (sehingga update tanpa uninstall selalu berhasil selamanya), tambahkan secrets berikut di **Settings → Secrets and variables → Actions**:

| Nama Secret | Keterangan |
| --- | --- |
| `KEYSTORE_BASE64` | Isi file keystore `.p12` yang di-encode Base64 (`base64 -w0 aed.p12`) |
| `KEYSTORE_PASSWORD` | Kata sandi keystore |
| `KEY_ALIAS` | Alias kunci di dalam keystore (default: `AED`) |
| `KEY_PASSWORD` | Kata sandi private key (default mengikuti `KEYSTORE_PASSWORD`) |

> Anda juga dapat membuat atau mengonversi file `.p12` menjadi **`KEYSTORE_BASE64.txt`** satu baris murni langsung dari aplikasi melalui menu **Sertifikat Kustom → Base64** (atau tombol **Ekspor → Unduh KEYSTORE_BASE64.txt** pada sertifikat aktif).

### Konversi Keystore `.jks` ke `.p12`

Jika Anda memiliki keystore Java lama berformat `.jks`, konversikan terlebih dahulu ke `.p12` menggunakan `keytool`:

```bash
keytool -importkeystore \
  -srckeystore app.jks \
  -destkeystore app.p12 \
  -deststoretype PKCS12
```

---

## Deploy ke GitHub Pages

Repositori ini sudah dilengkapi workflow **`.github/workflows/deploy-pages.yml`** dan dukungan `VITE_BASE_PATH` otomatis di `vite.config.ts` sehingga aplikasi web SigPack dapat dipublikasikan ke GitHub Pages tanpa konfigurasi manual yang rumit.

1. Push proyek ini ke repositori GitHub Anda (branch `main` atau `master`).
2. Buka **Settings → Pages** di repositori GitHub.
3. Pada bagian **Build and deployment → Source**, pilih **GitHub Actions**.
4. Buka tab **Actions** dan jalankan workflow **Deploy to GitHub Pages** (atau tunggu berjalan otomatis setelah push).
5. Setelah selesai, aplikasi web langsung dapat diakses di URL GitHub Pages repositori Anda (`https://<username>.github.io/<nama-repo>/`).

---

## Panduan Singkat Penggunaan

1. **Siapkan Sertifikat**: Sertifikat default **`AED.RSA`** (`CN=AED STUDIO CREATIVE, OU=MALANGBONG, O=GARUT, C=ID`) langsung aktif. Jika ingin memakai sertifikat sendiri, buka menu **Sertifikat Kustom**.
2. **Atur Tujuan Penyimpanan**: Buka **Pengaturan Output** untuk memilih simpan langsung ke folder lokal, arsip ZIP, atau unduhan per file, serta mengatur pola nama file dan skema tanda tangan (`v1`, `v2`, `v3`, `zipalign`).
3. **Tambahkan File APK**: Di menu **Antrean Batch**, seret dan lepas file `.apk`, pilih folder berisi APK, atau klik **Coba APK Contoh** untuk menguji alur.
4. **Jalankan Penandatanganan**: Klik **Tandatangani Semua** dan pantau progres hingga selesai.
5. **Verifikasi Hasil**: Klik ikon perisai pada baris APK atau buka menu **Verifikasi APK** untuk memastikan tanda tangan v1, v2, v3, dan zipalign valid.

---

## Privasi & Keamanan

- Seluruh pemrosesan file APK, sertifikat, kunci privat, zipalign, dan verifikasi dilakukan **100% lokal di perangkat/browser Anda**.
- Sertifikat kustom yang Anda impor serta kata sandi keystore hanya berada di memori sementara selama tab aplikasi terbuka.
- Penyimpanan lokal browser (`localStorage`) hanya digunakan untuk preferensi tema (terang/gelap), pengaturan output, ringkasan riwayat penandatanganan, dan sertifikat default `AED.RSA`.
- Aplikasi tidak menggunakan pelacakan pihak ketiga maupun pengiriman telemetri eksternal.

> **Catatan**: Akses langsung penulisan ke folder lokal menggunakan File System Access API didukung oleh browser berbasis Chromium (Chrome, Edge, Brave, Opera) pada konteks top-level. Jika aplikasi dibuka di dalam frame pratinjau atau browser yang membatasi akses folder, gunakan opsi **Arsip ZIP** untuk mengunduh seluruh hasil sekaligus.

---

## Lisensi & Hak Cipta

**@ 2026 | Aed Studio Creative**
