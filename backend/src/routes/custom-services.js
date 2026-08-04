import { Router } from 'express';
import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from '../db.js';
import http from 'http';
import https from 'https';

const router = Router();

// 校验服务主机地址：拒绝明显的危险地址（云元数据/链路本地/全零），
// 允许私网与回环——本应用核心场景就是局域网/本机服务管理。
function isDangerousHost(host) {
  if (!host || typeof host !== 'string') return true;
  const h = host.trim().toLowerCase();
  if (h === '0.0.0.0') return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = parseInt(ipv4[1], 10);
    const b = parseInt(ipv4[2], 10);
    const c = parseInt(ipv4[3], 10);
    const d = parseInt(ipv4[4], 10);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    // 169.254.0.0/16 链路本地 + 云元数据 169.254.169.254
    if (a === 169 && b === 254) return true;
  }
  return false;
}

function validateServiceInput(body) {
  const errors = [];
  if (body.port !== undefined) {
    const p = parseInt(body.port, 10);
    if (isNaN(p) || p < 1 || p > 65535) errors.push('port 必须是 1-65535 的整数');
  }
  if (body.protocol !== undefined && !['http', 'https'].includes(body.protocol)) errors.push('protocol 仅支持 http/https');
  if (body.api_paths !== undefined && !Array.isArray(body.api_paths)) errors.push('api_paths 必须是数组');
  if (body.host !== undefined && isDangerousHost(body.host)) errors.push('host 地址不被允许');
  return errors;
}

function httpProbe(ip, port, protocol, path, timeout = 3000, method = 'GET', reqBody = null, extraHeaders = {}) {
  return new Promise((resolve) => {
    const mod = protocol === 'https' ? https : http;
    const url = `${protocol}://${ip}:${port}${path || '/'}`;
    const options = {
      method,
      timeout,
      rejectUnauthorized: false,
      headers: { ...extraHeaders },
    };
    if (reqBody && method === 'POST') {
      const bodyStr = typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody);
      options.headers['Content-Type'] = 'application/json';
      options.headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
    }
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const req = mod.request(url, options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; if (body.length > 65536) req.destroy(); });
      res.on('end', () => {
        done({
          reachable: true,
          statusCode: res.statusCode,
          headers: res.headers,
          body: body.slice(0, 65536),
        });
      });
    });
    req.on('error', () => done({ reachable: false }));
    req.on('timeout', () => { req.destroy(); done({ reachable: false }); });
    const timer = setTimeout(() => { req.destroy(); done({ reachable: false }); }, timeout);
    if (reqBody && method === 'POST') {
      req.write(typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody));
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
    const { name, protocol, host, port, base_path, icon, color, category, api_paths, api_methods, notes } = req.body;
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
        name,
        protocol || 'http',
        host,
        parseInt(port),
        base_path || '/',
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
    const id = parseInt(req.params.id);
    const existing = queryOne('SELECT * FROM custom_services WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Custom service not found' });

    const { name, protocol, host, port, base_path, icon, color, category, api_paths, api_methods, notes } = req.body;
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
        name ?? existing.name,
        protocol ?? existing.protocol,
        host ?? existing.host,
        parseInt(port ?? existing.port),
        base_path ?? existing.base_path,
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
    const id = parseInt(req.params.id);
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
    const svc = queryOne('SELECT * FROM custom_services WHERE id = ?', [parseInt(req.params.id)]);
    if (!svc) return res.status(404).json({ error: 'Custom service not found' });

    const tcpReachable = await tcpProbe(svc.host, svc.port, 3000);
    if (!tcpReachable) {
      return res.json({ reachable: false, tcp: false });
    }

    const response = await httpProbe(svc.host, svc.port, svc.protocol, svc.base_path, 5000, 'GET');

    // Update last_opened
    runSql('UPDATE custom_services SET last_opened = datetime("now","localtime") WHERE id = ?', [svc.id]);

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
    const svc = queryOne('SELECT * FROM custom_services WHERE id = ?', [parseInt(req.params.id)]);
    if (!svc) return res.status(404).json({ error: 'Custom service not found' });

    const method = (req.body?.method || 'GET').toUpperCase();
    let apiPaths = [];
    try { apiPaths = JSON.parse(svc.api_paths || '[]'); } catch {}
    const allowedMethods = (svc.api_methods || 'GET,POST').split(',').map(s => s.trim().toUpperCase());

    if (!allowedMethods.includes(method)) {
      return res.status(403).json({ error: `Method not allowed. Allowed: ${allowedMethods.join(', ')}` });
    }

    const proxyPath = req.body?.path || svc.base_path || '/';
    const pathAllowed = apiPaths.length === 0 || apiPaths.some(prefix => proxyPath.startsWith(prefix));
    if (!pathAllowed) {
      return res.status(403).json({ error: 'Path not in allowed prefix list' });
    }

    const MAX_RESPONSE_SIZE = 65536;
    const proxyBody = method === 'POST' ? (req.body?.body || null) : null;
    const extraHeaders = req.body?.headers || {};
    const response = await httpProbe(svc.host, svc.port, svc.protocol, proxyPath, 10000, method, proxyBody, extraHeaders);

    if (!response.reachable) {
      return res.status(502).json({ error: 'Service unreachable' });
    }

    // Update last_opened
    runSql('UPDATE custom_services SET last_opened = datetime("now","localtime") WHERE id = ?', [svc.id]);

    let data = (response.body || '').slice(0, MAX_RESPONSE_SIZE);
    try { data = JSON.parse(data); } catch {}

    res.json({
      statusCode: response.statusCode,
      headers: Object.fromEntries(
        Object.entries(response.headers || {}).filter(([k]) =>
          // 过滤 set-cookie，防止代理窃取目标服务会话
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
