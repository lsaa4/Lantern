import net from 'net';
import path from 'path';
import { existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.join(__dirname, '..', '..');

/**
 * Validate a hostname or IP literal (no URL metacharacters, ports, paths, or fragments).
 */
export function isValidHost(host) {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;
  if (/[\s/?#@:\\]/.test(trimmed) && !trimmed.startsWith('[')) {
    // Allow raw IPv6 without brackets
    return net.isIPv6(trimmed);
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return net.isIPv6(trimmed.slice(1, -1));
  }
  if (net.isIP(trimmed)) return true;
  // Standard DNS hostname
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(trimmed);
}

/**
 * Strip optional IPv6 brackets and normalize lowercase.
 */
export function normalizeHost(host) {
  let h = String(host || '').trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  // Strip IPv6 zone id if present
  const pct = h.indexOf('%');
  if (pct !== -1) h = h.slice(0, pct);
  return h;
}

/**
 * Check if host refers to dangerous metadata/unspecified/link-local (and optionally loopback) addresses.
 */
export function isDangerousHost(host, { allowLoopback = false } = {}) {
  const h = normalizeHost(host);
  if (!h) return true;

  // Reject dotted/special non-standard forms or Windows device namespace
  if (h === '.' || h === '..') return true;

  // Unspecified addresses
  if (h === '0.0.0.0' || h === '::' || h === '::ffff:0.0.0.0') return true;

  // Metadata & link-local IPv4 (169.254.0.0/16) and IPv4-mapped IPv6
  if (/^169\.254\./.test(h) || /^::ffff:169\.254\./.test(h) || /^::ffff:a9fe:/i.test(h)) return true;
  if (h === 'metadata.google.internal' || h === 'metadata.goog') return true;

  // IPv6 link-local fe80::/10
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;

  // Loopback checks
  const isLoop =
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    /^127\./.test(h) ||
    h === '::1' ||
    /^::ffff:127\./.test(h) ||
    /^::ffff:7f[0-9a-f]{2}:/i.test(h);

  if (isLoop && !allowLoopback) return true;

  // Reject decimal/hex/octal integer IP encodings (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) return true;

  return false;
}

export function isValidProtocol(protocol) {
  return protocol === 'http' || protocol === 'https';
}

export function parseValidPort(port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) return null;
  return p;
}

/**
 * Normalize an HTTP request path for reverse proxying:
 * - Must start with '/'
 * - Rejects control chars, protocol-relative '//', and traversal escaping prefix
 */
export function normalizeProxyPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) return '/';
  if (/[\r\n\0]/.test(rawPath)) return null;
  if (!rawPath.startsWith('/') || rawPath.startsWith('//')) return null;

  const qIdx = rawPath.indexOf('?');
  const pathname = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
  const query = qIdx === -1 ? '' : rawPath.slice(qIdx);

  // Reject percent-encoded traversal tricks
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('..') || decoded.includes('\\')) return null;

  const normalized = path.posix.normalize(pathname);
  if (!normalized.startsWith('/') || normalized.includes('..')) return null;
  return normalized + query;
}

export function isPathAllowed(normalizedPath, allowedPrefixes) {
  if (!normalizedPath) return false;
  if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) return true;
  const pathname = normalizedPath.split('?')[0];
  return allowedPrefixes.some((prefix) => {
    if (typeof prefix !== 'string' || !prefix) return false;
    const p = prefix.startsWith('/') ? prefix : '/' + prefix;
    return pathname === p || pathname.startsWith(p);
  });
}

/**
 * Kill a child process (and its process tree on Windows) safely.
 */
export function killProcessTree(proc) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === 'win32' && proc.pid) {
      spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], {
        stdio: 'ignore',
        timeout: 3000,
        windowsHide: true,
      });
    } else {
      proc.kill('SIGKILL');
    }
  } catch {
    try { proc.kill(); } catch {}
  }
}

/**
 * Resolve Python binary: env PYTHON_PATH -> bundled runtime -> system python3/python.
 */
export function resolvePythonPath() {
  if (process.env.PYTHON_PATH && existsSync(process.env.PYTHON_PATH)) {
    return process.env.PYTHON_PATH;
  }
  const bundled = process.platform === 'win32'
    ? path.join(PROJECT_ROOT, 'runtime', 'python', 'python.exe')
    : path.join(PROJECT_ROOT, 'runtime', 'python', 'bin', 'python3');
  if (existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? 'python' : 'python3';
}

/**
 * Resolve Go scanner binary cross-platform.
 */
export function resolveScannerPath() {
  const binName = process.platform === 'win32' ? 'scanner.exe' : 'scanner';
  return path.join(PROJECT_ROOT, 'backend', 'bin', binName);
}

/**
 * Resolve ffmpeg/ffprobe binary: env -> bundled runtime -> system PATH.
 */
export function resolveFfmpegBin(name) {
  const envKey = name === 'ffprobe' ? 'FFPROBE_PATH' : 'FFMPEG_PATH';
  if (process.env[envKey] && existsSync(process.env[envKey])) {
    return process.env[envKey];
  }
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const bundled = path.join(PROJECT_ROOT, 'runtime', 'ffmpeg', exe);
  if (existsSync(bundled)) return bundled;
  return exe;
}
