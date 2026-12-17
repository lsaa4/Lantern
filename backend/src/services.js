import { queryAll, queryOne, runSql, saveDbNow, tcpProbe } from './db.js';
import http from 'http';
import https from 'https';
import { networkInterfaces } from 'os';
import { getSetting } from './settings.js';
import { notify } from './notifier.js';
import { scanLAN } from './discover.js';
import { isValidHost, isDangerousHost, isValidProtocol, parseValidPort, normalizeHost, normalizeProxyPath } from './net-guard.js';

// ── Self-hosted Service Definitions ──────────────────────────
// Each service: name, port, protocol, path, description, color, icon, apiPattern

export const SERVICE_DEFS = {
  alist: {
    name: 'AList',
    port: 5244,
    protocol: 'http',
    path: '/',
    description: '文件列表 / 网盘聚合',
    color: '#3b82f6',
    icon: 'folder',
    category: 'storage',
    apiType: 'alist',
    // AList API: /api/public/settings
    statusPath: '/api/public/settings',
    statusMethod: 'GET',
  },
  aria2: {
    name: 'Aria2',
    port: 6800,
    protocol: 'http',
    path: '/',
    description: '下载工具 (JSON-RPC)',
    color: '#10b981',
    icon: 'download',
    category: 'download',
    // Aria2 JSON-RPC: aria2.getGlobalStat
    apiType: 'jsonrpc',
    statusPath: '/jsonrpc',
    statusMethod: 'POST',
    statusBody: { jsonrpc: '2.0', id: 'status', method: 'aria2.getGlobalStat', params: [] },
  },
  qbittorrent: {
    name: 'qBittorrent',
    port: 8080,
    protocol: 'http',
    path: '/',
    description: 'BT 下载客户端',
    color: '#6d28d9',
    icon: 'magnet',
    category: 'download',
    // qBittorrent Web UI API
    apiType: 'qbittorrent',
    statusPath: '/api/v2/app/version',
    statusMethod: 'GET',
  },
  transmission: {
    name: 'Transmission',
    port: 9091,
    protocol: 'http',
    path: '/transmission/web/',
    description: 'BT 下载客户端',
    color: '#d97706',
    icon: 'download',
    category: 'download',
    apiType: 'transmission',
    statusPath: '/transmission/rpc',
    statusMethod: 'GET', // Will return 409 with X-Transmission-Session-Id
  },
  jellyfin: {
    name: 'Jellyfin',
    port: 8096,
    protocol: 'http',
    path: '/web/',
    description: '媒体服务器',
    color: '#1e40af',
    icon: 'play',
    category: 'media',
    apiType: 'jellyfin',
    statusPath: '/System/Info/Public',
    statusMethod: 'GET',
  },
  emby: {
    name: 'Emby',
    port: 8096,
    protocol: 'http',
    path: '/web/',
    description: '媒体服务器',
    color: '#52b54b',
    icon: 'play',
    category: 'media',
    apiType: 'emby',
    // Emby shares port with Jellyfin — detect by response
    statusPath: '/emby/System/Info/Public',
    statusMethod: 'GET',
  },
  plex: {
    name: 'Plex',
    port: 32400,
    protocol: 'http',
    path: '/web/',
    description: '媒体服务器',
    color: '#e5a00d',
    icon: 'play',
    category: 'media',
    statusPath: '/identity',
    statusMethod: 'GET',
  },
  homeassistant: {
    name: 'Home Assistant',
    port: 8123,
    protocol: 'http',
    path: '/',
    description: '智能家居平台',
    color: '#18bcf2',
    icon: 'home',
    category: 'automation',
    statusPath: '/api/',
    statusMethod: 'GET', // returns 401 with "Home Assistant" in body
  },
  clash: {
    name: 'Clash',
    port: 9090,
    protocol: 'http',
    path: '/',
    description: '代理 / 网络工具',
    color: '#ef4444',
    icon: 'zap',
    category: 'network',
    statusPath: '/',
    statusMethod: 'GET',
    // Clash dashboard returns {"hello":"clash"}
  },
  adguard: {
    name: 'AdGuard Home',
    port: 3000,
    protocol: 'http',
    path: '/',
    description: 'DNS 广告过滤',
    color: '#65c466',
    icon: 'shield',
    category: 'network',
    statusPath: '/',
    statusMethod: 'GET',
  },
  openwrt: {
    name: 'OpenWrt',
    port: 80,
    protocol: 'http',
    path: '/',
    description: '路由器管理系统',
    color: '#00b5e2',
    icon: 'wifi',
    category: 'network',
    // luci returns specific headers
    statusPath: '/cgi-bin/luci/',
    statusMethod: 'GET',
  },
  synology: {
    name: 'Synology DSM',
    port: 5000,
    protocol: 'http',
    path: '/',
    description: '群晖 NAS 管理',
    color: '#1d1d1d',
    icon: 'hard-drive',
    category: 'storage',
    statusPath: '/webman/index.cgi',
    statusMethod: 'GET',
  },
  synologyssl: {
    name: 'Synology DSM (HTTPS)',
    port: 5001,
    protocol: 'https',
    path: '/',
    description: '群晖 NAS 管理 (SSL)',
    color: '#1d1d1d',
    icon: 'hard-drive',
    category: 'storage',
    statusPath: '/webman/index.cgi',
    statusMethod: 'GET',
  },
  portainer: {
    name: 'Portainer',
    port: 9443,
    protocol: 'https',
    path: '/',
    description: 'Docker 容器管理',
    color: '#13bef9',
    icon: 'container',
    category: 'devops',
    statusPath: '/api/endpoints',
    statusMethod: 'GET',
  },
  proxmox: {
    name: 'Proxmox VE',
    port: 8006,
    protocol: 'https',
    path: '/',
    description: '虚拟化管理平台',
    color: '#e57000',
    icon: 'server',
    category: 'devops',
    statusPath: '/api2/json/version',
    statusMethod: 'GET',
  },
};

