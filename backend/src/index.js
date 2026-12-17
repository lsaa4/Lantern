import express from 'express';
import http from 'http';
import os from 'os';
import cors from 'cors';
import { execSync } from 'child_process';
import fs from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { scanLAN, startScheduledScan, stopScheduledScan } from './discover.js';
import { initDb, saveDbNow } from './db.js';
import { authMiddleware, storageAuthMiddleware, issueToken, getAuthKey, getStorageKey, generateWinNASKey, generateStorageKey, checkLoginRateLimit, recordLoginFailure, resetLoginRateLimit, safeEqual, TOKEN_DURATION_MS } from './auth.js';
import { registerSettingsChangeHook } from './settings.js';
import devicesRouter from './routes/devices.js';
import settingsRouter from './routes/settings.js';
import servicesRouter from './routes/services.js';
import customServicesRouter from './routes/custom-services.js';
import { startServicePolling, stopServicePolling } from './services.js';
import smbRouter from './routes/smb.js';
import localDeviceRouter from './routes/local-device.js';
import aria2Router from './routes/aria2.js';
import mediaRouter from './routes/media.js';
import mikanRouter from './routes/mikan.js';
import { attachTerminal, closeAllTerminalSessions } from './routes/terminal.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOG_DIR = join(__dirname, '..', 'data', 'logs');
const CRASH_LOG = join(LOG_DIR, 'crash.log');

try { if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true }); } catch {}

function logCrash(label, err) {
  const ts = new Date().toISOString();
  const msg = `[${ts}] ${label}: ${(err && err.stack) || err}\n`;
  try { fs.appendFileSync(CRASH_LOG, msg); } catch {}
}

process.on('uncaughtException', (err) => {
  logCrash('uncaughtException', err);
  console.error('[FATAL] uncaughtException:', err.stack || err.message || err);

  // 已知无害的异步错误：net-snmp 在 socket 已关闭后再次 close 时，
  // 会异步抛出 ERR_SOCKET_DGRAM_NOT_RUNNING。这种错误不影响服务器继续运行，
  // 不应导致整个进程退出。
  if (err && (err.code === 'ERR_SOCKET_DGRAM_NOT_RUNNING')) {
    console.error('[WARN] 已忽略无害错误，服务器继续运行。');
    return;
  }

  console.error('[FATAL] Process will exit in 1 second. Backend must be restarted.');
  setTimeout(() => { process.exit(1); }, 1000);
});

process.on('unhandledRejection', (reason) => {
  if (reason) logCrash('unhandledRejection', reason);
  console.error('[WARN] unhandledRejection:', reason?.stack || reason?.message || reason || 'unknown');
  console.error('[WARN] This error was caught. Server continues running.');
});

const app = express();
// PORT 仅接受合法端口号，防止环境变量被注入进 shell 命令
const isDevFlag = process.argv.includes('--dev');
const rawPort = parseInt(process.env.PORT, 10);
const PORT = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : (isDevFlag ? 3001 : 5173);

const PROJECT_ROOT_LOWER = join(__dirname, '..', '..').toLowerCase();

