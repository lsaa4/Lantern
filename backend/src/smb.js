// ── SMB Client Wrapper (Windows Native) ───────────────────────
// Uses cmdkey + Node.js fs on UNC paths.
// More reliable than @marsaud/smb2 for modern Windows SMB3 shares.
//
// Replaces @marsaud/smb2 which only supports SMB 2.0.2/2.1
// and fails with STATUS_INVALID_PARAMETER on Windows 10/11 NAS.

import { execSync, spawnSync } from 'child_process';
import fs from 'fs/promises';
import { createReadStream as fsCreateReadStream, createWriteStream as fsCreateWriteStream } from 'fs';
import path from 'path';

// Regex to parse UNC path: \\host\share_name
const UNC_REGEX = /\\\\([^\\]+)\\(.+)$/;

/**
 * Parse a user-supplied UNC path into host and share name.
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
  return {
    host: match[1],
    shareName: match[2],
    uncPath: `\\\\${match[1]}\\${match[2]}`,
  };
}

// ── Connection management ─────────────────────────────────────
const clients = new Map();

function clientKey(uncPath, domain, username) {
  return `${uncPath}||${domain || '.'}||${username}`;
}

function validateHost(host) {
  if (!host || typeof host !== 'string') return false;
  return /^[A-Za-z0-9._-]+$/.test(host);
}

function validateUser(user) {
  if (!user || typeof user !== 'string') return false;
  return /^[A-Za-z0-9._\\-]+$/.test(user);
}

/**
 * Parse and cache a client config. Does NOT connect yet.
 * The actual SMB connection is established in testConnection().
 */
export function getClient({ share, domain = '', username, password }) {
  const { host, shareName, uncPath } = parseUncPath(share);
  const key = clientKey(uncPath, domain, username);

  if (clients.has(key)) return clients.get(key);

  const client = { uncPath, host, shareName, domain, username, password };
  clients.set(key, client);
  return client;
}

/** Close a cached SMB connection: remove stored credentials */
export function disconnectClient({ share, domain = '', username }) {
  let parsed;
  try { parsed = parseUncPath(share); } catch { return; }
  // 无条件尝试删除凭据（不依赖 credCache，防止连接失败路径残留）
  removeCredentials(parsed.host, parsed.shareName);
  const key = clientKey(parsed.uncPath, domain, username);
  if (clients.has(key)) {
    clients.delete(key);
  }
}

// ── Internal: connect via net use with explicit credentials ──
let credCache = new Set();

async function connectWithCredentials(host, shareName, username, password, domain) {
  if (!validateHost(host)) throw new Error(`无效的主机名: "${host}"`);
  if (!validateUser(username)) throw new Error(`无效的用户名: "${username}"`);
  if (domain && !validateUser(domain)) throw new Error(`无效的域: "${domain}"`);
  const uncPath = `\\\\${host}\\${shareName}`;
  if (credCache.has(uncPath)) return;

  const user = username || 'guest';
  const pass = password || '';
  const netUser = domain ? `${domain}\\${user}` : user;

  console.log(`[SMB] Connecting to ${uncPath} as ${netUser}`);

  let result;
  try {
    result = spawnSync('net', ['use', uncPath, `/user:${netUser}`, pass, '/persistent:no'], {
      encoding: 'utf8', timeout: 8000, windowsHide: true,
    });
  } catch (e) {
    result = { stdout: '', stderr: e.message, status: 1 };
  }

  const netOutput = ((result.stdout || '') + (result.stderr || '')).toString().trim();
  console.log(`[SMB] net use: status=${result.status} ${netOutput.slice(0, 200)}`);

  // net use 一旦成功即记录，确保后续 disconnect 能执行 net use /delete
  if (result.status === 0) credCache.add(uncPath);

  try {
    await fs.stat(uncPath);
  } catch (e) {
    console.error(`[SMB] stat failed for ${uncPath}: ${e.message}`);
    // 会话已建立但不可访问：主动清理凭据，防止残留
    if (result.status === 0) removeCredentials(host, shareName);
    throw new Error(`无法访问共享 "${uncPath}": ${e.message || e.code || '未知错误'}`);
  }

  console.log(`[SMB] Connected: ${uncPath}`);
  credCache.add(uncPath);
}

