// ── Remote Device Monitoring Module ─────────────────────────
// Collects system info from remote devices on the LAN using:
//   - SSH (Linux/macOS)
//   - Remote WMI (Windows, via PowerShell)
//   - SNMP (routers, switches, NAS)

import { spawn } from 'child_process';
import { Client as SSHClient } from 'ssh2';
import { Session as SNMPSession } from 'net-snmp';
import { getSetting } from './settings.js';
import { isValidHost } from './net-guard.js';

// ═══════════════════════════════════════════════════════════════
// SSH Monitor (Linux/macOS/BSD devices)
// ═══════════════════════════════════════════════════════════════

function collectViaSSH(host, port, username, password, privateKey) {
  return new Promise((resolve, reject) => {
    const config = {
      host,
      port: port || 22,
      username: username || 'root',
      readyTimeout: 15000,
      keepaliveInterval: 5000,
      keepaliveCountMax: 3,
    };
    if (password) config.password = password;
    if (privateKey) {
      // Only accept raw PEM key content — never read arbitrary local server paths
      if (typeof privateKey === 'string' && privateKey.includes('-----BEGIN') && privateKey.includes('-----END')) {
        config.privateKey = privateKey;
      } else {
        return reject(new Error('SSH 私钥格式无效：请直接粘贴 PEM 私钥内容'));
      }
    }

    const conn = new SSHClient();
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(execTimer);
      try { conn.end(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };
    const execTimer = setTimeout(() => {
      try { conn.destroy(); } catch {}
      finish(new Error('SSH 采集超时'));
    }, 30000);

    // Linux/macOS: robust commands with fallbacks (including macOS df -k)
    const LINUX_SSH_CMD = [
      'echo "===CPU===" && (cat /proc/loadavg 2>/dev/null || uptime | awk -F"load averages?: " \'{print $2}\' | tr "," " " || echo "0.00 0.00 0.00")',
      'echo "===MODEL===" && (cat /proc/cpuinfo 2>/dev/null | grep "model name" | head -1 || cat /proc/cpuinfo 2>/dev/null | grep "Hardware" | head -1 || sysctl -n machdep.cpu.brand_string 2>/dev/null | sed "s/^/: /" || echo ": Unknown")',
      'echo "===CORES===" && (nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 1)',
      'echo "===MEM===" && (free -b 2>/dev/null | grep Mem || cat /proc/meminfo 2>/dev/null | head -4)',
      'echo "===DISK===" && (df -B1 --output=source,target,size,used,avail,pcent 2>/dev/null | tail -n +2 || df -B1 2>/dev/null | tail -n +2 || (echo "===DISK_KB===" && df -k 2>/dev/null | tail -n +2))',
      'echo "===UPTIME===" && (cat /proc/uptime 2>/dev/null || echo "0")',
      'echo "===HOSTNAME===" && (hostname 2>/dev/null || cat /proc/sys/kernel/hostname 2>/dev/null || echo "unknown")',
      'echo "===OS===" && (cat /etc/os-release 2>/dev/null | grep PRETTY_NAME | head -1 || cat /etc/*release 2>/dev/null | grep -m1 PRETTY_NAME || (sw_vers -productName 2>/dev/null | sed "s/^/PRETTY_NAME=\\"/;s/$/\\"/" ) || echo "PRETTY_NAME=\\"Linux\\"")',
    ].join(' && ');

    // Windows (OpenSSH default shell is cmd.exe or PowerShell): use PowerShell to collect
    const WINDOWS_SSH_CMD = 'powershell -NoProfile -ExecutionPolicy Bypass -Command ' +
      '"$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8;' +
      '$cpu=Get-CimInstance Win32_Processor|Select-Object -First 1;$os=Get-CimInstance Win32_OperatingSystem;$boot=$os.LastBootUpTime;$up=(Get-Date)-$boot;' +
      'Write-Output \'===CPU===\';Write-Output $cpu.Name;' +
      'Write-Output \'===CORES===\';Write-Output $cpu.NumberOfLogicalProcessors;' +
      'Write-Output \'===LOAD===\';Write-Output $cpu.LoadPercentage;' +
      'Write-Output \'===MEM===\';Write-Output ($os.TotalVisibleMemorySize*1024);Write-Output ($os.FreePhysicalMemory*1024);' +
      'Write-Output \'===DISK===\';Get-CimInstance Win32_LogicalDisk -Filter \'DriveType=3\'|ForEach-Object{Write-Output ($_.DeviceID+\' \'+$_.Size+\' \'+$_.FreeSpace)};' +
      'Write-Output \'===UPTIME===\';Write-Output ([int]$up.TotalSeconds);' +
      'Write-Output \'===HOSTNAME===\';Write-Output $env:COMPUTERNAME;' +
      'Write-Output \'===OS===\';Write-Output $os.Caption"';

    conn.on('ready', () => {
      // Probe remote OS cleanly without creating stray 'nul' files on Unix
      conn.exec('uname -s', (err, stream) => {
        if (err) { finish(err); return; }
        let probe = '';
        stream.on('data', (data) => { probe += data.toString(); });
        stream.stderr.on('data', (data) => { probe += data.toString(); });
        stream.on('close', () => {
          const isUnix = /\b(Linux|Darwin|FreeBSD|OpenBSD|NetBSD)\b/i.test(probe);
          const isWindows = !isUnix;
          const cmdStr = isWindows ? WINDOWS_SSH_CMD : LINUX_SSH_CMD;
          conn.exec(cmdStr, (err2, stream2) => {
            if (err2) { finish(err2); return; }
            let output = '';
            stream2.on('data', (data) => { output += data.toString(); });
            stream2.stderr.on('data', (data) => { output += data.toString(); });
            stream2.on('close', () => {
              try {
                finish(null, isWindows ? parseWinSSHOutput(output) : parseSSHOutput(output));
              } catch (e) { finish(e); }
            });
          });
        });
      });
    });
    conn.on('error', (err) => {
      if (err && (err.level === 'client-authentication' || /authentication/i.test(err.message || ''))) {
        finish(new Error(`SSH 认证失败：用户名或密码/私钥不正确（${err.message}）`));
      } else {
        finish(err);
      }
    });
    conn.connect(config);
  });
}

function parseWinSSHOutput(output) {
  const lines = output.split('\n');
  const result = {
    cpu: { loadAvg: '', model: '', cores: 0, usagePercent: 0 },
    memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '', usedFormatted: '', freeFormatted: '' },
    disks: [],
    uptime: { seconds: 0, label: '' },
    hostname: '',
    osName: '',
  };

  let section = '';
  let memTotal = 0;
  let memFree = 0;
  let uptimeSeconds = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '===CPU===') { section = 'cpu'; continue; }
    if (trimmed === '===CORES===') { section = 'cores'; continue; }
    if (trimmed === '===LOAD===') { section = 'load'; continue; }
    if (trimmed === '===MEM===') { section = 'mem'; continue; }
    if (trimmed === '===DISK===') { section = 'disk'; continue; }
    if (trimmed === '===UPTIME===') { section = 'uptime'; continue; }
    if (trimmed === '===HOSTNAME===') { section = 'hostname'; continue; }
    if (trimmed === '===OS===') { section = 'os'; continue; }
    if (!trimmed) continue;

    if (section === 'cpu') result.cpu.model = trimmed;
    else if (section === 'cores') result.cpu.cores = parseInt(trimmed, 10) || 0;
    else if (section === 'load') result.cpu.usagePercent = parseInt(trimmed, 10) || 0;
    else if (section === 'mem') {
      // Two lines: total bytes, then free bytes
      if (!memTotal) memTotal = parseInt(trimmed, 10) || 0;
      else memFree = parseInt(trimmed, 10) || 0;
    }
    else if (section === 'disk') {
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 3) {
        const total = parseInt(parts[1], 10) || 0;
        const free = parseInt(parts[2], 10) || 0;
        const used = Math.max(total - free, 0);
        if (total > 0) {
          result.disks.push({
            drive: parts[0], label: parts[0],
            total, used, free,
            percent: total > 0 ? Math.round((used / total) * 100) : 0,
            totalFormatted: fmtBytes(total),
            usedFormatted: fmtBytes(used),
            freeFormatted: fmtBytes(free),
          });
        }
      }
    }
    else if (section === 'uptime') {
      uptimeSeconds = parseFloat(trimmed);
      if (!isNaN(uptimeSeconds)) {
        result.uptime = {
          seconds: uptimeSeconds,
          days: Math.floor(uptimeSeconds / 86400),
          hours: Math.floor((uptimeSeconds % 86400) / 3600),
          minutes: Math.floor((uptimeSeconds % 3600) / 60),
          label: `${Math.floor(uptimeSeconds / 86400)}天 ${Math.floor((uptimeSeconds % 86400) / 3600)}小时 ${Math.floor((uptimeSeconds % 3600) / 60)}分钟`,
        };
      }
    }
    else if (section === 'hostname') result.hostname = trimmed;
    else if (section === 'os') result.osName = trimmed;
  }

  if (memTotal > 0) {
    const used = Math.max(memTotal - memFree, 0);
    result.memory = {
      total: memTotal, used, free: memFree,
      percent: memTotal > 0 ? Math.round((used / memTotal) * 100) : 0,
      totalFormatted: fmtBytes(memTotal),
      usedFormatted: fmtBytes(used),
      freeFormatted: fmtBytes(memFree),
    };
  }

  return result;
}

