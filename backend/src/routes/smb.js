// ── SMB / Remote NAS Routes (Multi-Mount) ──────────────────────
// Supports connecting to multiple SMB shares simultaneously.
// Each mount gets a unique mountId; operations target a specific mount.

import { Router } from 'express';
import path from 'path';
import {
  getClient, disconnectClient, testConnection,
  listDirectory, createDirectory,
  renameEntry, deleteFile, deleteDirectory,
  createReadStream, createWriteStream, stat,
} from '../smb.js';

const router = Router();

// ── Multi-mount connection store ────────────────────────────
// Shared across login & storage token scopes so /api/media/* can resolve SMB mounts cleanly.
const mountsStore = new Map();
let mountIdCounter = 0;

function getSession() {
  return mountsStore;
}

export function resolveSmbPath(_req, mountId, filePath) {
  if (!mountId) return null;
  const mount = mountsStore.get(mountId);
  if (!mount || !mount.client) return null;
  const relPath = (filePath || '').replace(/\//g, '\\').replace(/^\\+/, '');
  if (!relPath || relPath === '.') return mount.client.uncPath;
  const joined = path.join(mount.client.uncPath, relPath);
  const rootNorm = mount.client.uncPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const joinedNorm = joined.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (joinedNorm !== rootNorm && !joinedNorm.startsWith(rootNorm + '/')) return null;
  return joined;
}

function generateMountId() {
  return `mount_${Date.now()}_${++mountIdCounter}`;
}

function getMount(req) {
  const mountId = req.query.mountId || req.body?.mountId;
  const mounts = getSession();
  if (!mountId) {
    if (mounts.size === 1) {
      return mounts.values().next().value || null;
    }
    return null;
  }
  return mounts.get(mountId) || null;
}

function countMountsForUnc(uncPath) {
  const target = String(uncPath || '').toLowerCase();
  let count = 0;
  for (const m of mountsStore.values()) {
    if (m.client?.uncPath?.toLowerCase() === target) count++;
  }
  return count;
}

// Use 409 (NOT 401) for missing SMB mount so frontend does not log out of Lantern
function sendNotConnected(res) {
  return res.status(409).json({ error: '未连接 SMB，请先配置连接', code: 'SMB_NOT_CONNECTED' });
}

// ── List all mounts ─────────────────────────────────────────
router.get('/mounts', (_req, res) => {
  const list = [];
  for (const [mountId, m] of getSession()) {
    list.push({
      mountId,
      label: m.label,
      share: m.config.share,
      host: m.parsed?.host || '',
      shareName: m.parsed?.shareName || '',
      connectedAt: m.connectedAt,
    });
  }
  res.json({ mounts: list });
});

// ── Connect / configure SMB ─────────────────────────────────
router.post('/connect', async (req, res) => {
  try {
    const { share, username, password, domain = '', label = '' } = req.body || {};
    if (!share) return res.status(400).json({ error: '缺少 SMB 共享地址' });

    console.log(`[SMB] Connect attempt: share="${share}", user="${username || 'guest'}"`);

    const cfg = { share, domain, username: username || 'guest', password: password || '' };
    let client;
    try {
      client = getClient(cfg);
    } catch (err) {
      console.error('[SMB] getClient error:', err.message);
      return res.status(400).json({ error: `SMB 地址格式无效: ${err.message}` });
    }

    try {
      await testConnection(client);
    } catch (err) {
      console.error('[SMB] Connection test failed:', err.message, err.code);
      if (countMountsForUnc(client.uncPath) === 0) disconnectClient(cfg);
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('logon failure') || msg.includes('password') || msg.includes('1326') || msg.includes('denied') || msg.includes('eacces') || msg.includes('eperm'))
        return res.status(403).json({ error: '认证失败：用户名或密码错误' });
      if (msg.includes('not found') || msg.includes('enoent') || msg.includes('bad_network') || (msg.includes('53') && msg.includes('net use')))
        return res.status(404).json({ error: '共享路径不存在或无法访问' });
      if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('etimedout') || msg.includes('econnreset'))
        return res.status(502).json({ error: '无法连接到 NAS，请检查地址和网络' });
      if (msg.includes('不支持 windows 原生 smb'))
        return res.status(501).json({ error: err.message });
      return res.status(500).json({ error: `连接失败: ${err.message}` });
    }

    const mountId = generateMountId();
    const parsed = { host: client.host, shareName: client.shareName };
    const mountLabel = label || parsed.shareName || share;
    getSession().set(mountId, {
      config: cfg,
      client,
      parsed,
      label: mountLabel,
      connectedAt: new Date().toISOString(),
    });

    let files;
    try {
      files = await listDirectory(client, '');
    } catch (e) {
      console.error(`[SMB] listDirectory failed for ${client.uncPath}: ${e.message}`);
      getSession().delete(mountId);
      if (countMountsForUnc(client.uncPath) === 0) disconnectClient(cfg);
      throw e;
    }
    console.log(`[SMB] Connected successfully (${mountId}): ${files.length} files in root`);
    res.json({ success: true, mountId, label: mountLabel, files });
  } catch (e) {
    console.error('[SMB] Unexpected error:', e.stack || e.message);
    res.status(500).json({ error: '连接失败，请查看服务端日志' });
  }
});

