// ── Local Device Routes ──────────────────────────────────
// Real system info + real local filesystem access.
//
// System info endpoints (no additional auth beyond main app auth):
//   GET /api/local-device/info  — CPU, GPU, RAM, uptime, OS info
//
// Filesystem endpoints (require storage-scope auth):
//   GET  /api/local-device/fs/drives   — list drives
//   GET  /api/local-device/fs/list     — list directory
//   GET  /api/local-device/fs/read     — read text file
//   GET  /api/local-device/fs/download — stream (binary/media) file
//   POST /api/local-device/fs/mkdir    — create directory
//   POST /api/local-device/fs/write    — write text file
//   POST /api/local-device/fs/rename   — rename
//   DELETE /api/local-device/fs/delete — delete file/folder

import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { verifyToken, storageAuthMiddleware, authMiddleware } from '../auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = Router();

// ── Helper: build a PowerShell command that emits UTF-8 output ──
// IMPORTANT: do NOT use "chcp 65001" here. execSync children share the
// parent's console, and changing the console code page makes conhost
// clear its screen buffer (this wiped the startup banner with the keys).
// Instead we encode the output as UTF-8 bytes and write them straight to
// the redirected stdout pipe, leaving the console code page untouched.
function psCmd(script) {
  return `powershell -NoProfile -Command "$o = (${script}) -join [Environment]::NewLine; $b = [Text.Encoding]::UTF8.GetBytes($o); [Console]::OpenStandardOutput().Write($b, 0, $b.Length)"`;
}

// ── Helper: parse PowerShell CSV line (handles quoted fields) ──
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let ci = 0; ci < line.length; ci++) {
    const ch = line[ci];
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (ch === ',' && !inQuotes) { result.push(current.trim()); current = ''; continue; }
    if (ch === '\r') continue;
    current += ch;
  }
  if (current) result.push(current.trim());
  return result;
}

// ═══════════════════════════════════════════════════════════════
// System Info (no additional auth)
// ═══════════════════════════════════════════════════════════════

function getUptime() {
  const seconds = os.uptime();
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return { seconds, days, hours, minutes: mins, label: `${days}天 ${hours}小时 ${mins}分钟` };
}

async function getCPUInfo() {
  const cpus = os.cpus();
  if (!cpus || cpus.length === 0) {
    return { model: 'Unknown', cores: 0, usagePercent: 0 };
  }
  const model = cpus[0].model.trim();
  const cores = cpus.length;

  // Try to get physical core count from Windows
  let physicalCores = cores;
  if (process.platform === 'win32') {
    try {
      const output = execSync(
        'powershell -NoProfile -Command "(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum"',
        { encoding: 'utf8', timeout: 5000, windowsHide: true }
      );
      const pc = parseInt(output.trim(), 10);
      if (!isNaN(pc) && pc > 0) physicalCores = pc;
    } catch {}
  }

  // Calculate CPU usage by sampling
  const idle1 = cpus.reduce((a, c) => a + c.times.idle, 0);
  const total1 = cpus.reduce((a, c) => a + Object.values(c.times).reduce((s, t) => s + t, 0), 0);

  await new Promise(r => setTimeout(r, 100));

  const cpus2 = os.cpus();
  const idle2 = cpus2.reduce((a, c) => a + c.times.idle, 0);
  const total2 = cpus2.reduce((a, c) => a + Object.values(c.times).reduce((s, t) => s + t, 0), 0);

  const idleDelta = idle2 - idle1;
  const totalDelta = total2 - total1;
  const usagePercent = totalDelta > 0 ? Math.round(((1 - idleDelta / totalDelta)) * 100) : 0;

  return { model, cores, physicalCores, usagePercent };
}

function getMemoryInfo() {
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  const percent = total > 0 ? Math.round((used / total) * 100) : 0;

  const formatBytes = (b) => {
    const gb = b / (1024 * 1024 * 1024);
    return `${gb.toFixed(1)} GB`;
  };

  return {
    total,
    used,
    free,
    percent,
    totalFormatted: formatBytes(total),
    usedFormatted: formatBytes(used),
    freeFormatted: formatBytes(free),
  };
}