// All known service ports for discovery
export const SERVICE_PORTS = [
  ...new Set(Object.values(SERVICE_DEFS).map(s => s.port))
]; // [5244, 6800, 8080, 9091, 8096, 32400, 8123, 9090, 3000, 80, 5000, 5001, 9443, 8006]

// Service ID -> definition mapping
export function getServiceById(id) {
  return SERVICE_DEFS[id] || null;
}

// Find all service definitions that match a port
export function getServicesByPort(port) {
  return Object.entries(SERVICE_DEFS)
    .filter(([, def]) => def.port === port)
    .map(([id, def]) => ({ id, ...def }));
}

// Detect service category from port
export function guessCategory(port) {
  for (const [, def] of Object.entries(SERVICE_DEFS)) {
    if (def.port === port) return def.category;
  }
  return 'unknown';
}

export const CATEGORY_LABELS = {
  storage: '存储',
  download: '下载',
  media: '媒体',
  automation: '自动化',
  network: '网络',
  devops: '容器/虚拟化',
  unknown: '未识别',
};

// ── HTTP/HTTPS probe for service verification ─────────────────
export function httpProbe(ip, port, protocol, path, timeout = 3000, method = 'GET', reqBody = null, extraHeaders = {}, maxBodySize = 65536) {
  return new Promise((resolve) => {
    const proto = protocol === 'https' ? 'https' : 'http';
    const safePort = parseValidPort(port);
    const safePath = normalizeProxyPath(path || '/');
    if (!isValidHost(ip) || !safePort || !safePath || isDangerousHost(ip, { allowLoopback: true })) {
      return resolve({ reachable: false });
    }
    const mod = proto === 'https' ? https : http;
    const options = {
      hostname: normalizeHost(ip),
      port: safePort,
      path: safePath,
      method,
      timeout,
      rejectUnauthorized: false,
      headers: { ...extraHeaders },
    };
    let bodyStr = null;
    if (reqBody != null && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      bodyStr = typeof reqBody === 'string' ? reqBody : JSON.stringify(reqBody);
      if (!Object.keys(options.headers).some(k => k.toLowerCase() === 'content-type')) {
        options.headers['Content-Type'] = 'application/json';
      }
      options.headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
    }
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const req = mod.request(options, (res) => {
      const chunks = [];
      let totalLen = 0;
      let truncated = false;
      res.on('data', chunk => {
        if (totalLen < maxBodySize) {
          const remaining = maxBodySize - totalLen;
          chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
          totalLen += chunk.length;
        }
        if (totalLen >= maxBodySize && !truncated) {
          truncated = true;
          const body = Buffer.concat(chunks).toString('utf8');
          done({ reachable: true, statusCode: res.statusCode, headers: res.headers, body, truncated: true });
          req.destroy();
        }
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        done({ reachable: true, statusCode: res.statusCode, headers: res.headers, body, truncated });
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

// ── Flexible HTTP probe with form-urlencoded / cookie / large body support ──
export function httpProbeForm(ip, port, protocol, path, options = {}) {
  const {
    timeout = 5000,
    method = 'GET',
    body = null,
    contentType = 'form',
    cookie = '',
    headers = {},
    maxBodySize = 262144,
  } = options;

  return new Promise((resolve) => {
    const proto = protocol === 'https' ? 'https' : 'http';
    const safePort = parseValidPort(port);
    const safePath = normalizeProxyPath(path || '/');
    if (!isValidHost(ip) || !safePort || !safePath || isDangerousHost(ip, { allowLoopback: true })) {
      return resolve({ reachable: false });
    }
    const mod = proto === 'https' ? https : http;
    const reqHeaders = { ...headers };
    if (cookie) reqHeaders['Cookie'] = cookie;

    let bodyData = null;
    if (body != null && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      if (Buffer.isBuffer(body)) {
        bodyData = body;
        if (!reqHeaders['Content-Type']) {
          reqHeaders['Content-Type'] = (contentType && contentType !== 'form')
            ? contentType
            : 'application/octet-stream';
        }
      } else if (typeof body === 'string') {
        bodyData = Buffer.from(body, 'utf8');
        if (!reqHeaders['Content-Type']) {
          reqHeaders['Content-Type'] = contentType === 'json'
            ? 'application/json'
            : 'application/x-www-form-urlencoded';
        }
      } else if (typeof body === 'object') {
        if (contentType === 'json') {
          bodyData = Buffer.from(JSON.stringify(body), 'utf8');
          reqHeaders['Content-Type'] = 'application/json';
        } else {
          bodyData = Buffer.from(new URLSearchParams(body).toString(), 'utf8');
          reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
        }
      }
      if (bodyData) {
        reqHeaders['Content-Length'] = String(bodyData.length);
      }
    }

    const reqOptions = {
      hostname: normalizeHost(ip),
      port: safePort,
      path: safePath,
      method,
      timeout,
      rejectUnauthorized: false,
      headers: reqHeaders,
    };

    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };

    const req = mod.request(reqOptions, (res) => {
      const chunks = [];
      let totalLen = 0;
      let truncated = false;
      res.on('data', (chunk) => {
        if (totalLen < maxBodySize) {
          const remaining = maxBodySize - totalLen;
          chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
          totalLen += chunk.length;
        }
        if (totalLen >= maxBodySize && !truncated) {
          truncated = true;
          const buf = Buffer.concat(chunks);
          done({ reachable: true, statusCode: res.statusCode, headers: res.headers, body: buf.toString('utf8'), truncated: true });
          req.destroy();
        }
      });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        done({
          reachable: true,
          statusCode: res.statusCode,
          headers: res.headers,
          body: buf.toString('utf8'),
          truncated,
        });
      });
    });
    req.on('error', () => done({ reachable: false }));
    req.on('timeout', () => { req.destroy(); done({ reachable: false }); });
    const timer = setTimeout(() => { req.destroy(); done({ reachable: false }); }, timeout + 500);
    if (bodyData) {
      req.write(bodyData);
    }
    req.end();
  });
}

// ── Identify service from HTTP response ──────────────────────
function identifyServiceFromResponse(port, protocol, path, response) {
  if (!response.reachable) return null;
  
  const body = (response.body || '').toLowerCase();
  const headers = response.headers || {};
  const server = (headers['server'] || '').toLowerCase();
  const wwwAuth = (headers['www-authenticate'] || '').toLowerCase();

  // Specific matchers (body and server are already lowercased above)
  if (port === 5244 && body.includes('alist')) return 'alist';
  if (port === 6800 && response.reachable) return 'aria2'; // JSON-RPC — reachable after POST probe
  if (port === 8080 && (server.includes('qbittorrent') || body.includes('qbittorrent'))) return 'qbittorrent';
  if (port === 9091 && (response.statusCode === 409 || response.statusCode === 301 || response.statusCode === 200)) return 'transmission';
  if (port === 8096 && (body.includes('emby') || server.includes('emby') || (path || '').includes('/emby/'))) return 'emby';
  if (port === 8096 && (body.includes('jellyfin') || (body.includes('"productname"') && !body.includes('emby')) || (body.includes('"id"') && body.includes('"servername"')))) return 'jellyfin';
  if (port === 32400 && (server.includes('plex') || body.includes('plex'))) return 'plex';
  if (port === 8123 && (body.includes('home assistant') || body.includes('homeassistant') || response.statusCode === 401)) return 'homeassistant';
  if (port === 9090 && (body.includes('clash') || body.includes('hello'))) return 'clash';
  if (port === 3000 && (server.includes('adguard') || body.includes('adguard') || body.includes('filtering'))) return 'adguard';
  if (port === 80 && (server.includes('luci') || body.includes('openwrt') || body.includes('luci'))) return 'openwrt';
  if ((port === 5000 || port === 5001) && (server.includes('synology') || body.includes('synology') || body.includes('dsm'))) return port === 5001 ? 'synologyssl' : 'synology';
  if (port === 9443 && (server.includes('portainer') || body.includes('portainer') || body.includes('endpoints') || response.statusCode === 401)) return 'portainer';
  if (port === 8006 && (server.includes('pve') || body.includes('proxmox') || body.includes('pve'))) return 'proxmox';

  return null;
}

// ── Discover services on a single device ─────────────────────
export async function discoverDeviceServices(ip) {
  const results = [];
  const checkPorts = SERVICE_PORTS; // Include all service ports (80 is now included — false positives handled by HTTP fingerprinting)

  // Probe all service ports concurrently (batched to avoid overwhelming)
  const openPorts = [];
  const batchSize = 5;
  for (let i = 0; i < checkPorts.length; i += batchSize) {
    const batch = checkPorts.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(port => tcpProbe(ip, port, 2500).then(open => open ? port : null))
    );
    openPorts.push(...batchResults.filter(Boolean));
  }

  // For each open port, try HTTP probe to identify the service
  for (const port of openPorts) {
    const candidates = getServicesByPort(port);
    if (candidates.length === 0) continue;

    let identified = false;
    for (const svc of candidates) {
      const { protocol, path, statusPath, statusMethod, statusBody } = svc;
      const probePath = statusPath || path || '/';
      const method = statusMethod || 'GET';
      const requestBody = statusBody || null;
      const response = await httpProbe(ip, port, protocol, probePath, 5000, method, requestBody);
      
      const svcId = identifyServiceFromResponse(port, protocol, probePath, response);
      
      if (svcId) {
        results.push({
          serviceId: svcId,
          serviceName: svc.name,
          port,
          protocol,
          url: `${protocol}://${ip}:${port}${path || ''}`,
          reachable: response.reachable,
          statusCode: response.statusCode,
          category: svc.category,
          color: svc.color,
          icon: svc.icon,
          description: svc.description,
        });
        identified = true;
        break; // One service per port
      }
    }

    // Fallback: port is open but not identified — record as generic service
    if (!identified) {
      results.push({
        serviceId: 'unknown',
        serviceName: `Port ${port}`,
        port,
        protocol: 'http',
        url: `http://${ip}:${port}`,
        reachable: true,
        statusCode: null,
        category: 'unknown',
        color: '#94a3b8',
        icon: 'server',
        description: `开放端口 ${port} — 指纹识别未匹配已知服务`,
      });
    }
  }

  return results;
}

// ── Get local machine LAN IP ──────────────────────────────────
function getLocalIp() {
  const nets = networkInterfaces();
  for (const [, addrs] of Object.entries(nets)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }
  return '127.0.0.1';
}

// ── Discover services across all online devices ──────────────
export async function discoverAllServices() {
  let devices = queryAll("SELECT id, ip FROM devices WHERE is_online = 1 AND ip NOT LIKE '127.%'");
  
  // Auto-scan LAN if no devices are in the database
  if (devices.length === 0) {
    console.log('No devices in DB — running LAN scan first...');
    try { await scanLAN(); } catch {}
    devices = queryAll("SELECT id, ip FROM devices WHERE is_online = 1 AND ip NOT LIKE '127.%'");
  }

  const allServices = [];

  for (const device of devices) {
    try {
      const services = await discoverDeviceServices(device.ip);
      for (const svc of services) {
        svc.deviceId = device.id;
        svc.deviceIp = device.ip;
      }
      allServices.push(...services);
    } catch (e) {
      // Skip devices that fail
    }
  }

  // Also probe 127.0.0.1 for local machine (services like Clash often bind to localhost only)
  const localIp = getLocalIp();
  const localDevice = devices.find(d => d.ip === localIp);
  if (localDevice) {
    try {
      const localServices = await discoverDeviceServices('127.0.0.1');
      for (const svc of localServices) {
        // Avoid duplicates: skip if same device+port already found
        const exists = allServices.some(s => s.deviceId === localDevice.id && s.port === svc.port);
        if (!exists) {
          svc.deviceId = localDevice.id;
          // Preserve 127.0.0.1 so subsequent polls reach loopback-only services
          svc.deviceIp = '127.0.0.1';
          allServices.push(svc);
        }
      }
    } catch (e) {
      // Skip if localhost probe fails
    }
  }

  // Save discovered services to DB via ON CONFLICT DO UPDATE (preserves row id & qb_credentials_<id>)
  for (const svc of allServices) {
    runSql(`INSERT INTO discovered_services
      (device_id, device_ip, service_id, service_name, port, protocol, url, category, color, icon, description, is_reachable, status_code, last_checked)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(device_id, port) DO UPDATE SET
        device_ip = excluded.device_ip,
        service_id = CASE WHEN discovered_services.service_id = 'unknown' THEN excluded.service_id ELSE discovered_services.service_id END,
        category = excluded.category,
        color = excluded.color,
        icon = excluded.icon,
        description = excluded.description,
        is_reachable = excluded.is_reachable,
        status_code = excluded.status_code,
        last_checked = datetime('now', 'localtime')`,
      [svc.deviceId, svc.deviceIp, svc.serviceId, svc.serviceName,
       svc.port, svc.protocol, svc.url, svc.category, svc.color,
       svc.icon, svc.description, svc.reachable ? 1 : 0, svc.statusCode || null]);
  }

  saveDbNow();
  return allServices;
}

// ── Get all discovered services ──────────────────────────────
export function getDiscoveredServices(deviceId = null) {
  try {
    let sql = `SELECT ds.*, d.hostname, d.custom_name, d.ip as device_ip_from_devices,
      COALESCE(NULLIF(d.custom_name, ''), NULLIF(d.hostname, ''), d.ip, 'Unknown') as device_name
      FROM discovered_services ds
      LEFT JOIN devices d ON ds.device_id = d.id`;
    const params = [];
    if (deviceId) {
      sql += ' WHERE ds.device_id = ?';
      params.push(deviceId);
    }
    sql += ' ORDER BY ds.is_reachable DESC, ds.category, ds.service_name';
    return queryAll(sql, params);
  } catch {
    return [];
  }
}

// ── Check service status (single) ────────────────────────────
export async function checkServiceStatus(serviceId) {
  const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
  if (!svc) return null;

  const def = getServiceById(svc.service_id);
  if (!def || !def.statusPath) {
    // Basic port check
    const open = await tcpProbe(svc.device_ip, svc.port, 2000);
    runSql("UPDATE discovered_services SET is_reachable = ?, last_checked = datetime('now','localtime') WHERE id = ?",
      [open ? 1 : 0, serviceId]);
    return { ...svc, is_reachable: open ? 1 : 0 };
  }

  const response = await httpProbe(
    svc.device_ip, svc.port, svc.protocol, def.statusPath, 3000,
    def.statusMethod || 'GET', def.statusBody || null
  );
  runSql("UPDATE discovered_services SET is_reachable = ?, status_code = ?, last_checked = datetime('now','localtime') WHERE id = ?",
    [response.reachable ? 1 : 0, response.statusCode || null, serviceId]);
  
  return { ...svc, is_reachable: response.reachable ? 1 : 0, status_code: response.statusCode };
}

// ── Delete a discovered service ───────────────────────────────
export function deleteService(serviceId) {
  const svc = queryOne('SELECT id FROM discovered_services WHERE id = ?', [serviceId]);
  if (!svc) return false;
  runSql('DELETE FROM discovered_services WHERE id = ?', [serviceId]);
  return true;
}

// ── Update a discovered service (IP, port, protocol, name, url) ─
export function updateService(serviceId, data) {
  const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
  if (!svc) return null;

  const updates = [];
  const vals = [];

  if ('device_ip' in data && data.device_ip !== undefined && data.device_ip !== '') {
    const ip = String(data.device_ip).trim();
    if (!isValidHost(ip) || isDangerousHost(ip, { allowLoopback: true })) {
      throw new Error('无效的设备 IP 或主机名');
    }
    updates.push('device_ip = ?');
    vals.push(ip);
  }
  if ('port' in data && data.port !== undefined && data.port !== '') {
    const p = parseValidPort(data.port);
    if (!p) throw new Error('无效的端口号 (1-65535)');
    updates.push('port = ?');
    vals.push(p);
  }
  if ('protocol' in data && data.protocol !== undefined && data.protocol !== '') {
    const proto = String(data.protocol).trim().toLowerCase();
    if (!isValidProtocol(proto)) throw new Error('协议仅支持 http 或 https');
    updates.push('protocol = ?');
    vals.push(proto);
  }
  if ('service_name' in data && data.service_name !== undefined && data.service_name !== '') {
    updates.push('service_name = ?');
    vals.push(String(data.service_name).trim().slice(0, 200));
  }
  if ('url' in data && data.url !== undefined && data.url !== '') {
    const uStr = String(data.url).trim().slice(0, 500);
    try {
      const parsed = new URL(uStr);
      if (!isValidProtocol(parsed.protocol.replace(/:$/, ''))) throw new Error('bad');
    } catch {
      throw new Error('无效的服务 URL');
    }
    updates.push('url = ?');
    vals.push(uStr);
  }

  if (updates.length === 0) return svc;

  vals.push(serviceId);
  runSql(`UPDATE discovered_services SET ${updates.join(', ')} WHERE id = ?`, vals);

  return queryOne('SELECT * FROM discovered_services WHERE id = ?', [serviceId]);
}

// ── Service Polling ────────────────────────────────────────
let servicePollTimer = null;
let servicePollRunning = false;

export function startServicePolling() {
  stopServicePolling();
  const intervalSec = parseInt(getSetting('services.poll_interval') || '60');
  if (intervalSec <= 0) return;
  const ms = Math.max(10000, intervalSec * 1000);
  console.log(`Service polling: every ${intervalSec}s`);
  servicePollTimer = setInterval(async () => {
    if (servicePollRunning) return;
    servicePollRunning = true;
    try {
      const services = queryAll('SELECT * FROM discovered_services');
      for (const svc of services) {
        try {
          const result = await checkServiceStatus(svc.id);
          if (result && result.is_reachable === 0 && svc.is_reachable === 1) {
            const alertEnabled = getSetting('services.alert_offline');
            if (alertEnabled === 'true' || alertEnabled === true) {
              notify('service_offline', { ip: svc.device_ip, hostname: svc.service_name, vendor: '', oldValue: 'online', newValue: 'offline' });
            }
          }
        } catch {}
      }
    } catch {} finally {
      servicePollRunning = false;
    }
  }, ms);
}

export function stopServicePolling() {
  if (servicePollTimer) { clearInterval(servicePollTimer); servicePollTimer = null; }
}
