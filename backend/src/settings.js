import { queryAll, queryOne, runSql, getDb, saveDbNow } from './db.js';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));

const INTERNAL_KEY_PREFIXES = ['qb_credentials_', 'migration.'];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const changeHooks = [];

function isInternalKey(key) {
  return INTERNAL_KEY_PREFIXES.some((p) => key.startsWith(p));
}

export function registerSettingsChangeHook(fn) {
  if (typeof fn === 'function') changeHooks.push(fn);
}

export function getAllSettings() {
  const rows = queryAll('SELECT key, value FROM settings');
  const settings = Object.create(null);
  for (const row of rows) {
    if (!row.key || isInternalKey(row.key) || FORBIDDEN_KEYS.has(row.key)) continue;
    try { settings[row.key] = JSON.parse(row.value); } catch { settings[row.key] = row.value; }
  }
  return { ...settings };
}

export function getSetting(key) {
  const row = queryOne('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function saveSettings(updates) {
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    throw new Error('Invalid settings payload');
  }
  const changedKeys = [];
  for (const [key, value] of Object.entries(updates)) {
    if (typeof key !== 'string' || !key || FORBIDDEN_KEYS.has(key) || isInternalKey(key)) continue;
    if (value === undefined) continue;
    const strValue = typeof value === 'string' ? value : JSON.stringify(value);
    runSql('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, strValue]);
    changedKeys.push(key);
  }
  saveDbNow();
  if (changedKeys.length > 0) {
    for (const hook of changeHooks) {
      try { hook(changedKeys); } catch {}
    }
  }
  return getAllSettings();
}

export function backupDatabase() {
  const db = getDb();
  const data = db.export();
  const buffer = Buffer.from(data);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const suffix = crypto.randomBytes(2).toString('hex');
  const backupDir = join(__dirname, '..', 'data', 'backups');
  if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
  const filename = `backup-${timestamp}-${suffix}.db`;
  writeFileSync(join(backupDir, filename), buffer);
  return { filename, size: buffer.length };
}

export function getSystemLog(limit = 100) {
  const safeLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 100));
  return queryAll(
    `SELECT al.*, d.hostname, d.vendor FROM activity_log al 
     LEFT JOIN devices d ON al.device_ip = d.ip 
     ORDER BY al.created_at DESC LIMIT ?`,
    [safeLimit]
  );
}

export function exportDevicesJson() {
  const devices = queryAll('SELECT * FROM devices ORDER BY last_seen DESC');
  const settings = getAllSettings();
  const scans = queryAll('SELECT * FROM scan_history ORDER BY scanned_at DESC LIMIT 50');
  return { exported_at: new Date().toISOString(), devices, settings, scans, total_devices: devices.length };
}

export function cleanupOldLogs(keepDays = 90) {
  const parsed = Number(keepDays);
  const safeDays = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 90;
  if (safeDays === 0) {
    runSql('DELETE FROM activity_log');
  } else {
    runSql("DELETE FROM activity_log WHERE created_at < datetime('now', 'localtime', ?)", [`-${safeDays} days`]);
  }
  const remaining = queryOne('SELECT COUNT(*) as c FROM activity_log');
  return { deleted: true, remaining: remaining?.c || 0, keepDays: safeDays };
}
