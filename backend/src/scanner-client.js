import { spawn } from 'child_process';
import { getSetting } from './settings.js';
import { resolveScannerPath, killProcessTree } from './net-guard.js';

const SCANNER_PATH = resolveScannerPath();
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

    const timeoutMs = Math.max(120000, subnets.length * 90000);
    const proc = spawn(SCANNER_PATH, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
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
      finish(new Error(`Scanner timeout (${timeoutMs / 1000}s)`));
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
        finish(new Error(`Scanner exited code ${code}: ${stderrBuf.slice(0, 200)}`));
      }
    });

    proc.on('error', (err) => {
      finish(new Error(`Scanner spawn failed: ${err.message}`));
    });
  });
}