function parseSSHOutput(output) {
  const lines = output.split('\n');
  const result = {
    cpu: { loadAvg: '', model: '', cores: 0, usagePercent: 0 },
    memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '', usedFormatted: '', freeFormatted: '' },
    disks: [],
    uptime: { seconds: 0, label: '' },
    hostname: '',
    osName: '',
  };

  let section = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '===CPU===') { section = 'cpu'; continue; }
    if (trimmed === '===MODEL===') { section = 'model'; continue; }
    if (trimmed === '===CORES===') { section = 'cores'; continue; }
    if (trimmed === '===MEM===') { section = 'mem'; continue; }
    if (trimmed === '===DISK===') { section = 'disk'; continue; }
    if (trimmed === '===UPTIME===') { section = 'uptime'; continue; }
    if (trimmed === '===HOSTNAME===') { section = 'hostname'; continue; }
    if (trimmed === '===OS===') { section = 'os'; continue; }
    if (!trimmed) continue;

    if (section === 'cpu') result.cpu.loadAvg = trimmed;
    else if (section === 'model') {
      const m = trimmed.match(/: (.+)$/);
      if (m) result.cpu.model = m[1].trim();
    }
    else if (section === 'cores') result.cpu.cores = parseInt(trimmed, 10) || 0;
    else if (section === 'mem') {
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 3) {
        // free -b output: "Mem: total used free shared buff/cache available"
        if (parts[0] === 'Mem:' || parts[0] === 'Mem') {
          const total = parseInt(parts[1], 10);
          const used = parseInt(parts[2], 10);
          if (!isNaN(total) && total > 0) {
            let free = total - used;
            // If 'available' column exists (modern free), use it for more accurate free
            if (parts.length >= 7) {
              const avail = parseInt(parts[6], 10);
              if (!isNaN(avail) && avail > 0) {
                free = avail;
              }
            }
            result.memory = {
              total, used, free,
              percent: total > 0 ? Math.round((used / total) * 100) : 0,
              totalFormatted: fmtBytes(total),
              usedFormatted: fmtBytes(used),
              freeFormatted: fmtBytes(free),
            };
          }
        } else if (parts[0] === 'MemTotal:' || parts[0].startsWith('MemTotal')) {
          // /proc/meminfo fallback: "MemTotal:       16384000 kB"
          const totalKb = parseInt(parts[1], 10);
          if (!isNaN(totalKb) && totalKb > 0) {
            if (!result._meminfo) result._meminfo = {};
            result._meminfo.MemTotal = totalKb * 1024;
          }
        } else if (parts[0] === 'MemFree:' && result._meminfo) {
          const freeKb = parseInt(parts[1], 10);
          if (!isNaN(freeKb)) result._meminfo.MemFree = freeKb * 1024;
        } else if (parts[0] === 'MemAvailable:' && result._meminfo) {
          const availKb = parseInt(parts[1], 10);
          if (!isNaN(availKb)) result._meminfo.MemAvailable = availKb * 1024;
        }
      }
    }
    else if (section === 'disk' || section === 'disk_kb') {
      if (trimmed === '===DISK_KB===') { section = 'disk_kb'; continue; }
      const parts = trimmed.split(/\s+/);
      const scale = section === 'disk_kb' ? 1024 : 1;
      if (parts.length >= 5) {
        let total, used, free, drive, label;

        // Check standard df format FIRST: /dev/sda1 12345678 2345678 10000000 20% /boot
        if (parts[0].startsWith('/') && /^\d+$/.test(parts[1])) {
          drive = parts[0];
          label = parts.slice(5).join(' ') || parts[parts.length - 1];
          total = parseInt(parts[1], 10) * scale;
          used = parseInt(parts[2], 10) * scale;
          free = parseInt(parts[3], 10) * scale;
        } else if (parts.length >= 6 && parts[0].startsWith('/')) {
          // GNU df --output format: source, target, size, used, avail, pcent
          drive = parts[0];
          label = parts[1];
          total = parseInt(parts[2], 10) * scale;
          used = parseInt(parts[3], 10) * scale;
          free = parseInt(parts[4], 10) * scale;
        }

        if (total !== undefined && !isNaN(total) && total > 0 && drive) {
          // Skip pseudo-filesystems
          if (drive.startsWith('/dev/loop') || drive.startsWith('/dev/ram')) continue;
          result.disks.push({
            drive, label: label || drive,
            total, used: used || 0, free: free || 0,
            percent: total > 0 ? Math.round(((used || 0) / total) * 100) : 0,
            totalFormatted: fmtBytes(total),
            usedFormatted: fmtBytes(used || 0),
            freeFormatted: fmtBytes(free || 0),
          });
        }
      }
    }
    else if (section === 'uptime') {
      const secs = parseFloat(trimmed);
      if (!isNaN(secs)) {
        result.uptime = {
          seconds: secs,
          days: Math.floor(secs / 86400),
          hours: Math.floor((secs % 86400) / 3600),
          minutes: Math.floor((secs % 3600) / 60),
          label: `${Math.floor(secs / 86400)}天 ${Math.floor((secs % 86400) / 3600)}小时 ${Math.floor((secs % 3600) / 60)}分钟`,
        };
      }
    }
    else if (section === 'hostname') result.hostname = trimmed;
    else if (section === 'os') {
      const m = trimmed.match(/PRETTY_NAME="(.+?)"/);
      if (m) result.osName = m[1];
    }
  }

  // Resolve /proc/meminfo fallback data if free command wasn't available
  if (result._meminfo && result.memory.total === 0) {
    const total = result._meminfo.MemTotal || 0;
    const free = result._meminfo.MemAvailable || result._meminfo.MemFree || 0;
    const used = total - free;
    if (total > 0) {
      result.memory = {
        total, used, free: Math.max(free, 0),
        percent: total > 0 ? Math.round((Math.max(used, 0) / total) * 100) : 0,
        totalFormatted: fmtBytes(total),
        usedFormatted: fmtBytes(Math.max(used, 0)),
        freeFormatted: fmtBytes(Math.max(free, 0)),
      };
    }
  }
  delete result._meminfo;

  return result;
}