try {
  if (process.platform === 'win32') {
    const result = execSync(`netstat -ano | findstr /c:":${PORT} " | findstr LISTENING`, { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const lines = result.trim().split('\n').filter(Boolean);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && /^\d+$/.test(pid) && pid !== '0' && pid !== String(process.pid)) {
        let isOurs = false;
        try {
          const cmd = execSync(
            `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction SilentlyContinue).CommandLine"`,
            { encoding: 'utf8', timeout: 3000, windowsHide: true }
          );
          const cmdLine = (cmd || '').toLowerCase();
          isOurs = cmdLine.includes(PROJECT_ROOT_LOWER) || (cmdLine.includes('lantern') && cmdLine.includes('index.js'));
        } catch {}
        if (isOurs) {
          try {
            execSync(`taskkill /F /PID ${pid}`, { stdio: 'pipe', timeout: 2000, windowsHide: true });
            console.log(`  Port ${PORT} released: killed PID=${pid}`);
          } catch {}
        } else {
          console.error(`  Port ${PORT} is in use by PID=${pid} (not Lantern). Skipping.`);
        }
      }
    }
  } else {
    // Only check LISTEN sockets and verify process belongs to this Lantern instance
    const pidsOut = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN 2>/dev/null || true`, { encoding: 'utf8', timeout: 3000 });
    for (const pid of pidsOut.trim().split(/\s+/).filter(p => /^\d+$/.test(p) && p !== String(process.pid))) {
      try {
        const cmdLine = execSync(`ps -p ${pid} -o args= 2>/dev/null || true`, { encoding: 'utf8', timeout: 2000 }).toLowerCase();
        if (cmdLine.includes(PROJECT_ROOT_LOWER) || (cmdLine.includes('lantern') && cmdLine.includes('index.js'))) {
          process.kill(Number(pid), 'SIGTERM');
          console.log(`  Port ${PORT} released: sent SIGTERM to PID=${pid}`);
        }
      } catch {}
    }
  }
} catch {
}

// ── CORS ─────────────────────────────────────────────────
const DEFAULT_ALLOWED_ORIGINS = [
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
export const allowedOrigins = new Set(
  DEFAULT_ALLOWED_ORIGINS.concat(
    (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  )
);

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // 非浏览器请求（curl、本机脚本等）不受 CORS 约束
  return allowedOrigins.has(origin);
}

function isLocalHostHeader(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return (
    host === `localhost:${PORT}` ||
    host === `127.0.0.1:${PORT}` ||
    host === `[::1]:${PORT}` ||
    host === 'localhost:5173' ||
    host === '127.0.0.1:5173' ||
    host === 'localhost' ||
    host === '127.0.0.1'
  );
}

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    callback(null, allowedOrigins.has(origin));
  },
  credentials: true,
}));
// Skip JSON body parser on binary upload endpoint so .json uploads don't stall req.pipe()
const jsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (req.path === '/api/smb/upload') return next();
  return jsonParser(req, res, next);
});

function isLocalhost(req) {
  const ip = req.ip || req.socket?.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

app.post('/api/auth/login', (req, res) => {
  const { key } = req.body;
  if (!key || typeof key !== 'string') {
    return res.status(400).json({ error: '请提供验证密钥' });
  }

  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rateCheck = checkLoginRateLimit(clientIp, 'login');
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: `登录尝试次数过多，请${rateCheck.retryAfter}秒后重试`, retryAfter: rateCheck.retryAfter });
  }

  if (!safeEqual(key, getAuthKey())) {
    recordLoginFailure(clientIp, 'login');
    return res.status(403).json({ error: '密钥错误' });
  }

  resetLoginRateLimit(clientIp, 'login');
  const token = issueToken('login');
  res.json({ token, expiresIn: TOKEN_DURATION_MS });
});

app.post('/api/auth/login-storage', (req, res) => {
  const { key } = req.body;
  if (!key || typeof key !== 'string') {
    return res.status(400).json({ error: '请提供存储访问密钥' });
  }

  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rateCheck = checkLoginRateLimit(clientIp, 'storage');
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: `尝试次数过多，请${rateCheck.retryAfter}秒后重试`, retryAfter: rateCheck.retryAfter });
  }

  if (!safeEqual(key, getStorageKey())) {
    recordLoginFailure(clientIp, 'storage');
    return res.status(403).json({ error: '存储密钥错误' });
  }

  resetLoginRateLimit(clientIp, 'storage');
  const token = issueToken('storage');
  res.json({ token, expiresIn: TOKEN_DURATION_MS });
});

app.get('/api/auth/key', (req, res) => {
  if (!isLocalhost(req) || !isLocalHostHeader(req)) return res.status(403).json({ error: '仅限本地访问' });
  if (!originAllowed(req)) return res.status(403).json({ error: '来源不被允许' });
  res.json({ key: getAuthKey() });
});

app.get('/api/auth/storage-key', (req, res) => {
  if (!isLocalhost(req) || !isLocalHostHeader(req)) return res.status(403).json({ error: '仅限本地访问' });
  if (!originAllowed(req)) return res.status(403).json({ error: '来源不被允许' });
  res.json({ key: getStorageKey() });
});

app.post('/api/auth/key/regenerate', (req, res) => {
  if (!isLocalhost(req) || !isLocalHostHeader(req)) return res.status(403).json({ error: '仅限本地访问' });
  if (!originAllowed(req)) return res.status(403).json({ error: '来源不被允许' });
  const newKey = generateWinNASKey();
  printStartupInfo();
  res.json({ key: newKey, message: '登录密钥已重新生成，所有旧登录令牌已失效' });
});

app.post('/api/auth/storage-key/regenerate', (req, res) => {
  if (!isLocalhost(req) || !isLocalHostHeader(req)) return res.status(403).json({ error: '仅限本地访问' });
  if (!originAllowed(req)) return res.status(403).json({ error: '来源不被允许' });
  const newKey = generateStorageKey();
  printStartupInfo();
  res.json({ key: newKey, message: '存储密钥已重新生成，所有旧存储令牌已失效' });
});

app.get('/api/health', (req, res) => {
  let version = 'unknown';
  try {
    version = fs.readFileSync(join(__dirname, '..', '..', 'VERSION'), 'utf8').trim();
  } catch {}
  res.json({ status: 'ok', version, timestamp: new Date().toISOString() });
});

app.use('/api/devices', authMiddleware, devicesRouter);
app.use('/api/settings', authMiddleware, settingsRouter);
app.use('/api/services', authMiddleware, servicesRouter);
app.use('/api/custom-services', authMiddleware, customServicesRouter);
app.use('/api/smb', authMiddleware, smbRouter);
app.use('/api/local-device', localDeviceRouter);
app.use('/api/aria2', aria2Router);
app.use('/api/media', mediaRouter);
app.use('/api/mikan', authMiddleware, mikanRouter);

// ── 静态文件 (生产模式) ──────────────────────────────
const FRONTEND_DIST = join(__dirname, '..', '..', 'frontend', 'dist');
if (fs.existsSync(FRONTEND_DIST)) {
  app.use(express.static(FRONTEND_DIST));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
    res.sendFile(join(FRONTEND_DIST, 'index.html'));
  });
  console.log('[static] Serving frontend from', FRONTEND_DIST);
} else {
  console.log('[static] Frontend dist not found, API-only mode');
}

app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err.stack || err.message || err);
  res.status(500).json({ error: '服务器内部错误' });
});

let activeConnections = new Set();
let server = null;
let isShuttingDown = false;

function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[Shutdown] Received ${signal}, shutting down...`);

  try { stopScheduledScan(); } catch {}
  try { stopServicePolling(); } catch {}
  try { closeAllTerminalSessions(); } catch {}
  try { saveDbNow(); } catch (e) { console.error('[Shutdown] DB save failed:', e.message); }

  if (!server) { process.exit(0); return; }

  server.close(() => { console.log('[Shutdown] Server closed.'); process.exit(0); });

  for (const sock of activeConnections) {
    try { sock.destroy(); } catch {}
  }

  setTimeout(() => { console.error('[Shutdown] Forced exit after timeout.'); process.exit(1); }, 10000);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// ── Startup info display ─────────────────────────────────
function getLanIPv4() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const it of ifaces[name] || []) {
      if (it && it.family === 'IPv4' && !it.internal) ips.push(it.address);
    }
  }
  return ips;
}

