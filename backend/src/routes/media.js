import { Router } from 'express';
import {
  CACHE_DIR, isFfmpegAvailable,
  getMediaInfo, generateThumbnail, streamRTSP, captureRTSPSnapshot, getDuration, generateSprite,
} from '../media.js';
import { existsSync, statSync, createReadStream } from 'fs';
import { resolve as pathResolve, extname, join } from 'path';
import { authMiddleware, anyAuthMiddleware } from '../auth.js';
import { resolveSmbPath } from './smb.js';

const router = Router();

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.avi', '.mov', '.wmv', '.flv', '.ts']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.ogg', '.aac', '.wma', '.m4a']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tiff', '.heic', '.heif']);
const MEDIA_EXTENSIONS = new Set([...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS]);

/**
 * Dual-scope auth for media file endpoints:
 * - SMB paths (`mountId` provided): allowed with either login or storage token.
 * - Local disk paths (no `mountId`): strictly require storage-scope token.
 */
function mediaAccessAuth(req, res, next) {
  anyAuthMiddleware(req, res, () => {
    const mountId = req.query.mountId;
    if (mountId) return next();
    if (req.auth?.scope !== 'storage') {
      return res.status(403).json({ error: '访问本地媒体需要存储访问密钥' });
    }
    next();
  });
}

function pipeFileSafe(filePath, res) {
  const rs = createReadStream(filePath);
  res.on('close', () => rs.destroy());
  rs.on('error', (err) => {
    console.error('[media] stream error:', err.message);
    if (!res.headersSent) res.status(404).end();
    else res.destroy();
  });
  rs.pipe(res);
}

router.get('/status', authMiddleware, (req, res) => {
  res.json({ ffmpeg: isFfmpegAvailable() });
});

router.get('/info', mediaAccessAuth, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!MEDIA_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a media file' });

    const stat = statSync(absPath);
    const info = await getMediaInfo(absPath);
    res.json({ ...info, file_size: stat.size, file_mtime: stat.mtime.toISOString() });
  } catch (err) {
    console.error('[media/info]', err.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.get('/thumbnail', mediaAccessAuth, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!VIDEO_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a video file' });

    const parsedTime = req.query.time !== undefined ? parseFloat(String(req.query.time)) : NaN;
    const time = Number.isFinite(parsedTime) ? Math.max(0, parsedTime) : 10;
    const width = Math.min(1920, Math.max(16, parseInt(String(req.query.width || '320'), 10) || 320));
    const result = await generateThumbnail(absPath, { time, width });

    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    pipeFileSafe(result.path, res);
  } catch (err) {
    console.error('[media/thumbnail]', err.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.get('/camera/snapshot', authMiddleware, async (req, res) => {
  try {
    const rtspUrl = req.query.url;
    if (!rtspUrl || typeof rtspUrl !== 'string') return res.status(400).json({ error: 'url (RTSP) required' });
    if (!/^rtsps?:\/\//i.test(rtspUrl)) return res.status(400).json({ error: '仅支持 rtsp:// 或 rtsps:// 地址' });
    const result = await captureRTSPSnapshot(rtspUrl);
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', 'no-cache');
    pipeFileSafe(result.path, res);
  } catch (err) {
    console.error('[media/camera/snapshot]', err.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.get('/camera/stream', authMiddleware, (req, res) => {
  try {
    const rtspUrl = req.query.url;
    if (!rtspUrl || typeof rtspUrl !== 'string') return res.status(400).json({ error: 'url (RTSP) required' });
    if (!/^rtsps?:\/\//i.test(rtspUrl)) return res.status(400).json({ error: '仅支持 rtsp:// 或 rtsps:// 地址' });
    const resolution = String(req.query.resolution || '720p');
    const { stream, contentType, process: ffProc } = streamRTSP(rtspUrl, { resolution });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-cache');
    stream.pipe(res);

    const stopProc = () => {
      try { stream.unpipe(res); } catch {}
      if (!ffProc.killed) {
        try { ffProc.kill('SIGKILL'); } catch {}
      }
    };

    ffProc.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: '操作失败，请查看服务端日志' });
      else res.end();
    });
    ffProc.on('exit', () => {
      if (!res.writableEnded) res.end();
    });
    stream.on('error', () => {
      stopProc();
      if (!res.writableEnded) res.end();
    });
    // Use res.on('close') so Node 16+/20+ cleans up FFmpeg only when client disconnects
    res.on('close', stopProc);
  } catch (err) {
    console.error('[media/camera/stream]', err.message);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

router.get('/duration', mediaAccessAuth, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!MEDIA_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a media file' });
    const duration = await getDuration(absPath);
    res.json({ duration, path: filePath });
  } catch (err) {
    console.error('[media/duration]', err.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.get('/sprite', mediaAccessAuth, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath || typeof filePath !== 'string') return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!VIDEO_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a video file' });

    const interval = Math.min(3600, Math.max(1, parseInt(String(req.query.interval || '10'), 10) || 10));
    const thumbWidth = Math.min(320, Math.max(40, parseInt(String(req.query.thumbWidth || '160'), 10) || 160));
    const cols = Math.min(20, Math.max(1, parseInt(String(req.query.cols || '10'), 10) || 10));
    const result = await generateSprite(absPath, { interval, thumbWidth, cols });
    const baseName = result.path.split(/[/\\]/).pop().replace(/\.[^.]+$/, '');
    res.json({
      url: `/api/media/sprite-img?key=${encodeURIComponent(baseName)}`,
      interval: result.interval,
      cols: result.cols,
      rows: result.rows,
      thumbWidth: result.thumbWidth,
      totalThumbs: result.totalThumbs,
    });
  } catch (err) {
    console.error('[media/sprite]', err.message);
    res.status(500).json({ error: '操作失败，请查看服务端日志' });
  }
});

router.get('/sprite-img', anyAuthMiddleware, (req, res) => {
  const key = req.query.key;
  if (!key || typeof key !== 'string') return res.status(400).end();
  const safeKey = key.replace(/[^a-f0-9]/gi, '');
  if (!safeKey) return res.status(400).end();
  const imgPath = join(CACHE_DIR, `${safeKey}.webp`);
  if (!existsSync(imgPath)) return res.status(404).end();
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  pipeFileSafe(imgPath, res);
});

function resolveMediaPath(filePath, mountId, req) {
  if (!filePath) return null;
  if (mountId) {
    return resolveSmbPath(req, String(mountId), filePath);
  }
  if (filePath.startsWith('\\\\') || filePath.startsWith('//')) {
    return process.platform === 'win32'
      ? pathResolve(filePath.replace(/\//g, '\\'))
      : pathResolve(filePath);
  }
  if (/^[A-Z]:[\\/]/i.test(filePath) || filePath.startsWith('/')) {
    return pathResolve(filePath);
  }
  return null;
}

export default router;