// ── WMI Monitor (Windows devices, via remote PowerShell) ──
// Host and credentials are passed via stdin to avoid process-list leakage & quote injection.

function collectViaWMI(host, username, password) {
  return new Promise((resolve, reject) => {
    try {
      if (process.platform !== 'win32') {
        return reject(new Error('WMI: 仅支持在 Windows 宿主机上采集远程 Windows 设备，Linux 请使用 SSH 或 SNMP'));
      }
      if (!isValidHost(host)) {
        return reject(new Error('WMI: 无效的目标主机地址'));
      }

      const psScript = [
        `$ErrorActionPreference='Stop'`,
        `$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8`,
        `$hostName = [Console]::In.ReadLine()`,
        `$userName = [Console]::In.ReadLine()`,
        `$passWord = [Console]::In.ReadLine()`,
        `$cred = $null`,
        `if ($userName -and $passWord) {`,
        `  $sec = ConvertTo-SecureString $passWord -AsPlainText -Force`,
        `  $cred = New-Object System.Management.Automation.PSCredential($userName, $sec)`,
        `}`,
        `try {`,
        `  $s = if ($cred) { New-CimSession -ComputerName $hostName -Credential $cred -ErrorAction Stop -OperationTimeoutSec 15 } else { New-CimSession -ComputerName $hostName -ErrorAction Stop -OperationTimeoutSec 15 }`,
        `  Write-Output '===MODE===CIM'`,
        `} catch {`,
        `  try {`,
        `    $s = if ($cred) { New-CimSession -ComputerName $hostName -Credential $cred -ErrorAction Stop -OperationTimeoutSec 15 -SessionOption (New-CimSessionOption -Protocol Dcom) } else { New-CimSession -ComputerName $hostName -ErrorAction Stop -OperationTimeoutSec 15 -SessionOption (New-CimSessionOption -Protocol Dcom) }`,
        `    Write-Output '===MODE===DCOM'`,
        `  } catch {`,
        `    Write-Output ('ERROR: ' + $_.Exception.Message)`,
        `    exit 1`,
        `  }`,
        `}`,
        `$cpu = Get-CimInstance -CimSession $s Win32_Processor | Select-Object Name,NumberOfLogicalProcessors,LoadPercentage`,
        `$osObj = Get-CimInstance -CimSession $s Win32_OperatingSystem`,
        `$disk = Get-CimInstance -CimSession $s Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace`,
        `Remove-CimSession $s`,
        `$upSec = if ($osObj.LastBootUpTime) { [int]((Get-Date) - $osObj.LastBootUpTime).TotalSeconds } else { 0 }`,
        `Write-Output '===CPU==='; $cpu | ConvertTo-Csv -NoTypeInformation`,
        `Write-Output '===MEM==='; $osObj | Select-Object TotalVisibleMemorySize,FreePhysicalMemory | ConvertTo-Csv -NoTypeInformation`,
        `Write-Output '===DISK==='; $disk | ConvertTo-Csv -NoTypeInformation`,
        `Write-Output '===OS==='; $osObj | Select-Object Caption,Version | ConvertTo-Csv -NoTypeInformation`,
        `Write-Output '===HOSTNAME==='; Write-Output $osObj.CSName`,
        `Write-Output '===UPTIME==='; Write-Output $upSec`,
      ].join('\n');

      const ps = spawn('powershell', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-Command', psScript
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 45000,
        windowsHide: true,
      });

      let stdout = '';
      let stderr = '';
      let done = false;

      ps.stdin.on('error', () => {});
      ps.stdout.setEncoding('utf8');
      ps.stdout.on('data', (chunk) => { stdout += chunk; });

      ps.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

      const cleanup = () => {
        if (done) return;
        done = true;
        try { ps.kill(); } catch {}
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('WMI: 采集超时'));
      }, 50000);

      ps.on('error', (err) => {
        cleanup();
        clearTimeout(timer);
        reject(new Error(`WMI: ${err.message}`));
      });

      ps.on('close', (code) => {
        clearTimeout(timer);
        if (done) return;
        done = true;

        if (code !== 0) {
          let cleanMsg = 'Windows远程管理连接失败';
          const errMatch = (stderr || stdout).match(/(?:ERROR:)\s*(.+)/i);
          if (errMatch) cleanMsg = errMatch[1].trim();
          else {
            const lines = stderr.split('\n').filter(l => l.trim().length > 5);
            if (lines.length > 0) cleanMsg = lines[0].trim();
          }
          reject(new Error(`WMI: ${cleanMsg}`));
          return;
        }

        try {
          resolve(parseWMICollect(stdout, host));
        } catch (e) {
          reject(new Error(`WMI: ${e.message}`));
        }
      });

      const cleanLine = (v) => String(v || '').replace(/[\r\n]/g, '');
      ps.stdin.write(cleanLine(host) + '\n');
      ps.stdin.write(cleanLine(username) + '\n');
      ps.stdin.write(cleanLine(password) + '\n');
      ps.stdin.end();
    } catch (e) {
      reject(new Error(`WMI: ${e.message}`));
    }
  });
}