// ── Disconnect one or all mounts ────────────────────────────
router.post('/disconnect', (req, res) => {
  const session = getSession();
  const mountId = req.body?.mountId;

  if (mountId) {
    const m = session.get(mountId);
    if (m) {
      session.delete(mountId);
      // Only run net use /delete when no sibling mounts still use the same share
      if (countMountsForUnc(m.client?.uncPath) === 0) {
        disconnectClient(m.config);
      }
    }
    res.json({ success: true });
  } else {
    for (const [, m] of session) {
      disconnectClient(m.config);
    }
    session.clear();
    res.json({ success: true });
  }
});

// ── List directory ──────────────────────────────────────────
router.get('/list', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const dirPath = String(req.query.path || '').replace(/\//g, '\\');
    const files = await listDirectory(m.client, dirPath || '');
    res.json({ path: req.query.path || '', files });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('access denied') || msg.includes('eacces') || msg.includes('eperm'))
      return res.status(403).json({ error: '无权访问此目录' });
    if (msg.includes('not found') || msg.includes('enoent'))
      return res.status(404).json({ error: '目录不存在' });
    if (msg.includes('非法路径'))
      return res.status(400).json({ error: '非法路径' });
    console.error('[SMB] list error:', e.message);
    res.status(500).json({ error: '目录读取失败，请查看服务端日志' });
  }
});

// ── Create directory ────────────────────────────────────────
router.post('/mkdir', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const { parentPath, name } = req.body || {};
    if (!name) return res.status(400).json({ error: '缺少目录名' });

    const entry = await createDirectory(m.client, String(parentPath || '').replace(/\//g, '\\'), name);
    res.json({ success: true, ...entry });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法') || msg.includes('invalid')) return res.status(400).json({ error: '非法目录名' });
    console.error('[SMB] mkdir error:', e.message);
    res.status(500).json({ error: '创建目录失败，请查看服务端日志' });
  }
});

// ── Rename ──────────────────────────────────────────────────
router.post('/rename', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const { filePath, newName } = req.body || {};
    if (!newName) return res.status(400).json({ error: '缺少新名称' });

    await renameEntry(m.client, String(filePath || '').replace(/\//g, '\\'), newName);
    res.json({ success: true });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法') || msg.includes('invalid')) return res.status(400).json({ error: e.message });
    console.error('[SMB] rename error:', e.message);
    res.status(500).json({ error: '重命名失败，请查看服务端日志' });
  }
});

// ── Delete file or directory ────────────────────────────────
router.delete('/delete', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const filePath = String(req.query.path || '').replace(/\//g, '\\').replace(/^\\+|\\+$/g, '');
    if (!filePath || filePath === '.') return res.status(400).json({ error: '不能删除共享根目录' });

    let isDir = false;
    try {
      const st = await stat(m.client, filePath);
      isDir = st.isDirectory();
    } catch (e) {
      if ((e.message || '').includes('非法路径')) return res.status(400).json({ error: '非法路径' });
      return res.status(404).json({ error: '文件或目录不存在' });
    }

    if (isDir) {
      await deleteDirectory(m.client, filePath);
    } else {
      await deleteFile(m.client, filePath);
    }
    res.json({ success: true });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法路径')) return res.status(400).json({ error: e.message });
    console.error('[SMB] delete error:', e.message);
    res.status(500).json({ error: '删除失败，请查看服务端日志' });
  }
});

