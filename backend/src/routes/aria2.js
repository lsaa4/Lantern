import { Router } from 'express';
import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { authMiddleware, storageAuthMiddleware } from '../auth.js';
import { isValidHost, isDangerousHost, isValidProtocol, parseValidPort, normalizeHost } from '../net-guard.js';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import os from 'os';

const router = Router();
// /browse-dir reads host filesystem -> strictly requires storage scope; all other routes require login scope
router.use((req, res, next) => {
  if (req.path === '/browse-dir') return storageAuthMiddleware(req, res, next);
  return authMiddleware(req, res, next);
});

// ── HTTP probe for aria2 JSON-RPC (large response support) ──
function rpcProbe(host, port, protocol, body, timeout = 10000) {
  return new Promise((resolve) => {
    const proto = protocol === 'https' ? 'https' : 'http';
    const safePort = parseValidPort(port);
    if (!isValidHost(host) || !safePort || isDangerousHost(host, { allowLoopback: true })) {
      return resolve({ reachable: false });
    }
    const mod = proto === 'https' ? https : http;
    const bodyStr = JSON.stringify(body);
    const options = {
      hostname: normalizeHost(host),
      port: safePort,
      path: '/jsonrpc',
      method: 'POST',
      timeout,
      rejectUnauthorized: false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(bodyStr)),
      },
    };
    let settled = false;
    const done = (r) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(r);
      }
    };
    const MAX_SIZE = 2 * 1024 * 1024; // 2MB
    const req = mod.request(options, (res) => {
      const chunks = [];
      let totalLen = 0;
      res.on('data', (chunk) => {
        totalLen += chunk.length;
        if (totalLen > MAX_SIZE) {
          req.destroy();
          done({ reachable: false, error: 'Response too large' });
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        done({
          reachable: true,
          statusCode: res.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', () => done({ reachable: false }));
    req.on('timeout', () => { req.destroy(); done({ reachable: false }); });
    const timer = setTimeout(() => { req.destroy(); done({ reachable: false }); }, timeout + 500);
    req.write(bodyStr);
    req.end();
  });
}

function validateConnTarget(host, port, protocol) {
  if (host !== undefined) {
    if (!isValidHost(host) || isDangerousHost(host, { allowLoopback: true })) {
      return '无效或不允许的主机地址';
    }
  }
  if (port !== undefined) {
    if (!parseValidPort(port)) return 'port 必须是 1-65535 的整数';
  }
  if (protocol !== undefined) {
    if (!isValidProtocol(String(protocol).toLowerCase())) return 'protocol 仅支持 http/https';
  }
  return null;
}

async function runConnectionTest(host, port, protocol, secretPlain) {
  const tcpOpen = await tcpProbe(normalizeHost(host), port, 3000);
  if (!tcpOpen) return { reachable: false, tcp: false, error: 'TCP 端口无法连接' };

  const reqBody = { jsonrpc: '2.0', id: 'test', method: 'aria2.getVersion', params: [] };
  if (secretPlain) reqBody.params = [`token:${secretPlain}`];

  const resp = await rpcProbe(host, port, protocol, reqBody, 8000);
  if (!resp.reachable) return { reachable: false, tcp: true, error: 'JSON-RPC 无响应' };

  let parsed;
  try {
    parsed = JSON.parse(resp.body);
  } catch {
    return { reachable: false, tcp: true, error: `目标服务不是有效的 Aria2 JSON-RPC (HTTP ${resp.statusCode})` };
  }

  if (parsed?.error) {
    const msg = parsed.error.message || '';
    const code = parsed.error.code;
    if (code === 1 || msg.toLowerCase().includes('unauthorized')) {
      return { reachable: false, tcp: true, needSecret: true, error: 'aria2 配置了 RPC Secret — 请填写 aria2 启动时的 --rpc-secret 值' };
    }
    return { reachable: false, tcp: true, error: msg || 'RPC 错误' };
  }

  if (resp.statusCode < 200 || resp.statusCode >= 300 || !parsed?.result?.version) {
    return { reachable: false, tcp: true, error: `非 Aria2 响应 (HTTP ${resp.statusCode})` };
  }

  return { reachable: true, version: parsed.result.version };
}

// ── Connection CRUD ───────────────────────────────────────────

router.get('/connections', (req, res) => {
  try {
    const rows = queryAll('SELECT * FROM aria2_connections ORDER BY is_default DESC, last_used DESC');
    const list = rows.map(r => ({
      ...r,
      secret: r.secret ? '••••••••' : '',
    }));
    res.json({ connections: list });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// Stateless test endpoint (does not insert temp rows into DB)
router.post('/test', async (req, res) => {
  try {
    const { host, port = 6800, protocol = 'http', secret = '' } = req.body || {};
    if (!host) return res.status(400).json({ error: 'host is required' });
    const err = validateConnTarget(host, port, protocol);
    if (err) return res.status(400).json({ error: err });
    const result = await runConnectionTest(host, parseValidPort(port), String(protocol).toLowerCase(), secret);
    res.json(result);
  } catch (e) {
    console.error('[aria2] test error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.post('/connections/auto', (req, res) => {
  try {
    const { host, port = 6800, protocol = 'http', name } = req.body || {};
    if (!host) return res.status(400).json({ error: 'host is required' });
    const p = parseValidPort(port) || 6800;
    const proto = String(protocol || 'http').toLowerCase();
    const err = validateConnTarget(host, p, proto);
    if (err) return res.status(400).json({ error: err });

    const cleanHost = String(host).trim();
    const existing = queryOne('SELECT * FROM aria2_connections WHERE host = ? AND port = ?', [cleanHost, p]);
    if (existing) {
      existing.secret = existing.secret ? '••••••••' : '';
      return res.json({ connection: existing, created: false });
    }
    const displayName = (name && String(name).trim()) || `${cleanHost}:${p}`;
    runSql('INSERT INTO aria2_connections (name, protocol, host, port) VALUES (?, ?, ?, ?)',
      [displayName, proto, cleanHost, p]);
    saveDbNow();
    const row = queryOne('SELECT * FROM aria2_connections ORDER BY id DESC');
    if (row) row.secret = row.secret ? '••••••••' : '';
    res.json({ connection: row, created: true });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.post('/connections', (req, res) => {
  try {
    const { name, protocol = 'http', host, port = 6800, secret } = req.body || {};
    if (!name || !host) return res.status(400).json({ error: 'name and host are required' });
    const p = parseValidPort(port);
    const proto = String(protocol || 'http').toLowerCase();
    const err = validateConnTarget(host, p || port, proto);
    if (err) return res.status(400).json({ error: err });

    const encrypted = secret ? encrypt(secret) : '';
    runSql(
      'INSERT INTO aria2_connections (name, protocol, host, port, secret) VALUES (?, ?, ?, ?, ?)',
      [String(name).trim(), proto, String(host).trim(), p, encrypted]
    );
    saveDbNow();
    const row = queryOne('SELECT * FROM aria2_connections ORDER BY id DESC');
    if (row) row.secret = row.secret ? '••••••••' : '';
    res.json({ connection: row });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.patch('/connections/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid connection id' });
    const existing = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Connection not found' });

    const { name, protocol, host, port, secret } = req.body || {};
    const err = validateConnTarget(host, port, protocol);
    if (err) return res.status(400).json({ error: err });

    const sets = [];
    const vals = [];
    if (name !== undefined) { sets.push('name = ?'); vals.push(String(name).trim()); }
    if (protocol !== undefined) { sets.push('protocol = ?'); vals.push(String(protocol).toLowerCase()); }
    if (host !== undefined) { sets.push('host = ?'); vals.push(String(host).trim()); }
    if (port !== undefined) { sets.push('port = ?'); vals.push(parseValidPort(port)); }
    if (secret !== undefined && secret !== '••••••••') {
      sets.push('secret = ?');
      vals.push(secret === '' ? '' : encrypt(secret));
    }
    if (sets.length > 0) {
      vals.push(id);
      runSql(`UPDATE aria2_connections SET ${sets.join(', ')} WHERE id = ?`, vals);
    }
    saveDbNow();
    const row = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (row) row.secret = row.secret ? '••••••••' : '';
    res.json({ connection: row });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.delete('/connections/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid connection id' });
    const existing = queryOne('SELECT id FROM aria2_connections WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Connection not found' });
    runSql('DELETE FROM aria2_connections WHERE id = ?', [id]);
    saveDbNow();
    res.json({ success: true });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.post('/connections/:id/test', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const conn = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const sec = conn.secret ? decrypt(conn.secret) : '';
    const result = await runConnectionTest(conn.host, conn.port, conn.protocol, sec);
    if (result.reachable) {
      runSql("UPDATE aria2_connections SET last_used = datetime('now','localtime') WHERE id = ?", [id]);
    }
    res.json(result);
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Directory Browser (local filesystem on backend host) ──────
router.get('/browse-dir', storageAuthMiddleware, (req, res) => {
  try {
    const reqPath = String(req.query.path || '');

    if (process.platform === 'win32' && reqPath === '') {
      const drives = [];
      for (let code = 65; code <= 90; code++) {
        const letter = String.fromCharCode(code);
        const driveRoot = `${letter}:\\`;
        try {
          if (fs.existsSync(driveRoot) && fs.statSync(driveRoot).isDirectory()) {
            drives.push({ name: `${letter}:`, path: `${letter}:\\`, isDrive: true });
          }
        } catch {}
      }
      return res.json({ path: '', entries: drives });
    }

    const safePath = reqPath || (process.platform === 'win32' ? 'C:\\' : os.homedir());
    const stat = fs.statSync(safePath);
    if (!stat.isDirectory()) {
      return res.status(400).json({ error: '不是目录' });
    }

    const entries = [];
    const items = fs.readdirSync(safePath, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory()) continue;
      if (item.name.startsWith('.') && item.name !== '..') continue;
      const full = path.join(safePath, item.name);
      try {
        const s = fs.statSync(full);
        if (s.isDirectory()) {
          entries.push({ name: item.name, path: full });
        }
      } catch {}
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    res.json({ path: safePath, entries });
  } catch (e) {
    console.error('[aria2] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── RPC Proxy ─────────────────────────────────────────────────
const ARIA2_ALLOWED_METHODS = new Set([
  'aria2.addUri', 'aria2.addTorrent', 'aria2.addMetalink',
  'aria2.remove', 'aria2.forceRemove',
  'aria2.pause', 'aria2.forcePause', 'aria2.unpause',
  'aria2.pauseAll', 'aria2.forcePauseAll', 'aria2.unpauseAll',
  'aria2.tellStatus', 'aria2.tellActive', 'aria2.tellWaiting', 'aria2.tellStopped',
  'aria2.changePosition', 'aria2.changeUri',
  'aria2.getOption', 'aria2.changeOption',
  'aria2.getGlobalOption', 'aria2.changeGlobalOption',
  'aria2.getGlobalStat', 'aria2.getVersion', 'aria2.getSessionInfo',
  'aria2.getFiles', 'aria2.getPeers', 'aria2.getUris', 'aria2.getServers',
  'aria2.purgeDownloadResult', 'aria2.removeDownloadResult',
  'aria2.saveSession', 'aria2.shutdown', 'aria2.forceShutdown',
  'system.multicall',
]);

// Block dangerous aria2 hook/command/log options that could cause arbitrary execution or file writes
const ARIA2_BLOCKED_OPTIONS = new Set([
  'on-download-start', 'on-download-pause', 'on-download-stop',
  'on-download-complete', 'on-download-error', 'on-bt-download-complete',
  'log', 'save-session', 'input-file', 'netrc-path', 'ca-certificate', 'certificate', 'private-key',
]);

function sanitizeAria2Params(params) {
  if (!Array.isArray(params)) return null;
  return params.map((p) => {
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      const out = {};
      for (const [k, v] of Object.entries(p)) {
        const keyLower = k.toLowerCase();
        if (ARIA2_BLOCKED_OPTIONS.has(keyLower)) continue;
        if (keyLower === 'out' && typeof v === 'string') {
          if (v.includes('..') || /[\\/]/.test(v) || /^[a-zA-Z]:/.test(v)) continue;
        }
        if ((keyLower === 'dir' || keyLower === 'save-path') && typeof v === 'string') {
          if (v.includes('..') || /[\r\n\0]/.test(v)) continue;
        }
        // aria2 JSON-RPC expects option values as strings
        out[k] = typeof v === 'string' ? v : String(v);
      }
      return out;
    }
    return p;
  });
}

router.post('/connections/:id/rpc', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const conn = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const isBatch = Array.isArray(req.body?.requests);
    const { method, params = [] } = req.body || {};

    let reqBody;
    if (isBatch) {
      const reqs = [];
      for (const r of req.body.requests) {
        if (!r || typeof r !== 'object' || !r.method || !ARIA2_ALLOWED_METHODS.has(r.method)) {
          return res.status(400).json({ error: `method not allowed: ${r?.method}` });
        }
        const sp = sanitizeAria2Params(r.params ?? []);
        if (!sp) return res.status(400).json({ error: 'invalid params' });
        const p = [...sp];
        if (conn.secret) p.unshift(`token:${decrypt(conn.secret)}`);
        reqs.push({ jsonrpc: '2.0', id: r.id || String(reqs.length + 1), method: r.method, params: p });
      }
      reqBody = reqs;
    } else {
      if (!method) return res.status(400).json({ error: 'method is required' });
      if (!ARIA2_ALLOWED_METHODS.has(method)) {
        return res.status(400).json({ error: `method not allowed: ${method}` });
      }
      if (method === 'system.multicall') {
        const calls = Array.isArray(params?.[0]) ? params[0] : null;
        if (!calls) return res.status(400).json({ error: 'invalid multicall params' });
        const sec = conn.secret ? decrypt(conn.secret) : '';
        const sanitizedCalls = [];
        for (const call of calls) {
          if (!call || typeof call !== 'object' || !ARIA2_ALLOWED_METHODS.has(call.methodName) || call.methodName === 'system.multicall') {
            return res.status(400).json({ error: `method not allowed: ${call?.methodName}` });
          }
          const subSp = sanitizeAria2Params(call.params ?? []);
          if (!subSp) return res.status(400).json({ error: 'invalid multicall sub-params' });
          const subP = [...subSp];
          if (sec) subP.unshift(`token:${sec}`);
          sanitizedCalls.push({ methodName: call.methodName, params: subP });
        }
        reqBody = { jsonrpc: '2.0', id: '1', method, params: [sanitizedCalls] };
      } else {
        const sp = sanitizeAria2Params(params);
        if (!sp) return res.status(400).json({ error: 'invalid params' });
        const p = [...sp];
        if (conn.secret) p.unshift(`token:${decrypt(conn.secret)}`);
        reqBody = { jsonrpc: '2.0', id: '1', method, params: p };
      }
    }

    const resp = await rpcProbe(conn.host, conn.port, conn.protocol, reqBody, 15000);
    if (!resp.reachable) {
      return res.status(502).json({ error: 'aria2 不可达' });
    }

    try {
      const parsed = JSON.parse(resp.body);
      runSql("UPDATE aria2_connections SET last_used = datetime('now','localtime') WHERE id = ?", [id]);
      res.json({ statusCode: resp.statusCode, data: parsed });
    } catch {
      res.status(502).json({ error: 'aria2 响应格式错误', raw: resp.body.slice(0, 500) });
    }
  } catch (e) {
    console.error('[aria2] rpc error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

export default router;
