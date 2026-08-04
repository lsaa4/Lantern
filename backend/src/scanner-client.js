import { spawn } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getSetting } from './settings.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCANNER_PATH = join(__dirname, '..', 'bin', 'scanner.exe');

function boolSetting(key, defaultVal = false) {
  try {
    const v = getSetting(key);
    return v === 'true' || v === true;
  } catch {
    return defaultVal;
  }
}

export function runScan(options = {}) {
  return new Promise((resolve, reject) => {
    const args = ['scan'];

    const subnets = options.subnets
      ? options.subnets
      : (options.subnet ? [options.subnet] : []);
    if (subnets.length > 0) {
      args.push('--subnet', subnets.join(','));
    }

    args.push('--concurrency', String(options.concurrency || 200));
    args.push('--icmp-timeout', String(options.icmpTimeout || 2000));

    if (boolSetting('identify.snmp', true)) {
      args.push('--snmp');
    }
    if (boolSetting('identify.mdns')) {
      args.push('--mdns');
    }
    if (boolSetting('identify.ssdp')) {
      args.push('--ssdp');
    }
    if (boolSetting('identify.netbios')) {
      args.push('--netbios');
    }
    if (boolSetting('identify.http_grab')) {
      args.push('--http');
    }
    if (boolSetting('identify.portscan', true)) {
      args.push('--portscan');
    }

    if (boolSetting('scan.ipv6')) {
      args.push('--ipv6');
    }

    try {
      const customPorts = getSetting('scan.custom_ports');
      if (Array.isArray(customPorts) && customPorts.length > 0) {
        const portStr = customPorts.map(p => `${p.port}:${p.service}`).join(',');
        if (portStr) args.push('--extra-ports', portStr);
      }
    } catch {}

    const timeoutMs = Math.max(120000, subnets.length * 90000);
    const proc = spawn(SCANNER_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const devices = [];
    let stderrBuf = '';

    const timeoutTimer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Scanner timeout (${timeoutMs / 1000}s)`));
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
      // Flush remaining buffer
      if (lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim());
          if (evt.ip != null && evt.ip !== '0.0.0.0' && evt.type !== 'progress' && evt.type !== 'summary') devices.push(evt);
        } catch {}
      }
      if (code === 0) {
        resolve({ devices, stderr: stderrBuf });
      } else {
        reject(new Error(`Scanner exited code ${code}: ${stderrBuf.slice(0, 200)}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutTimer);
      reject(new Error(`Scanner spawn failed: ${err.message}`));
    });
  });
}