// ── Write file content (text editing) ──────────────────────
router.post('/write', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const { path: filePath, content } = req.body || {};
    if (!filePath || content === undefined) {
      return res.status(400).json({ error: '缺少文件路径或内容' });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ error: '文件内容必须是文本' });
    }

    const fp = String(filePath).replace(/\//g, '\\');
    const writeStream = createWriteStream(m.client, fp);
    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
      writeStream.end(content, 'utf-8');
    });

    let newSize = 0;
    try {
      const st = await stat(m.client, fp);
      newSize = st.size || 0;
    } catch {}

    console.log(`[SMB] File written: ${fp} (${newSize} bytes)`);
    res.json({ success: true, size: newSize, modified: new Date().toISOString() });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法路径')) return res.status(400).json({ error: '非法路径' });
    console.error('[SMB] Write error:', e.message);
    res.status(500).json({ error: '写入失败，请查看服务端日志' });
  }
});

// ── Upload file ─────────────────────────────────────────────
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1GB

router.post('/upload', async (req, res) => {
  let m = null;
  let fullRelPath = '';
  let partialCreated = false;
  try {
    m = getMount(req);
    if (!m) return sendNotConnected(res);

    const parentPath = String(req.query.path || '').replace(/\//g, '\\').replace(/^\\+|\\+$/g, '');
    const rawFileName = req.headers['x-file-name'];
    if (!rawFileName) return res.status(400).json({ error: '缺少文件名 (X-File-Name header)' });
    let fileName;
    try {
      fileName = decodeURIComponent(String(rawFileName));
    } catch {
      return res.status(400).json({ error: '文件名编码无效' });
    }
    if (!fileName || fileName === '.' || fileName === '..' || fileName.length > 255 || /[\\/\r\n\0]|\.\./.test(fileName)) {
      return res.status(400).json({ error: '非法的文件名' });
    }

    const declaredLen = parseInt(req.headers['content-length'] || '0', 10);
    if (!isNaN(declaredLen) && declaredLen > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: '文件过大（超过 1GB 限制）' });
    }

    fullRelPath = parentPath ? `${parentPath}\\${fileName}` : fileName;
    const writeStream = createWriteStream(m.client, fullRelPath);
    partialCreated = true;
    let bytesWritten = 0;
    let settled = false;

    await new Promise((resolve, reject) => {
      const fail = (err) => {
        if (settled) return;
        settled = true;
        req.unpipe(writeStream);
        writeStream.destroy();
        reject(err);
      };
      writeStream.on('finish', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      writeStream.on('error', fail);
      req.on('data', (chunk) => {
        bytesWritten += chunk.length;
        if (bytesWritten > MAX_UPLOAD_BYTES) {
          req.pause();
          fail(new Error('UPLOAD_TOO_LARGE'));
        }
      });
      req.on('aborted', () => fail(new Error('UPLOAD_ABORTED')));
      req.on('error', fail);
      res.on('close', () => {
        if (!res.writableEnded) fail(new Error('UPLOAD_ABORTED'));
      });
      req.pipe(writeStream);
    });

    partialCreated = false;
    res.json({ success: true, name: fileName, size: bytesWritten });
  } catch (e) {
    if (partialCreated && m && fullRelPath) {
      try { await deleteFile(m.client, fullRelPath); } catch {}
    }
    if (e.message === 'UPLOAD_ABORTED') return;
    console.error('[SMB] Upload error:', e.message);
    if (!res.headersSent) {
      if (e.message === 'UPLOAD_TOO_LARGE') {
        res.status(413).json({ error: '文件过大（超过 1GB 限制）' });
      } else if ((e.message || '').includes('非法路径')) {
        res.status(400).json({ error: '非法路径' });
      } else {
        res.status(500).json({ error: '上传失败，请查看服务端日志' });
      }
    }
  }
});

// ── Download / Stream file (with Range support) ─────────────
const CHUNK_CAP = 16 * 1024 * 1024;

