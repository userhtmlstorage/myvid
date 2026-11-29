import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import {
  closeDatabase,
  deleteVideoById,
  getExpiredVideos,
  getVideoById,
  incrementVideoViews,
  insertVideo,
  touchVideoLastViewed,
} from './db.js';

const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const parsedMaxMb = Number.parseInt(process.env.MAX_FILE_SIZE_MB || '100', 10);
const MAX_FILE_SIZE_MB = Number.isFinite(parsedMaxMb) && parsedMaxMb > 0 ? parsedMaxMb : 100;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const rawUploadDir = (process.env.UPLOAD_DIR || './uploads').trim();
const normalizedUploadDir = path.normalize(rawUploadDir);
const UPLOAD_DIR =
  path.isAbsolute(normalizedUploadDir) || normalizedUploadDir.startsWith('..')
    ? path.join('.', 'uploads')
    : normalizedUploadDir;
const PUBLIC_DIR = 'public';

const parsedInactiveDays = Number.parseInt(process.env.AUTO_DELETE_INACTIVE_DAYS || '90', 10);
const AUTO_DELETE_INACTIVE_DAYS =
  Number.isFinite(parsedInactiveDays) && parsedInactiveDays >= 0 ? parsedInactiveDays : 90;
const APP_VERSION = (process.env.V || '1.0.0').trim();

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov']);
const ALLOWED_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'application/mp4',
]);

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{6,24}$/;
const SAFE_STORED_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(mp4|mov)$/;
const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;
const DISALLOWED_FTYP_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1']);
const QUICKTIME_CONTAINER_BOXES = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

function generateId(byteLength = 6) {
  return crypto.randomBytes(byteLength).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function sanitizeOriginalName(name) {
  const base = path.basename(name || 'video.mp4').replace(/[^\w.\- ]+/g, '_').trim();
  return (base || 'video.mp4').slice(0, 120);
}

function resolveRelativeUploadPath(storedFilename) {
  if (!SAFE_STORED_FILENAME_REGEX.test(storedFilename)) {
    return null;
  }
  const joined = path.join(UPLOAD_DIR, storedFilename);
  const rel = path.relative(UPLOAD_DIR, joined);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel !== storedFilename) {
    return null;
  }
  return joined;
}

function removeFileQuietly(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Abaikan kegagalan hapus file sementara
  }
}

function validateVideoContainer(filePath, fileSize) {
  if (fileSize < 128) {
    return { valid: false, reason: 'Ukuran file terlalu kecil atau video rusak.' };
  }

  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, header, 0, header.length, 0);

    if (bytesRead < 12) {
      return { valid: false, reason: 'Header file video tidak lengkap atau rusak.' };
    }

    const boxSize = header.readUInt32BE(0);
    const boxType = header.subarray(4, 8).toString('ascii');

    if (boxSize !== 1 && boxSize !== 0 && boxSize < 8) {
      return { valid: false, reason: 'Struktur kontainer video tidak valid atau rusak.' };
    }

    if (boxSize > 1 && boxSize > fileSize) {
      return { valid: false, reason: 'File video terpotong atau rusak.' };
    }

    if (!QUICKTIME_CONTAINER_BOXES.has(boxType)) {
      return { valid: false, reason: 'Format file tidak valid. Hanya berkas video MP4 dan MOV asli yang diizinkan.' };
    }

    if (boxType === 'ftyp') {
      if (bytesRead < 12) {
        return { valid: false, reason: 'Header ftyp tidak lengkap.' };
      }
      const majorBrand = header.subarray(8, 12).toString('ascii');
      if (DISALLOWED_FTYP_BRANDS.has(majorBrand)) {
        return { valid: false, reason: 'File gambar berkedok MP4/MOV tidak diizinkan.' };
      }
    }

    return { valid: true };
  } catch {
    return { valid: false, reason: 'Gagal membaca berkas video yang diunggah.' };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Abaikan error close
      }
    }
  }
}

function getBaseUrl(req) {
  const configuredRaw = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredRaw) {
    try {
      const parsed = new URL(configuredRaw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Abaikan APP_URL jika format URL tidak valid, lanjutkan ke deteksi request
    }
  }

  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const protocol =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : req.protocol === 'https'
        ? 'https'
        : 'http';

  const forwardedHost = (req.get('x-forwarded-host') || '').split(',')[0].trim();
  const requestHost = (req.get('host') || '').trim();
  const candidateHost = forwardedHost || requestHost;
  const safeHost = SAFE_HOST_REGEX.test(candidateHost) ? candidateHost : `localhost:${PORT}`;

  return `${protocol}://${safeHost}`;
}

function createRateLimiter(maxRequests, windowMs) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) {
        hits.delete(key);
      }
    }
  }, windowMs);
  sweep.unref();

  return (req, res, next) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const current = hits.get(ip);

    if (!current || current.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (current.count >= maxRequests) {
      res.status(429).json({
        error: 'Terlalu banyak permintaan. Silakan tunggu sebentar sebelum mencoba lagi.',
      });
      return;
    }

    current.count += 1;
    next();
  };
}

