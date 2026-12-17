// ── SMB Client Wrapper (Windows Native) ───────────────────────
// Uses net use + Node.js fs on UNC paths for modern Windows SMB3 shares.

import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs/promises';
import { createReadStream as fsCreateReadStream, createWriteStream as fsCreateWriteStream } from 'fs';
import path from 'path';
import { isValidHost, isDangerousHost } from './net-guard.js';

// Regex to parse UNC path: \\host\share_name (single share segment only)
const UNC_REGEX = /^\\\\([^\\]+)\\([^\\]+)$/;

/**
 * Parse a user-supplied UNC path into host and single share name.
 * Accepts: \\host\share, //host/share, smb://host/share, host/share
 */
function parseUncPath(input) {
  if (!input || typeof input !== 'string') {
    throw new Error('SMB 地址不能为空');
  }
  let normalized = input.trim()
    .replace(/^smb:\/\//i, '')
    .replace(/\//g, '\\')
    .replace(/\\+$/, '');
  if (!normalized.startsWith('\\\\')) {
    normalized = '\\\\' + normalized;
  }
  const match = normalized.match(UNC_REGEX);
  if (!match) {
    throw new Error(
      `无法解析 SMB 地址 "${input}"。\n请使用格式：\\\\服务器IP或主机名\\共享名`
    );
  }
  const host = match[1];
  const shareName = match[2];
  if (!validateHost(host)) {
    throw new Error(`无效或不允许的 SMB 主机名: "${host}"`);
  }
  if (!validateShareName(shareName)) {
    throw new Error(`无效或不允许的 SMB 共享名: "${shareName}"`);
  }
  return {
    host,
    shareName,
    uncPath: `\\\\${host}\\${shareName}`,
  };
}

// ── Connection management ─────────────────────────────────────
const clients = new Map();

function clientKey(uncPath, domain, username) {
  return `${uncPath.toLowerCase()}||${(domain || '.').toLowerCase()}||${(username || '').toLowerCase()}`;
}

function validateHost(host) {
  if (!host || typeof host !== 'string') return false;
  if (!isValidHost(host)) return false;
  // Block '.' (Win32 device namespace \\.\C:\), '..', loopback (127.*, localhost, ::1), and metadata
  if (isDangerousHost(host, { allowLoopback: false })) return false;
  return true;
}

function validateShareName(shareName) {
  if (!shareName || typeof shareName !== 'string') return false;
  if (shareName === '.' || shareName === '..') return false;
  // Block path separators, colons (drive letters), traversal, control chars, and Windows hidden admin shares (C$, ADMIN$, IPC$)
  if (/[\\/:*?"<>|\r\n\0]/.test(shareName)) return false;
  if (shareName.includes('..')) return false;
  if (/^(?:[A-Za-z]\$|ADMIN\$|IPC\$|PRINT\$)$/i.test(shareName)) return false;
  return true;
}

function validateUser(user) {
  if (!user || typeof user !== 'string') return false;
  // Allow domain\user, UPN/Microsoft accounts (user@outlook.com), spaces
  if (/[\r\n\0"&|<>^]/.test(user)) return false;
  return /^[A-Za-z0-9._\\@ -]+$/.test(user);
}

/**
 * Parse and cache a client config. Updates stored password if changed.
 */
export function getClient({ share, domain = '', username, password }) {
  const { host, shareName, uncPath } = parseUncPath(share);
  const key = clientKey(uncPath, domain, username);

  const client = { uncPath, host, shareName, domain, username, password };
  clients.set(key, client);
  return client;
}

/** Close a cached SMB connection: remove stored credentials */
export function disconnectClient({ share, domain = '', username }) {
  let parsed;
  try { parsed = parseUncPath(share); } catch { return; }
  removeCredentials(parsed.host, parsed.shareName);
  const key = clientKey(parsed.uncPath, domain, username);
  clients.delete(key);
}

// ── Internal: connect via net use with explicit credentials ──
// Keyed by uncPath -> credential signature (never bypass auth with wrong password)
const credCache = new Map();

function credSignature(domain, user, pass) {
  return crypto.createHash('sha256').update(`${domain || '.'}\0${user}\0${pass}`).digest('hex');
}

async function connectWithCredentials(host, shareName, username, password, domain) {
  if (process.platform !== 'win32') {
    throw new Error('当前平台不支持 Windows 原生 SMB 挂载（Linux/Docker 请将 NAS 共享挂载到容器目录后通过本地文件管理访问）');
  }
  if (!validateHost(host)) throw new Error(`无效或不允许的主机名: "${host}"`);
  if (!validateShareName(shareName)) throw new Error(`无效或不允许的共享名: "${shareName}"`);

  const user = (username && String(username).trim()) || 'guest';
  if (!validateUser(user)) throw new Error(`无效的用户名: "${user}"`);
  if (domain && !validateUser(domain)) throw new Error(`无效的域: "${domain}"`);

  const pass = password != null ? String(password) : '';
  const uncPath = `\\\\${host}\\${shareName}`;
  const sig = credSignature(domain, user, pass);

  if (credCache.get(uncPath.toLowerCase()) === sig) {
    try {
      await fs.stat(uncPath);
      return;
    } catch {
      credCache.delete(uncPath.toLowerCase());
    }
  }

  const netUser = domain ? `${domain}\\${user}` : user;
  console.log(`[SMB] Connecting to ${uncPath} as ${netUser}`);

  let result;
  try {
    // Avoid net.exe CLI flag interpretation when password starts with '/' or equals '*'
    if (pass.startsWith('/') || pass === '*') {
      const psScript = [
        `$u = [Console]::In.ReadLine()`,
        `$p = [Console]::In.ReadLine()`,
        `$sec = ConvertTo-SecureString $p -AsPlainText -Force`,
        `$cred = New-Object System.Management.Automation.PSCredential($u, $sec)`,
        `New-SmbMapping -RemotePath $env:LANTERN_SMB_PATH -UserName $u -Password $p -Persistent $false | Out-Null`,
      ].join('; ');
      result = spawnSync('powershell', ['-NoProfile', '-Command', psScript], {
        input: `${netUser}\n${pass}\n`,
        env: { ...process.env, LANTERN_SMB_PATH: uncPath },
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
      });
    } else {
      result = spawnSync('net', ['use', uncPath, `/user:${netUser}`, pass, '/persistent:no'], {
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
      });
    }
  } catch (e) {
    result = { stdout: '', stderr: e.message, status: 1 };
  }

  const netOutput = ((result.stdout || '') + ' ' + (result.stderr || '')).toString().trim();
  console.log(`[SMB] connect status=${result.status} ${netOutput.slice(0, 200)}`);

  // If existing Windows session conflicts (error 1219), disconnect old mapping and retry once
  if (result.status !== 0 && /1219/.test(netOutput)) {
    removeCredentials(host, shareName);
    result = spawnSync('net', ['use', uncPath, `/user:${netUser}`, pass, '/persistent:no'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    });
  }

  // Never silently bypass failed authentication
  if (result.status !== 0) {
    const errText = ((result.stderr || '') + ' ' + (result.stdout || '')).trim().slice(0, 200);
    throw new Error(`SMB 认证或连接失败: ${errText || `exit ${result.status}`}`);
  }

  credCache.set(uncPath.toLowerCase(), sig);

  try {
    await fs.stat(uncPath);
  } catch (e) {
    console.error(`[SMB] stat failed for ${uncPath}: ${e.message}`);
    removeCredentials(host, shareName);
    throw new Error(`无法访问共享 "${uncPath}": ${e.message || e.code || '未知错误'}`);
  }

  console.log(`[SMB] Connected: ${uncPath}`);
}

function removeCredentials(host, shareName) {
  const uncPath = shareName ? `\\\\${host}\\${shareName}` : `\\\\${host}`;
  if (process.platform === 'win32') {
    try {
      spawnSync('net', ['use', uncPath, '/delete', '/y'], {
        encoding: 'utf8', timeout: 5000, windowsHide: true,
      });
    } catch {}
  }
  credCache.delete(uncPath.toLowerCase());
}

// ── Path helpers ──────────────────────────────────────────────
function fullPath(client, filePath = '') {
  const p = (filePath || '').replace(/\//g, '\\').replace(/^\\+/, '');
  if (!p || p === '.') return client.uncPath;
  const joined = path.join(client.uncPath, p);
  const rootNorm = client.uncPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const joinedNorm = joined.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (joinedNorm !== rootNorm && !joinedNorm.startsWith(rootNorm + '/')) {
    throw new Error('非法路径：不允许访问共享根之外的路径');
  }
  return joined;
}

function isShareRoot(client, resolvedPath) {
  const rootNorm = client.uncPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const targetNorm = resolvedPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return targetNorm === rootNorm;
}

// ── File entry mapper ─────────────────────────────────────────
function mapEntry(dirAbs, entry, relParent = '') {
  const isDir = entry.isDirectory();
  const relPath = relParent
    ? `${relParent.replace(/\\/g, '/')}/${entry.name}`
    : entry.name;
  return {
    id: Buffer.from(relPath, 'utf8').toString('base64'),
    name: entry.name,
    type: isDir ? 'folder' : 'file',
    size: 0,
    modified: '',
    ext: isDir ? '' : (entry.name.includes('.') ? entry.name.split('.').pop().toLowerCase() : ''),
  };
}

// ── Operations ────────────────────────────────────────────────

export async function testConnection(client) {
  await connectWithCredentials(client.host, client.shareName, client.username, client.password, client.domain);
  return true;
}

export async function listDirectory(client, dirPath = '') {
  const dir = fullPath(client, dirPath);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const mapped = entries
    .filter(e => e.name !== '.' && e.name !== '..')
    .map(e => mapEntry(dir, e, dirPath));

  await Promise.all(mapped.map(async (entry) => {
    try {
      const st = await fs.stat(path.join(dir, entry.name));
      entry.size = st.size;
      entry.modified = st.mtime.toISOString();
    } catch {}
  }));

  mapped.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  });
  return mapped;
}

export async function getStat(client, filePath) {
  const fp = fullPath(client, filePath);
  const st = await fs.stat(fp);
  const name = path.basename(fp);
  return {
    name,
    type: st.isDirectory() ? 'folder' : 'file',
    size: st.size,
    modified: st.mtime.toISOString(),
    ext: st.isDirectory() ? '' : (name.includes('.') ? name.split('.').pop().toLowerCase() : ''),
  };
}

export async function createDirectory(client, parentPath, name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/]|\.\./.test(name)) {
    throw new Error('非法的目录名');
  }
  const rel = parentPath ? `${parentPath}\\${name}` : name;
  const fp = fullPath(client, rel);
  await fs.mkdir(fp, { recursive: true });
  return await getStat(client, rel);
}

export async function renameEntry(client, oldPath, newName) {
  if (typeof newName !== 'string' || !newName || newName === '.' || newName === '..' || /[\\/]|\.\./.test(newName)) {
    throw new Error('非法的新名称');
  }
  const oldFp = fullPath(client, oldPath);
  if (isShareRoot(client, oldFp)) {
    throw new Error('非法路径：不能重命名共享根目录');
  }
  const parentDir = path.dirname(oldFp);
  await fs.rename(oldFp, path.join(parentDir, newName));
}

export async function deleteFile(client, filePath) {
  const target = fullPath(client, filePath);
  if (isShareRoot(client, target)) {
    throw new Error('非法路径：不能删除共享根目录');
  }
  await fs.unlink(target);
}

export async function deleteDirectory(client, dirPath) {
  const target = fullPath(client, dirPath);
  if (isShareRoot(client, target)) {
    throw new Error('非法路径：不能删除共享根目录');
  }
  await fs.rm(target, { recursive: true, force: true });
}

export function createReadStream(client, filePath, options = {}) {
  return fsCreateReadStream(fullPath(client, filePath), options);
}

export function createWriteStream(client, filePath) {
  return fsCreateWriteStream(fullPath(client, filePath));
}

export async function stat(client, filePath) {
  return await fs.stat(fullPath(client, filePath));
}
