import initSqlJs from 'sql.js';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync, existsSync, writeFileSync, readFileSync, renameSync } from 'fs';
import { createConnection } from 'net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '..', 'data');
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

const dbPath = join(dataDir, 'devices.db');

let db = null;

export async function initDb() {
  const SQL = await initSqlJs();

  if (existsSync(dbPath)) {
    const buffer = readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS devices (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ip          TEXT NOT NULL,
      mac         TEXT,
      hostname    TEXT,
      vendor      TEXT,
      os_info     TEXT,
      open_ports  TEXT DEFAULT '[]',
      first_seen  DATETIME DEFAULT (datetime('now', 'localtime')),
      last_seen   DATETIME DEFAULT (datetime('now', 'localtime')),
      is_online   INTEGER DEFAULT 0,
      tags        TEXT DEFAULT '[]',
      notes       TEXT DEFAULT '',
      UNIQUE(ip)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS scan_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      scanned_at  DATETIME DEFAULT (datetime('now', 'localtime')),
      total_found INTEGER DEFAULT 0,
      new_devices INTEGER DEFAULT 0,
      duration_ms INTEGER DEFAULT 0
    )
  `);


  db.run(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      device_ip   TEXT NOT NULL,
      event_type  TEXT NOT NULL DEFAULT 'status_change',
      old_value   TEXT DEFAULT '',
      new_value   TEXT DEFAULT '',
      created_at  DATETIME DEFAULT (datetime('now', 'localtime'))
    )
  `);

  // Migration: settings table
  db.run("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value DEFAULT '')");

  // Migration: monitoring_config table (also created lazily by routes/devices.js,
  // but we define it here so the credential-clearing migration below can run.)
  db.run(`CREATE TABLE IF NOT EXISTS monitoring_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL UNIQUE,
    method TEXT NOT NULL DEFAULT 'auto',
    ssh_port INTEGER DEFAULT 22,
    username TEXT DEFAULT '',
    password TEXT DEFAULT '',
    private_key TEXT DEFAULT '',
    snmp_community TEXT DEFAULT 'public',
    enabled INTEGER DEFAULT 0,
    last_collected DATETIME,
    collected_data TEXT DEFAULT '{}'
  )`);


  // Migration: add default settings if empty
  const count = queryOne('SELECT COUNT(*) as c FROM settings');
  if (count && count.c === 0) {
    const defaults = {
      'scan.subnets': JSON.stringify(['192.168.1.0/24']),
      'scan.method': 'ARP',
      'scan.interval': '0',
      'scan.exclude_ips': '[]',
      'scan.exclude_macs': '[]',
      'scan.concurrency': '10',
      'scan.timeout': '3000',
      'scan.retries': '1',
      'scan.custom_ports': '[]',
      'scan.arp_prewarm': 'true',
      'scan.ipv6': 'false',
      'identify.mac_oui': 'true',
      'identify.mdns': 'false',
      'identify.netbios': 'false',
      'identify.http_grab': 'false',
      'identify.nmap': 'false',
      'identify.snmp': 'true',
      'identify.snmp_timeout': '2000',
      'identify.portscan': 'true',
      'identify.ssdp': 'false',
      'identify.confidence': '0.7',
      'notify.new_device': 'false',
      'notify.offline_device': 'false',
      'notify.offline_minutes': '10',
      'notify.webhook_url': '',
      'notify.ip_change': 'false',
      'notify.new_port': 'false',
      'ui.default_columns': JSON.stringify(['status','icon','ip','mac','hostname','type','os','lastSeen','tags','actions']),
      'ui.theme': 'light',
      'ui.theme.tokens': '{}',
      'ui.bg_image': '',
      'ui.bg_opacity': '30',
      'ui.language': 'zh',
      'ui.refresh_interval': '30',
      'data.keep_log_days': '90',
      'services.poll_interval': '60',
      'services.alert_offline': 'false',
      'monitor.snmp_community': 'public',
    };
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaults)) {
      stmt.bind([k, v]);
      stmt.step();
      stmt.reset();
    }
    stmt.free();
  }

  // Migration: discovered_services table
  db.run(`CREATE TABLE IF NOT EXISTS discovered_services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL,
    device_ip TEXT NOT NULL,
    service_id TEXT NOT NULL,
    service_name TEXT NOT NULL,
    port INTEGER NOT NULL,
    protocol TEXT DEFAULT 'http',
    url TEXT NOT NULL,
    category TEXT DEFAULT 'unknown',
    color TEXT DEFAULT '#94a3b8',
    icon TEXT DEFAULT 'server',
    description TEXT DEFAULT '',
    is_reachable INTEGER DEFAULT 0,
    status_code INTEGER,
    last_checked DATETIME DEFAULT (datetime('now','localtime')),
    UNIQUE(device_id, port)
  )`);

  // Migration: custom_services table for user-defined tools
  db.run(`CREATE TABLE IF NOT EXISTS custom_services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    protocol TEXT DEFAULT 'http',
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    base_path TEXT DEFAULT '/',
    icon TEXT DEFAULT 'server',
    color TEXT DEFAULT '#94a3b8',
    category TEXT DEFAULT 'custom',
    api_paths TEXT DEFAULT '[]',
    api_methods TEXT DEFAULT 'GET,POST',
    notes TEXT DEFAULT '',
    created_at DATETIME DEFAULT (datetime('now','localtime')),
    last_opened DATETIME
  )`);

  // Migration: aria2_connections table
  db.run(`CREATE TABLE IF NOT EXISTS aria2_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    protocol TEXT DEFAULT 'http',
    host TEXT NOT NULL,
    port INTEGER DEFAULT 6800,
    secret TEXT DEFAULT '',
    is_default INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT (datetime('now','localtime')),
    last_used DATETIME
  )`);

  // Migration: add custom_name and custom_vendor if not exist
  const migrateCol = (sql) => {
    try { db.run(sql); } catch (e) {
      // Only ignore "duplicate column" errors; re-throw everything else
      const msg = (e.message || '').toLowerCase();
      if (!msg.includes('duplicate column') && !msg.includes('already exists')) throw e;
    }
  };
  migrateCol("ALTER TABLE devices ADD COLUMN custom_name TEXT DEFAULT ''");
  migrateCol("ALTER TABLE devices ADD COLUMN custom_vendor TEXT DEFAULT ''");
  // Migration: add source and identified_by columns
  migrateCol("ALTER TABLE devices ADD COLUMN source TEXT DEFAULT 'ARP'");
  migrateCol("ALTER TABLE devices ADD COLUMN identified_by TEXT DEFAULT ''");
  migrateCol("ALTER TABLE devices ADD COLUMN identified_at TEXT DEFAULT ''");
  migrateCol("ALTER TABLE devices ADD COLUMN hw_info TEXT DEFAULT '{}'");
  migrateCol("ALTER TABLE devices ADD COLUMN device_type TEXT DEFAULT 'unknown'");

  // Migration: clear old monitoring_config encrypted passwords ONCE (encryption key unified)
  try {
    const migRow = queryOne("SELECT value FROM settings WHERE key = 'migration.monitoring_creds_v2'");
    if (!migRow) {
      const encRows = db.exec("SELECT id FROM monitoring_config WHERE password != '' OR private_key != ''");
      if (encRows.length > 0 && encRows[0].values.length > 0) {
        db.run("UPDATE monitoring_config SET password = '', private_key = '' WHERE password != '' OR private_key != ''");
        console.log('[DB] Cleared old-format encrypted credentials in monitoring_config (key rotation). Please re-enter monitor passwords.');
      }
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('migration.monitoring_creds_v2', '1')");
    }
  } catch {}

  saveDb();
  return db;
}

