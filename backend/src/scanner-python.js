import { spawn } from 'child_process';
import { join } from 'path';
import { getSetting } from './settings.js';
import { PROJECT_ROOT, resolvePythonPath, killProcessTree, isValidHost } from './net-guard.js';

const SCRIPT_PATH = join(PROJECT_ROOT, 'backend', 'scripts', 'advanced_scan.py');
const MAX_STDERR = 64 * 1024;

function boolSetting(key, defaultVal = false) {
  try {
    const v = getSetting(key);
    if (v === null || v === undefined) return defaultVal;
    return v === 'true' || v === true;
  } catch {
    return defaultVal;
  }
}

/**
 * Run the Python advanced scanner.
 * Same interface as runScan() in scanner-client.js.
 * Returns { devices, stderr }.
 */
export function runPythonScan(options = {}) {
  return new Promise((resolve, reject) => {
    const pythonPath = resolvePythonPath();
    const args = [SCRIPT_PATH];

    const subnets = options.subnets
      ? options.subnets
      : (options.subnet ? [options.subnet] : []);
    if (subnets.length > 0) {
      args.push('--subnet', subnets.join(','));
    }

    args.push('--concurrency', String(options.concurrency || 200));
    args.push('--icmp-timeout', String(options.icmpTimeout || 2000));

    if (boolSetting('identify.snmp', true)) args.push('--snmp');
    if (boolSetting('identify.mdns', false)) args.push('--mdns');
    if (boolSetting('identify.ssdp', false)) args.push('--ssdp');
    if (boolSetting('identify.netbios', false)) args.push('--netbios');
    if (boolSetting('identify.http_grab', false)) args.push('--http');
    if (boolSetting('identify.portscan', true)) args.push('--portscan');
    if (boolSetting('scan.ipv6', false)) args.push('--ipv6');

    try {
      const customPorts = getSetting('scan.custom_ports');
      if (Array.isArray(customPorts) && customPorts.length > 0) {
        const portStr = customPorts
          .filter(p => p && Number.isInteger(Number(p.port)) && Number(p.port) >= 1 && Number(p.port) <= 65535)
          .map(p => `${p.port}:${String(p.service || 'custom').replace(/[,:]/g, '')}`)
          .join(',');
        if (portStr) args.push('--extra-ports', portStr);
      }
    } catch {}

    try {
      const pyConc = parseInt(getSetting('scan.python_enrich_concurrency'), 10);
      if (Number.isInteger(pyConc) && pyConc > 0) {
        args.push('--enrich-concurrency', String(Math.min(pyConc, 200)));
      }
    } catch {}

    const timeoutMs = Math.max(180000, subnets.length * 120000);
    const proc = spawn(pythonPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    const devices = [];
    let stderrBuf = '';
    let settled = false;

    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (err) reject(err);
      else resolve(res);
    };

    const timeoutTimer = setTimeout(() => {
      killProcessTree(proc);
      finish(new Error(`Python scanner timeout (${timeoutMs / 1000}s)`));
    }, timeoutMs);

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    let lineBuf = '';
    proc.stdout.on('data', (chunk) => {
      lineBuf += chunk;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const evt = JSON.parse(trimmed);
          if (evt.ip != null && evt.ip !== '0.0.0.0' && evt.type !== 'progress' && evt.type !== 'summary') {
            devices.push(evt);
          }
        } catch {}
      }
    });

    proc.stderr.on('data', (chunk) => {
      if (stderrBuf.length < MAX_STDERR) stderrBuf += chunk.slice(0, MAX_STDERR - stderrBuf.length);
    });

    proc.on('close', (code) => {
      if (lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim());
          if (evt.ip != null && evt.ip !== '0.0.0.0' && evt.type !== 'progress' && evt.type !== 'summary') devices.push(evt);
        } catch {}
      }
      if (code === 0) {
        finish(null, { devices, stderr: stderrBuf });
      } else {
        finish(new Error(`Python scanner exited code ${code}: ${stderrBuf.slice(0, 300)}`));
      }
    });

    proc.on('error', (err) => {
      finish(new Error(`Python scanner spawn failed: ${err.message}`));
    });
  });
}

/**
 * Run Python network diagnostics for a specific IP.
 */
export function runNetworkDiag(ip, options = {}) {
  return new Promise((resolve, reject) => {
    if (!isValidHost(ip) || String(ip).startsWith('-')) {
      return reject(new Error('Invalid IP or hostname'));
    }

    const pythonPath = resolvePythonPath();
    const diagScript = join(PROJECT_ROOT, 'backend', 'scripts', 'network_diag.py');
    const args = [diagScript, '--ip', String(ip).trim()];

    if (options.trace) args.push('--trace');
    if (options.dns) args.push('--dns');
    if (options.ports) args.push('--ports');
    if (options.pingCount) args.push('--ping-count', String(Math.min(20, Math.max(1, parseInt(options.pingCount, 10) || 4))));
    if (options.timeout) args.push('--timeout', String(Math.min(10, Math.max(1, parseInt(options.timeout, 10) || 2))));

    const proc = spawn(pythonPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(res);
    };

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => { stdout += chunk; });
    proc.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.slice(0, MAX_STDERR - stderr.length);
    });

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(new Error('Network diagnostics timeout'));
    }, 60000);

    proc.on('close', (code) => {
      if (code === 0) {
        try {
          finish(null, JSON.parse(stdout.trim()));
        } catch {
          finish(null, { raw: stdout.trim(), stderr });
        }
      } else {
        finish(new Error(`Diag exited code ${code}: ${stderr.slice(0, 300)}`));
      }
    });

    proc.on('error', (err) => {
      finish(new Error(`Diag spawn failed: ${err.message}`));
    });
  });
}
