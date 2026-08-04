import { Router } from 'express';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { queryOne, runSql, saveDbNow } from '../db.js';
import { httpProbeForm, getDiscoveredServices } from '../services.js';
import { decrypt } from '../crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = Router();
const PYTHON_EXE = process.env.PYTHON_PATH
  || path.resolve(__dirname, '..', '..', '..', 'runtime', 'python', 'python.exe');
const SCANNER_SCRIPT = path.resolve(__dirname, '..', '..', '..', 'mikan_scanner.py');

// ── Helpers ──────────────────────────────────────────────────
function runPython(args, inputData = null) {
  return new Promise((resolve, reject) => {
    const py = spawn(PYTHON_EXE, [SCANNER_SCRIPT, ...args], {
      cwd: path.resolve(__dirname, '..', '..', '..'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: inputData ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    py.stdout.on('data', d => stdout += d.toString());
    py.stderr.on('data', d => stderr += d.toString());
    py.on('close', code => {
      // Log stderr diagnostics to server console for debugging
      if (stderr.trim()) console.error('[mikan-py stderr]', stderr.trim());
      if (code !== 0) return reject(new Error(stderr.trim() || `Python exited ${code}`));
      try {
        const result = stdout.trim() ? JSON.parse(stdout) : {};
        resolve(result);
      } catch (parseErr) {
        reject(new Error(
          'JSON parse error: ' + stdout.slice(0, 200) +
          (stderr.trim() ? ' | stderr: ' + stderr.trim().slice(0, 300) : '')
        ));
      }
    });
    py.on('error', reject);
    if (inputData) {
      py.stdin.write(inputData);
      py.stdin.end();
    }
  });
}

// ═══════════════════ API Routes ══════════════════════════════

// ── Login: pass credentials to Python ──────────────────────
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

    const input = `${username}\n${password}\n`;
    const result = await runPython(['--login', '--json'], input);
    if (result.error) return res.status(400).json({ error: result.error });

    res.json({
      success: true,
      subscriptionCount: result.subscriptions,
      total: result.total,
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Python 脚本执行失败' });
  }
});

// ── Status: check if cookie file exists ────────────────────
router.get('/status', async (req, res) => {
  try {
    const fs = await import('fs');
    const cookieFile = path.resolve(__dirname, '..', '..', '..', 'mikan_cookies.txt');
    const hasCookie = fs.existsSync(cookieFile);
    // Quick check subscription count
    let count = 0;
    if (hasCookie) {
      try {
        const result = await runPython(['--cookie', '--json']);
        count = result.subscriptions || 0;
      } catch { /* ignore */ }
    }
    res.json({ loggedIn: hasCookie && count > 0, subscriptionCount: count, hasCredentials: hasCookie });
  } catch (e) { console.error('[mikan] error:', e.message); res.status(500).json({ error: '操作失败，请查看服务端日志' }); }
});

// ── Logout: delete cookie file ─────────────────────────────
router.post('/logout', async (req, res) => {
  try {
    const fs = await import('fs');
    const cookieFile = path.resolve(__dirname, '..', '..', '..', 'mikan_cookies.txt');
    if (fs.existsSync(cookieFile)) fs.unlinkSync(cookieFile);
    const resultsFile = path.resolve(__dirname, '..', '..', '..', 'mikan_results.json');
    if (fs.existsSync(resultsFile)) fs.unlinkSync(resultsFile);
    res.json({ success: true });
  } catch (e) { console.error('[mikan] error:', e.message); res.status(500).json({ error: '操作失败，请查看服务端日志' }); }
});

// ── RSS: run Python scanner ────────────────────────────────
router.post('/rss', async (req, res) => {
  try {
    const result = await runPython(['--cookie', '--json']);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Python 脚本执行失败，请先登录蜜柑' });
  }
});

// ── qBittorrent instances ──────────────────────────────────
router.get('/qb-instances', (req, res) => {
  try {
    const svcs = getDiscoveredServices();
    console.log('[mikan] getDiscoveredServices returned', svcs?.length || 0, 'total services');
    const qbSvcs = svcs.filter(s => s.service_id === 'qbittorrent' || (s.service_id === 'unknown' && s.port === 8080));
    console.log('[mikan] qbittorrent services:', qbSvcs.length, qbSvcs.map(s => ({ id: s.id, name: s.service_name, ip: s.device_ip, port: s.port, reachable: s.is_reachable })));
    // Also log all service_ids for debugging
    const allIds = [...new Set(svcs.map(s => s.service_id))];
    console.log('[mikan] all service_ids in DB:', allIds);
    res.json({ instances: qbSvcs.map(s => ({
      id: s.id, name: s.service_name || `qBittorrent @ ${s.device_ip}`,
      host: s.device_ip, port: s.port, protocol: s.protocol, url: s.url,
    })) });
  } catch (e) { console.error('[mikan] qb-instances error:', e.message); console.error('[mikan] error:', e.message); res.status(500).json({ error: '操作失败，请查看服务端日志' }); }
});

// ── Download torrent → qBittorrent ─────────────────────────
router.post('/download', async (req, res) => {
  try {
    const { torrentUrl, qbServiceId, filename } = req.body;
    if (!torrentUrl || !qbServiceId) return res.status(400).json({ error: '缺少参数' });

    // filename 白名单：防 multipart CRLF/字段注入
    const safeFilename = (typeof filename === 'string' && /^[A-Za-z0-9._-]+$/.test(filename) && filename.length <= 255)
      ? filename
      : 'download.torrent';

    const svc = queryOne('SELECT * FROM discovered_services WHERE id = ?', [qbServiceId]);
    if (!svc) return res.status(404).json({ error: 'qBittorrent 实例未找到' });

    const credRow = queryOne('SELECT value FROM settings WHERE key = ?', [`qb_credentials_${qbServiceId}`]);
    let qbCookie = '';
    if (credRow && credRow.value) {
      const creds = JSON.parse(decrypt(credRow.value));
      const fd = new URLSearchParams();
      fd.append('username', creds.username || '');
      fd.append('password', creds.password || '');
      const loginResp = await httpProbeForm(svc.device_ip, svc.port, svc.protocol, '/api/v2/auth/login', {
        timeout: 8000, method: 'POST', body: fd.toString(), contentType: 'form',
      });
      if (loginResp.reachable && loginResp.body.trim() === 'Ok.') {
        const sc = loginResp.headers['set-cookie'];
        if (sc) {
          const sm = (Array.isArray(sc) ? sc[0] : sc).match(/SID=([^;]+)/);
          if (sm) qbCookie = `SID=${sm[1]}`;
        }
      } else {
        return res.status(403).json({ error: 'qBittorrent 登录失败', needsQbAuth: true });
      }
    }
    if (!qbCookie) return res.status(403).json({ error: 'qBittorrent 未登录', needsQbAuth: true });

    // Download .torrent via Python (its urllib can reach mikanani.me IPv4)
    const dlResult = await runPython(['--download', '--json'], torrentUrl + '\n');
    if (dlResult.error) return res.status(400).json({ error: '种子下载失败: ' + dlResult.error });
    if (!dlResult.data) return res.status(400).json({ error: '种子下载失败: 空响应' });
    const torrentData = Buffer.from(dlResult.data, 'base64');

    const boundary = '----LanternMikan' + Math.random().toString(16).slice(2);
    const multi = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="torrents"; filename="${safeFilename}"\r\nContent-Type: application/x-bittorrent\r\n\r\n`),
      torrentData,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upResp = await httpProbeForm(svc.device_ip, svc.port, svc.protocol, '/api/v2/torrents/add', {
      timeout: 15000, method: 'POST', body: multi,
      contentType: `multipart/form-data; boundary=${boundary}`,
      cookie: qbCookie, maxBodySize: 4096,
    });
    if (!upResp.reachable) return res.status(502).json({ error: 'qBittorrent 不可达' });
    if (upResp.statusCode === 401 || upResp.statusCode === 403) return res.status(403).json({ error: 'qBittorrent 登录过期', needsQbAuth: true });
    if (upResp.body.includes('Ok.')) return res.json({ success: true });
    return res.status(500).json({ error: upResp.body.slice(0, 200) });
  } catch (e) { console.error('[mikan] error:', e.message); res.status(500).json({ error: '操作失败，请查看服务端日志' }); }
});

export default router;
