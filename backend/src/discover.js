import { execSync, execFile, spawnSync } from 'child_process';
import crypto from 'crypto';
import net from 'net';
import { promises as dnsPromises } from 'dns';
import { networkInterfaces, hostname as osHostname } from 'os';
import { createSocket } from 'dgram';
import http from 'http';
import https from 'https';
import { Session as SNMPSession } from 'net-snmp';
import { queryAll, queryOne, runSql, tcpProbe } from './db.js';
import { getSetting } from './settings.js';
import { notify, clearOfflineTracker } from './notifier.js';
import { runScan } from './scanner-client.js';
import { runPythonScan } from './scanner-python.js';

function getLocalNetworkInfo() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        const mask = net.netmask.split('.').map(Number);
        const ip = net.address.split('.').map(Number);
        const prefix = mask.reduce((a, b) => a + b.toString(2).split('1').length - 1, 0);
        const subnetIp = ip.map((b, i) => b & mask[i]).join('.');
        return {
          name,
          subnet: `${subnetIp}/${prefix}`,
          ip: net.address,
          mac: net.mac,
          netmask: net.netmask,
          prefix,
        };
      }
    }
  }
  return { subnet: '192.168.1.0/24', ip: '127.0.0.1', mac: '00:00:00:00:00:00', netmask: '255.255.255.0', prefix: 24 };
}

// ── Dynamic Gateway Detection ─────────────────────────────────
// Uses netstat -rn to find default gateway, falls back to x.x.x.1
function detectGateway(localInfo) {
  try {
    const cmd = process.platform === 'win32'
      ? 'netstat -rn | find "0.0.0.0"'
      : 'netstat -rn | grep ^0\\.0\\.0\\.0';
    const output = execSync(cmd, { encoding: 'utf8', timeout: 5000 });
    // Parse gateway IP from default route line
    // Windows: "0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.100"
    // Linux:   "0.0.0.0         192.168.1.1    0.0.0.0         UG"
    const lines = output.split('\n');
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      // Skip header lines and non-matching
      if (parts.length < 3) continue;
      // Windows: parts[0]=0.0.0.0, parts[1]=0.0.0.0, parts[2]=gateway
      // Linux:   parts[0]=0.0.0.0, parts[1]=gateway
      if (parts[0] === '0.0.0.0' && parts[1] === '0.0.0.0' && parts[2]?.match(/^\d+\.\d+\.\d+\.\d+$/)) {
        return parts[2];
      }
      if (parts[0] === '0.0.0.0' && parts[1]?.match(/^\d+\.\d+\.\d+\.\d+$/)) {
        return parts[1];
      }
    }
  } catch {
    // Fallback to x.x.x.1
  }
  // Fallback: assume gateway is .1 on the same subnet
  return localInfo.ip.split('.').slice(0, 3).concat(['1']).join('.');
}

// ── Exclude Rules from Settings ───────────────────────────────
function getExcludeIps() {
  try {
    const row = queryOne("SELECT value FROM settings WHERE key = 'scan.exclude_ips'");
    if (row) {
      const ips = JSON.parse(row.value);
      return new Set(Array.isArray(ips) ? ips : []);
    }
  } catch {}
  return new Set();
}

function getExcludeMacs() {
  try {
    const row = queryOne("SELECT value FROM settings WHERE key = 'scan.exclude_macs'");
    if (row) {
      const macs = JSON.parse(row.value);
      return new Set((Array.isArray(macs) ? macs : []).map(m => m.toLowerCase()));
    }
  } catch {}
  return new Set();
}

function prewarmARP(targets) {
  return new Promise((resolve) => {
    if (!targets || targets.length === 0) return resolve();
    const sock = createSocket('udp4');
    let sent = 0;
    let pending = 0;
    let finishedDispatch = false;
    let closed = false;
    const buf = Buffer.alloc(1, 0);

    const tryFinish = () => {
      if (finishedDispatch && pending <= 0 && !closed) {
        closed = true;
        try { sock.close(); } catch {}
        setTimeout(resolve, 300);
      }
    };

    const sendNext = () => {
      const batch = targets.slice(sent, sent + 50);
      if (batch.length === 0) {
        finishedDispatch = true;
        tryFinish();
        return;
      }
      sent += batch.length;
      for (const ip of batch) {
        pending++;
        sock.send(buf, 0, 1, 9, ip, () => {
          pending--;
          tryFinish();
        });
      }
      setImmediate(sendNext);
    };
    sock.on('error', () => {
      if (!closed) { closed = true; try { sock.close(); } catch {} resolve(); }
    });
    sock.bind(() => sendNext());
  });
}

function parseArpTable() {
  try {
    const output = execSync('arp -a', { encoding: 'utf8', timeout: 8000, windowsHide: true });
    const devices = [];
    const seen = new Set();
    const lines = output.split('\n');
    // Matches both Windows ("192.168.1.1  aa-bb-cc-dd-ee-ff  dynamic")
    // and Linux/macOS ("? (192.168.1.1) at aa:bb:cc:dd:ee:ff [ether] on eth0")
    const lineRe = /\(?(\d{1,3}(?:\.\d{1,3}){3})\)?\s+(?:at\s+)?([0-9a-f]{1,2}[:-](?:[0-9a-f]{1,2}[:-]){4}[0-9a-f]{1,2})/i;
    for (const line of lines) {
      const m = line.match(lineRe);
      if (!m) continue;
      const ip = m[1];
      if (!net.isIPv4(ip) || seen.has(ip)) continue;
      const firstOctet = parseInt(ip.split('.')[0], 10);
      if (firstOctet >= 224 || firstOctet === 0 || firstOctet === 127) continue;
      const mac = m[2].split(/[:-]/).map(b => b.padStart(2, '0')).join(':').toLowerCase();
      if (mac === 'ff:ff:ff:ff:ff:ff' || mac === '00:00:00:00:00:00' || mac.startsWith('01:00:5e') || mac.startsWith('33:33:')) continue;
      seen.add(ip);
      devices.push({ ip, mac });
    }
    return devices;
  } catch {
    return [];
  }
}

async function resolveHostname(ip) {
  if (!net.isIP(ip)) return '';
  try {
    const hostnames = await Promise.race([
      dnsPromises.reverse(ip),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
    ]);
    if (Array.isArray(hostnames) && hostnames[0]) {
      return String(hostnames[0]).replace(/\.$/, '');
    }
  } catch {}
  return new Promise((resolve) => {
    execFile('nslookup', [ip], { encoding: 'utf8', timeout: 2500, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve('');
      const match = stdout.match(/(?:Name|名称):\s*(\S+)/i);
      resolve(match ? match[1].replace(/\.$/, '') : '');
    });
  });
}

function parseIPv6Neighbors() {
  const results = [];
  const seen = new Set();
  try {
    const cmd = process.platform === 'win32'
      ? 'netsh interface ipv6 show neighbors'
      : 'ip -6 neigh';
    const output = execSync(cmd, { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const lines = output.split('\n');
    const macRe = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
    for (const line of lines) {
      const raw = line.trim();
      if (!raw) continue;
      const parts = raw.split(/\s+/);
      if (parts.length < 2) continue;
      let ipStr = '', macStr = '';
      for (const p of parts) {
        if (!macStr && macRe.test(p)) {
          macStr = p.replace(/-/g, ':').toLowerCase();
          continue;
        }
        if (!ipStr && p.includes(':')) {
          const cleanIp = p.split('%')[0];
          if (net.isIPv6(cleanIp)) ipStr = cleanIp.toLowerCase();
        }
      }
      if (ipStr && macStr && !ipStr.startsWith('ff') && !seen.has(ipStr)) {
        if (macStr !== '00:00:00:00:00:00' && macStr !== 'ff:ff:ff:ff:ff:ff') {
          seen.add(ipStr);
          results.push({ ip: ipStr, mac: macStr });
        }
      }
    }
  } catch {}
  return results;
}

// ── ICMP TTL OS Detection ──────────────────────────────────
// Pings target and extracts TTL to guess OS. Zero service dependency.
function detectTTL(ip, timeout = 3000) {
  return new Promise((resolve) => {
    if (!net.isIP(ip)) return resolve({ reachable: false, ttl: 0 });
    const safeTimeout = Math.min(10000, Math.max(200, parseInt(timeout, 10) || 2000));
    const args = process.platform === 'win32'
      ? ['-n', '1', '-w', String(safeTimeout), ip]
      : ['-c', '1', '-W', String(Math.max(1, Math.ceil(safeTimeout / 1000))), ip];
    execFile('ping', args, { timeout: safeTimeout + 1000, windowsHide: true }, (_err, stdout) => {
      const output = stdout || '';
      const ttlMatch = output.match(/TTL[= ](\d+)/i);
      if (ttlMatch) return resolve({ ttl: parseInt(ttlMatch[1], 10), reachable: true });
      const hlimMatch = output.match(/hlim[= ](\d+)/i);
      if (hlimMatch) return resolve({ ttl: parseInt(hlimMatch[1], 10), reachable: true });
      resolve({ reachable: false, ttl: 0 });
    });
  });
}

function guessOSFromTTL(ttl, deviceType, vendor) {
  if (!ttl || ttl === 0) return '';
  const t = (deviceType || '').toLowerCase();
  const v = (vendor || '').toLowerCase();

  if (ttl <= 64) {
    if (v.includes('apple')) return 'macOS';
    if (v.includes('samsung') || v.includes('xiaomi') || v.includes('huawei')
      || v.includes('oppo') || v.includes('vivo') || v.includes('oneplus')
      || v.includes('realme') || v.includes('motorola') || v.includes('google')) return 'Android';
    if (t === 'phone' || t === 'tablet') return 'Android';
    if (v.includes('raspberry') || v.includes('synology') || v.includes('qnap')) return 'Linux';
    if (t === 'nas' || t === 'server') return 'Linux';
    return 'Linux';
  }
  if (ttl <= 128) {
    return 'Windows';
  }
  if (ttl >= 250) {
    return 'Embedded';
  }
  return '';
}

// ── mDNS Discovery ──────────────────────────────────────────
// Queries both _services._dns-sd._udp.local (service types) and
// _device-info._tcp.local (device names from Apple/Android).
// Decode RFC 1035 DNS name with compression pointer support
function decodeDnsName(msg, startOffset) {
  const labels = [];
  let offset = startOffset;
  let endOffset = -1;
  let jumps = 0;
  while (offset < msg.length && jumps < 20) {
    const len = msg[offset];
    if (len === 0) {
      if (endOffset === -1) endOffset = offset + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= msg.length) break;
      if (endOffset === -1) endOffset = offset + 2;
      offset = ((len & 0x3f) << 8) | msg[offset + 1];
      jumps++;
      continue;
    }
    if (offset + 1 + len > msg.length) break;
    labels.push(msg.slice(offset + 1, offset + 1 + len).toString('utf8'));
    offset += 1 + len;
  }
  return { name: labels.join('.'), nextOffset: endOffset === -1 ? offset + 1 : endOffset };
}

function queryMdns() {
  return new Promise((resolve) => {
    try {
      const enabled = getSetting('identify.mdns');
      if (enabled !== 'true' && enabled !== true) return resolve([]);
    } catch { return resolve([]); }
    try {
      const socket = createSocket({ type: 'udp4', reuseAddr: true });

      // Use QU bit (0x8001) so responders reply via unicast to our ephemeral port
      const q1 = Buffer.from([
        0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x07, 0x5f, 0x73, 0x65, 0x72, 0x76, 0x69, 0x63, 0x65, 0x73,
        0x07, 0x5f, 0x64, 0x6e, 0x73, 0x2d, 0x73, 0x64,
        0x04, 0x5f, 0x75, 0x64, 0x70, 0x05, 0x6c, 0x6f, 0x63, 0x61, 0x6c,
        0x00, 0x00, 0x0c, 0x80, 0x01,
      ]);

      const q2 = Buffer.from([
        0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x0c, 0x5f, 0x64, 0x65, 0x76, 0x69, 0x63, 0x65, 0x2d, 0x69, 0x6e, 0x66, 0x6f,
        0x04, 0x5f, 0x74, 0x63, 0x70, 0x05, 0x6c, 0x6f, 0x63, 0x61, 0x6c,
        0x00, 0x00, 0x0c, 0x80, 0x01,
      ]);

      socket.on('error', () => { try { socket.close(); } catch {} });
      const results = [];
      let done = false;

      const finish = () => {
        if (done) return;
        done = true;
        try { socket.close(); } catch {}
        resolve(results);
      };

      socket.bind(() => {
        socket.send(q1, 0, q1.length, 5353, '224.0.0.251', () => {});
        socket.send(q2, 0, q2.length, 5353, '224.0.0.251', () => {});
      });
      setTimeout(finish, 2000);

      socket.on('message', (msg, rinfo) => {
        try {
          if (msg.length < 12) return;
          const qdCount = msg.readUInt16BE(4);
          const anCount = msg.readUInt16BE(6);
          const arCount = msg.readUInt16BE(10);
          let off = 12;
          // Skip Question section
          for (let q = 0; q < qdCount && off < msg.length; q++) {
            const dec = decodeDnsName(msg, off);
            off = dec.nextOffset + 4; // qtype + qclass
          }
          // Parse Answer & Additional RRs
          const totalRR = anCount + arCount;
          for (let r = 0; r < totalRR && off < msg.length; r++) {
            const dec = decodeDnsName(msg, off);
            off = dec.nextOffset;
            if (off + 10 > msg.length) break;
            const rtype = msg.readUInt16BE(off);
            const rdlen = msg.readUInt16BE(off + 8);
            const rdataStart = off + 10;
            off = rdataStart + rdlen;
            if (off > msg.length) break;

            let candidate = '';
            if (rtype === 1 && dec.name && !dec.name.startsWith('_')) {
              candidate = dec.name.replace(/\.local$/i, '');
            } else if (rtype === 12 && rdlen > 0) {
              const ptr = decodeDnsName(msg, rdataStart).name;
              if (ptr && !ptr.startsWith('_')) candidate = ptr.split('.')[0];
            } else if (rtype === 33 && rdlen > 6) {
              const target = decodeDnsName(msg, rdataStart + 6).name;
              if (target && !target.startsWith('_')) candidate = target.replace(/\.local$/i, '');
            }
            candidate = candidate.trim();
            if (candidate && !results.some(x => x.ip === rinfo.address && x.name === candidate)) {
              results.push({ ip: rinfo.address, name: candidate });
            }
          }
        } catch {}
      });
    } catch { resolve([]); }
  });
}

// ── NetBIOS Name Query ──────────────────────────────────────
function queryNetBIOS(ip) {
  return new Promise((resolve) => {
    try {
      const enabled = getSetting('identify.netbios');
      if (enabled !== 'true' && enabled !== true) return resolve('');
    } catch { return resolve(''); }
    if (!net.isIP(ip)) return resolve('');

    const bin = process.platform === 'win32' ? 'nbtstat' : 'nmblookup';
    // On Windows, -A queries by IP address (-a queries by hostname)
    const args = ['-A', ip];
    execFile(bin, args, { encoding: 'utf8', timeout: 4000, windowsHide: true }, (_err, stdout) => {
      if (!stdout) return resolve('');
      const match = stdout.match(/([\w-]+)\s+<00>\s+(?:UNIQUE|唯一)/i);
      resolve(match ? match[1].trim() : '');
    });
  });
}

// ── HTTP Page Title Grab + Device Fingerprinting ───────────
async function grabHttpInfo(ip) {
  try {
    const enabled = getSetting('identify.http_grab');
    if (enabled !== 'true' && enabled !== true) return '';
  } catch { return ''; }

  async function fetchEndpoint(path, timeout = 3000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => { if (!settled) { settled = true; resolve(val); } };
      try {
        const req = http.get({ hostname: ip, port: 80, path, timeout }, (res) => {
          let body = '';
          res.on('data', chunk => {
            body += chunk;
            if (body.length >= 65536) {
              finish({ statusCode: res.statusCode, headers: res.headers, body: body.slice(0, 8192) });
              req.destroy();
            }
          });
          res.on('end', () => {
            finish({
              statusCode: res.statusCode,
              headers: res.headers,
              body: body.slice(0, 8192),
            });
          });
        });
        req.on('error', () => finish(null));
        req.on('timeout', () => { req.destroy(); finish(null); });
      } catch { finish(null); }
    });
  }

  const [rootResp, infoResp, statusResp, luciResp, faviconResp] = await Promise.all([
    fetchEndpoint('/'),
    fetchEndpoint('/api/info', 2000),
    fetchEndpoint('/cgi-bin/status', 2000),
    fetchEndpoint('/cgi-bin/luci/', 2000),
    fetchEndpoint('/favicon.ico', 3000),
  ]);

  const result = { title: '', server: '', model: '', type: '' };

  // Root page analysis
  if (rootResp) {
    const titleMatch = rootResp.body.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch) result.title = titleMatch[1].trim().slice(0, 100);
    const serverHdr = rootResp.headers['server'] || '';
    if (serverHdr) result.server = serverHdr.slice(0, 60);

    // Detect OpenWrt
    if (rootResp.body.includes('LuCI') || rootResp.body.includes('OpenWrt')) {
      result.type = 'OpenWrt';
      const hostMatch = rootResp.body.match(/Hostname[^<]*<[^>]*>([^<]+)/i);
      if (hostMatch) result.model = hostMatch[1].trim();
    }
    // Detect router management pages
    if (rootResp.body.includes('ASUSWRT') || serverHdr.includes('httpd')) result.type = 'ASUSWRT';
    if (rootResp.body.includes('Padavan')) result.type = 'Padavan';
    // Detect printer (IPP)
    if (serverHdr.includes('IPP') || rootResp.body.includes('IPP/')) result.type = 'printer';
    // Detect camera
    if (serverHdr.includes('RTSP') || rootResp.body.includes('onvif')) result.type = 'camera';
  }

  if (luciResp && luciResp.statusCode === 200) {
    if (luciResp.body.includes('LuCI') || luciResp.body.includes('OpenWrt')) result.type = 'OpenWrt';
    if (luciResp.body.includes('ASUSWRT')) result.type = 'ASUSWRT';
  }

  if (faviconResp && faviconResp.statusCode === 200 && faviconResp.body) {
    const h = crypto.createHash('sha256').update(faviconResp.body).digest('hex').slice(0, 16);
    result.faviconHash = h;
  }

  // API info endpoint
  if (infoResp && infoResp.statusCode === 200) {
    try {
      const json = JSON.parse(infoResp.body);
      if (json.model) result.model = String(json.model).slice(0, 100);
      else if (json.deviceName) result.model = json.deviceName;
      if (json.firmware || json.version) result.model = result.model || String(json.firmware || json.version).slice(0, 50);
    } catch {}
  }

  // Construct display string for backward compatibility
  const parts = [];
  if (result.title) parts.push(result.title);
  if (result.model) parts.push(result.model);
  if (result.server) parts.push(result.server);
  const displayStr = parts.join(' | ');
  if (!displayStr && !result.type) return '';

  // Attach structured data
  result._display = displayStr;
  return result;
}

