import { Router } from 'express';
import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from '../db.js';
import http from 'http';
import https from 'https';

const router = Router();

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
    const req = mod.request(url, options, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; if (body.length > 65536) req.destroy(); });
      res.on('end', () => {
        resolve({
          reachable: true,
          statusCode: res.statusCode,
          headers: res.headers,
          body: body.slice(0, 65536),
        });
      });
    });
    req.on('error', () => resolve({ reachable: false }));
    req.on('timeout', () => { req.destroy(); resolve({ reachable: false }); });
    setTimeout(() => { req.destroy(); resolve({ reachable: false }); }, timeout);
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
          ['content-type', 'content-length', 'server', 'set-cookie', 'location'].includes(k.toLowerCase())
        )
      ),
      data,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