function cleanupInactiveVideos() {
  if (AUTO_DELETE_INACTIVE_DAYS <= 0) {
    return;
  }
  const cutoff = Date.now() - AUTO_DELETE_INACTIVE_DAYS * 24 * 60 * 60 * 1000;
  try {
    const expired = getExpiredVideos(cutoff);
    for (const item of expired) {
      const filePath = resolveRelativeUploadPath(item.stored_filename);
      removeFileQuietly(filePath);
      deleteVideoById(item.id);
    }
  } catch {
    // Abaikan kegagalan siklus pembersihan berkala
  }
}

class UnsupportedFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedFormatError';
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.mp4';
    const tempName = `tmp_${crypto.randomBytes(12).toString('hex')}${safeExt}`;
    cb(null, tempName);
  },
});

const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();

    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(mime)) {
      cb(new UnsupportedFormatError('Format tidak didukung. Hanya file video MP4 (.mp4) dan MOV (.mov) yang diizinkan.'));
      return;
    }
    cb(null, true);
  },
}).single('video');

const uploadRateLimit = createRateLimiter(20, 15 * 60 * 1000);
const deleteRateLimit = createRateLimiter(30, 15 * 60 * 1000);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '16kb' }));
app.use(express.static(PUBLIC_DIR));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, version: APP_VERSION, maxFileSizeMb: MAX_FILE_SIZE_MB });
});

app.post('/api/upload', uploadRateLimit, (req, res) => {
  uploadMiddleware(req, res, (err) => {
    if (err) {
      if (req.file?.path) {
        removeFileQuietly(req.file.path);
      }

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: `Ukuran file melebihi batas maksimal ${MAX_FILE_SIZE_MB} MB.`,
          });
          return;
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE') {
          res.status(400).json({
            error: 'Field unggahan tidak valid. Gunakan field "video" untuk satu file.',
          });
          return;
        }
        res.status(400).json({
          error: 'Gagal mengunggah file. Pastikan koneksi stabil dan file tidak rusak.',
        });
        return;
      }

      if (err instanceof UnsupportedFormatError) {
        res.status(415).json({ error: err.message });
        return;
      }

      res.status(500).json({ error: 'Terjadi kesalahan pada server saat menerima file.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'Tidak ada file video yang dipilih untuk diunggah.' });
      return;
    }

    const uploadedFile = req.file;

    if (req.aborted) {
      removeFileQuietly(uploadedFile.path);
      res.status(499).json({ error: 'Unggahan dibatalkan sebelum selesai.' });
      return;
    }

    const validation = validateVideoContainer(uploadedFile.path, uploadedFile.size);
    if (!validation.valid) {
      removeFileQuietly(uploadedFile.path);
      res.status(400).json({
        error: validation.reason || 'File video rusak atau format tidak valid.',
      });
      return;
    }

    const deleteToken = crypto.randomBytes(24).toString('base64url');
    const ext = path.extname(uploadedFile.originalname).toLowerCase() === '.mov' ? '.mov' : '.mp4';
    const canonicalMime = ext === '.mov' ? 'video/quicktime' : 'video/mp4';

    let finalPath = null;
    let savedId = null;

    try {
      const now = Date.now();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidateId = generateId(6);
        const storedFilename = `${candidateId}${ext}`;
        const candidatePath = resolveRelativeUploadPath(storedFilename);
        if (!candidatePath) continue;

        if (!getVideoById(candidateId)) {
          fs.renameSync(uploadedFile.path, candidatePath);
          finalPath = candidatePath;
          savedId = candidateId;

          insertVideo({
            id: candidateId,
            original_name: sanitizeOriginalName(uploadedFile.originalname),
            stored_filename: storedFilename,
            mime_type: canonicalMime,
            file_ext: ext,
            size_bytes: uploadedFile.size,
            delete_token_hash: hashToken(deleteToken),
            created_at: now,
            last_viewed_at: now,
          });
          break;
        }
      }

      if (!savedId || !finalPath) {
        removeFileQuietly(uploadedFile.path);
        res.status(500).json({ error: 'Gagal menyiapkan lokasi penyimpanan video.' });
        return;
      }

      const baseUrl = getBaseUrl(req);
      const shareUrl = `${baseUrl}/v/${savedId}`;
      const embedUrl = `${baseUrl}/embed/${savedId}`;
      const deleteUrl = `${baseUrl}/delete/${savedId}?token=${encodeURIComponent(deleteToken)}`;
      const embedCode = `<iframe src="${embedUrl}" width="640" height="360" frameborder="0" allowfullscreen allow="autoplay; fullscreen"></iframe>`;

      res.status(201).json({
        id: savedId,
        originalName: sanitizeOriginalName(uploadedFile.originalname),
        mimeType: canonicalMime,
        sizeBytes: uploadedFile.size,
        shareUrl,
        embedUrl,
        embedCode,
        deleteUrl,
        deleteToken,
        warning: 'Video dapat dihapus otomatis jika sudah lama tidak ditonton, simpan link dan token hapus Anda!',
      });
    } catch {
      removeFileQuietly(uploadedFile.path);
      removeFileQuietly(finalPath);
      res.status(500).json({ error: 'Gagal menyimpan metadata video ke database.' });
    }
  });
});