// OUI database: MAC prefix -> { vendor, type }
// Expanded to ~300 entries covering phones, routers, IoT, gaming, printers, cameras, etc.
const OUI_DB = {
  // ── Apple ──
  '001C25': { vendor: 'Apple', type: 'desktop' },
  'F01DBC': { vendor: 'Apple', type: 'desktop' },
  '3C0754': { vendor: 'Apple', type: 'desktop' },
  'B0B2DC': { vendor: 'Apple', type: 'desktop' },
  'ACBC32': { vendor: 'Apple', type: 'desktop' },
  'A886DD': { vendor: 'Apple', type: 'desktop' },
  'C0847A': { vendor: 'Apple', type: 'desktop' },
  'D0D2B0': { vendor: 'Apple', type: 'desktop' },
  '6C709F': { vendor: 'Apple', type: 'phone' },
  'A40CC3': { vendor: 'Apple', type: 'phone' },
  'D8A9E3': { vendor: 'Apple', type: 'phone' },
  'F0D1A9': { vendor: 'Apple', type: 'phone' },
  'E03E7A': { vendor: 'Apple', type: 'phone' },
  'C81E8E': { vendor: 'Apple', type: 'phone' },
  'C0A53E': { vendor: 'Apple', type: 'phone' },
  '28E02C': { vendor: 'Apple', type: 'phone' },
  'D0C5F3': { vendor: 'Apple', type: 'tablet' },
  'C001E7': { vendor: 'Apple', type: 'tablet' },
  '8C8590': { vendor: 'Apple', type: 'watch' },
  'A0D795': { vendor: 'Apple', type: 'watch' },
  // ── Xiaomi ──
  'F4F26D': { vendor: 'Xiaomi', type: 'phone' },
  '9016D9': { vendor: 'Xiaomi', type: 'phone' },
  '9CE328': { vendor: 'Xiaomi', type: 'phone' },
  'A486D0': { vendor: 'Xiaomi', type: 'phone' },
  'D4D184': { vendor: 'Xiaomi', type: 'phone' },
  'F09E0A': { vendor: 'Xiaomi', type: 'phone' },
  'C87D77': { vendor: 'Xiaomi', type: 'phone' },
  'FCF423': { vendor: 'Xiaomi', type: 'phone' },
  '64A20B': { vendor: 'Xiaomi', type: 'phone' },
  '80B009': { vendor: 'Xiaomi', type: 'phone' },
  // ── Samsung ──
  '3CAA3F': { vendor: 'Samsung', type: 'phone' },
  'A47733': { vendor: 'Samsung', type: 'phone' },
  'F04DA2': { vendor: 'Samsung', type: 'phone' },
  '2C5491': { vendor: 'Samsung', type: 'phone' },
  'ACE2F3': { vendor: 'Samsung', type: 'phone' },
  '38AA3C': { vendor: 'Samsung', type: 'phone' },
  '84CFBF': { vendor: 'Samsung', type: 'phone' },
  '149A10': { vendor: 'Samsung', type: 'phone' },
  'C89F1D': { vendor: 'Samsung', type: 'phone' },
  '70790E': { vendor: 'Samsung', type: 'phone' },
  'C48CD1': { vendor: 'Samsung', type: 'phone' },
  // ── Huawei ──
  '5087F1': { vendor: 'Huawei', type: 'phone' },
  'F4B164': { vendor: 'Huawei', type: 'phone' },
  'A4C6F0': { vendor: 'Huawei', type: 'phone' },
  '48DB50': { vendor: 'Huawei', type: 'phone' },
  'DCF064': { vendor: 'Huawei', type: 'phone' },
  'F81AF1': { vendor: 'Huawei', type: 'phone' },
  'B025AA': { vendor: 'Huawei', type: 'phone' },
  '349971': { vendor: 'Huawei', type: 'phone' },
  // ── OPPO ──
  '68A03B': { vendor: 'OPPO', type: 'phone' },
  'D85982': { vendor: 'OPPO', type: 'phone' },
  '8CBF8D': { vendor: 'OPPO', type: 'phone' },
  'A08726': { vendor: 'OPPO', type: 'phone' },
  '689F27': { vendor: 'OPPO', type: 'phone' },
  // ── Vivo ──
  '90F1CA': { vendor: 'Vivo', type: 'phone' },
  '742AB8': { vendor: 'Vivo', type: 'phone' },
  'A0165C': { vendor: 'Vivo', type: 'phone' },
  '98EECB': { vendor: 'Vivo', type: 'phone' },
  // ── OnePlus ──
  'A0E4CB': { vendor: 'OnePlus', type: 'phone' },
  '3CA308': { vendor: 'OnePlus', type: 'phone' },
  'E873D7': { vendor: 'OnePlus', type: 'phone' },
  // ── Realme ──
  '8CD303': { vendor: 'Realme', type: 'phone' },
  '04CF25': { vendor: 'Realme', type: 'phone' },
  // ── Google Pixel ──
  '3C28A6': { vendor: 'Google', type: 'phone' },
  '8CEB7E': { vendor: 'Google', type: 'phone' },
  '583B4C': { vendor: 'Google', type: 'phone' },
  '98D6BB': { vendor: 'Google', type: 'phone' },
  // ── Motorola ──
  '40B4CD': { vendor: 'Motorola', type: 'phone' },
  '083E8E': { vendor: 'Motorola', type: 'phone' },
  '2C8A72': { vendor: 'Motorola', type: 'phone' },
  // ── Nothing / Meizu ──
  'D43B32': { vendor: 'Nothing', type: 'phone' },
  'FCFFAA': { vendor: 'Meizu', type: 'phone' },
  // ── TP-Link (expanded) ──
  '00137A': { vendor: 'TP-Link', type: 'router' },
  '00144B': { vendor: 'TP-Link', type: 'router' },
  'C03F0E': { vendor: 'TP-Link', type: 'router' },
  'E01C41': { vendor: 'TP-Link', type: 'router' },
  'A8F94B': { vendor: 'TP-Link', type: 'router' },
  '74811A': { vendor: 'TP-Link', type: 'router' },
  'A47174': { vendor: 'TP-Link', type: 'router' },
  '002640': { vendor: 'TP-Link', type: 'router' },
  'B0BE76': { vendor: 'TP-Link', type: 'router' },
  '7C8D91': { vendor: 'TP-Link', type: 'router' },
  'D8EE8D': { vendor: 'TP-Link', type: 'router' },
  '54AF97': { vendor: 'TP-Link', type: 'router' },
  'C0A0BB': { vendor: 'TP-Link', type: 'router' },
  '6C5AB5': { vendor: 'TP-Link', type: 'router' },
  '18D6C7': { vendor: 'TP-Link', type: 'router' },
  // ── ASUS ──
  'A4C3F0': { vendor: 'ASUS', type: 'router' },
  '1045F8': { vendor: 'ASUS', type: 'router' },
  'E0CB4E': { vendor: 'ASUS', type: 'router' },
  '0C9D92': { vendor: 'ASUS', type: 'router' },
  '70FD45': { vendor: 'ASUS', type: 'router' },
  '0423B6': { vendor: 'ASUS', type: 'router' },
  // ── Network equipment ──
  '00037F': { vendor: 'Cisco', type: 'router' },
  '00119B': { vendor: 'Cisco', type: 'router' },
  '0050E2': { vendor: 'Cisco', type: 'router' },
  '68D784': { vendor: 'Ubiquiti', type: 'router' },
  'D8D8E6': { vendor: 'Ubiquiti', type: 'router' },
  '248A07': { vendor: 'Ubiquiti', type: 'router' },
  '74ACB9': { vendor: 'Ubiquiti', type: 'router' },
  'C82EB2': { vendor: 'D-Link', type: 'router' },
  '000B82': { vendor: 'D-Link', type: 'router' },
  '142D27': { vendor: 'D-Link', type: 'router' },
  '000C41': { vendor: 'Netgear', type: 'router' },
  'A021B7': { vendor: 'Netgear', type: 'router' },
  '085B0E': { vendor: 'Netgear', type: 'router' },
  '0050F1': { vendor: 'H3C', type: 'router' },
  '00E0FC': { vendor: 'H3C', type: 'router' },
  '74258A': { vendor: 'H3C', type: 'router' },
  // ── MikroTik ──
  '4C5E0C': { vendor: 'MikroTik', type: 'router' },
  '08037A': { vendor: 'MikroTik', type: 'router' },
  '6416F0': { vendor: 'MikroTik', type: 'router' },
  'DC2C6E': { vendor: 'MikroTik', type: 'router' },
  // ── Fortinet ──
  '70FCA8': { vendor: 'Fortinet', type: 'router' },
  '90F134': { vendor: 'Fortinet', type: 'router' },
  '0009FA': { vendor: 'Fortinet', type: 'router' },
  // ── ZTE / Ruijie / Tenda / Mercusys ──
  'C864C7': { vendor: 'ZTE', type: 'router' },
  '001EE3': { vendor: 'ZTE', type: 'router' },
  '0050FC': { vendor: 'ZTE', type: 'router' },
  'EC7125': { vendor: 'Ruijie', type: 'router' },
  '30B49E': { vendor: 'Tenda', type: 'router' },
  'C83A35': { vendor: 'Tenda', type: 'router' },
  '5061D6': { vendor: 'Tenda', type: 'router' },
  'D8860B': { vendor: 'Mercusys', type: 'router' },
  // ── Aruba / Juniper ──
  '000B86': { vendor: 'Aruba', type: 'router' },
  '206A8A': { vendor: 'Aruba', type: 'router' },
  'EC3E09': { vendor: 'Aruba', type: 'router' },
  '002192': { vendor: 'Juniper', type: 'router' },
  '001F12': { vendor: 'Juniper', type: 'router' },
  'CCE10F': { vendor: 'Juniper', type: 'router' },
  // ── Virtualization ──
  '000C29': { vendor: 'VMware', type: 'virtual' },
  '005056': { vendor: 'VMware', type: 'virtual' },
  '000569': { vendor: 'VMware', type: 'virtual' },
  '080027': { vendor: 'VirtualBox', type: 'virtual' },
  '00155D': { vendor: 'Hyper-V', type: 'virtual' },
  '3C553F': { vendor: 'QEMU', type: 'virtual' },
  '525400': { vendor: 'QEMU', type: 'virtual' },
  // ── Microsoft ──
  '0003FF': { vendor: 'Microsoft', type: 'desktop' },
  'F0D5BF': { vendor: 'Microsoft', type: 'desktop' },
  '48E7DA': { vendor: 'Microsoft', type: 'desktop' },
  'D89DD8': { vendor: 'Microsoft', type: 'desktop' },
  '2C8995': { vendor: 'Microsoft', type: 'desktop' },
  // ── Intel ──
  '000D3A': { vendor: 'Intel', type: 'desktop' },
  '0016CF': { vendor: 'Intel', type: 'desktop' },
  '00198C': { vendor: 'Intel', type: 'desktop' },
  '0050B6': { vendor: 'Intel', type: 'desktop' },
  '8C3223': { vendor: 'Intel', type: 'desktop' },
  '1C1B0D': { vendor: 'Intel', type: 'desktop' },
  // ── Dell / HP / Lenovo (expanded) ──
  '000347': { vendor: 'HP', type: 'desktop' },
  'B4B5FE': { vendor: 'HP', type: 'desktop' },
  '38CA84': { vendor: 'HP', type: 'desktop' },
  '001B78': { vendor: 'Dell', type: 'desktop' },
  'F8BC12': { vendor: 'Dell', type: 'desktop' },
  'B888E3': { vendor: 'Dell', type: 'desktop' },
  'D4AE52': { vendor: 'Dell', type: 'desktop' },
  '74B572': { vendor: 'Dell', type: 'desktop' },
  '2CB0DF': { vendor: 'Lenovo', type: 'desktop' },
  'B0487A': { vendor: 'Lenovo', type: 'desktop' },
  '4C3488': { vendor: 'Lenovo', type: 'desktop' },
  'A044F1': { vendor: 'Lenovo', type: 'desktop' },
  // ── Acer / MSI / Razer / Gigabyte ──
  '70A66A': { vendor: 'Acer', type: 'desktop' },
  '4CBB58': { vendor: 'Acer', type: 'desktop' },
  'C86000': { vendor: 'MSI', type: 'desktop' },
  '2CF0EE': { vendor: 'MSI', type: 'desktop' },
  'EC4D41': { vendor: 'MSI', type: 'desktop' },
  '28924A': { vendor: 'Razer', type: 'desktop' },
  'B86091': { vendor: 'Gigabyte', type: 'desktop' },
  'E06995': { vendor: 'Gigabyte', type: 'desktop' },
  // ── AMD / NVIDIA ──
  'B0EB57': { vendor: 'AMD', type: 'desktop' },
  '1093E9': { vendor: 'NVIDIA', type: 'desktop' },
  // ── Server / NAS ──
  'DC4137': { vendor: 'Synology', type: 'nas' },
  '001132': { vendor: 'Synology', type: 'nas' },
  '244C07': { vendor: 'QNAP', type: 'nas' },
  '000802': { vendor: 'QNAP', type: 'nas' },
  '245EBE': { vendor: 'QNAP', type: 'nas' },
  '2C4C80': { vendor: 'TerraMaster', type: 'nas' },
  '00D054': { vendor: 'Asustor', type: 'nas' },
  '0014EE': { vendor: 'WD', type: 'nas' },
  // ── Raspberry Pi (expanded) ──
  'ECB870': { vendor: 'Raspberry Pi', type: 'server' },
  'B827EB': { vendor: 'Raspberry Pi', type: 'server' },
  'DCA632': { vendor: 'Raspberry Pi', type: 'server' },
  'E45F01': { vendor: 'Raspberry Pi', type: 'server' },
  '28CD1C': { vendor: 'Raspberry Pi', type: 'server' },
  // ── IoT / Smart Home ──
  'ECFA3C': { vendor: 'ESP32', type: 'iot' },
  '3CE390': { vendor: 'ESP32', type: 'iot' },
  'A47864': { vendor: 'ESP32', type: 'iot' },
  '2C3AE8': { vendor: 'ESP8266', type: 'iot' },
  '84CCA8': { vendor: 'ESP8266', type: 'iot' },
  '5ECACA': { vendor: 'ESP8266', type: 'iot' },
  'C458BF': { vendor: 'Tuya', type: 'iot' },
  '7C4D8F': { vendor: 'Tuya', type: 'iot' },
  '84F3EB': { vendor: 'Shelly', type: 'iot' },
  'F4542B': { vendor: 'Sonoff', type: 'iot' },
  'C0D3BA': { vendor: 'Sonoff', type: 'iot' },
  'C8FD19': { vendor: 'Sonoff', type: 'iot' },
  // ── Smart Speakers / Hubs ──
  'A4E451': { vendor: 'Amazon', type: 'smart' },
  'F06446': { vendor: 'Amazon', type: 'smart' },
  '486FE3': { vendor: 'Amazon', type: 'smart' },
  '0090D6': { vendor: 'Google Home', type: 'smart' },
  'CCF074': { vendor: 'Google Home', type: 'smart' },
  'E0F5C2': { vendor: 'Google Home', type: 'smart' },
  'B4E62A': { vendor: 'Philips Hue', type: 'smart' },
  '001788': { vendor: 'Philips Hue', type: 'smart' },
  // ── Sonos ──
  '5CAAA5': { vendor: 'Sonos', type: 'smart' },
  '001EF7': { vendor: 'Sonos', type: 'smart' },
  '949F3E': { vendor: 'Sonos', type: 'smart' },
  // ── Streamers / TV ──
  'B82048': { vendor: 'Roku', type: 'smart' },
  'CC6DA0': { vendor: 'Roku', type: 'smart' },
  'A0B5EB': { vendor: 'Chromecast', type: 'smart' },
  '6CADF8': { vendor: 'Chromecast', type: 'smart' },
  // ── Gaming Consoles ──
  'F0B014': { vendor: 'Sony PlayStation', type: 'gaming' },
  '00D9D1': { vendor: 'Sony PlayStation', type: 'gaming' },
  '7058EB': { vendor: 'Sony PlayStation', type: 'gaming' },
  '60D819': { vendor: 'Sony PlayStation', type: 'gaming' },
  '000D3E': { vendor: 'Nintendo', type: 'gaming' },
  '40F407': { vendor: 'Nintendo', type: 'gaming' },
  'E02CE7': { vendor: 'Nintendo', type: 'gaming' },
  '78BC6C': { vendor: 'Nintendo', type: 'gaming' },
  '502390': { vendor: 'Xbox', type: 'gaming' },
  '742715': { vendor: 'Xbox', type: 'gaming' },
  // ── Ring / Nest / Smart Cameras ──
  '502267': { vendor: 'Ring', type: 'camera' },
  'B8CDA7': { vendor: 'Ring', type: 'camera' },
  '1802A2': { vendor: 'Nest', type: 'smart' },
  'A0722F': { vendor: 'Nest', type: 'smart' },
  // ── Printers ──
  '001C2F': { vendor: 'Brother', type: 'printer' },
  '008077': { vendor: 'Brother', type: 'printer' },
  '3C2AF4': { vendor: 'Brother', type: 'printer' },
  '000085': { vendor: 'Canon', type: 'printer' },
  '001803': { vendor: 'Canon', type: 'printer' },
  'B81513': { vendor: 'Epson', type: 'printer' },
  '002119': { vendor: 'Epson', type: 'printer' },
  '9C934E': { vendor: 'Xerox', type: 'printer' },
  '3094DA': { vendor: 'Xerox', type: 'printer' },
  // ── Security Cameras ──
  'E02630': { vendor: 'Hikvision', type: 'camera' },
  'ACCC8E': { vendor: 'Hikvision', type: 'camera' },
  'BC51FE': { vendor: 'Hikvision', type: 'camera' },
  'C808C1': { vendor: 'Dahua', type: 'camera' },
  '38AFD7': { vendor: 'Dahua', type: 'camera' },
  '3C14F0': { vendor: 'Dahua', type: 'camera' },
  '8C1F7E': { vendor: 'Reolink', type: 'camera' },
  '001BC5': { vendor: 'Reolink', type: 'camera' },
  // ── LG / Sony TVs ──
  '5410EC': { vendor: 'LG', type: 'smart' },
  '28EE52': { vendor: 'LG', type: 'smart' },
  '9440AD': { vendor: 'Sony', type: 'smart' },
  'B80018': { vendor: 'Sony', type: 'smart' },
  // ── Xiaomi Router / IoT (expanded) ──
  '7858F3': { vendor: 'Xiaomi', type: 'router' },
  'C4E90A': { vendor: 'Xiaomi', type: 'iot' },
  // ── Huawei Router ──
  'F483CD': { vendor: 'Huawei', type: 'router' },
  '18F145': { vendor: 'Huawei', type: 'router' },
  // ── TP-Link (more) ──
  'A0423F': { vendor: 'TP-Link', type: 'router' },
  'F81EDF': { vendor: 'TP-Link', type: 'router' },
  '10DA43': { vendor: 'TP-Link', type: 'router' },
  // ── D-Link (more) ──
  'B03829': { vendor: 'D-Link', type: 'router' },
  '1CBDB9': { vendor: 'D-Link', type: 'router' },
  // ── Netgear (more) ──
  '10802E': { vendor: 'Netgear', type: 'router' },
  '9C3DCF': { vendor: 'Netgear', type: 'router' },
  // ── Ubiquiti (more) ──
  '788A20': { vendor: 'Ubiquiti', type: 'router' },
  '04421A': { vendor: 'Ubiquiti', type: 'router' },
  // ── MikroTik (more) ──
  '18FD74': { vendor: 'MikroTik', type: 'router' },
  // ── Xiaomi phone (more) ──
  '98D351': { vendor: 'Xiaomi', type: 'phone' },
  'B0E235': { vendor: 'Xiaomi', type: 'phone' },
  // ── Huawei phone (more) ──
  'DCD2FC': { vendor: 'Huawei', type: 'phone' },
  '048A15': { vendor: 'Huawei', type: 'phone' },
  // ── OPPO / OnePlus (more) ──
  'B0C559': { vendor: 'OPPO', type: 'phone' },
  'C4E175': { vendor: 'OnePlus', type: 'phone' },
  // ── Google (more) ──
  '98549C': { vendor: 'Google', type: 'phone' },
  // ── Synology (more) ──
  '9009D0': { vendor: 'Synology', type: 'nas' },
  // ── QNAP (more) ──
  '244C04': { vendor: 'QNAP', type: 'nas' },
  // ── Raspberry Pi (more) ──
  'D8A3DC': { vendor: 'Raspberry Pi', type: 'server' },
  // ── ASUS (more) ──
  '38D547': { vendor: 'ASUS', type: 'router' },
  '244B43': { vendor: 'ASUS', type: 'router' },
  // ── Apple (more) ──
  'C4B9D8': { vendor: 'Apple', type: 'desktop' },
  'E0E5E1': { vendor: 'Apple', type: 'phone' },
  // ── Reolink (more) ──
  '2C4E14': { vendor: 'Reolink', type: 'camera' },
  // ── ESP32/ESP8266 (more) ──
  'ACC01B': { vendor: 'ESP32', type: 'iot' },
  '24B2DE': { vendor: 'ESP32', type: 'iot' },
  'A0E4E1': { vendor: 'ESP8266', type: 'iot' },
  // ── Tuya (more) ──
  '8CDB41': { vendor: 'Tuya', type: 'iot' },
  'E4E0E5': { vendor: 'Tuya', type: 'iot' },
  // ── TP-Link IoT (Kasa smart home) ──
  'E0E8E6': { vendor: 'TP-Link', type: 'iot' },
  // ── Aqara (IoT) ──
  '00158D': { vendor: 'Aqara', type: 'iot' },
  '7C4DB1': { vendor: 'Aqara', type: 'iot' },
  // ── Yeelight ──
  '34CE00': { vendor: 'Yeelight', type: 'iot' },
  // ── Roborock ──
  'B04A34': { vendor: 'Roborock', type: 'iot' },
  // ── Apple TV ──
  '10B9E7': { vendor: 'Apple', type: 'smart' },
  // ── Logitech ──
  '046D36': { vendor: 'Logitech', type: 'iot' },
  // ── Arlo ──
  'D8C3D4': { vendor: 'Arlo', type: 'camera' },
  // ── Wyze ──
  '40A4D8': { vendor: 'Wyze', type: 'camera' },
  // ── D-Link camera ──
  'B0CE18': { vendor: 'D-Link', type: 'camera' },
  // ── TP-Link Tapo ──
  'E04F42': { vendor: 'TP-Link', type: 'camera' },
};

