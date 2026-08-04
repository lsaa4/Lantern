// ── SMB / Remote NAS Routes (Multi-Mount) ──────────────────────
// Supports connecting to multiple SMB shares simultaneously.
// Each mount gets a unique mountId; operations target a specific mount.

import { Router } from 'express';
import path from 'path';
import {
  getClient, disconnectClient, testConnection,
  listDirectory, getStat, createDirectory,
  renameEntry, deleteFile, deleteDirectory,
  createReadStream, createWriteStream, stat,
} from '../smb.js';

const router = Router();

// ── Multi-mount connection store ────────────────────────────
// sessionId -> Map<mountId, { config, client, parsed, label, connectedAt }>
const sessions = new Map();
let mountIdCounter = 0;

function getSession(req) {
  const sid = req.auth?.sub || req.ip || 'default';
  if (!sessions.has(sid)) sessions.set(sid, new Map());
  return sessions.get(sid);
}

export function resolveSmbPath(req, mountId, filePath) {
  const sid = req.auth?.sub || req.ip || 'default';
  if (!sessions.has(sid)) return null;
  const mount = sessions.get(sid).get(mountId);
  if (!mount || !mount.client) return null;
  const relPath = (filePath || '').replace(/\//g, '\\').replace(/^\\+/, '');
  if (!relPath) return mount.client.uncPath;
  const joined = path.join(mount.client.uncPath, relPath);
  const rootNorm = mount.client.uncPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const joinedNorm = joined.replace(/\\/g, '/').toLowerCase();
  if (joinedNorm !== rootNorm && !joinedNorm.startsWith(rootNorm + '/')) return null;
  return joined;
}

function generateMountId() {
  return `mount_${Date.now()}_${++mountIdCounter}`;
}

function getMount(req) {
  const mountId = req.query.mountId || req.body?.mountId;
  if (!mountId) {
    const mounts = getSession(req);
    if (mounts.size === 1) {
      const first = mounts.values().next().value;
      return first || null;
    }
    return null;
  }
  return getSession(req).get(mountId) || null;
}

// ── List all mounts ─────────────────────────────────────────
router.get('/mounts', (req, res) => {
  const mounts = getSession(req);
  const list = [];
  for (const [mountId, m] of mounts) {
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
    const { share, username, password, domain = '', label = '' } = req.body;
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

    // Test the connection
    try {
      await testConnection(client);
    } catch (err) {
      console.error('[SMB] Connection test failed:', err.message, err.code);
      disconnectClient(cfg);
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('logon failure') || msg.includes('password') || msg.includes('1326') || msg.includes('denied') || msg.includes('eacces') || msg.includes('eperm'))
        return res.status(403).json({ error: '认证失败：用户名或密码错误' });
      if (msg.includes('not found') || msg.includes('enoent') || msg.includes('bad_network') || (msg.includes('53') && msg.includes('net use')))
        return res.status(404).json({ error: '共享路径不存在或无法访问' });
      if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('etimedout') || msg.includes('econnreset'))
        return res.status(502).json({ error: '无法连接到 NAS，请检查地址和网络' });
      return res.status(500).json({ error: `连接失败: ${err.message}` });
    }

    // Generate mount ID and store
    const mountId = generateMountId();
    const parsed = { host: client.host, shareName: client.shareName };
    const mountLabel = label || parsed.shareName || share;
    getSession(req).set(mountId, {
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
      // 连接成功但目录不可访问：清理挂载与凭据，避免残留
      console.error(`[SMB] listDirectory failed for ${client.uncPath}: ${e.message}`);
      disconnectClient(cfg);
      getSession(req).delete(mountId);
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
  const session = getSession(req);
  const mountId = req.body?.mountId;

  if (mountId) {
    const m = session.get(mountId);
    if (m) {
      disconnectClient(m.config);
      session.delete(mountId);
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
    if (!m) return res.status(401).json({ error: '未连接 SMB，请先配置连接' });

    const dirPath = (req.query.path || '').replace(/\//g, '\\');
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
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const { parentPath, name } = req.body;
    if (!name) return res.status(400).json({ error: '缺少目录名' });

    const entry = await createDirectory(m.client, (parentPath || '').replace(/\//g, '\\'), name);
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
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const { filePath, newName } = req.body;
    if (!newName) return res.status(400).json({ error: '缺少新名称' });

    await renameEntry(m.client, (filePath || '').replace(/\//g, '\\'), newName);
    res.json({ success: true });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法') || msg.includes('invalid')) return res.status(400).json({ error: '非法的新名称' });
    console.error('[SMB] rename error:', e.message);
    res.status(500).json({ error: '重命名失败，请查看服务端日志' });
  }
});

// ── Delete file or directory ────────────────────────────────
router.delete('/delete', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const filePath = (req.query.path || '').replace(/\//g, '\\');
    if (!filePath) return res.status(400).json({ error: '缺少路径' });

    let isDir = false;
    try {
      const st = await stat(m.client, filePath);
      isDir = st.isDirectory();
    } catch {}

    if (isDir) {
      await deleteDirectory(m.client, filePath);
    } else {
      await deleteFile(m.client, filePath);
    }
    res.json({ success: true });
  } catch (e) {
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('非法路径')) return res.status(400).json({ error: '非法路径' });
    console.error('[SMB] delete error:', e.message);
    res.status(500).json({ error: '删除失败，请查看服务端日志' });
  }
});

// ── Write file content (text editing) ──────────────────────
router.post('/write', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const { path: filePath, content } = req.body;
    if (!filePath || content === undefined) {
      return res.status(400).json({ error: '缺少文件路径或内容' });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ error: '文件内容必须是文本' });
    }

    const fp = (filePath || '').replace(/\//g, '\\');
    const writeStream = createWriteStream(m.client, fp);
    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
      writeStream.end(content, 'utf-8');
    });

    // Verify write and get new stat
    let newSize = 0;
    try {
      const st = await stat(m.client, fp);
      newSize = st.size || 0;
    } catch {}

    console.log(`[SMB] File written: ${fp} (${newSize} bytes)`);
    res.json({ success: true, size: newSize, modified: new Date().toISOString() });
  } catch (e) {
    console.error('[SMB] Write error:', e.message);
    res.status(500).json({ error: '写入失败，请查看服务端日志' });
  }
});

// ── Upload file ─────────────────────────────────────────────
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1GB

router.post('/upload', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const parentPath = (req.query.path || '').replace(/\//g, '\\');
    const rawFileName = req.headers['x-file-name'];
    if (!rawFileName) return res.status(400).json({ error: '缺少文件名 (X-File-Name header)' });
    let fileName;
    try {
      fileName = decodeURIComponent(rawFileName);
    } catch {
      return res.status(400).json({ error: '文件名编码无效' });
    }
    if (!fileName || fileName.length > 255 || /[\\/]|\.\./.test(fileName)) {
      return res.status(400).json({ error: '非法的文件名' });
    }

    const declaredLen = parseInt(req.headers['content-length'] || '0', 10);
    if (!isNaN(declaredLen) && declaredLen > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: '文件过大（超过 1GB 限制）' });
    }

    const fullPath = parentPath ? `${parentPath}\\${fileName}` : fileName;
    const writeStream = createWriteStream(m.client, fullPath);
    let bytesWritten = 0;
    let aborted = false;

    await new Promise((resolve, reject) => {
      writeStream.on('finish', () => { resolve(); });
      writeStream.on('error', (err) => {
        aborted = true;
        reject(err);
      });
      req.on('data', (chunk) => {
        bytesWritten += chunk.length;
        if (bytesWritten > MAX_UPLOAD_BYTES) {
          aborted = true;
          writeStream.destroy();
          req.unpipe(writeStream);
          req.destroy();
          reject(new Error('上传超过 1GB 限制'));
        }
      });
      req.on('error', (err) => {
        writeStream.destroy();
        reject(err);
      });
      req.pipe(writeStream);
    });

    if (aborted) return;
    res.json({ success: true, name: fileName, size: bytesWritten });
  } catch (e) {
    console.error('[SMB] Upload error:', e.message);
    if (!res.headersSent) res.status(e.message.includes('1GB') ? 413 : 500).json({ error: e.message.includes('1GB') ? '文件过大（超过 1GB 限制）' : '上传失败，请查看服务端日志' });
  }
});

