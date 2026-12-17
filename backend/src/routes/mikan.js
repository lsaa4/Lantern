import { Router } from 'express';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { queryOne } from '../db.js';
import { httpProbeForm, getDiscoveredServices } from '../services.js';
import { decrypt } from '../crypto.js';
import { PROJECT_ROOT, resolvePythonPath, killProcessTree } from '../net-guard.js';

const router = Router();
const SCANNER_SCRIPT = path.resolve(PROJECT_ROOT, 'mikan_scanner.py');
const ALLOWED_MIKAN_HOSTS = new Set(['mikanani.me', 'www.mikanani.me', 'mikanime.tv', 'www.mikanime.tv', 'mikanani.kas.pub']);

function isAllowedTorrentUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return ALLOWED_MIKAN_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function extractSidFromSetCookie(setCookie) {
  if (!setCookie) return '';
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const item of list) {
    const m = String(item).match(/SID=([^;]+)/);
    if (m) return m[1];
  }
  return '';
}

// ── Helpers ──────────────────────────────────────────────────
function runPython(args, inputData = null, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const pyExe = resolvePythonPath();
    const py = spawn(pyExe, [SCANNER_SCRIPT, ...args], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: inputData ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '', stderr = '';
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => {
      killProcessTree(py);
      finish(new Error(`Python script timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    py.stdout.setEncoding('utf8');
    py.stderr.setEncoding('utf8');
    py.stdout.on('data', d => { stdout += d; });
    py.stderr.on('data', d => { stderr += d; });
    py.on('close', code => {
      if (stderr.trim()) console.error('[mikan-py stderr]', stderr.trim());
      if (code !== 0) return finish(new Error(stderr.trim() || `Python exited ${code}`));
      try {
        const result = stdout.trim() ? JSON.parse(stdout) : {};
        finish(null, result);
      } catch {
        finish(new Error(
          'JSON parse error: ' + stdout.slice(0, 200) +
          (stderr.trim() ? ' | stderr: ' + stderr.trim().slice(0, 300) : '')
        ));
      }
    });
    py.on('error', err => finish(err));
    if (inputData) {
      py.stdin.on('error', () => {});
      py.stdin.write(inputData);
      py.stdin.end();
    }
  });
}

// ═══════════════════ API Routes ══════════════════════════════

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: '用户名和密码必须是字符串' });
    }
    const payload = JSON.stringify({ username, password }) + '\n';
    const result = await runPython(['--login', '--json'], payload, 60000);
    if (result.error) return res.status(400).json({ error: result.error });

    res.json({
      success: true,
      subscriptionCount: result.subscriptions || 0,
      total: result.total || 0,
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Python 脚本执行失败' });
  }
});

// Lightweight login status check (does NOT scrape all RSS feeds)
router.get('/status', async (_req, res) => {
  try {
    const cookieFile = path.resolve(PROJECT_ROOT, 'mikan_cookies.txt');
    const hasCookie = fs.existsSync(cookieFile) && fs.readFileSync(cookieFile, 'utf8').trim().length > 0;
    let loggedIn = false;
    let count = 0;
    if (hasCookie) {
      try {
        const result = await runPython(['--check', '--json'], null, 25000);
        loggedIn = Boolean(result.loggedIn);
        count = result.subscriptions || 0;
      } catch {
        loggedIn = false;
      }
    }
    res.json({ loggedIn, subscriptionCount: count, hasCredentials: hasCookie });
  } catch (e) {
    console.error('[mikan] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.post('/logout', (_req, res) => {
  try {
    const cookieFile = path.resolve(PROJECT_ROOT, 'mikan_cookies.txt');
    if (fs.existsSync(cookieFile)) fs.unlinkSync(cookieFile);
    const resultsFile = path.resolve(PROJECT_ROOT, 'mikan_results.json');
    if (fs.existsSync(resultsFile)) fs.unlinkSync(resultsFile);
    res.json({ success: true });
  } catch (e) {
    console.error('[mikan] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.post('/rss', async (_req, res) => {
  try {
    const result = await runPython(['--cookie', '--json'], null, 120000);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Python 脚本执行失败，请先登录蜜柑' });
  }
});

router.get('/qb-instances', (_req, res) => {
  try {
    const svcs = getDiscoveredServices();
    const qbSvcs = svcs.filter(s => s.service_id === 'qbittorrent' || (s.service_id === 'unknown' && s.port === 8080));
    res.json({
      instances: qbSvcs.map(s => ({
        id: s.id,
        name: s.service_name || `qBittorrent @ ${s.device_ip}`,
        host: s.device_ip,
        port: s.port,
        protocol: s.protocol,
        url: s.url,
      })),
    });
  } catch (e) {
    console.error('[mikan] qb-instances error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Download torrent → qBittorrent ─────────────────────────
router.post('/download', async (req, res) => {
  try {
    const { torrentUrl, qbServiceId, filename } = req.body || {};
    if (!torrentUrl || !qbServiceId) return res.status(400).json({ error: '缺少参数' });

    // Strict URL allowlist: prevents file:// local file read, SSRF, and Mikan cookie theft
    if (!isAllowedTorrentUrl(torrentUrl)) {
      return res.status(400).json({ error: '仅允许下载来自蜜柑计划官方域名的种子链接' });
    }

    const safeFilename = (typeof filename === 'string' && /^[A-Za-z0-9._-]+$/.test(filename) && filename.length <= 255)
      ? filename
      : 'download.torrent';

    const svcId = parseInt(qbServiceId, 10);
    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [svcId]);
    if (!svc) return res.status(404).json({ error: 'qBittorrent 实例未找到' });
    if (svc.service_id !== 'qbittorrent' && !(svc.service_id === 'unknown' && svc.port === 8080)) {
      return res.status(400).json({ error: '目标服务不是 qBittorrent 实例' });
    }

    // Check if qBittorrent requires auth
    let qbCookie = '';
    const versionProbe = await httpProbeForm(svc.device_ip, svc.port, svc.protocol, '/api/v2/app/version', {
      timeout: 5000, method: 'GET',
    });
    if (!versionProbe.reachable) {
      return res.status(502).json({ error: '无法连接 qBittorrent 实例' });
    }

    if (versionProbe.statusCode !== 200) {
      const credRow = queryOne('SELECT value FROM settings WHERE key = ?', [`qb_credentials_${svcId}`]);
      if (!credRow || !credRow.value) {
        return res.status(403).json({ error: 'qBittorrent 未登录，请先在服务面板中登录', needsQbAuth: true });
      }
      let creds;
      try {
        const dec = decrypt(credRow.value);
        creds = dec ? JSON.parse(dec) : null;
      } catch {
        creds = null;
      }
      if (!creds) {
        return res.status(403).json({ error: 'qBittorrent 凭据已失效，请重新登录', needsQbAuth: true });
      }
      const fd = new URLSearchParams();
      fd.append('username', creds.username || '');
      fd.append('password', creds.password || '');
      const loginResp = await httpProbeForm(svc.device_ip, svc.port, svc.protocol, '/api/v2/auth/login', {
        timeout: 8000, method: 'POST', body: fd.toString(), contentType: 'form',
      });
      if (loginResp.reachable && loginResp.body.trim() === 'Ok.') {
        const sid = extractSidFromSetCookie(loginResp.headers['set-cookie']);
        if (sid) qbCookie = `SID=${sid}`;
      } else {
        return res.status(403).json({ error: 'qBittorrent 登录失败', needsQbAuth: true });
      }
      if (!qbCookie) return res.status(403).json({ error: 'qBittorrent 未返回有效会话', needsQbAuth: true });
    }

    const dlResult = await runPython(['--download', '--json'], String(torrentUrl).trim() + '\n', 45000);
    if (dlResult.error) return res.status(400).json({ error: '种子下载失败: ' + dlResult.error });
    if (!dlResult.data) return res.status(400).json({ error: '种子下载失败: 空响应' });
    const torrentData = Buffer.from(dlResult.data, 'base64');

    const boundary = '----LanternMikan' + Math.random().toString(16).slice(2);
    const multi = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="torrents"; filename="${safeFilename}"\r\nContent-Type: application/x-bittorrent\r\n\r\n`),
      torrentData,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const addResp = await httpProbeForm(svc.device_ip, svc.port, svc.protocol, '/api/v2/torrents/add', {
      timeout: 15000,
      method: 'POST',
      body: multi,
      contentType: `multipart/form-data; boundary=${boundary}`,
      cookie: qbCookie,
      maxBodySize: 4096,
    });

    if (addResp.reachable && addResp.statusCode === 200) {
      return res.json({ success: true, message: '已推送到 qBittorrent' });
    }
    return res.status(502).json({ error: `推送失败 (HTTP ${addResp.statusCode || 0}): ${(addResp.body || '').slice(0, 150)}` });
  } catch (e) {
    console.error('[mikan] download error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

export default router;