function lookupMac(mac) {
  if (!mac || mac === '00:00:00:00:00:00') return { vendor: 'Unknown', type: 'unknown' };
  const prefix = mac.replace(/:/g, '').substring(0, 6).toUpperCase();
  if (isRandomMAC(mac)) return { vendor: '', type: 'unknown', randomized: true };
  return OUI_DB[prefix] || { vendor: 'Unknown', type: 'unknown' };
}

function isRandomMAC(mac) {
  if (!mac || mac.length < 2) return false;
  const first = parseInt(mac.replace(/:/g, '').substring(0, 2), 16);
  return isNaN(first) ? false : (first & 2) !== 0;
}

function getHostname() {
  try { return osHostname(); } catch { return ''; }
}

// ── Port Scanner ──────────────────────────────────────────────────────
const COMMON_PORTS = [
  { port: 21, service: 'FTP' },
  { port: 22, service: 'SSH' },
  { port: 23, service: 'Telnet' },
  { port: 25, service: 'SMTP' },
  { port: 53, service: 'DNS' },
  { port: 80, service: 'HTTP' },
  { port: 110, service: 'POP3' },
  { port: 135, service: 'RPC' },
  { port: 139, service: 'NetBIOS' },
  { port: 143, service: 'IMAP' },
  { port: 443, service: 'HTTPS' },
  { port: 445, service: 'SMB' },
  { port: 548, service: 'AFP' },
  { port: 554, service: 'RTSP' },
  { port: 993, service: 'IMAPS' },
  { port: 995, service: 'POP3S' },
  { port: 1723, service: 'PPTP' },
  { port: 1883, service: 'MQTT' },
  { port: 2375, service: 'Docker' },
  { port: 2376, service: 'Docker-TLS' },
  { port: 3306, service: 'MySQL' },
  { port: 3389, service: 'RDP' },
  { port: 5000, service: 'UPnP' },
  { port: 5060, service: 'SIP' },
  { port: 5432, service: 'PostgreSQL' },
  { port: 5672, service: 'AMQP' },
  { port: 5900, service: 'VNC' },
  { port: 6379, service: 'Redis' },
  { port: 6881, service: 'Aria2' },
  { port: 7080, service: 'LDAP' },
  { port: 7878, service: 'Radarr' },
  { port: 8080, service: 'HTTP-Alt' },
  { port: 8443, service: 'HTTPS-Alt' },
  { port: 8883, service: 'MQTTS' },
  { port: 8888, service: 'HTTP-Alt2' },
  { port: 8989, service: 'Sonarr' },
  { port: 9090, service: 'Prometheus' },
  { port: 9091, service: 'Transmission' },
  { port: 9100, service: 'Printer' },
  { port: 9981, service: 'Tvheadend' },
  { port: 10250, service: 'Kubernetes' },
  { port: 11211, service: 'Memcached' },
  { port: 15672, service: 'RabbitMQ' },
  { port: 25565, service: 'Minecraft' },
  { port: 27015, service: 'Steam' },
  { port: 27017, service: 'MongoDB' },
  { port: 32400, service: 'Plex' },
];

