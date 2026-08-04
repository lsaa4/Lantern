import { spawn } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getSetting } from './settings.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..', '..');
const PYTHON_PATH = join(PROJECT_ROOT, 'runtime', 'python', 'python.exe');
const SCRIPT_PATH = join(PROJECT_ROOT, 'backend', 'scripts', 'advanced_scan.py');

function boolSetting(key, defaultVal = false) {
  try {
    const v = getSetting(key);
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
    if (boolSetting('identify.mdns')) args.push('--mdns');
    if (boolSetting('identify.ssdp')) args.push('--ssdp');
    if (boolSetting('identify.netbios')) args.push('--netbios');
    if (boolSetting('identify.http_grab')) args.push('--http');
    if (boolSetting('identify.portscan', true)) args.push('--portscan');

    if (boolSetting('scan.ipv6')) args.push('--ipv6');

    try {
      const customPorts = getSetting('scan.custom_ports');
      if (Array.isArray(customPorts) && customPorts.length > 0) {
        const portStr = customPorts.map(p => `${p.port}:${p.service}`).join(',');
        if (portStr) args.push('--extra-ports', portStr);
      }
    } catch {}

    try {
      const pyConc = getSetting('scan.python_enrich_concurrency');
      if (pyConc) args.push('--enrich-concurrency', String(pyConc));
    } catch {}

    const timeoutMs = Math.max(180000, subnets.length * 120000);
    const proc = spawn(PYTHON_PATH, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });

    const devices = [];
    let stderrBuf = '';

    const timeoutTimer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Python scanner timeout (${timeoutMs / 1000}s)`));
    }, timeoutMs);

    proc.stdout.setEncoding('utf8');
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

    proc.stderr.on('data', (chunk) => { stderrBuf += chunk; });

    proc.on('close', (code) => {
      clearTimeout(timeoutTimer);
      if (lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim());
          if (evt.ip != null && evt.ip !== '0.0.0.0' && evt.type !== 'progress' && evt.type !== 'summary') devices.push(evt);
        } catch {}
      }
      if (code === 0) {
        resolve({ devices, stderr: stderrBuf });
      } else {
        reject(new Error(`Python scanner exited code ${code}: ${stderrBuf.slice(0, 300)}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutTimer);
      reject(new Error(`Python scanner spawn failed: ${err.message}`));
    });
  });
}

/**
 * Run Python network diagnostics for a specific IP.
 */
export function runNetworkDiag(ip, options = {}) {
  return new Promise((resolve, reject) => {
    const diagScript = join(PROJECT_ROOT, 'backend', 'scripts', 'network_diag.py');
    const args = [diagScript, '--ip', ip];

    if (options.trace) args.push('--trace');
    if (options.dns) args.push('--dns');
    if (options.ports) args.push('--ports');
    if (options.pingCount) args.push('--ping-count', String(options.pingCount));
    if (options.timeout) args.push('--timeout', String(options.timeout));

    const proc = spawn(PYTHON_PATH, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk) => { stdout += chunk; });
    proc.stderr.on('data', (chunk) => { stderr += chunk; });

    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Network diagnostics timeout'));
    }, 60000);

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        try {
          resolve(JSON.parse(stdout.trim()));
        } catch {
          resolve({ raw: stdout.trim(), stderr });
        }
      } else {
        reject(new Error(`Diag exited code ${code}: ${stderr.slice(0, 300)}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Diag spawn failed: ${err.message}`));
    });
  });
}
