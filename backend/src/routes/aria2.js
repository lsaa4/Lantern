import { Router } from 'express';
import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import os from 'os';

const router = Router();

// ── HTTP probe for aria2 JSON-RPC (large response support) ──
function rpcProbe(host, port, protocol, body, timeout = 10000) {
  return new Promise((resolve) => {
    const mod = protocol === 'https' ? https : http;
    const bodyStr = JSON.stringify(body);
    const options = {
      method: 'POST',
      timeout,
      rejectUnauthorized: false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(bodyStr)),
      },
    };
    const req = mod.request(`${protocol}://${host}:${port}/jsonrpc`, options, (res) => {
      const chunks = [];
      let totalLen = 0;
      const MAX_SIZE = 1048576; // 1MB
      res.on('data', (chunk) => {
        totalLen += chunk.length;
        if (totalLen <= MAX_SIZE) chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          reachable: true,
          statusCode: res.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', () => resolve({ reachable: false }));
    req.on('timeout', () => { req.destroy(); resolve({ reachable: false }); });
    setTimeout(() => { req.destroy(); resolve({ reachable: false }); }, timeout + 500);
    req.write(bodyStr);
    req.end();
  });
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
    res.status(500).json({ error: e.message });
  }
});

router.post('/connections/auto', (req, res) => {
  try {
    const { host, port, protocol = 'http', name } = req.body;
    if (!host) return res.status(400).json({ error: 'host is required' });
    const p = parseInt(port) || 6800;
    const existing = queryOne('SELECT * FROM aria2_connections WHERE host = ? AND port = ?', [host, p]);
    if (existing) {
      existing.secret = existing.secret ? '••••••••' : '';
      return res.json({ connection: existing, created: false });
    }
    const displayName = name || `${host}:${p}`;
    runSql('INSERT INTO aria2_connections (name, protocol, host, port) VALUES (?, ?, ?, ?)',
      [displayName, protocol, host, p]);
    saveDbNow();
    const row = queryOne('SELECT * FROM aria2_connections ORDER BY id DESC');
    if (row) row.secret = row.secret ? '••••••••' : '';
    res.json({ connection: row, created: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/connections', (req, res) => {
  try {
    const { name, protocol, host, port, secret } = req.body;
    if (!name || !host) return res.status(400).json({ error: 'name and host are required' });
    const encrypted = secret ? encrypt(secret) : '';
    runSql(
      'INSERT INTO aria2_connections (name, protocol, host, port, secret) VALUES (?, ?, ?, ?, ?)',
      [name, protocol || 'http', host, parseInt(port) || 6800, encrypted]
    );
    saveDbNow();
    const row = queryOne('SELECT * FROM aria2_connections ORDER BY id DESC');
    if (row) row.secret = row.secret ? '••••••••' : '';
    res.json({ connection: row });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/connections/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Connection not found' });
    const { name, protocol, host, port, secret } = req.body;
    const sets = [];
    const vals = [];
    if (name !== undefined) { sets.push('name = ?'); vals.push(name); }
    if (protocol !== undefined) { sets.push('protocol = ?'); vals.push(protocol); }
    if (host !== undefined) { sets.push('host = ?'); vals.push(host); }
    if (port !== undefined) { sets.push('port = ?'); vals.push(parseInt(port)); }
    if (secret !== undefined && secret !== '' && secret !== '••••••••') {
      sets.push('secret = ?'); vals.push(encrypt(secret));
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
    res.status(500).json({ error: e.message });
  }
});

router.delete('/connections/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = queryOne('SELECT id FROM aria2_connections WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Connection not found' });
    runSql('DELETE FROM aria2_connections WHERE id = ?', [id]);
    saveDbNow();
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/connections/:id/test', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const conn = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const tcpOpen = await tcpProbe(conn.host, conn.port, 3000);
    if (!tcpOpen) return res.json({ reachable: false, tcp: false, error: 'TCP 端口无法连接' });

    const reqBody = { jsonrpc: '2.0', id: 'test', method: 'aria2.getVersion', params: [] };
    if (conn.secret) {
      const sec = decrypt(conn.secret);
      reqBody.params = [`token:${sec}`];
    }
    const resp = await rpcProbe(conn.host, conn.port, conn.protocol, reqBody, 8000);
    if (!resp.reachable) return res.json({ reachable: false, tcp: true, error: 'JSON-RPC 无响应' });

    let version = 'Unknown';
    try {
      const result = JSON.parse(resp.body);
      if (result?.result?.version) version = result.result.version;
      if (result?.error) {
        const msg = result.error.message || '';
        const code = result.error.code;
        if (code === 1 || msg.toLowerCase().includes('unauthorized')) {
          return res.json({ reachable: false, tcp: true, needSecret: true, error: 'aria2 配置了 RPC Secret — 请在下方填写 aria2 启动时的 --rpc-secret 值' });
        }
        return res.json({ reachable: false, tcp: true, error: msg || 'RPC错误' });
      }
    } catch {}

    runSql('UPDATE aria2_connections SET last_used = datetime(\'now\',\'localtime\') WHERE id = ?', [id]);
    res.json({ reachable: true, version });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Directory Browser (local filesystem on backend host) ──────
// Lists subdirectories of a given path for the "browse" button in AddTaskModal.
// On Windows with empty path, returns drive letters.

router.get('/browse-dir', (req, res) => {
  try {
    const reqPath = String(req.query.path || '');

    if (process.platform === 'win32' && reqPath === '') {
      // List drive letters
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
    res.status(500).json({ error: e.message });
  }
});

// ── RPC Proxy ─────────────────────────────────────────────────

router.post('/connections/:id/rpc', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const conn = queryOne('SELECT * FROM aria2_connections WHERE id = ?', [id]);
    if (!conn) return res.status(404).json({ error: 'Connection not found' });

    const { method, params = [] } = req.body;
    if (!method) return res.status(400).json({ error: 'method is required' });

    // Inject RPC secret token
    const effectiveParams = [...params];
    if (conn.secret) {
      const sec = decrypt(conn.secret);
      effectiveParams.unshift(`token:${sec}`);
    }

    // Support batch: if method is an array, build array of requests
    const isBatch = req.body.batch || (req.body.requests && Array.isArray(req.body.requests));
    let reqBody;
    if (isBatch && req.body.requests) {
      reqBody = req.body.requests.map((r, i) => {
        const p = [...(r.params || [])];
        if (conn.secret) p.unshift(`token:${decrypt(conn.secret)}`);
        return { jsonrpc: '2.0', id: r.id || String(i), method: r.method, params: p };
      });
    } else {
      reqBody = { jsonrpc: '2.0', id: req.body.id || '1', method, params: effectiveParams };
    }

    const resp = await rpcProbe(conn.host, conn.port, conn.protocol, reqBody);
    if (!resp.reachable) {
      return res.status(502).json({ error: 'Aria2 服务不可达' });
    }

    let parsed;
    try { parsed = JSON.parse(resp.body); } catch { parsed = { raw: resp.body }; }

    runSql('UPDATE aria2_connections SET last_used = datetime(\'now\',\'localtime\') WHERE id = ?', [id]);

    res.json({ statusCode: resp.statusCode, data: parsed });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