async function scanDevicePorts(ip, maxConcurrent = 5, probeTimeout = 800, retries = 1) {
  let portList = [...COMMON_PORTS];
  try {
    const customPorts = getSetting('scan.custom_ports');
    if (Array.isArray(customPorts)) {
      for (const cp of customPorts) {
        if (cp && cp.port && cp.service && !portList.some(p => p.port === cp.port)) {
          portList.push({ port: cp.port, service: cp.service });
        }
      }
    }
  } catch {}
  const safeConc = Math.max(1, Math.min(parseInt(maxConcurrent, 10) || 5, 50));
  const safeTimeout = Math.max(200, Math.min(parseInt(probeTimeout, 10) || 800, 10000));
  const safeRetries = Math.max(1, Math.min(parseInt(retries, 10) || 1, 5));
  const results = [];
  for (let attempt = 0; attempt < safeRetries; attempt++) {
    const batchResults = [];
    for (let i = 0; i < portList.length; i += safeConc) {
      const batch = portList.slice(i, i + safeConc);
      const br = await Promise.all(
        batch.map(p => tcpProbe(ip, p.port, safeTimeout).then(open => open ? { port: p.port, service: p.service, protocol: 'tcp' } : null))
      );
      batchResults.push(...br.filter(Boolean));
    }
    for (const r of batchResults) {
      if (!results.some(ex => ex.port === r.port)) results.push(r);
    }
    if (attempt < safeRetries - 1) {
      await new Promise(r => setTimeout(r, 200));
    }
  }
  return results;
}

// ── Activity Logging ────────────────────────────────────────
function logActivity(ip, eventType, oldValue, newValue) {
  runSql(
    'INSERT INTO activity_log (device_ip, event_type, old_value, new_value) VALUES (?, ?, ?, ?)',
    [ip, eventType, String(oldValue || ''), String(newValue || '')]
  );
  const dev = queryOne('SELECT hostname, vendor, last_seen FROM devices WHERE ip = ?', [ip]);
  notify(eventType, { ip, hostname: dev?.hostname || '', vendor: dev?.vendor || '', lastSeen: dev?.last_seen, oldValue: String(oldValue || ''), newValue: String(newValue || '') });
}

function getActivityLog(ip, limit = 50) {
  return queryAll(
    'SELECT * FROM activity_log WHERE device_ip = ? ORDER BY created_at DESC LIMIT ?',
    [ip, limit]
  );
}

// ── Wake-on-LAN ─────────────────────────────────────────────
function sendWoL(mac) {
  return new Promise((resolve) => {
    try {
      const cleanMac = String(mac || '').replace(/[:-]/g, '');
      if (!/^[0-9a-fA-F]{12}$/.test(cleanMac)) return resolve(false);
      const magic = Buffer.from('ff'.repeat(6) + cleanMac.repeat(16), 'hex');
      const socket = createSocket('udp4');
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        try { socket.close(); } catch {}
        resolve(ok);
      };
      socket.on('error', () => done(false));
      socket.bind(() => {
        try {
          socket.setBroadcast(true);
          socket.send(magic, 0, magic.length, 9, '255.255.255.255', (err) => {
            done(!err);
          });
        } catch {
          done(false);
        }
      });
    } catch {
      resolve(false);
    }
  });
}

// ── SNMP Probe (best-effort, no credentials) ──────────────────
// Queries sysDescr + sysName from devices via SNMP v1 with "public" community.
// Most routers, switches, printers and NAS devices respond to this.
async function probeSNMP(ip, timeout = 2000) {
  try {
    const enabled = getSetting('identify.snmp');
    if (enabled !== 'true' && enabled !== true) return null;
  } catch { return null; }

  const community = getSetting('monitor.snmp_community') || 'public';
  const oids = [
    '1.3.6.1.2.1.1.1.0',  // sysDescr
    '1.3.6.1.2.1.1.5.0',  // sysName
    '1.3.6.1.2.1.1.3.0',  // sysUpTime
  ];

  return new Promise((resolve) => {
    let done = false;
    let session = null;
    const timer = setTimeout(() => {
      if (!done) { done = true; try { if (session) session.close(); } catch {} resolve(null); }
    }, timeout + 500);

    try {
      session = SNMPSession.create(ip, community, {
        port: 161, timeout, retries: 0, version: 1,
      });
    } catch {
      clearTimeout(timer);
      return resolve(null);
    }

    session.get(oids, (error, varbinds) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { session.close(); } catch {}

      if (error || !varbinds) return resolve(null);

      const result = { sysDescr: '', sysName: '', uptimeSeconds: 0 };
      for (const vb of varbinds) {
        const val = vb.value?.toString() || '';
        if (vb.oid === '1.3.6.1.2.1.1.1.0') result.sysDescr = val.slice(0, 200);
        else if (vb.oid === '1.3.6.1.2.1.1.5.0') result.sysName = val.slice(0, 100);
        else if (vb.oid === '1.3.6.1.2.1.1.3.0') {
          const hs = parseInt(val) || 0;
          result.uptimeSeconds = Math.floor(hs / 100);
        }
      }
      resolve(result.sysDescr || result.sysName ? result : null);
    });
  });
}

function parseSysDescr(sysDescr, vendor) {
  const desc = (sysDescr || '').toLowerCase();
  const info = {};
  // Extract model name patterns
  const modelPatterns = [
    // Routers: "TP-LINK Archer AX6000" "ASUS RT-AX86U"
    /(?:arche[rx]\s?\w+|rt-[a-z]+\w+|tl-[a-z]+\d+|er\d+|ax\d+|ac\d+)(?:\s|$)/i,
    // MikroTik: "RouterOS RB4011"
    /(?:routeros\s+)?(rb\d+|ccr\d+|hap\s?\w+)/i,
    // NAS: "DS920+" "TS-453D"
    /(ds\d+\+?|rs\d+\+?|ts-\d+[a-z]?|as\d+\w+)/i,
    // Printers: "HP LaserJet Pro M404dn" "Brother HL-L2370DW"
    /(laserjet|deskjet|officejet|pixma|workforce|ecotank)\s?[\w-]+/i,
    // Cameras: "DS-2CD2T47G2-L" "IPC-HDW5442T"
    /(ds-2\w+|ipc-\w+|rl\w?-\w+)/i,
    // Generic: anything after the first word that looks like a model
    /(?:version|model|hw|firmware|os)[\s:]+([^\s,;]+)/i,
  ];
  for (const pat of modelPatterns) {
    const m = desc.match(pat);
    if (m) { info.model = m[0].trim(); break; }
  }

  if (desc.includes('openwrt')) info.os = 'OpenWrt';
  else if (desc.includes('routeros') || desc.includes('mikrotik')) info.os = 'RouterOS';
  else if (desc.includes('synology') || desc.includes('dsm')) info.os = 'DSM';
  else if (desc.includes('linux')) info.os = 'Linux';
  else if (desc.includes('windows')) info.os = 'Windows';

  // Hardware hints from sysDescr
  const cpuMatch = desc.match(/([\d.]+)\s*ghz/i);
  if (cpuMatch) info.cpu = cpuMatch[0];
  const memMatch = desc.match(/(\d+)\s*(MB|GB|TB)\s*(RAM|memory)/i);
  if (memMatch) info.memory = memMatch[0];

  return info;
}

// ── SSDP / UPnP Discovery ──────────────────────────────────
// Sends M-SEARCH multicast to discover smart TVs, printers, media servers,
// game consoles, and other UPnP-enabled devices on the LAN.

async function querySSDP(timeoutMs = 3000) {
  try {
    const enabled = getSetting('identify.ssdp');
    if (enabled !== 'true' && enabled !== true) return [];
  } catch { return []; }

  const SSDP_ADDR = '239.255.255.250';
  const SSDP_PORT = 1900;
  const SEARCH_MSG = Buffer.from(
    'M-SEARCH * HTTP/1.1\r\n' +
    'HOST: 239.255.255.250:1900\r\n' +
    'MAN: "ssdp:discover"\r\n' +
    'MX: 2\r\n' +
    'ST: upnp:rootdevice\r\n' +
    '\r\n'
  );

  return new Promise((resolve) => {
    const locationMap = new Map();
    let socket;

    try {
      socket = createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      return resolve([]);
    }

    const timer = setTimeout(async () => {
      try { socket.close(); } catch {}
      const devices = [];
      for (const [url, ip] of locationMap) {
        try {
          const xmlData = await fetchXmlDescription(url, ip);
          if (xmlData && xmlData.friendlyName) {
            xmlData.ip = ip;
            devices.push(xmlData);
          }
        } catch {}
      }
      resolve(devices);
    }, timeoutMs);

    socket.on('message', (msg, rinfo) => {
      const text = msg.toString();
      const lcMatch = text.match(/LOCATION:\s*(.+)/i);
      if (lcMatch) {
        const url = lcMatch[1].trim();
        if (!locationMap.has(url)) {
          locationMap.set(url, rinfo.address);
        }
      }
    });

    socket.on('error', () => {
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve([]);
    });

    socket.bind(() => {
      socket.send(SEARCH_MSG, 0, SEARCH_MSG.length, SSDP_PORT, SSDP_ADDR, (err) => {
        if (err) {
          clearTimeout(timer);
          try { socket.close(); } catch {}
          resolve([]);
        }
      });
    });
  });
}

