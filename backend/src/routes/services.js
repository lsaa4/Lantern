import { Router } from 'express';
import express from 'express';
import {
  discoverAllServices,
  discoverDeviceServices,
  getDiscoveredServices,
  checkServiceStatus,
  deleteService,
  updateService,
  httpProbe,
  httpProbeForm,
  SERVICE_DEFS,
  getServicesByPort,
  getServiceById,
} from '../services.js';
import { queryOne, queryAll, runSql, saveDbNow } from '../db.js';
import { encrypt, decrypt } from '../crypto.js';

const router = Router();

router.get('/', (req, res) => {
  try {
    const deviceId = req.query.deviceId ? parseInt(req.query.deviceId) : null;
    const services = getDiscoveredServices(deviceId);
    res.json({ services });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/discover/:deviceId', async (req, res) => {
  try {
    const deviceId = parseInt(req.params.deviceId);
    const device = queryOne('SELECT id, ip FROM devices WHERE id = ?', [deviceId]);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    const services = await discoverDeviceServices(device.ip);

    for (const svc of services) {
      runSql(`INSERT OR REPLACE INTO discovered_services
        (device_id, device_ip, service_id, service_name, port, protocol, url, category, color, icon, description, is_reachable, status_code, last_checked)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`,
        [deviceId, device.ip, svc.serviceId, svc.serviceName,
         svc.port, svc.protocol, svc.url, svc.category, svc.color,
         svc.icon, svc.description, svc.reachable ? 1 : 0, svc.statusCode || null]);
    }
    saveDbNow();

    res.json({ services, deviceIp: device.ip });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/discover-all', async (req, res) => {
  try {
    const services = await discoverAllServices();
    res.json({ services, total: services.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/check', async (req, res) => {
  try {
    const result = await checkServiceStatus(parseInt(req.params.id));
    res.json({ service: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/defs', (req, res) => {
  try {
    res.json({ definitions: SERVICE_DEFS });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/:id/detail', async (req, res) => {
  try {
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [parseInt(req.params.id)]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });

    const def = getServiceById(svc.service_id);
    let detail = { serviceId: svc.service_id, host: svc.device_ip, port: svc.port };

    if (def && def.statusPath && svc.is_reachable) {
      try {
        if (def.apiType === 'jsonrpc' && def.statusBody) {
          const response = await httpProbe(svc.device_ip, svc.port, svc.protocol, def.statusPath, 3000);
          if (response.reachable && response.body) {
            try {
              const result = JSON.parse(response.body);
              if (result?.result) {
                detail = { ...detail, ...result.result, version: 'N/A' };
              }
            } catch {}
          }
        }
        else if (def.apiType === 'qbittorrent') {
          const response = await httpProbe(svc.device_ip, svc.port, svc.protocol, def.statusPath, 3000);
          if (response.reachable && response.body) {
            detail = { ...detail, version: response.body.trim() };
          }
        }
      } catch {
      }
    }

    res.json({ detail });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PROXY_ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST']);

function getServiceProxyPrefixes(def) {
  if (!def) return [];
  const rules = {
    alist:    ['/api/fs/', '/api/auth/', '/api/admin/', '/d/', '/p/', '/api/public/'],
    aria2:    ['/jsonrpc'],
    qbittorrent: ['/api/v2/', '/api/v2/auth/login', '/api/v2/auth/logout'],
    transmission: ['/transmission/rpc'],
    jellyfin:  ['/System/', '/Items/', '/Sessions/', '/Library/'],
    emby:      ['/emby/System/', '/emby/Items/', '/emby/Sessions/'],
  };
  const extra = rules[def.apiType] || [];
  if (def.statusPath) {
    return [def.statusPath, ...extra];
  }
  return extra.length > 0 ? extra : [];
}

router.post('/:id/proxy', async (req, res) => {
  try {
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [parseInt(req.params.id)]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });
    if (!svc.is_reachable) return res.status(503).json({ error: 'Service is offline' });

    const def = getServiceById(svc.service_id);
    if (!def) return res.status(400).json({ error: 'Unknown service type' });

    const method = (req.body?.method || 'GET').toUpperCase();
    if (!PROXY_ALLOWED_METHODS.has(method)) {
      return res.status(403).json({ error: '不允许的请求方法' });
    }

    const proxyPath = req.body?.path || def.statusPath || '/';
    const allowedPrefixes = getServiceProxyPrefixes(def);
    const pathAllowed = allowedPrefixes.some(prefix => proxyPath.startsWith(prefix));
    if (!pathAllowed) {
      return res.status(403).json({ error: '不允许的请求路径' });
    }

    const MAX_RESPONSE_SIZE = 10240;

    const proxyBody = method === 'POST' ? (req.body?.body || null) : null;
    const extraHeaders = req.body?.headers || {};
    const response = await httpProbe(svc.device_ip, svc.port, svc.protocol, proxyPath, 5000, method, proxyBody, extraHeaders);
    if (!response.reachable) {
      return res.status(502).json({ error: '服务不可达' });
    }

    res.json({
      statusCode: response.statusCode,
      data: (response.body || '').slice(0, MAX_RESPONSE_SIZE),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    const ok = deleteService(parseInt(req.params.id));
    if (!ok) return res.status(404).json({ error: 'Service not found' });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/:id', (req, res) => {
  try {
    const updated = updateService(parseInt(req.params.id), req.body);
    if (!updated) return res.status(404).json({ error: 'Service not found' });
    res.json({ service: updated });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent Session Management ──────────────────────────
// Stores SID cookies per user+service so the frontend doesn't need
// to handle qBittorrent session cookies directly.
// Key: `${req.auth.sub}:${serviceId}` → { sid, host, port, protocol, expiresAt }
const qbSessions = new Map();
const QB_SESSION_TTL = 30 * 60 * 1000; // 30 minutes

function qbSessionKey(req, serviceId) {
  return `${req.auth?.sub || 'unknown'}:${serviceId}`;
}

function getQbSession(req, serviceId) {
  const key = qbSessionKey(req, serviceId);
  const session = qbSessions.get(key);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    qbSessions.delete(key);
    return null;
  }
  return session;
}

function setQbSession(req, serviceId, sid, svc) {
  const key = qbSessionKey(req, serviceId);
  qbSessions.set(key, {
    sid,
    host: svc.device_ip,
    port: svc.port,
    protocol: svc.protocol,
    expiresAt: Date.now() + QB_SESSION_TTL,
  });
}

function clearQbSession(req, serviceId) {
  qbSessions.delete(qbSessionKey(req, serviceId));
}

function refreshQbSession(req, serviceId) {
  const key = qbSessionKey(req, serviceId);
  const session = qbSessions.get(key);
  if (session) {
    session.expiresAt = Date.now() + QB_SESSION_TTL;
  }
}

// ── qBittorrent: Credential storage (encrypted in settings table) ──
function qbCredKey(serviceId) {
  return `qb_credentials_${serviceId}`;
}

function saveQbCredentials(serviceId, username, password) {
  const key = qbCredKey(serviceId);
  const encrypted = encrypt(JSON.stringify({ username, password }));
  runSql('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, encrypted]);
  saveDbNow();
}

function loadQbCredentials(serviceId) {
  const key = qbCredKey(serviceId);
  const row = queryOne('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row || !row.value) return null;
  try {
    const decrypted = decrypt(row.value);
    if (!decrypted) return null;
    const parsed = JSON.parse(decrypted);
    return parsed;
  } catch {
    return null;
  }
}

function clearQbCredentials(serviceId) {
  const key = qbCredKey(serviceId);
  runSql('DELETE FROM settings WHERE key = ?', [key]);
  saveDbNow();
}

// ── qBittorrent: Check reachability (no session needed) ─────
// POST /:id/qb-check
// Tests if qBittorrent is reachable and whether auth is required.
router.post('/:id/qb-check', async (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });

    const response = await httpProbeForm(svc.device_ip, svc.port, svc.protocol,
      '/api/v2/app/version', {
        timeout: 5000,
        method: 'GET',
      });

    if (!response.reachable) {
      return res.json({ reachable: false, needsAuth: false });
    }

    // 200 = auth disabled (or localhost bypass) → directly usable
    // 401/403 = auth required
    if (response.statusCode === 200) {
      return res.json({ reachable: true, needsAuth: false, version: response.body.trim() });
    }
    if (response.statusCode === 401 || response.statusCode === 403) {
      // Check if we have saved credentials for auto-login
      const creds = loadQbCredentials(serviceId);
      return res.json({ reachable: true, needsAuth: true, hasSavedCredentials: !!creds });
    }
    // Other status codes — might still be qBittorrent behind a reverse proxy
    return res.json({ reachable: true, needsAuth: true, hasSavedCredentials: !!loadQbCredentials(serviceId) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Get saved credentials ──────────────────────
// GET /:id/qb-credentials
router.get('/:id/qb-credentials', (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const creds = loadQbCredentials(serviceId);
    res.json({ credentials: creds });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Save credentials ───────────────────────────
// POST /:id/qb-save-credentials { username, password }
router.post('/:id/qb-save-credentials', (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const { username, password } = req.body;
    saveQbCredentials(serviceId, username || '', password || '');
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Clear credentials ──────────────────────────
// DELETE /:id/qb-credentials
router.delete('/:id/qb-credentials', (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    clearQbCredentials(serviceId);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Login ──────────────────────────────────────
// POST /:id/qb-login { username, password }
// Authenticates with qBittorrent Web API and stores the SID cookie.
router.post('/:id/qb-login', async (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });

    const { username, password } = req.body;
    if (!username || !password) {
      // If qBittorrent has auth disabled (no username/password), try empty login
    }

    const formData = new URLSearchParams();
    formData.append('username', username || '');
    formData.append('password', password || '');

    const response = await httpProbeForm(svc.device_ip, svc.port, svc.protocol,
      '/api/v2/auth/login', {
        timeout: 8000,
        method: 'POST',
        body: formData.toString(),
        contentType: 'form',
      });

    if (!response.reachable) {
      return res.status(502).json({
        error: `无法连接 qBittorrent (${svc.protocol}://${svc.device_ip}:${svc.port})，请确认 Web UI 已启用且端口正确`,
        host: svc.device_ip,
        port: svc.port,
        protocol: svc.protocol,
      });
    }

    // qBittorrent returns "Ok." on success, "Fails." on failure
    if (response.statusCode === 200 && response.body.trim() === 'Ok.') {
      // Extract SID from Set-Cookie header
      const setCookie = response.headers['set-cookie'];
      let sid = '';
      if (setCookie) {
        const cookieStr = Array.isArray(setCookie) ? setCookie[0] : setCookie;
        const sidMatch = cookieStr.match(/SID=([^;]+)/);
        if (sidMatch) sid = sidMatch[1];
      }
      if (sid) {
        setQbSession(req, serviceId, sid, svc);
      }
      // Persist credentials for auto-login next time (encrypted in DB)
      saveQbCredentials(serviceId, username || '', password || '');
      return res.json({ success: true });
    }

    if (response.statusCode === 200 && response.body.trim() === 'Fails.') {
      return res.status(403).json({ error: '用户名或密码错误' });
    }

    // Some qBittorrent versions return 200 with "Forbidden" text for banned IPs
    if (response.body.includes('Forbidden')) {
      return res.status(403).json({ error: 'IP 被禁止，请在 qBittorrent 设置中检查地址白名单' });
    }

    return res.status(403).json({ error: `登录失败: ${response.body.slice(0, 100)}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Authenticated proxy ────────────────────────
// POST /:id/qb-proxy { path, method, body?, contentType? }
// Forwards requests to qBittorrent API with SID cookie attached.
router.post('/:id/qb-proxy', async (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });

    const session = getQbSession(req, serviceId);
    if (!session) {
      // No session — check if qBittorrent is reachable so frontend can
      // distinguish "needs login" from "connection refused"
      const probe = await httpProbeForm(svc.device_ip, svc.port, svc.protocol,
        '/api/v2/app/version', { timeout: 5000, method: 'GET' });
      if (!probe.reachable) {
        return res.json({ statusCode: 0, reachable: false, needsAuth: false });
      }
      if (probe.statusCode === 200) {
        // Auth disabled — create a dummy session and proceed
        setQbSession(req, serviceId, '', svc);
      } else {
        return res.json({ statusCode: 401, needsAuth: true, reachable: true });
      }
    }

    const activeSession = getQbSession(req, serviceId);

    const method = (req.body?.method || 'GET').toUpperCase();
    if (!PROXY_ALLOWED_METHODS.has(method)) {
      return res.status(403).json({ error: '不允许的请求方法' });
    }

    const proxyPath = req.body?.path || '/';
    let svcDef = getServiceById(svc.service_id);
    if (!svcDef && svc.port === 8080) {
      svcDef = SERVICE_DEFS.qbittorrent;
    }
    const allowedPrefixes = getServiceProxyPrefixes(svcDef);
    const pathAllowed = allowedPrefixes.some(prefix => proxyPath.startsWith(prefix));
    if (!pathAllowed) {
      return res.status(403).json({ error: '不允许的请求路径' });
    }

    const contentType = req.body?.contentType || 'form';
    const proxyBody = method === 'POST' ? (req.body?.body || null) : null;

    const response = await httpProbeForm(svc.device_ip, svc.port, svc.protocol,
      proxyPath, {
        timeout: 8000,
        method,
        body: proxyBody,
        contentType,
        cookie: activeSession.sid ? `SID=${activeSession.sid}` : '',
        maxBodySize: 262144,
      });

    if (!response.reachable) {
      return res.status(502).json({ error: '服务不可达' });
    }

    // Session expired — clear and prompt re-auth
    if (response.statusCode === 401 || response.statusCode === 403) {
      clearQbSession(req, serviceId);
      return res.json({ statusCode: response.statusCode, needsAuth: true });
    }

    refreshQbSession(req, serviceId);

    res.json({
      statusCode: response.statusCode,
      data: response.body,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── qBittorrent: Upload .torrent file ───────────────────────
// POST /:id/qb-upload  (raw body = .torrent file binary, X-File-Name header)
router.post('/:id/qb-upload', express.raw({ limit: '10mb', type: '*/*' }), async (req, res) => {
  try {
    const serviceId = parseInt(req.params.id);
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
    if (!svc) return res.status(404).json({ error: 'Service not found' });

    const session = getQbSession(req, serviceId);
    if (!session) {
      return res.status(401).json({ error: '需要登录 qBittorrent', needsAuth: true });
    }

    const rawFileName = req.headers['x-file-name'];
    if (!rawFileName) return res.status(400).json({ error: '缺少文件名 (X-File-Name header)' });
    const fileName = decodeURIComponent(rawFileName);

    const fileBuffer = req.body;
    if (!fileBuffer || fileBuffer.length === 0) {
      return res.status(400).json({ error: '上传内容为空' });
    }

    // Build multipart/form-data body for qBittorrent /api/v2/torrents/add
    const boundary = '----LanternBoundary' + Math.random().toString(16).slice(2);
    const headerPart = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="torrents"; filename="${fileName}"\r\n` +
      `Content-Type: application/x-bittorrent\r\n\r\n`
    );
    const footerPart = Buffer.from(`\r\n--${boundary}--\r\n`);
    const multipartBody = Buffer.concat([headerPart, fileBuffer, footerPart]);

    const response = await httpProbeForm(svc.device_ip, svc.port, svc.protocol,
      '/api/v2/torrents/add', {
        timeout: 15000,
        method: 'POST',
        body: multipartBody,
        contentType: `multipart/form-data; boundary=${boundary}`,
        cookie: `SID=${session.sid}`,
        maxBodySize: 4096,
      });

    if (!response.reachable) {
      return res.status(502).json({ error: '服务不可达' });
    }
    if (response.statusCode === 401 || response.statusCode === 403) {
      clearQbSession(req, serviceId);
      return res.status(401).json({ error: '登录已过期，请重新登录', needsAuth: true });
    }

    refreshQbSession(req, serviceId);

    // qBittorrent returns "Ok." on success
    if (response.statusCode === 200) {
      return res.json({ success: true });
    }
    return res.status(500).json({ error: `上传失败: ${response.body.slice(0, 200)}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
