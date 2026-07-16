import { Router } from 'express';
import { getMediaInfo, generateThumbnail, streamRTSP, captureRTSPSnapshot, getDuration, generateSprite } from '../media.js';
import { existsSync, statSync, createReadStream } from 'fs';
import { resolve as pathResolve, extname, join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { authMiddleware } from '../auth.js';
import { resolveSmbPath } from './smb.js';

const router = Router();

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.avi', '.mov', '.wmv', '.flv', '.ts']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.ogg', '.aac', '.wma', '.m4a']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tiff', '.heic', '.heif']);
const MEDIA_EXTENSIONS = new Set([...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS]);

router.get('/status', authMiddleware, (req, res) => {
  res.json({ ffmpeg: true });
});

router.get('/info', authMiddleware, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath) return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!MEDIA_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a media file' });

    const stat = statSync(absPath);
    const info = await getMediaInfo(absPath);
    res.json({ ...info, file_size: stat.size, file_mtime: stat.mtime.toISOString() });
  } catch (err) {
    console.error('[media/info]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/thumbnail', authMiddleware, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath) return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    if (!VIDEO_EXTENSIONS.has(extname(absPath).toLowerCase())) return res.status(400).json({ error: 'Not a video file' });

    const time = parseFloat(req.query.time) || 10;
    const width = parseInt(req.query.width) || 320;
    const result = await generateThumbnail(absPath, { time, width });

    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    createReadStream(result.path).pipe(res);
  } catch (err) {
    console.error('[media/thumbnail]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/camera/snapshot', authMiddleware, async (req, res) => {
  try {
    const rtspUrl = req.query.url;
    if (!rtspUrl) return res.status(400).json({ error: 'url (RTSP) required' });
    const result = await captureRTSPSnapshot(rtspUrl);
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', 'no-cache');
    createReadStream(result.path).pipe(res);
  } catch (err) {
    console.error('[media/camera/snapshot]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/camera/stream', authMiddleware, (req, res) => {
  try {
    const rtspUrl = req.query.url;
    if (!rtspUrl) return res.status(400).json({ error: 'url (RTSP) required' });
    const resolution = req.query.resolution || '720p';
    const { stream, contentType, process: ffProc } = streamRTSP(rtspUrl, { resolution });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');
    stream.pipe(res);

    ffProc.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: err.message });
    });

    req.on('close', () => {
      stream.unpipe(res);
      ffProc.kill();
    });
  } catch (err) {
    console.error('[media/camera/stream]', err.message);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

router.get('/duration', authMiddleware, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath) return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });
    const duration = await getDuration(absPath);
    res.json({ duration, path: filePath });
  } catch (err) {
    console.error('[media/duration]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/sprite', authMiddleware, async (req, res) => {
  try {
    const filePath = req.query.path;
    const mountId = req.query.mountId;
    if (!filePath) return res.status(400).json({ error: 'path required' });
    const absPath = resolveMediaPath(filePath, mountId, req);
    if (!absPath || !existsSync(absPath)) return res.status(404).json({ error: 'File not found' });

    const interval = parseInt(req.query.interval) || 10;
    const thumbWidth = parseInt(req.query.thumbWidth) || 160;
    const cols = parseInt(req.query.cols) || 10;

    const result = await generateSprite(absPath, { interval, thumbWidth, cols });

    res.json({
      url: `/api/media/sprite-img?key=${encodeURIComponent(result.path.split(/[/\\\\]/).pop().replace(/\.[^.]+$/, ''))}`,
      interval: result.interval,
      cols: result.cols,
      rows: result.rows,
      thumbWidth: result.thumbWidth,
      totalThumbs: result.totalThumbs,
    });
  } catch (err) {
    console.error('[media/sprite]', err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get('/sprite-img', (req, res) => {
  const key = req.query.key;
  if (!key) return res.status(400).end();
  const safeKey = key.replace(/[^a-f0-9]/gi, '');
  const imgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'media_cache', `${safeKey}.webp`);
  if (!existsSync(imgPath)) return res.status(404).end();
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  createReadStream(imgPath).pipe(res);
});

function resolveMediaPath(filePath, mountId, req) {
  if (!filePath) return null;
  if (mountId) {
    const smbPath = resolveSmbPath(req, mountId, filePath);
    if (smbPath) return smbPath;
  }
  if (filePath.startsWith('\\\\') || filePath.startsWith('//')) {
    return pathResolve(filePath.replace(/^\//, '').replace(/\//g, '\\'));
  }
  if (/^[A-Z]:[\\/]/i.test(filePath) || filePath.startsWith('/')) {
    return pathResolve(filePath);
  }
  return null;
}

export default router;