function fetchXmlDescription(url, expectedIp) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return finish(null);
      // SSRF guard: LOCATION host must match the UDP responder's IP
      if (expectedIp && parsed.hostname !== expectedIp) return finish(null);
      const mod = parsed.protocol === 'https:' ? https : http;
      const parseXml = (body) => {
        const result = {};
        const patterns = {
          friendlyName: /<friendlyName>([^<]+)<\/friendlyName>/i,
          manufacturer: /<manufacturer>([^<]+)<\/manufacturer>/i,
          modelName: /<modelName>([^<]+)<\/modelName>/i,
          modelNumber: /<modelNumber>([^<]+)<\/modelNumber>/i,
          serialNumber: /<serialNumber>([^<]+)<\/serialNumber>/i,
          firmwareVersion: /<firmwareVersion>([^<]+)<\/firmwareVersion>/i,
          deviceType: /<deviceType>([^<]+)<\/deviceType>/i,
        };
        for (const [key, re] of Object.entries(patterns)) {
          const m = body.match(re);
          if (m) result[key] = m[1].trim();
        }
        return result.friendlyName ? result : null;
      };
      const req = mod.get({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        timeout: 2000,
        rejectUnauthorized: false,
      }, (res) => {
        let body = '';
        res.on('data', c => {
          body += c;
          if (body.length >= 65536) {
            finish(parseXml(body));
            req.destroy();
          }
        });
        res.on('end', () => finish(parseXml(body)));
      });
      req.on('error', () => finish(null));
      req.on('timeout', () => { req.destroy(); finish(null); });
    } catch { finish(null); }
  });
}

// ── Passive Device Identification ─────────────────────────
// Combines signals: TTL + MAC OUI + hostname + http → reliable OS guess.
// No credentials or services needed on target device.
function identifyDevicePassive(device, ttlInfo) {
  const vendor = device.vendor || 'Unknown';
  const deviceType = device.device_type || 'unknown';
  const hostname = device.hostname || '';
  const macRandomized = device.mac ? isRandomMAC(device.mac) : false;

  // Build OS guess from priority: TTL > MAC OUI > hostname > type
  let os = '';
  let osSource = '';

  if (ttlInfo && ttlInfo.ttl > 0) {
    os = guessOSFromTTL(ttlInfo.ttl, deviceType, vendor);
    if (os) osSource = `TTL=${ttlInfo.ttl}`;
  }

  if (!os) {
    if (macRandomized) {
      os = detectOSFromHostnameType(hostname, deviceType);
      if (os !== 'Unknown') osSource = 'hostname+type';
    } else {
      os = detectOS(vendor, hostname, deviceType);
      if (os !== 'Unknown') osSource = 'MAC OUI + type';
    }
  }

  let confidence = 'medium';
  if (macRandomized) confidence = 'low';
  else if (osSource.startsWith('TTL') && (vendor !== 'Unknown' || os === 'Linux')) {
    confidence = 'high';
  } else if (osSource.startsWith('TTL') && vendor === 'Unknown') {
    confidence = 'medium';
  } else if (vendor !== 'Unknown' && os !== 'Unknown') {
    confidence = 'medium';
  } else {
    confidence = 'low';
  }

  // Mobile devices and smart devices don't need remote monitoring
  const passiveOnly = ['phone', 'tablet', 'watch', 'smart', 'gaming', 'iot'].includes(deviceType);

  return { os, osSource, confidence, passiveOnly, vendor, deviceType, hostname };
}

// ── Merge hw_info helper ────────────────────────────────────
// Reads the existing hw_info JSON for a device from the DB, merges the
// new partial fields into it (new values override same-named keys), and
// returns the merged object. This prevents later enrichment sources
// (SNMP/SSDP/HTTP) from clobbering fields set by earlier sources (TTL).
function mergeHwInfo(ip, newFields) {
  const row = queryOne('SELECT hw_info FROM devices WHERE ip = ?', [ip]);
  let merged = {};
  try { merged = JSON.parse(row?.hw_info || '{}'); } catch {}
  Object.assign(merged, newFields);
  return merged;
}

// ── Identification Enrichment ──────────────────────────────
// Runs advanced identification methods on scan results.
async function enrichScanResults(devices) {
  // mDNS service discovery (broadcast, not per-IP)
  let mdnsResults = [];
  try { mdnsResults = await queryMdns(); } catch {}
  for (const mr of mdnsResults) {
    if (!mr.ip || !mr.name) continue;
    const dev = queryOne('SELECT id, hostname FROM devices WHERE ip = ?', [mr.ip]);
    if (dev && (!dev.hostname || dev.hostname === '' || dev.hostname === mr.ip)) {
      runSql("UPDATE devices SET hostname = ? WHERE ip = ?", [mr.name.slice(0, 100), mr.ip]);
    }
  }

  const onlineDevices = devices.filter(d => d.is_online);

  // ICMP TTL OS detection — zero dependency, works on any pingable device
  // Process in concurrent batches so the event loop is not blocked for
  // N * timeout when the Go scanner is unavailable and we fall back here.
  // (detectTTL uses execSync internally; batching lets batches run in
  // parallel and yields between batches.)
  const ttlBatchSize = 5;
  for (let bi = 0; bi < onlineDevices.length; bi += ttlBatchSize) {
    const batch = onlineDevices.slice(bi, bi + ttlBatchSize);
    await Promise.all(batch.map(async (d) => {
      try {
        const ttlInfo = await detectTTL(d.ip, 2500);
        if (ttlInfo.reachable && ttlInfo.ttl > 0) {
          const passive = identifyDevicePassive(d, ttlInfo);
          if (passive.os && passive.os !== 'Unknown') {
            const dev = queryOne('SELECT os_info, hostname FROM devices WHERE ip = ?', [d.ip]);
            if (dev && (!dev.os_info || dev.os_info === '' || dev.os_info === 'Unknown')) {
              runSql("UPDATE devices SET os_info = ? WHERE ip = ?", [passive.os, d.ip]);
            }
          }
          if (ttlInfo.ttl > 0) {
            const existingHw = queryOne('SELECT hw_info FROM devices WHERE ip = ?', [d.ip]);
            let hw = {};
            try { hw = JSON.parse(existingHw?.hw_info || '{}'); } catch {}
            hw.ttl = ttlInfo.ttl;
            hw.osGuess = passive.os;
            hw.osSource = passive.osSource;
            hw.confidence = passive.confidence;
            hw.passiveOnly = passive.passiveOnly;
            if (!hw.source) { hw.source = 'passive'; hw.discovered_at = new Date().toISOString(); }
            runSql("UPDATE devices SET hw_info = ? WHERE ip = ?", [JSON.stringify(hw), d.ip]);
          }
        }
      } catch {}
    }));
  }

  // SNMP probes (batched, non-blocking)
  const snmpEnabled = (() => {
    try { const v = getSetting('identify.snmp'); return v === 'true' || v === true; }
    catch { return true; }
  })();
  const snmpTargets = devices.filter(d => !d.is_local && d.is_online);

  if (snmpEnabled && snmpTargets.length > 0) {
    const snmpTimeout = parseInt(getSetting('identify.snmp_timeout') || '2000');
    const batchSize = 5;
    for (let i = 0; i < snmpTargets.length; i += batchSize) {
      const batch = snmpTargets.slice(i, i + batchSize);
      await Promise.all(batch.map(async (d) => {
        try {
          const info = await probeSNMP(d.ip, snmpTimeout);
          if (!info) return;
          const parsed = parseSysDescr(info.sysDescr, d.vendor);
          const hwInfo = {};
          if (parsed.model) hwInfo.model = parsed.model;
          if (parsed.os) hwInfo.os = parsed.os;
          if (parsed.cpu) hwInfo.cpu = parsed.cpu;
          if (parsed.memory) hwInfo.memory = parsed.memory;
          if (Object.keys(hwInfo).length > 0) {
            hwInfo.source = 'snmp';
            hwInfo.discovered_at = new Date().toISOString();
            const merged = mergeHwInfo(d.ip, hwInfo);
            runSql("UPDATE devices SET hw_info = ?, os_info = COALESCE(NULLIF(?,''), os_info) WHERE ip = ?",
              [JSON.stringify(merged), info.sysDescr.slice(0, 200), d.ip]);
          }
          if (info.sysName) {
            const dev = queryOne('SELECT id, hostname FROM devices WHERE ip = ?', [d.ip]);
            if (dev && (!dev.hostname || dev.hostname === '' || dev.hostname === d.ip)) {
              runSql("UPDATE devices SET hostname = ? WHERE ip = ?", [info.sysName, d.ip]);
            }
          }
        } catch {}
      }));
    }
  }

  // SSDP / UPnP discovery (multicast broadcast, matches results by IP)
  try {
    const ssdpResults = await querySSDP();
    for (const sr of ssdpResults) {
      if (!sr.ip) continue;
      const dev = queryOne('SELECT id, hostname, vendor FROM devices WHERE ip = ?', [sr.ip]);
      if (!dev) continue;
      const hwInfo = {};
      if (sr.modelName) hwInfo.model = sr.modelName;
      else if (sr.modelNumber) hwInfo.model = sr.modelNumber;
      if (sr.manufacturer) hwInfo.manufacturer = sr.manufacturer;
      if (sr.firmwareVersion) hwInfo.firmware = sr.firmwareVersion;
      if (sr.serialNumber) hwInfo.serial = sr.serialNumber;
      if (Object.keys(hwInfo).length > 0) {
        hwInfo.source = 'ssdp';
        hwInfo.discovered_at = new Date().toISOString();
        const merged = mergeHwInfo(sr.ip, hwInfo);
        runSql("UPDATE devices SET hw_info = ? WHERE ip = ?", [JSON.stringify(merged), sr.ip]);
      }
      if (sr.friendlyName && (!dev.hostname || dev.hostname === sr.ip)) {
        runSql("UPDATE devices SET hostname = ? WHERE ip = ?", [sr.friendlyName.slice(0, 100), sr.ip]);
      }
    }
  } catch {}

  // For each online device, run NetBIOS + HTTP grab
  const netbiosTargets = devices.filter(d => !d.is_local && d.is_online);
  for (const d of netbiosTargets) {
    try {
      const nbName = await queryNetBIOS(d.ip);
      if (nbName) {
        const dev = queryOne('SELECT id, hostname FROM devices WHERE ip = ?', [d.ip]);
        if (dev && (!dev.hostname || dev.hostname === '' || dev.hostname === d.ip)) {
          runSql("UPDATE devices SET hostname = ? WHERE ip = ?", [nbName, d.ip]);
        }
      }

      const httpInfo = await grabHttpInfo(d.ip);
      if (httpInfo) {
        const display = typeof httpInfo === 'string' ? httpInfo : (httpInfo._display || httpInfo.title);
        const dev = queryOne('SELECT id, hostname FROM devices WHERE ip = ?', [d.ip]);
        if (dev && (!dev.hostname || dev.hostname === '' || dev.hostname === d.ip)) {
          runSql("UPDATE devices SET hostname = ? WHERE ip = ?", [display.slice(0, 100), d.ip]);
        }
        if (typeof httpInfo === 'object' && (httpInfo.model || httpInfo.type)) {
          const hwInfo = {};
          if (httpInfo.model) hwInfo.model = httpInfo.model;
          if (httpInfo.type) hwInfo.firmware = httpInfo.type;
          if (Object.keys(hwInfo).length > 0) {
            hwInfo.source = 'http';
            hwInfo.discovered_at = new Date().toISOString();
            const dev2 = queryOne('SELECT id FROM devices WHERE ip = ?', [d.ip]);
            if (dev2) {
              const merged = mergeHwInfo(d.ip, hwInfo);
              runSql("UPDATE devices SET hw_info = ? WHERE ip = ?", [JSON.stringify(merged), d.ip]);
            }
          }
        }
      }
    } catch {}
  }

  // Nmap OS fingerprint (requires nmap on PATH)
  try {
    const nmapEnabled = getSetting('identify.nmap');
    if (nmapEnabled === 'true' || nmapEnabled === true) {
      const ipRe = /^\d{1,3}(\.\d{1,3}){3}$/;
      const nmapIps = onlineDevices
        .filter(d => d.mac && d.mac !== '00:00:00:00:00:00' && ipRe.test(d.ip))
        .map(d => d.ip);
      if (nmapIps.length > 0) {
        const nmapResult = spawnSync('nmap', ['-O', '--osscan-limit', '-T4', ...nmapIps], {
          encoding: 'utf8', timeout: 60000, stdio: 'pipe',
        });
        const nmapOutput = nmapResult.stdout || '';
        const blocks = nmapOutput.split(/(?=^Nmap scan report for )/m);
        for (const d of onlineDevices) {
          const escapedIp = d.ip.replace(/\./g, '\\.');
          const ipTokenRe = new RegExp(`(?<![\\d.])${escapedIp}(?![\\d.])`);
          let osGuess = '';
          for (const block of blocks) {
            const firstLine = block.split('\n')[0] || '';
            if (!ipTokenRe.test(firstLine)) continue;
            const osMatch = block.match(/OS details:\s*(.+)/);
            if (osMatch) {
              osGuess = osMatch[1].trim().slice(0, 100);
              break;
            }
          }
          if (osGuess) {
            runSql("UPDATE devices SET os_info = ? WHERE ip = ? AND (identified_by IS NULL OR identified_by != 'manual')", [osGuess, d.ip]);
          }
        }
      }
    }
  } catch {} // Nmap not installed or failed — skip silently
}