function printStartupInfo() {
  const authKey = getAuthKey();
  const storageKey = getStorageKey();
  const lanIps = getLanIPv4();
  const border = '  ════════════════════════════════════════════════════';
  const sep = '  ────────────────────────────────────────────────────';
  console.log('');
  console.log(border);
  console.log('   Lantern started successfully');
  console.log(border);
  console.log(`   Local:      http://localhost:${PORT}`);
  for (const ip of lanIps) {
    console.log(`   LAN:        http://${ip}:${PORT}`);
  }
  console.log(`   IP:         ${lanIps.length ? lanIps.join(', ') : '(none)'}`);
  console.log(`   Port:       ${PORT}`);
  console.log(sep);
  console.log(`   Login key:  ${authKey}   (main login, 120h session)`);
  console.log(`   Storage key:${storageKey}   (local file access, 120h session)`);
  console.log(border);
  console.log('   Press Enter to reprint this info');
  console.log('');
}

// Pressing Enter (or typing "i"/"info") in the console reprints the info.
function setupConsoleReprint() {
  if (!process.stdin.isTTY) return;
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    const s = String(chunk).trim().toLowerCase();
    if (s === '' || s === 'i' || s === 'info') {
      printStartupInfo();
    }
  });
}

initDb().then(() => {
  server = http.createServer(app);
  server.timeout = 120000;
  server.keepAliveTimeout = 61000;
  server.headersTimeout = 62000;

  server.on('connection', (socket) => {
    activeConnections.add(socket);
    socket.on('close', () => { activeConnections.delete(socket); });
  });

  attachTerminal(server, allowedOrigins);

  // Hot-reload scheduled timers when scan/service intervals change in Settings
  registerSettingsChangeHook((changedKeys) => {
    if (changedKeys.includes('scan.interval')) startScheduledScan();
    if (changedKeys.includes('services.poll_interval')) startServicePolling();
  });

  let startAttempts = 0;
  const MAX_ATTEMPTS = 10;

  function tryListen() {
    startAttempts++;
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && startAttempts < MAX_ATTEMPTS) {
        console.error(`Port ${PORT} in use (attempt ${startAttempts}/${MAX_ATTEMPTS}), retrying in 1s...`);
        setTimeout(tryListen, 1000);
        return;
      }
      console.error('Fatal server error:', err.message);
      process.exit(1);
    });
    server.listen({ port: PORT, host: '0.0.0.0', reuseAddr: true }, () => {
      printStartupInfo();
      setupConsoleReprint();
      startScheduledScan();
      startServicePolling();
    });
  }

  tryListen();
}).catch(err => {
  console.error('Failed to init DB:', err.stack || err);
  process.exit(1);
});