function parseWMICollect(output, host) {
  const result = {
    cpu: { model: '', cores: 0, usagePercent: 0 },
    memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '', usedFormatted: '', freeFormatted: '' },
    disks: [],
    uptime: { seconds: 0, days: 0, hours: 0, minutes: 0, label: '' },
    hostname: host,
    osName: '',
  };

  const lines = output.split('\n');
  let section = '';
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('===') && t.endsWith('===')) { section = t.replace(/=/g, '').trim().toLowerCase(); continue; }
    if (t.startsWith('ERROR:')) { result.error = t; continue; }
    if (!t || t.startsWith('"') === false && t.includes('"')) continue;
    // Skip CSV headers
    if (t.includes('NumberOfLogicalProcessors') || t.includes('TotalVisibleMemorySize') || t.includes('FreePhysicalMemory') || t.includes('DeviceID') || t.includes('Size') || t.includes('FreeSpace') || t.includes('Caption') || t.includes('Version') || t.includes('LastBootUpTime')) continue;

    const vals = parseCSVLineSimple(t);
    if (section === 'cpu' && vals.length >= 2) {
      const name = vals[0]?.replace(/^"|"$/g, '') || '';
      if (name && name !== 'Name') {
        result.cpu.model = name;
        result.cpu.cores = parseInt(vals[1]) || 0;
        result.cpu.usagePercent = parseInt(vals[2]) || 0;
      }
    }
    else if (section === 'mem' && vals.length >= 2) {
      const totalKb = parseInt(vals[0]);
      const freeKb = parseInt(vals[1]);
      if (!isNaN(totalKb) && totalKb > 0) {
        const total = totalKb * 1024;
        const free = freeKb * 1024;
        const used = total - free;
        result.memory = {
          total, used, free,
          percent: Math.round((used / total) * 100),
          totalFormatted: fmtBytes(total),
          usedFormatted: fmtBytes(used),
          freeFormatted: fmtBytes(free),
        };
      }
    }
    else if (section === 'disk' && vals.length >= 3) {
      const deviceId = vals[0]?.replace(/^"|"$/g, '') || '';
      const total = parseInt(vals[1]);
      const free = parseInt(vals[2]);
      if (!isNaN(total) && total > 0) {
        const used = total - free;
        result.disks.push({
          drive: deviceId, label: deviceId,
          total, used, free,
          percent: Math.round((used / total) * 100),
          totalFormatted: fmtBytes(total),
          usedFormatted: fmtBytes(used),
          freeFormatted: fmtBytes(free),
        });
      }
    }
    else if (section === 'os' && vals.length >= 2) {
      result.osName = vals[0]?.replace(/^"|"$/g, '') || '';
    }
    else if (section === 'hostname' && t) {
      result.hostname = t;
    }
    else if (section === 'uptime' && t) {
      const seconds = parseInt(t.replace(/^"|"$/g, ''), 10);
      if (!isNaN(seconds) && seconds > 0) {
        result.uptime = {
          seconds,
          days: Math.floor(seconds / 86400),
          hours: Math.floor((seconds % 86400) / 3600),
          minutes: Math.floor((seconds % 3600) / 60),
          label: `${Math.floor(seconds / 86400)}天 ${Math.floor((seconds % 86400) / 3600)}小时 ${Math.floor((seconds % 3600) / 60)}分钟`,
        };
      }
    }
  }
  return result;
}