// ── Save batching ───────────────────────────────────────────
let savePending = false;
let saveTimer = null;

function saveDb() {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  // 原子写入：先写临时文件再 rename，防止写一半崩溃导致 DB 损坏
  const tmpPath = dbPath + '.tmp';
  try {
    writeFileSync(tmpPath, buffer);
    renameSync(tmpPath, dbPath);
  } catch (e) {
    try { writeFileSync(dbPath, buffer); } catch (e2) {
      console.error('saveDb failed:', e2);
      throw e2;
    }
  }
}

// Deferred save: batches writes within 200ms window
function saveDbDeferred() {
  if (savePending) return;
  savePending = true;
  saveTimer = setTimeout(() => {
    try {
      saveDb();
    } catch (e) {
      console.error('saveDb failed:', e);
    } finally {
      savePending = false;
    }
  }, 200);
}

// Immediate save for critical paths (init end, explicit flush)
function saveDbNow() {
  if (saveTimer) clearTimeout(saveTimer);
  savePending = false;
  saveDb();
}

// Guard: ensure db is initialized before any query
export function ensureDb() {
  if (!db) throw new Error('Database not initialized. Call initDb() first.');
}

// Helper: run a query and return all rows
export function queryAll(sql, params = []) {
  ensureDb();
  const stmt = db.prepare(sql);
  try {
    if (params.length > 0) stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

// Helper: run a query and return first row (with LIMIT 1 for efficiency)
export function queryOne(sql, params = []) {
  ensureDb();
  // Append LIMIT 1 if not already present
  const limitedSql = /\bLIMIT\b/i.test(sql) ? sql : `${sql} LIMIT 1`;
  const stmt = db.prepare(limitedSql);
  try {
    if (params.length > 0) stmt.bind(params);
    let row = null;
    if (stmt.step()) {
      row = stmt.getAsObject();
    }
    return row;
  } finally {
    stmt.free();
  }
}

// Helper: run INSERT/UPDATE/DELETE
export function runSql(sql, params = []) {
  ensureDb();
  try {
    db.run(sql, params);
    saveDbDeferred();
  } catch (e) {
    console.error('[DB] Write error:', e.message);
    console.error('[DB] SQL:', sql.slice(0, 200));
  }
}

// Export for use in other files
export function getDb() { return db; }
export { saveDb, saveDbDeferred, saveDbNow };

// ── Shared TCP port probe ──────────────────────────────────────
// Returns true if the port is open (connection accepted), false otherwise.
// Used by both device discovery (port scanning) and service discovery.
export function tcpProbe(ip, port, timeout = 2000) {
  return new Promise((resolve) => {
    let safetyTimer;
    const sock = createConnection({ host: ip, port, timeout }, () => {
      sock.destroy();
      clearTimeout(safetyTimer);
      resolve(true);
    });
    sock.on('error', () => { sock.destroy(); clearTimeout(safetyTimer); resolve(false); });
    sock.on('timeout', () => { sock.destroy(); clearTimeout(safetyTimer); resolve(false); });
    // Safety net: destroy and resolve if the socket hangs after the timeout window
    safetyTimer = setTimeout(() => { sock.destroy(); resolve(false); }, timeout + 100);
  });
}