function removeCredentials(host, shareName) {
  const uncPath = shareName ? `\\\\${host}\\${shareName}` : `\\\\${host}`;
  try {
    spawnSync('net', ['use', uncPath, '/delete', '/y'], {
      encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
  } catch {}
  credCache.delete(uncPath);
}

// ── Path helpers ──────────────────────────────────────────────
// 防路径穿越：规范化后必须仍位于共享根（client.uncPath）之下，
// 拒绝 .. 逃逸、绝对路径、盘符与 UNC 直通。
function fullPath(client, filePath = '') {
  const p = (filePath || '').replace(/\//g, '\\').replace(/^\\+/, '');
  if (!p) return client.uncPath;
  const joined = path.join(client.uncPath, p);
  const rootNorm = client.uncPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const joinedNorm = joined.replace(/\\/g, '/').toLowerCase();
  if (joinedNorm !== rootNorm && !joinedNorm.startsWith(rootNorm + '/')) {
    throw new Error('非法路径：不允许访问共享根之外的路径');
  }
  return joined;
}

// ── File entry mapper ─────────────────────────────────────────
function mapEntry(dirAbs, entry, relParent = '') {
  const isDir = entry.isDirectory();
  const relPath = relParent
    ? `${relParent.replace(/\\/g, '/')}/${entry.name}`
    : entry.name;
  return {
    id: Buffer.from(relPath).toString('base64'),
    name: entry.name,
    type: isDir ? 'folder' : 'file',
    size: 0,
    modified: '',
    ext: isDir ? '' : (entry.name.includes('.') ? entry.name.split('.').pop().toLowerCase() : ''),
  };
}

// ── Operations ────────────────────────────────────────────────

/** Test + establish connection: store credentials + verify share access */
export async function testConnection(client) {
  await connectWithCredentials(client.host, client.shareName, client.username, client.password, client.domain);
  return true;
}

/** List directory contents (relative to share root) */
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

/** Get stat for a single file (relative to share root) */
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

/** Create a directory (relative to share root) */
export async function createDirectory(client, parentPath, name) {
  if (typeof name !== 'string' || !name || /[\\/]|\.\./.test(name)) {
    throw new Error('非法的目录名');
  }
  const fp = fullPath(client, parentPath ? `${parentPath}\\${name}` : name);
  await fs.mkdir(fp, { recursive: true });
  return await getStat(client, parentPath ? `${parentPath}\\${name}` : name);
}

/** Rename a file/directory */
export async function renameEntry(client, oldPath, newName) {
  if (typeof newName !== 'string' || !newName || /[\\/]|\.\./.test(newName)) {
    throw new Error('非法的新名称');
  }
  const oldFp = fullPath(client, oldPath);
  const parentDir = path.dirname(oldFp);
  await fs.rename(oldFp, path.join(parentDir, newName));
}

/** Delete a file */
export async function deleteFile(client, filePath) {
  await fs.unlink(fullPath(client, filePath));
}

/** Delete a directory recursively */
export async function deleteDirectory(client, dirPath) {
  await fs.rm(fullPath(client, dirPath), { recursive: true, force: true });
}

/** Create a readable stream for a file */
export function createReadStream(client, filePath, options = {}) {
  return fsCreateReadStream(fullPath(client, filePath), options);
}

/** Create a writable stream for a file */
export function createWriteStream(client, filePath) {
  return fsCreateWriteStream(fullPath(client, filePath));
}

/**
 * Low-level stat (returns fs.Stats).
 * Used by routes/smb.js for file size, isDirectory, etc.
 */
export async function stat(client, filePath) {
  return await fs.stat(fullPath(client, filePath));
}
