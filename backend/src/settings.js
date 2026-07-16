import { queryAll, queryOne, runSql, getDb, saveDbNow } from './db.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function getAllSettings() {
  const rows = queryAll('SELECT key, value FROM settings');
  const settings = {};
  for (const row of rows) {
    try { settings[row.key] = JSON.parse(row.value); } catch { settings[row.key] = row.value; }
  }
  return settings;
}

export function getSetting(key) {
  const row = queryOne('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function saveSettings(updates) {
  for (const [key, value] of Object.entries(updates)) {
    const strValue = typeof value === 'string' ? value : JSON.stringify(value);
    runSql('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, strValue]);
  }
  saveDbNow();
  return getAllSettings();
}

export function backupDatabase() {
  const db = getDb();
  const data = db.export();
  const buffer = Buffer.from(data);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = join(__dirname, '..', 'data', 'backups');
  if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
  const filename = `backup-${timestamp}.db`;
  writeFileSync(join(backupDir, filename), buffer);
  return { filename, size: buffer.length, path: join(backupDir, filename) };
}

export function getSystemLog(limit = 100) {
  return queryAll(
    `SELECT al.*, d.hostname, d.vendor FROM activity_log al 
     LEFT JOIN devices d ON al.device_ip = d.ip 
     ORDER BY al.created_at DESC LIMIT ?`,
    [limit]
  );
}

export function exportDevicesJson() {
  const devices = queryAll('SELECT * FROM devices ORDER BY last_seen DESC');
  const settings = getAllSettings();
  const scans = queryAll('SELECT * FROM scan_history ORDER BY scanned_at DESC LIMIT 50');
  return { exported_at: new Date().toISOString(), devices, settings, scans, total_devices: devices.length };
}

export function cleanupOldLogs(keepDays = 90) {
  runSql("DELETE FROM activity_log WHERE created_at < datetime('now', 'localtime', ?)", [`-${keepDays} days`]);
  const remaining = queryOne('SELECT COUNT(*) as c FROM activity_log');
  return { deleted: true, remaining: remaining?.c || 0, keepDays };
}
