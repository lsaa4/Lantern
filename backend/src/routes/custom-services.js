import { Router } from 'express';
import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from '../db.js';
import {
  isValidHost, isDangerousHost, isValidProtocol, parseValidPort,
  normalizeHost, normalizeProxyPath, isPathAllowed,
} from '../net-guard.js';
import http from 'http';
import https from 'https';

const router = Router();

function validateServiceInput(body) {
  const errors = [];
  if (body.port !== undefined) {
    if (!parseValidPort(body.port)) errors.push('port 必须是 1-65535 的整数');
  }
  if (body.protocol !== undefined && !isValidProtocol(String(body.protocol).toLowerCase())) {
    errors.push('protocol 仅支持 http/https');
  }
  if (body.api_paths !== undefined && !Array.isArray(body.api_paths)) {
    errors.push('api_paths 必须是数组');
  }
  if (body.host !== undefined) {
    if (!isValidHost(body.host) || isDangerousHost(body.host, { allowLoopback: true })) {
      errors.push('host 地址不被允许');
    }
  }
  if (body.base_path !== undefined && body.base_path !== '') {
    if (!normalizeProxyPath(String(body.base_path))) errors.push('base_path 必须是以 / 开头的合法路径');
  }
  return errors;
}

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function httpProbe(ip, port, protocol, rawPath, timeout = 3000, method = 'GET', reqBody = null, extraHeaders = {}) {
  return new Promise((resolve) => {
    const proto = protocol === 'https' ? 'https' : 'http';
    const safePort = parseValidPort(port);
    const safePath = normalizeProxyPath(rawPath || '/');
    if (!isValidHost(ip) || !safePort || !safePath || isDangerousHost(ip, { allowLoopback: true })) {
      return resolve({ reachable: false });
    }
    const mod = proto === 'https' ? https : http;
    const headers = { ...extraHeaders };
    let bodyStr = null;
    if (reqBody != null && METHODS_WITH_BODY.has(method)) {
      bodyStr = typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody);
      if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
      headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
    }

    const options = {
      hostname: normalizeHost(ip),
      port: safePort,
      path: safePath,
      method,
      timeout,
      rejectUnauthorized: false,
      headers,
    };
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const MAX_LEN = 65536;
    const req = mod.request(options, (res) => {
      const chunks = [];
      let totalLen = 0;
      let truncated = false;
      res.on('data', chunk => {
        if (totalLen < MAX_LEN) {
          const rem = MAX_LEN - totalLen;
          chunks.push(chunk.length > rem ? chunk.subarray(0, rem) : chunk);
          totalLen += chunk.length;
        }
        if (totalLen >= MAX_LEN && !truncated) {
          truncated = true;
          done({
            reachable: true,
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            truncated: true,
          });
          req.destroy();
        }
      });
      res.on('end', () => {
        done({
          reachable: true,
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          truncated,
        });
      });
    });
    req.on('error', () => done({ reachable: false }));
    req.on('timeout', () => { req.destroy(); done({ reachable: false }); });
    const timer = setTimeout(() => { req.destroy(); done({ reachable: false }); }, timeout + 500);
    if (bodyStr !== null) {
      req.write(bodyStr);
    }
    req.end();
  });
}

