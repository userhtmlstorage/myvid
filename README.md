# MyVid

Website hosting video anonim yang ringan, cepat, dan siap deploy, terinspirasi oleh videy.co. Dibangun menggunakan **HTML, CSS, dan JavaScript murni** di sisi frontend serta **Node.js, Express, dan SQLite** di sisi backend.

## Fitur Utama

- **Upload Anonim Tanpa Login**: Unggah video langsung melalui *drag & drop* atau pemilih berkas tanpa registrasi.
- **Validasi Format & Ukuran Ketat**: Hanya menerima berkas video **MP4** (`.mp4`) dan **MOV** (`.mov`) dengan ukuran maksimal **100 MB**, termasuk pemeriksaan *header* berkas untuk menolak file rusak atau ekstensi palsu.
- **Tautan Lengkap Setelah Upload**:
  - Link berbagi video (`/v/:id`)
  - Kode embed HTML (`<iframe>` ke `/embed/:id`)
  - Link penghapusan unik dengan token hapus (`/delete/:id?token=...`)
- **Pemutar Video Bersih**: Tanpa iklan, tanpa rekomendasi video lain, mendukung *HTTP Range Requests* (`206 Partial Content`) agar *seeking* berjalan lancar di HP, tablet, dan laptop.
- **Mode Gelap Sederhana & Desain Ringan**: Menggunakan font sistem bawaan perangkat, warna utama biru lembut (`#3b82f6`), dan tombol ganti tema Terang/Gelap.
- **Pembersihan Otomatis Opsional**: Video yang lama tidak ditonton dapat dihapus otomatis sesuai konfigurasi `AUTO_DELETE_INACTIVE_DAYS` di `.env`.

## Struktur Proyek

```text
.
├── db.js                 # Modul database SQLite (better-sqlite3)
├── server.js             # Server Express (upload, streaming, API hapus)
├── public/               # Frontend HTML, CSS, & JS murni
│   ├── index.html        # Halaman utama unggah video
│   ├── watch.html        # Halaman pemutar video
│   ├── embed.html        # Halaman player untuk iframe embed
│   ├── delete.html       # Halaman konfirmasi penghapusan video
│   ├── 404.html          # Halaman tidak ditemukan
│   ├── css/style.css     # CSS ringan + mode gelap
│   └── js/
│       ├── theme.js      # Pengelola mode gelap
│       ├── app.js        # Logika unggah & progress bar
│       ├── watch.js      # Logika pemutar video
│       └── delete.js     # Logika penghapusan dengan token
├── .env.example          # Contoh variabel lingkungan
├── package.json          # Daftar dependensi dan skrip
└── README.md             # Panduan instalasi dan deploy
```

> Catatan: Direktori `uploads/` dan file SQLite `database.db` dibuat otomatis secara relatif saat server dijalankan.

## Persyaratan

- **Node.js >= 22.18.0**
- **npm**

## Cara Menjalankan Secara Lokal

1. **Pasang dependensi:**

   ```bash
   npm install
   ```

2. **(Opsional) Buat file `.env` dari `.env.example`:**

   ```bash
   cp .env.example .env
   ```

   Untuk menjalankan secara lokal di `localhost`, kosongkan `APP_URL=` atau isi `APP_URL=http://localhost:3000`.

3. **Jalankan server:**

   ```bash
   node server.js
   ```

   *(Atau gunakan `npm start`.)*

4. **Buka di browser:**

   Akses `http://localhost:3000`.

---

## Panduan Deploy (VPS / Render / Railway)

### ⚠️ Penting: Vercel TIDAK Cocok

Jangan deploy MyVid ke **Vercel** (Serverless):
- Vercel tidak memiliki penyimpanan disk permanen (*filesystem* bersifat *ephemeral/read-only*), sehingga file video di `./uploads` dan database SQLite `./database.db` akan hilang/gagal ditulis.
- Vercel membatasi ukuran *payload* request Serverless Function sekitar **4,5 MB**, sedangkan MyVid menerima unggahan video hingga **100 MB**.