app.get('/api/videos/:id', (req, res) => {
  const { id } = req.params;
  if (!VIDEO_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'ID video tidak valid.' });
    return;
  }

  const video = getVideoById(id);
  if (!video) {
    res.status(404).json({ error: 'Video tidak ditemukan atau telah dihapus.' });
    return;
  }

  const filePath = resolveRelativeUploadPath(video.stored_filename);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Berkas video tidak lagi tersedia di server.' });
    return;
  }

  const shouldCountView = req.query.count !== '0';
  const now = Date.now();
  if (shouldCountView) {
    incrementVideoViews(id, now);
  }

  const baseUrl = getBaseUrl(req);
  res.json({
    id: video.id,
    originalName: video.original_name,
    mimeType: video.mime_type,
    fileExt: video.file_ext,
    sizeBytes: video.size_bytes,
    views: shouldCountView ? video.views + 1 : video.views,
    createdAt: video.created_at,
    streamUrl: `/stream/${video.id}`,
    shareUrl: `${baseUrl}/v/${video.id}`,
    embedUrl: `${baseUrl}/embed/${video.id}`,
  });
});

app.delete('/api/videos/:id', deleteRateLimit, (req, res) => {
  const { id } = req.params;
  if (!VIDEO_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'ID video tidak valid.' });
    return;
  }

  const authHeader = req.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerToken = (req.get('x-delete-token') || '').trim();
  const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const suppliedToken = bearerToken || headerToken || bodyToken;

  if (!suppliedToken) {
    res.status(401).json({ error: 'Token penghapusan wajib disertakan.' });
    return;
  }

  const video = getVideoById(id);
  if (!video) {
    res.status(404).json({ error: 'Video tidak ditemukan atau sudah dihapus sebelumnya.' });
    return;
  }

  const suppliedHashBuf = Buffer.from(hashToken(suppliedToken), 'hex');
  const storedHashBuf = Buffer.from(video.delete_token_hash, 'hex');

  if (
    suppliedHashBuf.length !== storedHashBuf.length ||
    !crypto.timingSafeEqual(suppliedHashBuf, storedHashBuf)
  ) {
    res.status(403).json({ error: 'Token penghapusan tidak valid atau tidak cocok.' });
    return;
  }

  const filePath = resolveRelativeUploadPath(video.stored_filename);
  removeFileQuietly(filePath);
  deleteVideoById(video.id);

  res.json({ ok: true, message: 'Video berhasil dihapus secara permanen.' });
});

app.get('/stream/:id', (req, res) => {
  const { id } = req.params;
  if (!VIDEO_ID_REGEX.test(id)) {
    res.status(400).send('ID video tidak valid.');
    return;
  }

  const video = getVideoById(id);
  if (!video) {
    res.status(404).send('Video tidak ditemukan.');
    return;
  }

  const filePath = resolveRelativeUploadPath(video.stored_filename);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).send('File video tidak ditemukan.');
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  if (fileSize === 0) {
    res.status(404).send('Berkas video kosong.');
    return;
  }

  const rangeHeader = req.headers.range;
  touchVideoLastViewed(id, Date.now());

  res.setHeader('Content-Type', video.mime_type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Content-Disposition', `inline; filename="${video.stored_filename}"`);

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (!match || (!match[1] && !match[2])) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    let start;
    let end;

    if (!match[1] && match[2]) {
      const suffixLength = Number.parseInt(match[2], 10);
      if (Number.isNaN(suffixLength) || suffixLength <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      start = Math.max(0, fileSize - suffixLength);
      end = fileSize - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    }

    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start < 0 ||
      start >= fileSize ||
      start > end
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.end();
      }
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(fileSize));
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.end();
    }
  });
  stream.pipe(res);
});

app.get('/v/:id', (_req, res) => {
  res.sendFile('watch.html', { root: PUBLIC_DIR });
});

app.get('/embed/:id', (_req, res) => {
  res.sendFile('embed.html', { root: PUBLIC_DIR });
});

app.get('/delete/:id', (_req, res) => {
  res.sendFile('delete.html', { root: PUBLIC_DIR });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
});

app.use((_req, res) => {
  res.status(404).sendFile('404.html', { root: PUBLIC_DIR });
});

cleanupInactiveVideos();
const cleanupInterval = setInterval(cleanupInactiveVideos, 6 * 60 * 60 * 1000);
cleanupInterval.unref();

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`MyVid v${APP_VERSION} berjalan di http://localhost:${PORT}`);
});

function shutdown() {
  clearInterval(cleanupInterval);
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