function getGPUInfo() {
  try {
    if (process.platform === 'win32') {
      // Step 1: Get GPU names + driver versions from WMI
      const output = execSync(
        psCmd('Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion | ConvertTo-Csv -NoTypeInformation'),
        { encoding: 'utf8', timeout: 10000 }
      );
      const lines = output.trim().split('\n').filter(Boolean);
      if (lines.length < 2) return { gpus: [] };

      // Step 2: Get VRAM from registry (accurate) using reg.exe
      // WMI Win32_VideoController.AdapterRAM is unreliable for modern GPUs
      let vramPerGpu = [];
      try {
        const regOut = execSync(
          'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" /s /v "HardwareInformation.qwMemorySize"',
          { encoding: 'utf8', timeout: 5000 }
        );
        // Parse reg.exe output: find lines like "HardwareInformation.qwMemorySize    REG_QWORD    0x4ff000000"
        const regLines = regOut.split('\n').filter(Boolean);
        let idx = 0;
        for (const line of regLines) {
          const m = line.match(/HardwareInformation\.qwMemorySize\s+REG_QWORD\s+(0x[0-9a-fA-F]+)/);
          if (m) {
            const vram = parseInt(m[1], 16);
            vramPerGpu[idx++] = vram;
          }
        }
      } catch {}

      // Step 3: Get WMI AdapterRAM as fallback for registry misses
      let wmiVram = [];
      try {
        const wmiOut = execSync(
          psCmd('Get-CimInstance Win32_VideoController | Select-Object AdapterRAM | ConvertTo-Csv -NoTypeInformation'),
          { encoding: 'utf8', timeout: 10000 }
        );
        const wmiLines = wmiOut.trim().split('\n').filter(Boolean);
        for (let wi = 1; wi < wmiLines.length; wi++) {
          if (!wmiLines[wi].trim()) continue;
          const vals = parseCSVLine(wmiLines[wi]);
          const vram = parseInt(vals[0], 10);
          if (!isNaN(vram)) wmiVram.push(vram);
        }
      } catch {}

      // Step 4: Build GPU list — prefer registry VRAM
      const gpus = [];
      for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const vals = parseCSVLine(lines[i]);
        const name = vals[0] || '';
        if (!name || name === 'Name') continue;
        const driverVer = vals[1] || '';
        const idx = i - 1;
        let vramBytes = (vramPerGpu[idx] > 0) ? vramPerGpu[idx] : (wmiVram[idx] || 0);
        const vramGB = vramBytes > 0
          ? `${(vramBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
          : 'Unknown';
        gpus.push({ name, vram: vramGB, driverVersion: driverVer });
      }
      return { gpus };
    }

    // Linux: try nvidia-smi or lspci
    try {
      const output = execSync('nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits', { encoding: 'utf8', timeout: 5000 });
      const lines = output.trim().split('\n').filter(Boolean);
      const gpus = lines.map(line => {
        const parts = line.split(', ');
        return {
          name: parts[0] || 'Unknown',
          vram: parts[1] ? `${parts[1]} MB` : 'Unknown',
          driverVersion: parts[2] || '',
        };
      });
      if (gpus.length > 0) return { gpus };
    } catch {
      // Fallback to lspci
      try {
        const output = execSync('lspci | grep -i vga', { encoding: 'utf8', timeout: 5000 });
        return { gpus: [{ name: output.trim().split(':').slice(1).join(':').trim(), vram: 'Unknown', driverVersion: '' }] };
      } catch {}
    }

    return { gpus: [] };
  } catch {
    return { gpus: [] };
  }
}

function getOSInfo() {
  const platform = process.platform;
  let osName = os.type();
  let osVersion = os.release();
  let osArch = os.arch();

  // Get more detailed Windows version
  if (platform === 'win32') {
    try {
      const osInfo = execSync(
        psCmd('Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version | ConvertTo-Csv -NoTypeInformation'),
        { encoding: 'utf8', timeout: 10000 }
      );
      const lines = osInfo.trim().split('\n').filter(Boolean);
      if (lines.length >= 2) {
        const vals = parseCSVLine(lines[1]);
        osName = vals[0] || osName;
        osVersion = vals[1] || osVersion;
      }
    } catch {}
  }

  // Linux
  if (platform === 'linux') {
    try {
      const etcOsRelease = fs.readFileSync('/etc/os-release', 'utf8');
      const nameMatch = etcOsRelease.match(/PRETTY_NAME="(.+?)"/);
      if (nameMatch) osName = nameMatch[1];
    } catch {}
  }

  return {
    platform,
    name: osName,
    version: osVersion,
    arch: osArch,
    hostname: os.hostname(),
  };
}

function getDiskInfo() {
  try {
    if (process.platform === 'win32') {
      const output = execSync(
        psCmd("Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID, Size, FreeSpace, VolumeName | ConvertTo-Csv -NoTypeInformation"),
        { encoding: 'utf8', timeout: 10000 }
      );
      const lines = output.trim().split('\n').filter(Boolean);
      if (lines.length < 2) return { disks: [] };

      const disks = [];
      for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const vals = parseCSVLine(lines[i]);
        if (vals.length < 3) continue;
        const caption = vals[0] || '';
        const volName = vals[3] || vals[0] || '';
        if (!caption) continue;
        const totalBytes = parseInt(vals[1], 10);
        const freeBytes = parseInt(vals[2], 10);
        if (isNaN(totalBytes) || totalBytes <= 0) continue;
        const usedBytes = totalBytes - freeBytes;
        const percent = Math.round((usedBytes / totalBytes) * 100);
        const fmtSize = (b) => {
          const tb = b / (1024 * 1024 * 1024 * 1024);
          if (tb >= 1) return `${tb.toFixed(2)} TB`;
          const gb = b / (1024 * 1024 * 1024);
          return `${gb.toFixed(1)} GB`;
        };
        disks.push({
          drive: caption, label: volName || caption,
          total: totalBytes, used: usedBytes, free: freeBytes,
          percent,
          totalFormatted: fmtSize(totalBytes),
          usedFormatted: fmtSize(usedBytes),
          freeFormatted: fmtSize(freeBytes),
        });
      }
      return { disks };
    }

    // Linux: use df
    try {
      const output = execSync('df -B1 --output=source,target,size,used,avail 2>/dev/null | tail -n +2', { encoding: 'utf8', timeout: 5000 });
      const lines = output.trim().split('\n').filter(Boolean);
      const disks = lines.map(line => {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5) return null;
        const total = parseInt(parts[2], 10);
        const used = parseInt(parts[3], 10);
        const free = parseInt(parts[4], 10);
        if (isNaN(total) || total <= 0) return null;
        const fmtSize = (b) => {
          const tb = b / (1024 * 1024 * 1024 * 1024);
          if (tb >= 1) return `${tb.toFixed(2)} TB`;
          const gb = b / (1024 * 1024 * 1024);
          return `${gb.toFixed(1)} GB`;
        };
        return {
          drive: parts[0], label: parts[1],
          total, used, free,
          percent: Math.round((used / total) * 100),
          totalFormatted: fmtSize(total),
          usedFormatted: fmtSize(used),
          freeFormatted: fmtSize(free),
        };
      }).filter(Boolean);
      return { disks };
    } catch {}
    return { disks: [] };
  } catch {
    return { disks: [] };
  }
}

// ── GET /api/local-device/info ─────────────────────────────
router.get('/info', authMiddleware, async (req, res) => {
  try {
    const info = {
      uptime: getUptime(),
      cpu: await getCPUInfo(),
      memory: getMemoryInfo(),
      gpu: getGPUInfo(),
      os: getOSInfo(),
      disks: getDiskInfo(),
      timestamp: new Date().toISOString(),
    };
    res.json(info);
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ═══════════════════════════════════════════════════════════════
// Filesystem (requires storage-scope auth)
// Reuses the same auth verification as the existing system
// ═══════════════════════════════════════════════════════════════

// Auth helper for filesystem routes — requires storage-scope token
const fsAuth = storageAuthMiddleware;

// ── Root directory configuration ───────────────────────────
// 注意：本模块是「本地设备文件管理」接口，设计上允许全盘访问——
// 绝对路径（D:\folder、C:\path）、盘符（D:）与 UNC 路径（\\server\share）
// 均为显式放行的全盘访问，访问控制由 storageAuthMiddleware（存储密钥）负责。
// ROOT 仅作为相对路径的默认解析根（默认用户主目录，可用 WINNAS_ROOT 覆盖），
// 并非安全沙箱边界。
const ROOT = process.env.WINNAS_ROOT || os.homedir();

function resolveSafe(subPath) {
  if (!subPath || subPath === '' || subPath === '.') {
    return path.resolve(ROOT);
  }

  const isWin = process.platform === 'win32';
  let normalized = isWin ? String(subPath).replace(/\//g, '\\') : String(subPath);

  if (isWin) {
    const driveOnly = normalized.match(/^([a-zA-Z]):\\?$/);
    if (driveOnly) {
      return driveOnly[1].toUpperCase() + ':\\';
    }
  }

  if (path.isAbsolute(normalized)) {
    const resolved = path.resolve(normalized);
    const parsed = path.parse(resolved);
    if (!parsed || !parsed.root) return null;
    if (resolved.length < parsed.root.length) return null;
    return resolved;
  }

  // Relative path: resolve against ROOT with strict directory boundary check
  const resolved = path.resolve(ROOT, normalized);
  const rootNorm = path.resolve(ROOT).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const resolvedNorm = resolved.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (resolvedNorm !== rootNorm && !resolvedNorm.startsWith(rootNorm + '/')) return null;
  return resolved;
}

function isProtectedPath(targetPath) {
  const resolved = path.resolve(targetPath);
  const parsed = path.parse(resolved);
  // Block any drive root (C:\, D:\, /)
  if (resolved === parsed.root) return true;
  const isWin = process.platform === 'win32';
  const normTarget = resolved.replace(/\\/g, '/').replace(/\/+$/, '');
  const normRoot = path.resolve(ROOT).replace(/\\/g, '/').replace(/\/+$/, '');
  if (isWin ? normTarget.toLowerCase() === normRoot.toLowerCase() : normTarget === normRoot) return true;
  if (isWin) {
    const low = normTarget.toLowerCase();
    if (/^[a-z]:\/(windows|program files|program files \(x86\)|users|programdata)$/i.test(low)) return true;
  } else {
    if (['/bin', '/boot', '/dev', '/etc', '/home', '/lib', '/lib64', '/proc', '/root', '/sbin', '/sys', '/usr', '/var'].includes(normTarget)) return true;
  }
  return false;
}

function isValidEntryName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && name !== '.' && name !== '..' && !/[\\/\r\n\0]/.test(name);
}

function statSafe(filePath) {
  try { return fs.statSync(filePath); } catch { return null; }
}

function readDirSafe(dirPath) {
  try { return fs.readdirSync(dirPath, { withFileTypes: true }); } catch { return null; }
}

// ── List drives ────────────────────────────────────────────
router.get('/fs/drives', fsAuth, (req, res) => {
  try {
    if (process.platform === 'win32') {
      const drives = [];
      for (let code = 65; code <= 90; code++) {
        const letter = String.fromCharCode(code);
        const drivePath = `${letter}:\\`;
        try {
          const stat = fs.statSync(drivePath);
          if (stat) {
            drives.push({
              id: Buffer.from(drivePath).toString('base64'),
              name: `${letter}:`,
              type: 'folder',
              size: 0,
              modified: stat.mtime.toISOString(),
              ext: '',
            });
          }
        } catch { /* drive not available */ }
      }
      if (drives.length > 0) return res.json({ path: '', files: drives });
    }
    // Fallback
    const entries = readDirSafe(ROOT);
    if (!entries) return res.json({ path: '', files: [] });
    const files = entries.map(entry => {
      const fullPath = path.join(ROOT, entry.name);
      const s = statSafe(fullPath);
      return {
        id: Buffer.from(fullPath).toString('base64'),
        name: entry.name,
        type: entry.isDirectory() ? 'folder' : 'file',
        size: s ? s.size : 0,
        modified: s ? s.mtime.toISOString() : '',
        ext: entry.isFile() ? path.extname(entry.name).replace('.', '').toLowerCase() : '',
      };
    });
    files.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh');
    });
    res.json({ path: '', files });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── List directory ─────────────────────────────────────────
router.get('/fs/list', fsAuth, (req, res) => {
  try {
    const subPath = req.query.path || '';
    const dirPath = resolveSafe(subPath);
    if (!dirPath) return res.status(403).json({ error: '路径访问被拒绝' });
    const stat = statSafe(dirPath);
    if (!stat) return res.status(404).json({ error: '路径不存在' });
    if (!stat.isDirectory()) return res.status(400).json({ error: '不是目录' });
    const entries = readDirSafe(dirPath);
    if (!entries) return res.status(500).json({ error: '无法读取目录' });
    const files = entries.map(entry => {
      const fullPath = path.join(dirPath, entry.name);
      const s = statSafe(fullPath);
      return {
        id: Buffer.from(fullPath).toString('base64'),
        name: entry.name,
        type: entry.isDirectory() ? 'folder' : 'file',
        size: s ? s.size : 0,
        modified: s ? s.mtime.toISOString() : '',
        ext: entry.isFile() ? path.extname(entry.name).replace('.', '').toLowerCase() : '',
      };
    });
    files.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh');
    });
    res.json({ path: subPath, files });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Create directory ───────────────────────────────────────
router.post('/fs/mkdir', fsAuth, (req, res) => {
  try {
    const { parentPath, name } = req.body || {};
    if (!isValidEntryName(name)) return res.status(400).json({ error: '无效的目录名' });
    const parent = resolveSafe(parentPath || '');
    if (!parent) return res.status(403).json({ error: '路径访问被拒绝' });
    const newPath = path.join(parent, name);
    if (!resolveSafe(newPath)) {
      return res.status(403).json({ error: '路径访问被拒绝' });
    }
    if (fs.existsSync(newPath)) return res.status(409).json({ error: '目录已存在' });
    fs.mkdirSync(newPath, { recursive: true });
    res.json({
      success: true,
      id: Buffer.from(newPath).toString('base64'),
      name, type: 'folder', size: 0,
      modified: new Date().toISOString(), ext: '',
    });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Read file (text, ≤10MB) ────────────────────────────────
router.get('/fs/read', fsAuth, (req, res) => {
  try {
    const subPath = req.query.path || '';
    const filePath = resolveSafe(subPath);
    if (!filePath) return res.status(403).json({ error: '路径访问被拒绝' });
    const stat = statSafe(filePath);
    if (!stat) return res.status(404).json({ error: '文件不存在' });
    if (!stat.isFile()) return res.status(400).json({ error: '不是文件' });
    const MAX_SIZE = 10 * 1024 * 1024;
    if (stat.size > MAX_SIZE) {
      return res.json({
        name: path.basename(filePath), size: stat.size,
        modified: stat.mtime.toISOString(), content: null, tooLarge: true,
      });
    }
    const content = fs.readFileSync(filePath, 'utf8');
    res.json({
      name: path.basename(filePath), size: stat.size,
      modified: stat.mtime.toISOString(), content, tooLarge: false,
    });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Write file ─────────────────────────────────────────────
router.post('/fs/write', fsAuth, (req, res) => {
  try {
    const { subPath, content } = req.body;
    if (content === undefined) return res.status(400).json({ error: '缺少文件内容' });
    const filePath = resolveSafe(subPath || '');
    if (!filePath) return res.status(403).json({ error: '路径访问被拒绝' });
    fs.writeFileSync(filePath, content, 'utf8');
    const s = statSafe(filePath);
    res.json({
      success: true,
      size: s ? s.size : 0,
      modified: s ? s.mtime.toISOString() : new Date().toISOString(),
    });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Delete ─────────────────────────────────────────────────
router.delete('/fs/delete', fsAuth, (req, res) => {
  try {
    const subPath = req.query.path || '';
    const targetPath = resolveSafe(subPath);
    if (!targetPath) return res.status(403).json({ error: '路径访问被拒绝' });
    if (isProtectedPath(targetPath)) {
      return res.status(403).json({ error: '不能删除根目录或系统受保护目录' });
    }
    const stat = statSafe(targetPath);
    if (!stat) return res.status(404).json({ error: '路径不存在' });
    if (stat.isDirectory()) fs.rmSync(targetPath, { recursive: true, force: true });
    else fs.unlinkSync(targetPath);
    res.json({ success: true });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Rename ─────────────────────────────────────────────────
router.post('/fs/rename', fsAuth, (req, res) => {
  try {
    const { subPath, newName } = req.body || {};
    if (!isValidEntryName(newName)) return res.status(400).json({ error: '无效的新名称' });
    const oldPath = resolveSafe(subPath || '');
    if (!oldPath) return res.status(403).json({ error: '路径访问被拒绝' });
    if (isProtectedPath(oldPath)) return res.status(403).json({ error: '不能重命名根目录或系统目录' });
    if (!fs.existsSync(oldPath)) return res.status(404).json({ error: '路径不存在' });
    const newPath = path.join(path.dirname(oldPath), newName);
    if (!resolveSafe(newPath)) {
      return res.status(403).json({ error: '路径访问被拒绝' });
    }
    if (fs.existsSync(newPath)) return res.status(409).json({ error: '目标名称已存在' });
    fs.renameSync(oldPath, newPath);
    res.json({ success: true, newPath });
  } catch (e) {
    console.error('[local-device] error:', e.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

// ── Download / Stream file (binary, with Range support) ───
router.get('/fs/download', fsAuth, (req, res) => {
  try {
    const subPath = req.query.path || '';
    const filePath = resolveSafe(subPath);
    if (!filePath) return res.status(403).json({ error: '路径访问被拒绝' });
    const fileStat = statSafe(filePath);
    if (!fileStat) return res.status(404).json({ error: '文件不存在' });
    if (!fileStat.isFile()) return res.status(400).json({ error: '不是文件' });

    const fileSize = fileStat.size;
    const fileName = path.basename(filePath);
    const ext = path.extname(fileName).toLowerCase().replace('.', '');

    // MIME types for media streaming
    const mimeTypes = {
      mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
      avi: 'video/x-msvideo', mov: 'video/quicktime',
      mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav',
      ogg: 'audio/ogg', aac: 'audio/aac', wma: 'audio/x-ms-wma',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
      webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
      bmp: 'image/bmp', dng: 'image/x-adobe-dng',
      pdf: 'application/pdf',
    };
    const mimeType = mimeTypes[ext] || 'application/octet-stream';
    // 脚本类 MIME（SVG/HTML/XML）强制 attachment + nosniff，防同源 XSS
    const isScriptable = ['svg', 'html', 'htm', 'xml', 'xhtml'].includes(ext);
    const isDownload = req.query.download === '1';
    const disposition = (isDownload || isScriptable) ? 'attachment' : 'inline';

    const range = req.headers.range;
    if (range) {
      if (fileSize === 0 || range.includes(',')) {
        res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const parts = range.replace(/bytes=/i, '').split('-');
      let start, end;
      if (parts[0] === '' && parts[1] !== undefined) {
        const n = parseInt(parts[1], 10);
        if (isNaN(n) || n <= 0) {
          res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        start = Math.max(fileSize - n, 0);
        end = fileSize - 1;
      } else {
        start = parseInt(parts[0], 10);
        const parsedEnd = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : fileSize - 1;
        // Per RFC 9110 §14.1.2, clamp end >= fileSize to fileSize - 1
        end = Math.min(parsedEnd, fileSize - 1);
        if (isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || end < start) {
          res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.set({
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize),
        'Content-Type': mimeType,
        'Content-Disposition': `${disposition}; filename="${encodeURIComponent(fileName)}"`,
        'X-Content-Type-Options': 'nosniff',
      });
      const stream = fs.createReadStream(filePath, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => { if (!res.headersSent) res.status(500).end(); else res.destroy(); });
      stream.pipe(res);
      return;
    }

    res.set({
      'Content-Type': mimeType,
      'Content-Disposition': `${disposition}; filename="${encodeURIComponent(fileName)}"`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fileSize),
      'X-Content-Type-Options': 'nosniff',
    });
    const stream = fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => { if (!res.headersSent) res.status(500).end(); else res.destroy(); });
    stream.pipe(res);
  } catch (e) {
    console.error('[local-device] download error:', e.message);
    if (!res.headersSent) res.status(500).json({ error: '读取文件失败，请查看服务端日志' });
  }
});

export default router;