router.get('/read', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const rawPath = String(req.query.path || '');
    const filePath = rawPath.replace(/\//g, '\\');
    if (!filePath) return res.status(400).json({ error: '缺少文件路径' });

    let fileStat;
    try {
      fileStat = await stat(m.client, filePath);
    } catch (e) {
      if ((e.message || '').includes('非法路径')) return res.status(400).json({ error: '非法路径' });
      return res.status(404).json({ error: '文件不存在' });
    }
    if (fileStat.isDirectory()) {
      return res.status(400).json({ error: '不能读取目录' });
    }
    const fileSize = fileStat.size || 0;
    const fileName = filePath.replace(/\\/g, '/').split('/').pop();

    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    const mimeTypes = {
      mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
      avi: 'video/x-msvideo', mov: 'video/quicktime',
      mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
      webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
      pdf: 'application/pdf',
    };
    const mimeType = mimeTypes[ext] || 'application/octet-stream';
    const isDownload = req.query.download === '1';
    const isScriptable = ['svg', 'html', 'htm', 'xml', 'xhtml'].includes(ext);
    const disposition = (isDownload || isScriptable) ? 'attachment' : 'inline';

    const range = req.headers.range;
    if (range) {
      if (fileSize === 0 || range.includes(',')) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }
      const parts = range.replace(/bytes=/i, '').split('-');
      let start, end;
      if (parts[0] === '' && parts[1] !== undefined) {
        const n = parseInt(parts[1], 10);
        if (isNaN(n) || n <= 0) {
          return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        }
        start = Math.max(fileSize - n, 0);
        end = fileSize - 1;
      } else {
        start = parseInt(parts[0], 10);
        const parsedEnd = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : fileSize - 1;
        end = Math.min(parsedEnd, fileSize - 1);
        if (isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || end < start) {
          return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        }
      }

      if (end - start + 1 > CHUNK_CAP) {
        end = start + CHUNK_CAP - 1;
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
        'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, Content-Type',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      });

      const readStream = createReadStream(m.client, filePath, { start, end });
      res.on('close', () => readStream.destroy());
      readStream.on('error', (err) => {
        console.error('[SMB] Range stream error:', err.message);
        if (!res.headersSent) res.status(500).json({ error: '读取文件失败' });
        else res.destroy();
      });
      readStream.pipe(res);
      return;
    }

    res.set({
      'Content-Type': mimeType,
      'Content-Disposition': `${disposition}; filename="${encodeURIComponent(fileName)}"`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fileSize),
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length, Content-Type',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    const readStream = createReadStream(m.client, filePath);
    res.on('close', () => readStream.destroy());
    readStream.on('error', (err) => {
      console.error('[SMB] Read stream error:', err.message);
      if (!res.headersSent) res.status(500).json({ error: '读取文件失败' });
      else res.destroy();
    });
    readStream.pipe(res);
  } catch (e) {
    console.error(`[SMB] read uncaught error: ${e.message}`);
    if (!res.headersSent) res.status(500).json({ error: '读取文件失败，请查看服务端日志' });
  }
});

// ── Video streaming info ────────────────────────────────────
router.get('/info', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return sendNotConnected(res);

    const filePath = String(req.query.path || '').replace(/\//g, '\\');
    const fileStat = await stat(m.client, filePath);
    const name = filePath.replace(/\\/g, '/').split('/').pop();
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const mimeTypes = {
      mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
      avi: 'video/x-msvideo', mov: 'video/quicktime',
    };
    res.json({
      name,
      size: fileStat.size || 0,
      mimeType: mimeTypes[ext] || 'application/octet-stream',
      supportsRange: true,
    });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法路径')) return res.status(400).json({ error: '非法路径' });
    console.error('[SMB] info error:', e.message);
    res.status(500).json({ error: '获取文件信息失败，请查看服务端日志' });
  }
});

router.get('/test-read', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.json({ ok: false, error: '未连接 SMB' });

    const filePath = String(req.query.path || '').replace(/\//g, '\\');
    const uncPath = resolveSmbPath(req, req.query.mountId, filePath);

    let st;
    try { st = await stat(m.client, filePath); } catch (e) {
      return res.json({ ok: false, error: `stat failed: ${e.message}`, uncPath });
    }

    if (st.size === 0) {
      return res.json({ ok: true, size: 0, firstBytesHex: '', uncPath, fileName: filePath.replace(/\\/g, '/').split('/').pop() });
    }

    const result = await new Promise((resolve) => {
      const stream = createReadStream(m.client, filePath, { start: 0, end: Math.min(st.size - 1, 1023) });
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve({ ok: true, size: st.size, firstBytesHex: Buffer.concat(chunks).slice(0, 64).toString('hex') }));
      stream.on('error', (e) => resolve({ ok: false, error: `stream error: ${e.message}`, uncPath }));
    });

    res.json({ ...result, uncPath, fileName: filePath.replace(/\\/g, '/').split('/').pop() });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

export default router;
