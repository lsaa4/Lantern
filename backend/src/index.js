import express from 'express';
import http from 'http';
import cors from 'cors';
import { execSync } from 'child_process';
import fs from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { scanLAN, startScheduledScan, stopScheduledScan } from './discover.js';
import { initDb, saveDbNow } from './db.js';
import { authMiddleware, storageAuthMiddleware, issueToken, getAuthKey, getStorageKey, generateWinNASKey, generateStorageKey, checkLoginRateLimit, TOKEN_DURATION_MS } from './auth.js';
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
import { attachTerminal } from './routes/terminal.js';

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
  console.error('[FATAL] Process will exit in 1 second. Backend must be restarted.');
  setTimeout(() => { process.exit(1); }, 1000);
});

process.on('unhandledRejection', (reason) => {
  if (reason) logCrash('unhandledRejection', reason);
  console.error('[WARN] unhandledRejection:', reason?.stack || reason?.message || reason || 'unknown');
  console.error('[WARN] This error was caught. Server continues running.');
});

const app = express();
const PORT = 5173;

try {
  if (process.platform === 'win32') {
    const result = execSync(`netstat -ano | findstr /c:":${PORT} " | findstr LISTENING`, { encoding: 'utf8', timeout: 3000 });
    const lines = result.trim().split('\n').filter(Boolean);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && pid !== '0') {
        try {
          execSync(`taskkill /F /PID ${pid}`, { stdio: 'pipe', timeout: 2000 });
          console.log(`  释放端口 ${PORT}: 已杀进程 PID=${pid}`);
        } catch {}
      }
    }
  } else {
    execSync(`lsof -ti:${PORT} | xargs kill -9 2>/dev/null`, { stdio: 'pipe', timeout: 3000 });
  }
} catch {
}

app.use(cors({
  origin: process.env.NODE_ENV === 'production' 
    ? (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(',')
    : '*',
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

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
  const rateCheck = checkLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: `登录尝试次数过多，请${rateCheck.retryAfter}秒后重试`, retryAfter: rateCheck.retryAfter });
  }

  if (key !== getAuthKey()) {
    return res.status(403).json({ error: '密钥错误' });
  }

  const token = issueToken('login');
  res.json({ token, expiresIn: TOKEN_DURATION_MS });
});

app.post('/api/auth/login-storage', (req, res) => {
  const { key } = req.body;
  if (!key || typeof key !== 'string') {
    return res.status(400).json({ error: '请提供存储访问密钥' });
  }

  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rateCheck = checkLoginRateLimit(clientIp);
  if (!rateCheck.allowed) {
    return res.status(429).json({ error: `尝试次数过多，请${rateCheck.retryAfter}秒后重试`, retryAfter: rateCheck.retryAfter });
  }

  if (key !== getStorageKey()) {
    return res.status(403).json({ error: '存储密钥错误' });
  }

  const token = issueToken('storage');
  res.json({ token, expiresIn: TOKEN_DURATION_MS });
});

app.get('/api/auth/key', (req, res) => {
  if (!isLocalhost(req)) return res.status(403).json({ error: '仅限本地访问' });
  res.json({ key: getAuthKey() });
});

app.get('/api/auth/storage-key', (req, res) => {
  if (!isLocalhost(req)) return res.status(403).json({ error: '仅限本地访问' });
  res.json({ key: getStorageKey() });
});

app.post('/api/auth/key/regenerate', (req, res) => {
  if (!isLocalhost(req)) return res.status(403).json({ error: '仅限本地访问' });
  const newKey = generateWinNASKey();
  res.json({ key: newKey, message: '登录密钥已重新生成，所有旧登录令牌已失效' });
});

app.post('/api/auth/storage-key/regenerate', (req, res) => {
  if (!isLocalhost(req)) return res.status(403).json({ error: '仅限本地访问' });
  const newKey = generateStorageKey();
  res.json({ key: newKey, message: '存储密钥已重新生成，所有旧存储令牌已失效' });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/devices', authMiddleware, devicesRouter);
app.use('/api/settings', authMiddleware, settingsRouter);
app.use('/api/services', authMiddleware, servicesRouter);
app.use('/api/custom-services', authMiddleware, customServicesRouter);
app.use('/api/smb', authMiddleware, smbRouter);
app.use('/api/local-device', localDeviceRouter);
app.use('/api/aria2', authMiddleware, aria2Router);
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

initDb().then(() => {
  server = http.createServer(app);
  server.timeout = 120000;
  server.keepAliveTimeout = 61000;
  server.headersTimeout = 62000;

  server.on('connection', (socket) => {
    activeConnections.add(socket);
    socket.on('close', () => { activeConnections.delete(socket); });
  });

  attachTerminal(server);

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
      const authKey = getAuthKey();
  const storageKey = getStorageKey();
  console.log(`\n ═══════════════════════════════════════════════`);
   console.log(`  Lantern  http://localhost:${PORT}`);
  console.log(`  Health:  http://localhost:${PORT}/api/health`);
  console.log(`  ═══════════════════════════════════════════════`);
  console.log(`  Login Key:   ${authKey}`);
  console.log(`  (120h session, for main app access)`);
  console.log(`  Storage Key: ${storageKey}`);
  console.log(`  (120h session, for local device filesystem)`);
  console.log(` ═══════════════════════════════════════════════\n`);
  startScheduledScan();
  startServicePolling();
    });
  }

  tryListen();
}).catch(err => {
  console.error('Failed to init DB:', err.stack || err);
  process.exit(1);
});