// Expand CIDR into valid host IPv4 strings (masks host bits properly, rejects > /20)
function expandSubnetIps(subnets, maxPerSubnet = 4094) {
  const allIps = [];
  const seen = new Set();
  for (const subnet of subnets) {
    if (typeof subnet !== 'string') continue;
    const [netStr, prefixStr] = subnet.trim().split('/');
    if (!net.isIPv4(netStr)) continue;
    const prefixLen = prefixStr !== undefined ? parseInt(prefixStr, 10) : 24;
    if (!Number.isInteger(prefixLen) || prefixLen < 20 || prefixLen > 32) {
      console.warn(`[CIDR] Skipping ${subnet}: unsupported prefix /${prefixLen} (supported: /20-/32)`);
      continue;
    }
    const netParts = netStr.split('.').map(Number);
    const ipInt = (((netParts[0] << 24) >>> 0) | (netParts[1] << 16) | (netParts[2] << 8) | netParts[3]) >>> 0;
    if (prefixLen === 32) {
      if (!seen.has(netStr)) { seen.add(netStr); allIps.push(netStr); }
      continue;
    }
    const mask = (prefixLen === 0 ? 0 : (~0 << (32 - prefixLen))) >>> 0;
    const networkInt = (ipInt & mask) >>> 0;
    const hostCount = Math.pow(2, 32 - prefixLen);
    const first = prefixLen === 31 ? 0 : 1;
    const last = prefixLen === 31 ? 1 : Math.min(hostCount - 2, maxPerSubnet);
    for (let i = first; i <= last; i++) {
      const cur = (networkInt + i) >>> 0;
      const ip = `${(cur >>> 24) & 0xFF}.${(cur >>> 16) & 0xFF}.${(cur >>> 8) & 0xFF}.${cur & 0xFF}`;
      if (!seen.has(ip)) { seen.add(ip); allIps.push(ip); }
    }
  }
  return allIps;
}

// ── ICMP Ping Sweep ──────────────────────────────────────────────
// Async non-blocking ping sweep across subnet ranges.
async function pingSweepSubnets(subnets, timeout, concurrency) {
  const allIps = expandSubnetIps(subnets, 4094);
  const safeTimeout = Math.min(5000, Math.max(300, parseInt(timeout, 10) || 1500));
  const safeConc = Math.max(1, Math.min(parseInt(concurrency, 10) || 20, 64));

  const pingOne = (ip) => new Promise((r) => {
    const args = process.platform === 'win32'
      ? ['-n', '1', '-w', String(safeTimeout), ip]
      : ['-c', '1', '-W', String(Math.max(1, Math.ceil(safeTimeout / 1000))), ip];
    execFile('ping', args, { timeout: safeTimeout + 1000, windowsHide: true }, (_err, stdout) => {
      const out = stdout || '';
      if (/TTL[= ]\d+/i.test(out) || /hlim[= ]\d+/i.test(out)) return r(ip);
      r(null);
    });
  });

  const results = [];
  for (let i = 0; i < allIps.length; i += safeConc) {
    const batch = allIps.slice(i, i + safeConc);
    const batchResults = await Promise.all(batch.map(pingOne));
    for (const ip of batchResults) if (ip) results.push(ip);
  }
  return results;
}

// 扫描互斥锁：手动扫描与定时扫描不可并发，防止 offline 误判与通知风暴
let scanInProgress = false;

export async function scanLAN() {
  if (scanInProgress) {
    console.warn('[scan] Scan already in progress, skipping concurrent request');
    return { skipped: true };
  }
  scanInProgress = true;
  try {
    const engine = getSetting('scan.engine') || 'go';
    if (engine === 'python') {
      try {
        return await scanLANPython();
      } catch (e) {
        console.error('Python scanner failed, falling back to native:', e.message);
        return await scanLANNative();
      }
    }
    if (engine === 'go') {
      try {
        return await scanLANGo();
      } catch (e) {
        console.error('Go scanner failed, falling back to native:', e.message);
        return await scanLANNative();
      }
    }
    return await scanLANNative();
  } finally {
    scanInProgress = false;
  }
}

async function scanLANGo() {
  const startTime = Date.now();
  const localInfo = getLocalNetworkInfo();
  let scanSubnets = getSetting('scan.subnets');
  if (!Array.isArray(scanSubnets) || scanSubnets.length === 0) {
    scanSubnets = [localInfo.subnet];
  }

  console.log(`[Go Scanner] Scanning ${scanSubnets.length} subnet(s): ${scanSubnets.join(', ')}`);
  const { devices: goDevicesRaw } = await runScan({ subnets: scanSubnets, concurrency: 200, icmpTimeout: 2000 });

  // De-duplicate by IP: keep LAST emission (enriched fusion result) for each device
  const deduped = new Map();
  for (const d of goDevicesRaw) {
    deduped.set(d.ip, d);
  }
  console.log(`[Go Scanner] Raw: ${goDevicesRaw.length}, Deduped: ${deduped.size}`);

  const results = Array.from(deduped.values()).map(d => ({
    ip: d.ip,
    mac: d.mac || '',
    hostname: d.hostname || '',
    vendor: d.vendor || 'Unknown',
    device_type: d.device_type || 'unknown',
    os: d.os || '',
    is_online: d.is_online ? 1 : 0,
    is_local: d.is_local || false,
    source: d.source || 'go',
    hw_info: d.hw_info || {},
    open_ports: d.open_ports || [],
  }));

  const excludeIps = getExcludeIps();
  const excludeMacs = getExcludeMacs();
  const filtered = results.filter(d => {
    if (d.is_local) return true;
    if (excludeIps.has(d.ip)) return false;
    if (d.mac && excludeMacs.has(d.mac.toLowerCase())) return false;
    return true;
  });

  const newDeviceIps = new Set();
  for (const d of filtered) {
    const exists = queryOne('SELECT id, open_ports, hw_info, identified_by, vendor, device_type, os_info FROM devices WHERE ip = ?', [d.ip]);
    if (d.is_online) clearOfflineTracker(d.ip);
    if (exists) {
      let oldPorts = [];
      try { const p = JSON.parse(exists.open_ports || '[]'); oldPorts = Array.isArray(p) ? p : []; } catch {}
      const effectivePorts = (Array.isArray(d.open_ports) && d.open_ports.length > 0) ? d.open_ports : oldPorts;
      const newPortNums = new Set((d.open_ports || []).map(p => p.port));
      const oldPortNums = new Set(oldPorts.map(p => p.port));
      const addedPorts = [...newPortNums].filter(p => !oldPortNums.has(p));
      if (addedPorts.length > 0) {
        runSql(`INSERT INTO activity_log (device_ip, event_type, old_value, new_value) VALUES (?, 'port_scan', ?, ?)`,
          [d.ip, JSON.stringify(oldPorts.map(p => p.port)),
           JSON.stringify(addedPorts)]);
        const dev = queryOne('SELECT hostname, vendor FROM devices WHERE ip = ?', [d.ip]);
        notify('port_scan', { ip: d.ip, hostname: dev?.hostname || '', vendor: dev?.vendor || '', oldValue: JSON.stringify(oldPorts.map(p => p.port)), newValue: JSON.stringify(addedPorts) });
      }
      let existingHw = {};
      try { existingHw = JSON.parse(exists.hw_info || '{}'); } catch {}
      const mergedHw = { ...existingHw, ...(d.hw_info || {}) };
      const isManual = exists.identified_by === 'manual';
      const nextVendor = (d.vendor && d.vendor !== 'Unknown') ? d.vendor : (exists.vendor || 'Unknown');
      const nextType = isManual
        ? exists.device_type
        : ((d.device_type && d.device_type !== 'unknown') ? d.device_type : (exists.device_type || 'unknown'));
      const nextOs = isManual
        ? exists.os_info
        : ((d.os && d.os !== 'unknown' && d.os !== 'Unknown') ? d.os : (exists.os_info || ''));
      runSql(`UPDATE devices SET
        mac = COALESCE(NULLIF(?, ''), mac),
        hostname = COALESCE(NULLIF(?, ''), hostname),
        vendor = ?,
        device_type = ?,
        os_info = ?,
        open_ports = ?,
        hw_info = ?,
        source = ?,
        last_seen = CASE WHEN ? = 1 THEN datetime('now','localtime') ELSE last_seen END,
        is_online = ?
        WHERE ip = ?`,
        [d.mac, d.hostname, nextVendor, nextType, nextOs,
         JSON.stringify(effectivePorts), JSON.stringify(mergedHw), d.source, d.is_online ? 1 : 0, d.is_online ? 1 : 0, d.ip]);
    } else {
      runSql(`INSERT INTO devices (ip, mac, hostname, vendor, device_type, os_info,
        open_ports, hw_info, source, is_online) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [d.ip, d.mac, d.hostname, d.vendor, d.device_type, d.os,
         JSON.stringify(d.open_ports), JSON.stringify(d.hw_info), d.source, d.is_online ? 1 : 0]);
      newDeviceIps.add(d.ip);
    }
  }

  const allIps = queryAll("SELECT ip, mac FROM devices WHERE is_online = 1");
  const onlineScannedIps = new Set(filtered.filter(d => d.is_online).map(d => d.ip));
  for (const row of allIps) {
    if (onlineScannedIps.has(row.ip)) continue;
    if (excludeIps.has(row.ip)) continue;
    if (row.mac && excludeMacs.has(row.mac.toLowerCase())) continue;
    runSql("UPDATE devices SET is_online = 0 WHERE ip = ?", [row.ip]);
    logActivity(row.ip, 'offline', 'online', 'offline');
  }
  for (const d of filtered) {
    if (newDeviceIps.has(d.ip)) logActivity(d.ip, 'discovered', '', 'online');
  }

  const duration = Date.now() - startTime;
  runSql('INSERT INTO scan_history (total_found, new_devices, duration_ms) VALUES (?,?,?)',
    [filtered.length, newDeviceIps.size, duration]);
  console.log(`[Go Scanner] Done: ${filtered.length} devices (${newDeviceIps.size} new) in ${duration}ms`);
  return { devices: filtered, total: filtered.length, new: newDeviceIps.size, duration };
}

async function scanLANPython() {
  const startTime = Date.now();
  const localInfo = getLocalNetworkInfo();
  let scanSubnets = getSetting('scan.subnets');
  if (!Array.isArray(scanSubnets) || scanSubnets.length === 0) {
    scanSubnets = [localInfo.subnet];
  }

  console.log(`[Python Scanner] Scanning ${scanSubnets.length} subnet(s): ${scanSubnets.join(', ')}`);
  const { devices: pyDevicesRaw } = await runPythonScan({ subnets: scanSubnets, concurrency: 200, icmpTimeout: 2000 });

  const deduped = new Map();
  for (const d of pyDevicesRaw) {
    deduped.set(d.ip, d);
  }
  console.log(`[Python Scanner] Raw: ${pyDevicesRaw.length}, Deduped: ${deduped.size}`);

  const results = Array.from(deduped.values()).map(d => ({
    ip: d.ip,
    mac: d.mac || '',
    hostname: d.hostname || '',
    vendor: d.vendor || 'Unknown',
    device_type: d.device_type || 'unknown',
    os: d.os || '',
    is_online: d.is_online ? 1 : 0,
    is_local: d.is_local || false,
    source: d.source || 'python',
    hw_info: d.hw_info || {},
    open_ports: d.open_ports || [],
  }));

  const excludeIps = getExcludeIps();
  const excludeMacs = getExcludeMacs();
  const filtered = results.filter(d => {
    if (d.is_local) return true;
    if (excludeIps.has(d.ip)) return false;
    if (d.mac && excludeMacs.has(d.mac.toLowerCase())) return false;
    return true;
  });

  const newDeviceIps = new Set();
  for (const d of filtered) {
    const exists = queryOne('SELECT id, open_ports, hw_info, identified_by, vendor, device_type, os_info FROM devices WHERE ip = ?', [d.ip]);
    if (d.is_online) clearOfflineTracker(d.ip);
    if (exists) {
      let oldPorts = [];
      try { const p = JSON.parse(exists.open_ports || '[]'); oldPorts = Array.isArray(p) ? p : []; } catch {}
      const effectivePorts = (Array.isArray(d.open_ports) && d.open_ports.length > 0) ? d.open_ports : oldPorts;
      const newPortNums = new Set((d.open_ports || []).map(p => p.port));
      const oldPortNums = new Set(oldPorts.map(p => p.port));
      const addedPorts = [...newPortNums].filter(p => !oldPortNums.has(p));
      if (addedPorts.length > 0) {
        runSql(`INSERT INTO activity_log (device_ip, event_type, old_value, new_value) VALUES (?, 'port_scan', ?, ?)`,
          [d.ip, JSON.stringify(oldPorts.map(p => p.port)), JSON.stringify(addedPorts)]);
        const dev = queryOne('SELECT hostname, vendor FROM devices WHERE ip = ?', [d.ip]);
        notify('port_scan', { ip: d.ip, hostname: dev?.hostname || '', vendor: dev?.vendor || '', oldValue: JSON.stringify(oldPorts.map(p => p.port)), newValue: JSON.stringify(addedPorts) });
      }
      let existingHw = {};
      try { existingHw = JSON.parse(exists.hw_info || '{}'); } catch {}
      const mergedHw = { ...existingHw, ...(d.hw_info || {}) };
      const isManual = exists.identified_by === 'manual';
      const nextVendor = (d.vendor && d.vendor !== 'Unknown') ? d.vendor : (exists.vendor || 'Unknown');
      const nextType = isManual
        ? exists.device_type
        : ((d.device_type && d.device_type !== 'unknown') ? d.device_type : (exists.device_type || 'unknown'));
      const nextOs = isManual
        ? exists.os_info
        : ((d.os && d.os !== 'unknown' && d.os !== 'Unknown') ? d.os : (exists.os_info || ''));
      runSql(`UPDATE devices SET
        mac = COALESCE(NULLIF(?, ''), mac),
        hostname = COALESCE(NULLIF(?, ''), hostname),
        vendor = ?,
        device_type = ?,
        os_info = ?,
        open_ports = ?,
        hw_info = ?,
        source = ?,
        last_seen = CASE WHEN ? = 1 THEN datetime('now','localtime') ELSE last_seen END,
        is_online = ?
        WHERE ip = ?`,
        [d.mac, d.hostname, nextVendor, nextType, nextOs,
         JSON.stringify(effectivePorts), JSON.stringify(mergedHw), d.source, d.is_online ? 1 : 0, d.is_online ? 1 : 0, d.ip]);
    } else {
      runSql(`INSERT INTO devices (ip, mac, hostname, vendor, device_type, os_info,
        open_ports, hw_info, source, is_online) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [d.ip, d.mac, d.hostname, d.vendor, d.device_type, d.os,
         JSON.stringify(d.open_ports), JSON.stringify(d.hw_info), d.source, d.is_online ? 1 : 0]);
      newDeviceIps.add(d.ip);
    }
  }

  const allIps = queryAll("SELECT ip, mac FROM devices WHERE is_online = 1");
  const onlineScannedIps = new Set(filtered.filter(d => d.is_online).map(d => d.ip));
  for (const row of allIps) {
    if (onlineScannedIps.has(row.ip)) continue;
    if (excludeIps.has(row.ip)) continue;
    if (row.mac && excludeMacs.has(row.mac.toLowerCase())) continue;
    runSql("UPDATE devices SET is_online = 0 WHERE ip = ?", [row.ip]);
    logActivity(row.ip, 'offline', 'online', 'offline');
  }
  for (const d of filtered) {
    if (newDeviceIps.has(d.ip)) logActivity(d.ip, 'discovered', '', 'online');
  }

  const duration = Date.now() - startTime;
  runSql('INSERT INTO scan_history (total_found, new_devices, duration_ms) VALUES (?,?,?)',
    [filtered.length, newDeviceIps.size, duration]);
  console.log(`[Python Scanner] Done: ${filtered.length} devices (${newDeviceIps.size} new) in ${duration}ms`);
  return { devices: filtered, total: filtered.length, new: newDeviceIps.size, duration };
}

