import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}
}
const KEYGEN_PATH = path.join(dataDir, '.keygen');

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

let keyGen = { login: 0, storage: 0 };

function loadKeyGen() {
  try {
    if (fs.existsSync(KEYGEN_PATH)) {
      const raw = JSON.parse(fs.readFileSync(KEYGEN_PATH, 'utf8'));
      if (raw && typeof raw === 'object') {
        keyGen = {
          login: parseInt(raw.login) || 0,
          storage: parseInt(raw.storage) || 0,
        };
      }
    }
  } catch {}
}

function saveKeyGen() {
  try {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(KEYGEN_PATH, JSON.stringify(keyGen), { mode: 0o600 });
  } catch {}
}

loadKeyGen();

function currentGen(scope) {
  return scope === 'storage' ? keyGen.storage : keyGen.login;
}

function bumpGen(scope) {
  if (scope === 'storage') keyGen.storage++;
  else keyGen.login++;
  saveKeyGen();
}

const SECRET = (() => {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const secretPath = path.join(__dirname, '..', 'data', '.jwt_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing) return existing;
    }
  } catch {}
  const newSecret = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(secretPath, newSecret, { mode: 0o600 }); } catch {}
  return newSecret;
})();

const TOKEN_DURATION = 120 * 60 * 60 * 1000;

const validTokens = new Map();

const loginAttempts = new Map();
const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function rateKey(ip, scope = 'login') {
  return `${scope}:${ip}`;
}

/** 只读检查当前 IP + scope 是否触发限流（不在检查阶段自增计数） */
export function checkLoginRateLimit(ip, scope = 'login') {
  const now = Date.now();
  const key = rateKey(ip, scope);
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetTime) {
    if (entry) loginAttempts.delete(key);
    return { allowed: true };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfter: Math.ceil((entry.resetTime - now) / 1000) };
  }
  return { allowed: true };
}

/** 记录一次失败的登录尝试（仅失败计数，成功登录应调用 resetLoginRateLimit） */
export function recordLoginFailure(ip, scope = 'login') {
  const now = Date.now();
  const key = rateKey(ip, scope);
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetTime) {
    loginAttempts.set(key, { count: 1, resetTime: now + LOGIN_WINDOW_MS });
  } else {
    entry.count++;
  }
}

/** 登录成功后清零该 IP + scope 的失败计数 */
export function resetLoginRateLimit(ip, scope = 'login') {
  loginAttempts.delete(rateKey(ip, scope));
}

// 定期清理过期的限速条目与 token，防止 Map 无限增长
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of loginAttempts) {
    if (now > entry.resetTime) loginAttempts.delete(ip);
  }
  for (const [token, payload] of validTokens) {
    if (payload.exp <= now) validTokens.delete(token);
  }
}, 60 * 60 * 1000).unref();

function loadOrCreateAuthKey() {
  if (process.env.WINNAS_KEY) return process.env.WINNAS_KEY;
  const keyPath = path.join(__dirname, '..', 'data', '.winnas_key');
  try {
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing) return existing;
    }
  } catch {}
  const newKey = 'WN-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  try { fs.writeFileSync(keyPath, newKey, { mode: 0o600 }); } catch {}
  return newKey;
}

let _cachedAuthKey = null;

export function getAuthKey() {
  if (_cachedAuthKey) return _cachedAuthKey;
  _cachedAuthKey = loadOrCreateAuthKey();
  return _cachedAuthKey;
}

export function generateWinNASKey() {
  const newKey = 'WN-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  const keyPath = path.join(__dirname, '..', 'data', '.winnas_key');
  try { fs.writeFileSync(keyPath, newKey, { mode: 0o600 }); } catch {}
  _cachedAuthKey = newKey;
  bumpGen('login');
  for (const [token, payload] of [...validTokens]) {
    if (payload.scope === 'login') validTokens.delete(token);
  }
  return newKey;
}

function loadOrCreateStorageKey() {
  if (process.env.STORAGE_KEY) return process.env.STORAGE_KEY;
  const keyPath = path.join(__dirname, '..', 'data', '.storage_key');
  try {
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing) return existing;
    }
  } catch {}
  const newKey = 'ST-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  try { fs.writeFileSync(keyPath, newKey, { mode: 0o600 }); } catch {}
  return newKey;
}

let _cachedStorageKey = null;

export function getStorageKey() {
  if (_cachedStorageKey) return _cachedStorageKey;
  _cachedStorageKey = loadOrCreateStorageKey();
  return _cachedStorageKey;
}

export function generateStorageKey() {
  const newKey = 'ST-' + crypto.randomBytes(12).toString('hex').toUpperCase();
  const keyPath = path.join(__dirname, '..', 'data', '.storage_key');
  try { fs.writeFileSync(keyPath, newKey, { mode: 0o600 }); } catch {}
  _cachedStorageKey = newKey;
  bumpGen('storage');
  for (const [token, payload] of [...validTokens]) {
    if (payload.scope === 'storage') validTokens.delete(token);
  }
  return newKey;
}

export function issueToken(scope = 'login') {
  const payload = {
    sub: scope === 'storage' ? 'storage' : 'winnas',
    scope,
    gen: currentGen(scope),
    iat: Date.now(),
    exp: Date.now() + TOKEN_DURATION,
  };
  const token = createToken(payload);
  validTokens.set(token, payload);
  return token;
}

function createToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const cached = validTokens.get(token);
    if (cached) {
      if (cached.gen !== currentGen(cached.scope)) {
        validTokens.delete(token);
        return null;
      }
      if (cached.exp > Date.now()) return cached;
      validTokens.delete(token);
      return null;
    }

    const sig = crypto.createHmac('sha256', SECRET).update(`${parts[0]}.${parts[1]}`).digest('base64url');
    if (!safeEqual(sig, parts[2])) return null;

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (payload.gen !== currentGen(payload.scope)) return null;
    if (payload.exp <= Date.now()) return null;

    validTokens.set(token, payload);
    return payload;
  } catch {
    return null;
  }
}

export const TOKEN_DURATION_MS = TOKEN_DURATION;

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  if (req.query.token && typeof req.query.token === 'string') {
    return req.query.token;
  }
  return null;
}

export function authMiddleware(req, res, next) {
  if (req.path === '/api/health' || req.path.startsWith('/api/auth/')) {
    return next();
  }
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: '未授权：请先登录' });
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: '令牌无效或已过期' });
  if (payload.scope !== 'login') return res.status(403).json({ error: '此操作需要主登录密钥' });
  req.auth = payload;
  next();
}

/** Accept either login or storage scope (used for dual-mode routes such as media for SMB vs local files) */
export function anyAuthMiddleware(req, res, next) {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: '未授权：请先登录' });
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: '令牌无效或已过期' });
  req.auth = payload;
  next();
}

export function storageAuthMiddleware(req, res, next) {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: '未授权：请先进行存储密钥验证' });
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: '令牌无效或已过期' });
  if (payload.scope !== 'storage') return res.status(403).json({ error: '此操作需要存储访问密钥' });
  req.auth = payload;
  next();
}