Gunakan layanan yang menyediakan server Node.js persisten beserta *disk/volume* permanen berikut:

### Variabel Lingkungan yang Wajib Diisi di Panel Hosting

Tambahkan variabel berikut di panel **Environment Variables** layanan hosting Anda:

| Variabel | Contoh Nilai | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port server (di Render/Railway biasanya otomatis disuntikkan oleh platform). |
| `APP_URL` | `https://myvid-contoh.onrender.com` | **Wajib diisi** dengan domain HTTPS publik Anda agar link berbagi, embed, dan link hapus selalu menggunakan host produksi yang benar. |
| `MAX_FILE_SIZE_MB` | `100` | Batas maksimal ukuran upload video dalam MB. |
| `UPLOAD_DIR` | `./uploads` | Path relatif penyimpanan video (arahkan ke folder di dalam *Persistent Disk/Volume* bila perlu, misalnya `./storage/uploads`). |
| `DB_PATH` | `./database.db` | Path relatif file database SQLite (arahkan ke folder *Persistent Disk/Volume*, misalnya `./storage/database.db`). |
| `AUTO_DELETE_INACTIVE_DAYS` | `90` | Hapus otomatis video yang tidak ditonton selama N hari (`0` untuk menonaktifkan). |
| `V` | `1.0.0` | Versi aplikasi yang tampil di log startup dan `/api/health`. |

---

### Opsi 1: Deploy di Render (Disarankan pakai Persistent Disk)

1. Hubungkan repositori proyek ke **Render** sebagai **Web Service** (Environment: **Node**).
2. Atur **Build Command**: `npm install`
3. Atur **Start Command**: `node server.js`
4. Aktifkan **Persistent Disk** pada menu *Disks* (mount path misalnya `/opt/render/project/src/storage` atau subdirektori relatif `./storage`), lalu atur di *Environment Variables*:
   - `UPLOAD_DIR=./storage/uploads`
   - `DB_PATH=./storage/database.db`
   - `APP_URL=https://<nama-service-anda>.onrender.com`
5. Pastikan versi Node di Render memakai **Node 22.18.0+** (otomatis terbaca dari `engines` di `package.json`).

### Opsi 2: Deploy di Railway (Pakai Volume)

1. Buat proyek baru di **Railway** dari repositori proyek ini.
2. Tambahkan **Volume** dan mount ke folder penyimpanan di dalam direktori kerja (misalnya `./storage`).
3. Atur **Start Command**: `node server.js`
4. Isi **Variables** di panel Railway:
   - `APP_URL=https://<domain-railway-anda>.up.railway.app`
   - `UPLOAD_DIR=./storage/uploads`
   - `DB_PATH=./storage/database.db`
   - `MAX_FILE_SIZE_MB=100`
   - `AUTO_DELETE_INACTIVE_DAYS=90`
   - `V=1.0.0`

### Opsi 3: Deploy di VPS Biasa (Ubuntu/Debian + PM2 + Nginx)

1. Pasang **Node.js 22 LTS** dan **PM2**:

   ```bash
   npm install --omit=dev
   npm install -g pm2
   cp .env.example .env
   ```

   Edit `.env` dan ubah `APP_URL=https://domainanda.com`.

2. Jalankan dengan PM2:

   ```bash
   pm2 start server.js --name myvid
   pm2 save
   ```

3. Konfigurasikan **Nginx** sebagai *reverse proxy* dengan `client_max_body_size 110M` agar video 100 MB tidak ditolak Nginx:

   ```nginx
   server {
       listen 80;
       server_name domainanda.com;

       client_max_body_size 110M;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_request_buffering off;
       }
   }
   ```

4. Aktifkan HTTPS dengan Certbot:

   ```bash
   sudo certbot --nginx -d domainanda.com
   ```