async function scanLANNative() {
  const startTime = Date.now();

  const localInfo = getLocalNetworkInfo();
  const scanMethod = getSetting('scan.method') || 'ARP';
  const scanConcurrency = parseInt(getSetting('scan.concurrency') || '10');
  const scanTimeout = parseInt(getSetting('scan.timeout') || '3000');
  const scanRetries = parseInt(getSetting('scan.retries') || '1');
  let scanSubnets = getSetting('scan.subnets');
  if (!Array.isArray(scanSubnets) || scanSubnets.length === 0) {
    scanSubnets = [localInfo.subnet];
  }
  console.log(`Scanning: ${scanSubnets.join(', ')} (method: ${scanMethod})`);

  const sourceLabel = scanMethod === 'ICMP' ? 'ICMP' : 'ARP';
  const activeConcurrency = Math.min(scanConcurrency, 30);
  const pingTimeout = Math.min(scanTimeout, 5000);

  const prewarmEnabled = getSetting('scan.arp_prewarm');
  if (scanMethod !== 'ICMP' && (prewarmEnabled !== 'false' && prewarmEnabled !== false)) {
    const allIps = expandSubnetIps(scanSubnets, 254);
    await prewarmARP(allIps);
  }

  const arpDevices = scanMethod !== 'ICMP' ? parseArpTable() : [];
  const results = [];

  // 1. Add local machine
  const localHostname = getHostname();
  const localMac = localInfo.mac;
  const localLookup = lookupMac(localMac);
  results.push({
    ip: localInfo.ip,
    mac: localMac,
    hostname: localHostname,
    vendor: localLookup.vendor,
    device_type: 'desktop',
    is_online: 1,
    is_local: true,
  });

  // 2. Add ARP devices (skip if it's the local device)
  // Resolve hostnames in parallel batches
  const arpTargets = arpDevices.filter(d => d.ip !== localInfo.ip && !d.ip.endsWith('.255') && !d.ip.endsWith('.0'));
  const batchSize = 8;
  for (let bi = 0; bi < arpTargets.length; bi += batchSize) {
    const batch = arpTargets.slice(bi, bi + batchSize);
    const batchHostnames = await Promise.all(batch.map(d => resolveHostname(d.ip)));
    for (let j = 0; j < batch.length; j++) {
      const dev = batch[j];
      if (results.find(d => d.ip === dev.ip)) continue;
      const hostname = batchHostnames[j];
      const lookup = lookupMac(dev.mac);
      results.push({
        ip: dev.ip,
        mac: dev.mac,
        hostname,
        vendor: lookup.vendor,
        device_type: lookup.type,
        is_online: 1,
        is_local: false,
      });
    }
  }

  // 2b. ICMP ping sweep across configured subnets
  if (scanMethod === 'ICMP') {
    const icmpIps = await pingSweepSubnets(scanSubnets, pingTimeout, activeConcurrency);
    for (const ip of icmpIps) {
      if (ip === localInfo.ip) continue;
      if (ip.endsWith('.255') || ip.endsWith('.0')) continue;
      if (results.find(d => d.ip === ip)) continue;
      const arpMatch = arpDevices.find(d => d.ip === ip);
      const mac = arpMatch ? arpMatch.mac : '';
      const hostname = await resolveHostname(ip);
      const lookup = lookupMac(mac);
      results.push({
        ip,
        mac,
        hostname,
        vendor: lookup.vendor,
        device_type: lookup.type,
        is_online: 1,
        is_local: false,
      });
    }
  }

  // 3. The gateway IP (router) - detect from routing table, fallback to x.x.x.1
  const gatewayIp = detectGateway(localInfo);
  if (!results.find(d => d.ip === gatewayIp)) {
    const arpGateway = arpDevices.find(d => d.ip === gatewayIp);
    const gwMac = arpGateway ? arpGateway.mac : '';
    const gwLookup = lookupMac(gwMac);
    results.push({
      ip: gatewayIp,
      mac: gwMac,
      hostname: await resolveHostname(gatewayIp),
      vendor: gwLookup.vendor,
      device_type: 'router',
      is_online: 1,
      is_local: false,
    });
  }

  // 3b. IPv6 neighbor discovery
  const ipv6Enabled = getSetting('scan.ipv6');
  if (ipv6Enabled === 'true' || ipv6Enabled === true) {
    const v6Entries = parseIPv6Neighbors();
    const seenIps = new Set(results.map(d => d.ip));
    for (const entry of v6Entries) {
      if (seenIps.has(entry.ip)) continue;
      const lookup = lookupMac(entry.mac);
      results.push({
        ip: entry.ip,
        mac: entry.mac,
        hostname: '',
        vendor: lookup.vendor || 'Unknown',
        device_type: lookup.type || 'unknown',
        is_online: 1,
        is_local: false,
      });
      seenIps.add(entry.ip);
    }
  }

  // 4. Apply exclude filters from settings
  const excludeIps = getExcludeIps();
  const excludeMacs = getExcludeMacs();
  const filteredResults = results.filter(d => {
    if (d.is_local) return true;
    if (excludeIps.has(d.ip)) return false;
    if (d.mac && excludeMacs.has(d.mac.toLowerCase())) return false;
    return true;
  });
  results.length = 0;
  results.push(...filteredResults);

  // Log activity: mark missing devices as offline, log new discoveries
  const newDeviceIps = new Set();

  for (const d of results) {
    clearOfflineTracker(d.ip);
    const exists = queryOne('SELECT id, identified_by, device_type FROM devices WHERE ip = ?', [d.ip]);
    if (exists) {
      const src = d.is_local ? 'local' : (d.ip === gatewayIp ? `${sourceLabel}+gateway` : sourceLabel);
      const nextType = exists.identified_by === 'manual'
        ? exists.device_type
        : ((d.device_type && d.device_type !== 'unknown') ? d.device_type : (exists.device_type || 'unknown'));
      runSql(`UPDATE devices SET mac = COALESCE(NULLIF(?, ''), mac), hostname = COALESCE(NULLIF(?,''), hostname), vendor = COALESCE(NULLIF(?,''), vendor), device_type = ?, last_seen = datetime('now','localtime'), is_online = 1, source = CASE WHEN source = '' OR source IS NULL THEN ? ELSE source END WHERE ip = ?`,
        [d.mac, d.hostname, d.vendor, nextType, src, d.ip]);
    } else {
      const src = d.is_local ? 'local' : (d.ip === gatewayIp ? `${sourceLabel}+gateway` : sourceLabel);
      runSql(`INSERT INTO devices (ip, mac, hostname, vendor, device_type, is_online, source) VALUES (?, ?, ?, ?, ?, 1, ?)`,
        [d.ip, d.mac, d.hostname, d.vendor, d.device_type || 'unknown', src]);
      newDeviceIps.add(d.ip);
    }
  }
  const allIps = queryAll("SELECT ip, mac FROM devices WHERE is_online = 1");
  const scannedIps = new Set(results.map(d => d.ip));
  for (const row of allIps) {
    if (scannedIps.has(row.ip)) continue;
    if (excludeIps.has(row.ip)) continue;
    if (row.mac && excludeMacs.has(row.mac.toLowerCase())) continue;
    runSql("UPDATE devices SET is_online = 0 WHERE ip = ?", [row.ip]);
    logActivity(row.ip, 'offline', 'online', 'offline');
  }
  for (const d of results) {
    if (newDeviceIps.has(d.ip)) {
      logActivity(d.ip, 'discovered', '', 'online');
    }
  }

  // 5. Enrich with advanced identification (mDNS, NetBIOS, HTTP grab)
  // Run non-blocking in background — don't slow down scan return.
  enrichScanResults(results).catch(() => {});

  const duration = Date.now() - startTime;
  runSql('INSERT INTO scan_history (total_found, new_devices, duration_ms) VALUES (?, ?, ?)',
    [results.length, newDeviceIps.size, duration]);

  console.log(`Done: ${results.length} devices (${newDeviceIps.size} new) in ${duration}ms`);
  return { devices: results, total: results.length, new: newDeviceIps.size, duration };
}

// ── OS Detection ────────────────────────────────────────────
function detectOSFromHostnameType(hostname, deviceType) {
  const h = (hostname || '').toLowerCase();
  if (h.includes('iphone') || h.includes('ipad')) return 'iOS';
  if (h.includes('macbook') || h.includes('imac') || /\bmac\b/.test(h)) return 'macOS';
  if (h.includes('android') || h.includes('phone')) return 'Android';
  if (h.includes('win') || h.includes('desktop') || h.includes('pc')) return 'Windows';
  if (h.includes('pi') || h.includes('raspberry')) return 'Linux';
  if (h.includes('nas') || h.includes('synology')) return 'Linux';
  if (deviceType === 'phone' || deviceType === 'tablet' || deviceType === 'watch') return 'Android';
  if (deviceType === 'nas' || deviceType === 'server') return 'Linux';
  if (deviceType === 'router' || deviceType === 'iot' || deviceType === 'smart'
    || deviceType === 'gaming' || deviceType === 'printer' || deviceType === 'camera') return 'Embedded';
  return 'Unknown';
}

