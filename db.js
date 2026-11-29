import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const rawDbPath = (process.env.DB_PATH || './database.db').trim();
const normalizedDbPath = path.normalize(rawDbPath);
const safeDbPath =
  path.isAbsolute(normalizedDbPath) || normalizedDbPath.startsWith('..')
    ? path.join('.', 'database.db')
    : normalizedDbPath;

const dbDir = path.dirname(safeDbPath);
if (dbDir && dbDir !== '.') {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(safeDbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    original_name TEXT NOT NULL,
    stored_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_ext TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    delete_token_hash TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_viewed_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_videos_last_viewed
    ON videos(last_viewed_at);
`);

const insertStmt = db.prepare(`
  INSERT INTO videos (
    id, original_name, stored_filename, mime_type, file_ext,
    size_bytes, delete_token_hash, views, created_at, last_viewed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
`);

const findByIdStmt = db.prepare(`
  SELECT id, original_name, stored_filename, mime_type, file_ext,
         size_bytes, delete_token_hash, views, created_at, last_viewed_at
  FROM videos
  WHERE id = ?
`);

const incrementViewStmt = db.prepare(`
  UPDATE videos
  SET views = views + 1, last_viewed_at = ?
  WHERE id = ?
`);

const touchLastViewedStmt = db.prepare(`
  UPDATE videos
  SET last_viewed_at = ?
  WHERE id = ?
`);

const deleteByIdStmt = db.prepare(`
  DELETE FROM videos WHERE id = ?
`);

const findExpiredStmt = db.prepare(`
  SELECT id, stored_filename
  FROM videos
  WHERE last_viewed_at < ?
`);

export function insertVideo(record) {
  insertStmt.run(
    record.id,
    record.original_name,
    record.stored_filename,
    record.mime_type,
    record.file_ext,
    record.size_bytes,
    record.delete_token_hash,
    record.created_at,
    record.last_viewed_at
  );
}

export function getVideoById(id) {
  return findByIdStmt.get(id);
}

export function incrementVideoViews(id, now) {
  incrementViewStmt.run(now, id);
}

export function touchVideoLastViewed(id, now) {
  touchLastViewedStmt.run(now, id);
}

export function deleteVideoById(id) {
  const result = deleteByIdStmt.run(id);
  return result.changes > 0;
}

export function getExpiredVideos(cutoffTimestamp) {
  return findExpiredStmt.all(cutoffTimestamp);
}

export function closeDatabase() {
  db.close();
}