// ═══════════════════════════════════════════════════════════════
// SNMP Monitor (routers, switches, NAS)
// ═══════════════════════════════════════════════════════════════

function collectViaSNMP(host, community) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let closed = false;
    let session;
    const SNMP_TIMEOUT_MS = 20000;

    // Safe close: guard against double-close. net-snmp's close() triggers
    // cancelRequests(), which re-invokes our pending callbacks with an error;
    // if those callbacks call close() again, the already-closed dgram socket
    // throws ERR_SOCKET_DGRAM_NOT_RUNNING asynchronously (uncaughtException).
    const safeClose = () => {
      if (closed) return;
      closed = true;
      try { if (session) session.close(); } catch {}
    };

    const overallTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      safeClose();
      reject(new Error('SNMP: 采集超时'));
    }, SNMP_TIMEOUT_MS);

    const done = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      if (err) reject(err);
      else resolve(result);
    };

    session = SNMPSession.create(host, community || 'public', {
      port: 161,
      timeout: 8000,
      retries: 2,
      version: 1,
    });

    // Scalar OIDs for basic device info
    const scalarOids = [
      '1.3.6.1.2.1.1.1.0',    // sysDescr
      '1.3.6.1.2.1.1.5.0',    // sysName
      '1.3.6.1.2.1.1.3.0',    // sysUpTime (in hundredths of seconds)
    ];

    session.get(scalarOids, (error, varbinds) => {
      if (error) { safeClose(); done(error); return; }

      const result = {
        hostname: '',
        osName: '',
        uptime: { seconds: 0, label: '' },
        cpu: { model: '', cores: 0, usagePercent: 0 },
        memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '', usedFormatted: '', freeFormatted: '' },
        disks: [],
      };

      for (const v of varbinds) {
        const val = v.value?.toString() || '';
        switch (v.oid) {
          case '1.3.6.1.2.1.1.1.0':
            result.osName = val;
            break;
          case '1.3.6.1.2.1.1.5.0':
            result.hostname = val;
            break;
          case '1.3.6.1.2.1.1.3.0': {
            const hundredths = parseInt(val) || 0;
            const seconds = Math.floor(hundredths / 100);
            result.uptime = {
              seconds,
              days: Math.floor(seconds / 86400),
              hours: Math.floor((seconds % 86400) / 3600),
              minutes: Math.floor((seconds % 3600) / 60),
              label: `${Math.floor(seconds / 86400)}天 ${Math.floor((seconds % 86400) / 3600)}小时 ${Math.floor((seconds % 3600) / 60)}分钟`,
            };
            break;
          }
        }
      }

      // === Phase 2: Get CPU load via hrProcessorLoad ===
      // net-snmp subtree(oid, maxRepetitions, feedCb, doneCb) takes 4 args
      const cpuVarbinds = [];
      session.subtree('1.3.6.1.2.1.25.3.3.1.2', 8, (vbs) => {
        if (Array.isArray(vbs)) cpuVarbinds.push(...vbs);
      }, (walkErr) => {
        try {
          if (!walkErr && cpuVarbinds.length > 0) {
            let totalLoad = 0;
            let cpuCount = 0;
            for (const wv of cpuVarbinds) {
              const load = parseInt(wv.value?.toString() || '0', 10);
              if (!isNaN(load) && load >= 0) {
                totalLoad += load;
                cpuCount++;
              }
            }
            if (cpuCount > 0) {
              result.cpu.cores = cpuCount;
              result.cpu.usagePercent = Math.round(totalLoad / cpuCount);
            }
          }

          // === Phase 3: Get memory/storage via hrStorage ===
          const storageEntries = [];
          session.subtree('1.3.6.1.2.1.25.2.3.1', 8, (vbs) => {
            if (Array.isArray(vbs)) storageEntries.push(...vbs);
          }, (walkErr2) => {
            try {
              safeClose();

              // hrStorageEntry fields:
              // .1 = hrStorageIndex, .2 = hrStorageType, .3 = hrStorageDescr
              // .4 = hrStorageAllocationUnits, .5 = hrStorageSize, .6 = hrStorageUsed
              const storageMap = new Map();

              if (!walkErr2 && storageEntries.length > 0) {
                for (const entry of storageEntries) {
                  const parts = entry.oid.split('.');
                  if (parts.length < 2) continue;
                  const fieldNum = parseInt(parts[parts.length - 2], 10);
                  const idx = parseInt(parts[parts.length - 1], 10);
                  if (isNaN(fieldNum) || isNaN(idx)) continue;

                  if (!storageMap.has(idx)) {
                    storageMap.set(idx, {});
                  }
                  const storage = storageMap.get(idx);
                  const val = entry.value?.toString() || '';

                  if (fieldNum === 2) {
                    // hrStorageType OID: 1.3.6.1.2.1.25.2.1.x
                    const typeParts = val.split('.');
                    storage.type = parseInt(typeParts[typeParts.length - 1], 10) || 0;
                  } else if (fieldNum === 3) {
                    storage.descr = val;
                  } else if (fieldNum === 4) {
                    storage.allocationUnits = parseInt(val, 10) || 0;
                  } else if (fieldNum === 5) {
                    storage.size = parseInt(val, 10) || 0;
                  } else if (fieldNum === 6) {
                    storage.used = parseInt(val, 10) || 0;
                  }
                }
              }

              // RFC 2790 hrStorageType values:
              // 1 = Other, 2 = RAM (hrStorageRam), 3 = VirtualMemory, 4 = FixedDisk, 5 = RemovableDisk, 10 = NetworkDisk
              const diskTypes = new Set([4, 5, 10]);

              for (const [idx, storage] of storageMap) {
                if (!storage.size || !storage.allocationUnits) continue;

                const totalBytes = storage.size * storage.allocationUnits;
                const usedBytes = (storage.used || 0) * storage.allocationUnits;
                const freeBytes = Math.max(totalBytes - usedBytes, 0);

                const type = storage.type || 0;
                const descr = (storage.descr || '').toLowerCase();

                if (descr.includes('virtual') || descr.includes('swap') || descr.includes('cache')) continue;

                if (type === 2) {
                  // Physical RAM (hrStorageRam = .2)
                  result.memory = {
                    total: totalBytes,
                    used: usedBytes,
                    free: freeBytes,
                    percent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0,
                    totalFormatted: fmtBytes(totalBytes),
                    usedFormatted: fmtBytes(usedBytes),
                    freeFormatted: fmtBytes(freeBytes),
                  };
                } else if (diskTypes.has(type) && totalBytes > 0) {
                  result.disks.push({
                    drive: storage.descr || `Storage ${idx}`,
                    label: storage.descr || '',
                    total: totalBytes,
                    used: usedBytes,
                    free: freeBytes,
                    percent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0,
                    totalFormatted: fmtBytes(totalBytes),
                    usedFormatted: fmtBytes(usedBytes),
                    freeFormatted: fmtBytes(freeBytes),
                  });
                }
              }

              safeClose();
              done(null, result);
            } catch (e) {
              safeClose();
              done(e);
            }
          });
        } catch (e) {
          safeClose();
          done(e);
        }
      });
    });
  });
}