function detectOS(vendor, hostname, deviceType) {
  const v = (vendor || '').toLowerCase();
  const h = (hostname || '').toLowerCase();

  if (v.includes('apple')) return (deviceType === 'phone' || deviceType === 'tablet' || deviceType === 'watch') ? 'iOS' : 'macOS';
  if (v.includes('microsoft') || v.includes('xbox')) return 'Windows';
  if (v.includes('xiaomi') || v.includes('samsung') || v.includes('huawei') || v.includes('oppo')
    || v.includes('vivo') || v.includes('oneplus') || v.includes('realme') || v.includes('motorola')
    || v.includes('meizu') || v.includes('nothing')) return 'Android';
  if (v.includes('raspberry') || v.includes('qnap') || v.includes('terramaster')
    || v.includes('asustor') || v.includes('ubuntu') || v.includes('debian') || v.includes('redhat')
    || v.includes('centos') || v.includes('wd')) return 'Linux';
  if (v.includes('synology')) return 'Linux';
  if (v.includes('intel') || v.includes('dell') || v.includes('acer') || v.includes('msi') || v.includes('razer') || v.includes('gigabyte')
    || v.includes('amd') || v.includes('nvidia') || v.includes('asrock')) return 'Windows';
  if (v.includes('lenovo')) return deviceType === 'phone' || deviceType === 'tablet' ? 'Android' : 'Windows';
  if (v.includes('hp')) return deviceType === 'printer' ? 'Embedded' : 'Windows';
  if (v.includes('brother') || v.includes('canon') || v.includes('epson') || v.includes('xerox'))
    return deviceType === 'printer' ? 'Embedded' : 'Windows';
  if (v.includes('vmware') || v.includes('virtualbox') || v.includes('hyper-v') || v.includes('qemu')) return 'Virtual';
  if (v.includes('tp-link') || v.includes('cisco') || v.includes('ubiquiti') || v.includes('d-link')
    || v.includes('netgear') || v.includes('h3c') || v.includes('aruba') || v.includes('juniper')
    || v.includes('mikrotik') || v.includes('fortinet') || v.includes('zte') || v.includes('ruijie')
    || v.includes('tenda') || v.includes('mercusys')) return 'Embedded';
  if (v.includes('sony') || v.includes('nintendo') || v.includes('google') || v.includes('amazon')
    || v.includes('roku') || v.includes('chromecast') || v.includes('lg') || v.includes('sonos')
    || v.includes('philips') || v.includes('ring') || v.includes('nest')) return 'Embedded';
  if (v.includes('hikvision') || v.includes('dahua') || v.includes('reolink')) return 'Embedded';
  if (v.includes('esp32') || v.includes('esp8266') || v.includes('tuya') || v.includes('shelly')
    || v.includes('sonoff')) return 'Embedded';

  if (deviceType === 'phone' || deviceType === 'tablet' || deviceType === 'watch') return 'Android';
  if (deviceType === 'router' || deviceType === 'iot' || deviceType === 'smart'
    || deviceType === 'gaming' || deviceType === 'printer' || deviceType === 'camera') return 'Embedded';
  if (deviceType === 'nas' || deviceType === 'server') return 'Linux';

  if (h.includes('iphone') || h.includes('ipad')) return 'iOS';
  if (h.includes('macbook') || h.includes('imac') || /\bmac\b/.test(h)) return 'macOS';
  if (h.includes('android') || h.includes('phone')) return 'Android';
  if (h.includes('win') || h.includes('desktop') || h.includes('pc')) return 'Windows';
  if (h.includes('pi') || h.includes('raspberry')) return 'Linux';
  if (h.includes('nas') || h.includes('synology')) return 'Linux';

  return 'Unknown';
}

// ── Device Detail ───────────────────────────────────────────
export function getDeviceDetail(id) {
  const d = queryOne('SELECT * FROM devices WHERE id = ?', [id]);
  if (!d) return null;
  
  const localInfo = getLocalNetworkInfo();
  const lookup = lookupMac(d.mac);
  const isLocal = d.ip === localInfo.ip;
  const deviceType = d.device_type && d.device_type !== 'unknown'
    ? d.device_type
    : (isLocal ? 'desktop' : lookup.type);
  const vendor = d.custom_vendor || d.vendor || lookup.vendor || 'Unknown';
  const os = d.os_info && d.os_info !== 'Unknown' && d.os_info !== ''
    ? d.os_info
    : detectOS(vendor, d.hostname, deviceType);
  
  let openPorts = [];
  try { const p = JSON.parse(d.open_ports || '[]'); openPorts = Array.isArray(p) ? p : []; } catch {}
  
  const activity = getActivityLog(d.ip, 30);
  
  const gateway = detectGateway(localInfo);
  const subnet = localInfo.subnet;
  
  const scans = queryAll('SELECT * FROM scan_history ORDER BY scanned_at DESC LIMIT 10');
  
  return {
    id: d.id,
    ip: d.ip,
    mac: d.mac,
    hostname: d.hostname || '',
    vendor,
    custom_name: d.custom_name || '',
    custom_vendor: d.custom_vendor || '',
    device_type: deviceType,
    os,
    display_name: d.custom_name || d.hostname || d.ip,
    is_local: isLocal,
    is_online: d.is_online,
    first_seen: d.first_seen,
    last_seen: d.last_seen,
    tags: (() => { try { return d.tags ? JSON.parse(d.tags) : []; } catch { return []; } })(),
    notes: d.notes || '',
    open_ports: openPorts,
    mac_vendor: lookup.vendor,
    mac_vendor_type: lookup.type,
    recent_scans: scans,
    activity_log: activity,
    network: {
      subnet,
      gateway,
      local_ip: localInfo.ip,
      netmask: localInfo.netmask,
      interface_name: localInfo.name || '以太网',
    },
    identification: {
      source: d.source || 'ARP',
      identified_by: d.identified_by || '',
      identified_at: d.identified_at || '',
      method: d.source || 'ARP',
      auto_detected: !d.identified_by,
    },
    hw_info: (() => {
      try { return JSON.parse(d.hw_info || '{}'); }
      catch { return {}; }
    })(),
  };
}
// ── Port Scan Trigger ───────────────────────────────────────
export async function scanDevicePortsById(id) {
  const d = queryOne('SELECT id, ip FROM devices WHERE id = ?', [id]);
  if (!d) return null;
  const concurrency = Math.max(1, Math.min(parseInt(getSetting('scan.concurrency') || '5', 10) || 5, 20));
  const timeout = Math.max(200, Math.min(parseInt(getSetting('scan.timeout') || '800', 10) || 800, 10000));
  const retries = Math.max(1, Math.min(parseInt(getSetting('scan.retries') || '1', 10) || 1, 5));
  const ports = await scanDevicePorts(d.ip, concurrency, timeout, retries);
  runSql('UPDATE devices SET open_ports = ? WHERE id = ?', [JSON.stringify(ports), id]);
  logActivity(d.ip, 'port_scan', '', `${ports.length} ports open`);
  return ports;
}

// ── Wake-on-LAN Trigger ────────────────────────────────────
export async function wakeDevice(id) {
  const d = queryOne('SELECT mac, ip FROM devices WHERE id = ?', [id]);
  if (!d || !d.mac) return { success: false, error: 'No MAC address' };
  const sent = await sendWoL(d.mac);
  if (sent) logActivity(d.ip || '', 'wol', '', 'sent');
  return { success: sent };
}

// ── Manual Identify ─────────────────────────────────────────
export function identifyDevice(id, { vendor, deviceType, os, customName, customVendor, tags }) {
  const exists = queryOne('SELECT id FROM devices WHERE id = ?', [id]);
  if (!exists) return null;
  
  const updates = [];
  const vals = [];

  const effVendor = customVendor || (vendor && vendor !== 'Unknown' ? vendor : '');
  if (effVendor) {
    updates.push("custom_vendor = ?");
    vals.push(effVendor);
  }
  if (customName !== undefined && customName !== '') {
    updates.push("custom_name = ?");
    vals.push(customName);
  }
  if (deviceType) {
    updates.push("device_type = ?");
    vals.push(deviceType);
  }
  if (os) {
    updates.push("os_info = ?");
    vals.push(os);
  }
  if (tags && Array.isArray(tags)) {
    updates.push("tags = ?");
    vals.push(JSON.stringify(tags));
  }
  updates.push("identified_by = 'manual'");
  updates.push(`identified_at = datetime('now','localtime')`);
  
  if (updates.length > 0) {
    vals.push(id);
    runSql(`UPDATE devices SET ${updates.join(', ')} WHERE id = ?`, vals);
  }
  
  return getDeviceDetail(id);
}


// ── Statistics ──────────────────────────────────────────────
function getLocalDatePrefix() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getStats() {
  const devices = queryAll('SELECT * FROM devices ORDER BY is_online DESC, last_seen DESC');
  const localInfo = getLocalNetworkInfo();
  const today = getLocalDatePrefix();

  let total = 0, online = 0, offline = 0, todayNew = 0, unidentified = 0;
  const typeDist = {};
  const osDist = {};

  for (const d of devices) {
    total++;
    if (d.is_online) online++; else offline++;
    if (d.first_seen && d.first_seen.startsWith(today)) todayNew++;

    const lookup = lookupMac(d.mac);
    const deviceType = d.device_type && d.device_type !== 'unknown'
      ? d.device_type
      : (d.ip === localInfo.ip ? 'desktop' : lookup.type);
    const vendor = d.custom_vendor || d.vendor || lookup.vendor || 'Unknown';
    const os = d.os_info && d.os_info !== 'Unknown' && d.os_info !== ''
      ? d.os_info
      : detectOS(vendor, d.hostname, deviceType);

    if (vendor === 'Unknown' && deviceType === 'unknown') unidentified++;

    typeDist[deviceType] = (typeDist[deviceType] || 0) + 1;
    osDist[os] = (osDist[os] || 0) + 1;
  }

  // Recent activity: last 20 devices sorted by last_seen
  const recent = [...devices]
    .sort((a, b) => (b.last_seen || '').localeCompare(a.last_seen || ''))
    .slice(0, 20)
    .map(d => {
      const lookup = lookupMac(d.mac);
      const isLocalDevice = d.ip === localInfo.ip;
      const dt = d.device_type && d.device_type !== 'unknown'
        ? d.device_type
        : (isLocalDevice ? 'desktop' : lookup.type);
      const vend = d.custom_vendor || d.vendor || lookup.vendor || 'Unknown';
      return {
        id: d.id,
        ip: d.ip,
        hostname: d.hostname || d.ip,
        vendor: vend,
        device_type: dt,
        os: d.os_info && d.os_info !== 'Unknown' && d.os_info !== ''
          ? d.os_info
          : detectOS(vend, d.hostname, dt),
        is_online: d.is_online,
        last_seen: d.last_seen,
        display_name: d.custom_name || d.hostname || d.ip,
      };
    });

  return {
    total,
    online,
    offline,
    todayNew,
    unidentified,
    typeDistribution: typeDist,
    osDistribution: osDist,
    recent,
  };
}


function formatDeviceRow(d, localInfo) {
  const lookup = lookupMac(d.mac);
  const isLocal = d.ip === localInfo.ip;
  const dt = d.device_type && d.device_type !== 'unknown'
    ? d.device_type
    : (isLocal ? 'desktop' : lookup.type);
  const vend = d.custom_vendor || d.vendor || lookup.vendor || 'Unknown';
  const osName = d.os_info && d.os_info !== 'Unknown' && d.os_info !== ''
    ? d.os_info
    : detectOS(vend, d.hostname, dt);
  let hwInfo = {};
  try { hwInfo = typeof d.hw_info === 'string' ? JSON.parse(d.hw_info || '{}') : (d.hw_info || {}); } catch {}
  return {
    ...d,
    is_local: isLocal,
    hw_info: hwInfo,
    device_type: dt,
    vendor: vend,
    os: osName,
    display_name: d.custom_name || d.hostname || d.ip,
  };
}

export function getDevices() {
  const localInfo = getLocalNetworkInfo();
  const devices = queryAll('SELECT * FROM devices ORDER BY is_online DESC, last_seen DESC');
  return devices.map(d => formatDeviceRow(d, localInfo));
}

export function updateDevice(id, data) {
  const allowed = ['tags', 'notes', 'hostname', 'custom_name', 'custom_vendor'];
  const fields = allowed.filter(k => k in data);
  if (fields.length) {
    const vals = fields.map(k => {
      const v = data[k];
      if (typeof v === 'string') {
        return v.trim().slice(0, 500);
      }
      return JSON.stringify(v);
    });
    vals.push(id);
    runSql(`UPDATE devices SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id = ?`, vals);
  }
  const d = queryOne('SELECT * FROM devices WHERE id = ?', [id]);
  if (d) return formatDeviceRow(d, getLocalNetworkInfo());
  return null;
}

export function deleteDevice(id) {
  const dev = queryOne('SELECT ip FROM devices WHERE id = ?', [id]);
  if (!dev) return false;
  runSql('DELETE FROM activity_log WHERE device_ip = ?', [dev.ip]);
  try { runSql('DELETE FROM discovered_services WHERE device_id = ?', [id]); } catch {}
  try { runSql('DELETE FROM monitoring_config WHERE device_id = ?', [id]); } catch {}
  runSql('DELETE FROM devices WHERE id = ?', [id]);
  return true;
}

export function getScanHistory() {
  return queryAll('SELECT * FROM scan_history ORDER BY scanned_at DESC LIMIT 50');
}

// ── Scheduled Scanning ──────────────────────────────────────
let scanTimer = null;

export function startScheduledScan() {
  stopScheduledScan();
  const intervalSec = parseInt(getSetting('scan.interval') || '0');
  if (intervalSec <= 0) return;
  const ms = intervalSec * 1000;
  console.log(`Scheduled scan: every ${intervalSec}s`);
  scanTimer = setInterval(() => {
    scanLAN().catch(err => console.error('Scheduled scan error:', err.message));
  }, ms);
}

export function stopScheduledScan() {
  if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
}