// ── List all custom services ──────────────────────────────────
router.get('/', (req, res) => {
  try {
    const services = queryAll('SELECT * FROM custom_services ORDER BY created_at DESC');
    res.json({ services });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Create a custom service ───────────────────────────────────
router.post('/', (req, res) => {
  try {
    const { name, protocol, host, port, base_path, icon, color, category, api_paths, api_methods, notes } = req.body || {};
    if (!name || !host || !port) {
      return res.status(400).json({ error: 'name, host, port are required' });
    }
    const inputErrors = validateServiceInput(req.body);
    if (inputErrors.length) {
      return res.status(400).json({ error: inputErrors.join('；') });
    }
    runSql(
      `INSERT INTO custom_services (name, protocol, host, port, base_path, icon, color, category, api_paths, api_methods, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(name).trim(),
        (protocol || 'http').toLowerCase(),
        String(host).trim(),
        parseValidPort(port),
        normalizeProxyPath(base_path || '/') || '/',
        icon || 'server',
        color || '#94a3b8',
        category || 'custom',
        JSON.stringify(api_paths || []),
        api_methods || 'GET,POST',
        notes || '',
      ]
    );
    saveDbNow();
    const svc = queryOne('SELECT * FROM custom_services ORDER BY id DESC');
    res.json({ service: svc });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Update a custom service ───────────────────────────────────
router.patch('/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const existing = queryOne('SELECT * FROM custom_services WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Custom service not found' });

    const { name, protocol, host, port, base_path, icon, color, category, api_paths, api_methods, notes } = req.body || {};
    const inputErrors = validateServiceInput(req.body);
    if (inputErrors.length) {
      return res.status(400).json({ error: inputErrors.join('；') });
    }
    runSql(
      `UPDATE custom_services SET
        name = ?, protocol = ?, host = ?, port = ?, base_path = ?,
        icon = ?, color = ?, category = ?, api_paths = ?, api_methods = ?, notes = ?
       WHERE id = ?`,
      [
        name !== undefined ? String(name).trim() : existing.name,
        protocol !== undefined ? String(protocol).toLowerCase() : existing.protocol,
        host !== undefined ? String(host).trim() : existing.host,
        port !== undefined ? parseValidPort(port) : existing.port,
        base_path !== undefined ? (normalizeProxyPath(base_path) || '/') : existing.base_path,
        icon ?? existing.icon,
        color ?? existing.color,
        category ?? existing.category,
        api_paths !== undefined ? JSON.stringify(api_paths) : existing.api_paths,
        api_methods ?? existing.api_methods,
        notes ?? existing.notes,
        id,
      ]
    );
    saveDbNow();
    const updated = queryOne('SELECT * FROM custom_services WHERE id = ?', [id]);
    res.json({ service: updated });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Delete a custom service ───────────────────────────────────
router.delete('/:id', (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const existing = queryOne('SELECT * FROM custom_services WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Custom service not found' });
    runSql('DELETE FROM custom_services WHERE id = ?', [id]);
    saveDbNow();
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Probe a custom service (TCP + HTTP) ───────────────────────
router.post('/:id/probe', async (req, res) => {
  try {
    const svc = queryOne('SELECT * FROM custom_services WHERE id = ?', [parseInt(req.params.id, 10)]);
    if (!svc) return res.status(404).json({ error: 'Custom service not found' });

    const tcpReachable = await tcpProbe(svc.host, svc.port, 3000);
    if (!tcpReachable) {
      return res.json({ reachable: false, tcp: false });
    }

    const response = await httpProbe(svc.host, svc.port, svc.protocol, svc.base_path, 5000, 'GET');

    runSql("UPDATE custom_services SET last_opened = datetime('now','localtime') WHERE id = ?", [svc.id]);

    res.json({
      reachable: response.reachable,
      tcp: tcpReachable,
      statusCode: response.statusCode || null,
      server: (response.headers?.['server'] || null),
      bodyPreview: (response.body || '').slice(0, 512),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Proxy: forward custom HTTP request ────────────────────────
router.post('/:id/proxy', async (req, res) => {
  try {
    const svc = queryOne('SELECT * FROM custom_services WHERE id = ?', [parseInt(req.params.id, 10)]);
    if (!svc) return res.status(404).json({ error: 'Custom service not found' });

    const method = (req.body?.method || 'GET').toUpperCase();
    let apiPaths = [];
    try { apiPaths = JSON.parse(svc.api_paths || '[]'); } catch {}
    const allowedMethods = (svc.api_methods || 'GET,POST').split(',').map(s => s.trim().toUpperCase());

    if (!allowedMethods.includes(method)) {
      return res.status(403).json({ error: `Method not allowed. Allowed: ${allowedMethods.join(', ')}` });
    }

    const rawProxyPath = req.body?.path || svc.base_path || '/';
    const proxyPath = normalizeProxyPath(rawProxyPath);
    if (!proxyPath) {
      return res.status(400).json({ error: 'Invalid proxy path' });
    }
    // Block self-SSRF to Lantern auth endpoints if targeting localhost
    const targetIsLoop = isDangerousHost(svc.host, { allowLoopback: false });
    if (targetIsLoop && proxyPath.toLowerCase().startsWith('/api/auth/')) {
      return res.status(403).json({ error: '不允许代理访问认证接口' });
    }

    if (!isPathAllowed(proxyPath, apiPaths)) {
      return res.status(403).json({ error: 'Path not in allowed prefix list' });
    }

    const MAX_RESPONSE_SIZE = 65536;
    const proxyBody = METHODS_WITH_BODY.has(method) ? (req.body?.body ?? null) : null;
    const extraHeaders = req.body?.headers || {};
    const response = await httpProbe(svc.host, svc.port, svc.protocol, proxyPath, 10000, method, proxyBody, extraHeaders);

    if (!response.reachable) {
      return res.status(502).json({ error: 'Service unreachable' });
    }

    runSql("UPDATE custom_services SET last_opened = datetime('now','localtime') WHERE id = ?", [svc.id]);

    let data = (response.body || '').slice(0, MAX_RESPONSE_SIZE);
    try { data = JSON.parse(data); } catch {}

    res.json({
      statusCode: response.statusCode,
      headers: Object.fromEntries(
        Object.entries(response.headers || {}).filter(([k]) =>
          ['content-type', 'content-length', 'server', 'location'].includes(k.toLowerCase())
        )
      ),
      data,
    });
  } catch (e) {
    console.error('[custom-services] proxy error:', e.message);
    res.status(500).json({ error: '代理请求失败，请查看服务端日志' });
  }
});

export default router;