// ═══════════════════════════════════════════════════════════════
// High-Level API
// ═══════════════════════════════════════════════════════════════

export async function collectMonitoringData(device, config, localInfo) {
  // Map DB fields (snake_case) to camelCase
  const { method, ssh_port: sshPort, username, password, private_key: privateKey, snmp_community: snmpCommunity } = config || {};

  // Fallback: if no per-device SNMP community, try global setting
  let effectiveSnmpCommunity = snmpCommunity;
  if (!effectiveSnmpCommunity) {
    try {
      effectiveSnmpCommunity = getSetting('monitor.snmp_community') || 'public';
    } catch {
      effectiveSnmpCommunity = 'public';
    }
  }

  // For local device, use the local info API directly
  if (device.is_local) {
    return localInfo;
  }

  const sshMethod = () => collectViaSSH(device.ip, sshPort || 22, username, password, privateKey);
  const wmiMethod = () => collectViaWMI(device.ip, username, password);
  const snmpMethod = () => collectViaSNMP(device.ip, effectiveSnmpCommunity);

  switch (method) {
    case 'ssh':
      if (!password && !privateKey && !username) {
        throw new Error('未配置 SSH 凭证：请在"采集配置"中填写用户名和密码（或私钥）');
      }
      return await sshMethod();
    case 'wmi':
      return await wmiMethod();
    case 'snmp':
      return await snmpMethod();
    default: {
      // Smart auto-detect: try methods in parallel with a short timeout per method,
      // preferring SSH for known Linux devices, SNMP for routers/NAS, WMI for Windows
      const osHint = (device.os || '').toLowerCase();
      const vendorHint = (device.vendor || '').toLowerCase();
      const typeHint = (device.device_type || '').toLowerCase();

      const isLikelyLinux = osHint.includes('linux') || vendorHint.includes('raspberry') || vendorHint.includes('synology');
      const isLikelyNetwork = typeHint.includes('router') || typeHint.includes('switch') || vendorHint.includes('tp-link') || vendorHint.includes('cisco');
      const isLikelyWindows = osHint.includes('windows') || vendorHint.includes('microsoft');

      // Build a prioritized list of methods to try sequentially
      const attempts = [];

      if (isLikelyLinux) {
        attempts.push({ name: 'SSH', fn: sshMethod });
        attempts.push({ name: 'SNMP', fn: snmpMethod });
      } else if (isLikelyNetwork) {
        attempts.push({ name: 'SNMP', fn: snmpMethod });
        attempts.push({ name: 'SSH', fn: sshMethod });
      } else if (isLikelyWindows) {
        attempts.push({ name: 'WMI', fn: wmiMethod });
        attempts.push({ name: 'SNMP', fn: snmpMethod });
      } else {
        // Unknown type: parallel try SSH and SNMP (the most common), WMI last
        attempts.push({ name: 'SSH', fn: sshMethod });
        attempts.push({ name: 'SNMP', fn: snmpMethod });
        attempts.push({ name: 'WMI', fn: wmiMethod });
      }

      const errors = [];
      for (const { name, fn } of attempts) {
        try {
          const result = await fn();
          if (result && (
            (result.cpu && (result.cpu.usagePercent > 0 || result.cpu.model)) ||
            (result.memory && result.memory.total > 0) ||
            (result.disks && result.disks.length > 0) ||
            (result.osName && result.osName !== 'Unknown')
          )) {
            return result;
          }
          errors.push(`${name}: 返回数据不完整`);
        } catch (e) {
          errors.push(`${name}: ${e.message}`);
        }
      }

      // All methods failed — return passive identification data instead of throwing
      const devTypeHint = (device.device_type || '').toLowerCase();
      const isPassiveDevice = ['phone', 'tablet', 'watch', 'smart', 'gaming', 'iot'].includes(devTypeHint);

      const passiveResult = {
        cpu: { model: '', cores: 0, usagePercent: 0 },
        memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '', usedFormatted: '', freeFormatted: '' },
        disks: [],
        uptime: { seconds: 0, label: '' },
        hostname: device.hostname || device.ip,
        osName: device.os_info || device.os || (isPassiveDevice ? devTypeHint : 'Unknown'),
        os: { name: device.os_info || device.os || 'Unknown', hostname: device.hostname || '' },
        _passive: true,
        _source: 'passive',
        _confidence: isPassiveDevice ? 'high' : 'low',
        _hint: isPassiveDevice
          ? '移动/智能设备，被动识别完成（无需远程采集）'
          : '远程采集失败。请确认设备已开启 SSH/WMI/SNMP 服务，或进入设置配置凭证。SSH→Linux/macOS; WMI→Windows; SNMP→路由器/NAS',
      };
      return passiveResult;
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════

function fmtBytes(b) {
  const tb = b / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${tb.toFixed(2)} TB`;
  const gb = b / (1024 * 1024 * 1024);
  return `${gb.toFixed(1)} GB`;
}

function parseCSVLineSimple(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (ch === ',' && !inQuotes) { result.push(current); current = ''; continue; }
    if (ch === '\r') continue;
    current += ch;
  }
  if (current) result.push(current);
  return result;
}

export { collectViaSSH, collectViaWMI, collectViaSNMP, parseSSHOutput, parseWMICollect };