// ── Download / Stream file (with Range support) ─────────────
const CHUNK_CAP = 16 * 1024 * 1024;

router.get('/read', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const rawPath = req.query.path || '';
    const filePath = rawPath.replace(/\//g, '\\');
    if (!filePath) return res.status(400).json({ error: '缺少文件路径' });

    const uncPath = resolveSmbPath(req, req.query.mountId, filePath);
    console.log(`[SMB] read request: raw="${rawPath}", resolved="${uncPath}"`);

    let fileStat;
    try {
      fileStat = await stat(m.client, filePath);
    } catch (e) {
      console.error(`[SMB] stat failed for ${uncPath}: ${e.message}`);
      return res.status(404).json({ error: '文件不存在' });
    }
    if (fileStat.isDirectory()) {
      return res.status(400).json({ error: '不能读取目录' });
    }
    const fileSize = fileStat.size || 0;
    const fileName = filePath.replace(/\\/g, '/').split('/').pop();

    console.log(`[SMB] read: ${fileName} (${(fileSize / 1024 / 1024).toFixed(1)}MB) range=${req.headers.range || 'none'}`);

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
    // 脚本类 MIME（SVG/HTML/XML）强制 attachment，防同源 XSS
    const isScriptable = ['svg', 'html', 'htm', 'xml', 'xhtml'].includes(ext);
    const disposition = (isDownload || isScriptable) ? 'attachment' : 'inline';

    const range = req.headers.range;
    if (range) {
      if (range.includes(',')) {
        // 多段 Range 不支持
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }
      const parts = range.replace(/bytes=/i, '').split('-');
      let start, end;
      if (parts[0] === '' && parts[1] !== undefined) {
        // suffix range: bytes=-N
        const n = parseInt(parts[1], 10);
        if (isNaN(n) || n <= 0) {
          return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        }
        start = Math.max(fileSize - n, 0);
        end = fileSize - 1;
      } else {
        start = parseInt(parts[0], 10);
        end = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : fileSize - 1;
        if (isNaN(start) || isNaN(end) || start < 0 || end < start || start >= fileSize || end >= fileSize) {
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
      readStream.pipe(res);
      readStream.on('error', (err) => {
        console.error('[SMB] Range stream error:', err.message);
        if (!res.headersSent) res.status(500).json({ error: '读取文件失败' });
        else res.destroy();
      });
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
    readStream.pipe(res);
    readStream.on('error', (err) => {
      console.error('[SMB] Read stream error:', err.message);
      if (!res.headersSent) res.status(500).json({ error: '读取文件失败' });
      else res.destroy();
    });
  } catch (e) {
    console.error(`[SMB] read uncaught error: ${e.message}`, e.stack?.split('\n').slice(0, 3).join('\n'));
    if (!res.headersSent) res.status(500).json({ error: '读取文件失败，请查看服务端日志' });
  }
});

// ── Video streaming info ────────────────────────────────────
router.get('/info', async (req, res) => {
  try {
    const m = getMount(req);
    if (!m) return res.status(401).json({ error: '未连接 SMB' });

    const filePath = (req.query.path || '').replace(/\//g, '\\');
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

    const filePath = (req.query.path || '').replace(/\//g, '\\');
    const uncPath = resolveSmbPath(req, req.query.mountId, filePath);

    let st;
    try { st = await stat(m.client, filePath); } catch (e) {
      return res.json({ ok: false, error: `stat failed: ${e.message}`, uncPath });
    }

    const { createReadStream: fsStream } = await import('fs');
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
