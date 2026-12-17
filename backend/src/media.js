import { spawn, execFile, spawnSync } from 'child_process';
import { join, isAbsolute } from 'path';
import { existsSync } from 'fs';
import crypto from 'crypto';
import fs from 'fs';
import { PROJECT_ROOT, resolveFfmpegBin } from './net-guard.js';

const FFMPEG_PATH = resolveFfmpegBin('ffmpeg');
const FFPROBE_PATH = resolveFfmpegBin('ffprobe');

export const CACHE_DIR = join(PROJECT_ROOT, 'backend', 'media_cache');
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
const inFlight = new Map();
const binAvailabilityCache = new Map();

export function isBinAvailable(binPath) {
  if (binAvailabilityCache.has(binPath)) return binAvailabilityCache.get(binPath);
  let ok = false;
  if (isAbsolute(binPath)) {
    ok = existsSync(binPath);
  } else {
    try {
      const r = spawnSync(binPath, ['-version'], { stdio: 'ignore', timeout: 3000, windowsHide: true });
      ok = r.status === 0;
    } catch {
      ok = false;
    }
  }
  binAvailabilityCache.set(binPath, ok);
  return ok;
}

export function isFfmpegAvailable() {
  return isBinAvailable(FFMPEG_PATH);
}

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function cacheKey(inputPath, options = {}) {
  const hash = crypto.createHash('md5');
  hash.update(inputPath);
  if (options.time !== undefined) hash.update(`time=${options.time}`);
  if (options.format) hash.update(`format=${options.format}`);
  if (options.quality) hash.update(`quality=${options.quality}`);
  if (options.width) hash.update(`w=${options.width}`);
  if (options.height) hash.update(`h=${options.height}`);
  if (options.sprite) hash.update(`sprite_i=${options.interval}_tw=${options.thumbWidth}_c=${options.cols}`);
  return hash.digest('hex');
}

function atomicRename(tmpFile, destFile) {
  try {
    fs.renameSync(tmpFile, destFile);
  } catch {
    try {
      fs.copyFileSync(tmpFile, destFile);
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}

function cleanExpiredCache() {
  try {
    if (!existsSync(CACHE_DIR)) return;
    const now = Date.now();
    for (const file of fs.readdirSync(CACHE_DIR)) {
      if (file.endsWith('.tmp')) continue;
      const filePath = join(CACHE_DIR, file);
      try {
        const stat = fs.statSync(filePath);
        if (now - stat.mtimeMs > CACHE_TTL) {
          fs.unlinkSync(filePath);
        }
      } catch {}
    }
  } catch {}
}

function dedupeInFlight(key, fn) {
  if (inFlight.has(key)) return inFlight.get(key);
  const p = Promise.resolve().then(fn).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}

function parseRate(raw) {
  if (!raw || typeof raw !== 'string') return 0;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const val = num / den;
      if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
    }
    return 0;
  }
  const v = parseFloat(raw);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
}

function evalFps(stream) {
  return parseRate(stream.r_frame_rate) || parseRate(stream.avg_frame_rate) || 0;
}

/**
 * Get media file metadata using ffprobe.
 */
export function getMediaInfo(filePath) {
  return new Promise((resolve, reject) => {
    if (!isBinAvailable(FFPROBE_PATH)) {
      return reject(new Error('ffprobe not found'));
    }

    const args = [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ];

    execFile(FFPROBE_PATH, args, { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err) {
        return reject(new Error(`ffprobe error: ${err.message}`));
      }

      try {
        const data = JSON.parse(stdout);
        const streams = (data.streams || []).filter(s =>
          ['video', 'audio', 'subtitle'].includes(s.codec_type)
        );

        const video = streams.find(s => s.codec_type === 'video') || null;
        const audio = streams.find(s => s.codec_type === 'audio') || null;
        const subtitles = streams.filter(s => s.codec_type === 'subtitle');

        const format = data.format || {};
        const size = parseInt(format.size, 10) || 0;
        const duration = parseFloat(format.duration) || 0;
        const bitrate = parseInt(format.bit_rate, 10) || 0;
        const fps = video ? evalFps(video) : 0;

        resolve({
          filename: format.filename || filePath,
          size,
          duration,
          bitrate,
          format_name: format.format_name || '',
          format_long: format.format_long_name || '',
          // Flat convenience fields for UI components (e.g. NativeVideoPlayer)
          videoCodec: video?.codec_name || '',
          audioCodec: audio?.codec_name || '',
          width: video?.width || 0,
          height: video?.height || 0,
          fps,
          streams: {
            video: video ? {
              codec: video.codec_name,
              codec_long: video.codec_long_name,
              width: video.width,
              height: video.height,
              fps,
              aspect: video.display_aspect_ratio,
              pixel_format: video.pix_fmt,
              bitrate: parseInt(video.bit_rate, 10) || 0,
              codec_tag: video.codec_tag_string,
              profile: video.profile,
              level: video.level,
              is_still: video.disposition?.attached_pic === 1,
            } : null,
            audio: audio ? {
              codec: audio.codec_name,
              codec_long: audio.codec_long_name,
              channels: audio.channels,
              channel_layout: audio.channel_layout,
              sample_rate: parseInt(audio.sample_rate, 10) || 0,
              bitrate: parseInt(audio.bit_rate, 10) || 0,
              language: audio.tags?.language || '',
            } : null,
            subtitle_count: subtitles.length,
            subtitle_languages: subtitles.map(s => s.tags?.language || 'und').filter(Boolean),
          },
          container: format.format_name?.split(',')[0] || '',
        });
      } catch (e) {
        reject(new Error(`Failed to parse ffprobe output: ${e.message}`));
      }
    });
  });
}

function runFfmpegThumb(inputPath, time, width, tmpFile) {
  return new Promise((resolve, reject) => {
    const args = [
      '-ss', String(time),
      '-i', inputPath,
      '-vframes', '1',
      '-q:v', '2',
      '-vf', width ? `scale=${width}:-1` : 'scale=320:-1',
      '-f', 'image2',
      '-y',
      tmpFile,
    ];
    execFile(FFMPEG_PATH, args, { timeout: 30000, windowsHide: true }, (err) => {
      if (err) return reject(err);
      if (!existsSync(tmpFile)) return reject(new Error('Thumbnail file was not created'));
      resolve();
    });
  });
}

/**
 * Generate a thumbnail from a video file.
 */
export function generateThumbnail(inputPath, options = {}) {
  if (!isBinAvailable(FFMPEG_PATH)) {
    return Promise.reject(new Error('ffmpeg not found'));
  }

  ensureCacheDir();
  cleanExpiredCache();

  const time = options.time !== undefined && Number.isFinite(Number(options.time))
    ? Math.max(0, Number(options.time))
    : 10;
  const width = options.width || 320;
  const key = cacheKey(inputPath, { time, width });
  const outFile = join(CACHE_DIR, `${key}.jpg`);

  if (existsSync(outFile)) {
    try {
      const stat = fs.statSync(outFile);
      if (Date.now() - stat.mtimeMs < CACHE_TTL && stat.size > 0) {
        return Promise.resolve({ path: outFile, mime: 'image/jpeg' });
      }
    } catch {}
  }

  return dedupeInFlight(`thumb:${key}`, async () => {
    const tmpFile = join(CACHE_DIR, `${key}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`);
    try {
      try {
        await runFfmpegThumb(inputPath, time, width, tmpFile);
      } catch (firstErr) {
        // Fallback to 0s if video is shorter than requested seek time
        if (time > 0) {
          await runFfmpegThumb(inputPath, 0, width, tmpFile);
        } else {
          throw firstErr;
        }
      }
      atomicRename(tmpFile, outFile);
      return { path: outFile, mime: 'image/jpeg' };
    } catch (err) {
      try { if (existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
      throw new Error(`ffmpeg thumbnail error: ${err.message}`);
    }
  });
}

/**
 * RTSP camera live stream transcoded to fragmented MP4 (natively playable in HTML5 <video>).
 */
export function streamRTSP(rtspUrl, options = {}) {
  if (!isBinAvailable(FFMPEG_PATH)) {
    throw new Error('ffmpeg not found');
  }

  const vf = options.resolution === '480p' ? 'scale=-2:480'
    : options.resolution === '1080p' ? 'scale=-2:1080'
    : 'scale=-2:720';

  const args = [
    '-loglevel', 'error',
    '-rtsp_transport', 'tcp',
    '-i', rtspUrl,
    '-vf', vf,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-crf', '28',
    '-an',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
    'pipe:1',
  ];

  // Ignore stderr so FFmpeg never blocks when pipe buffer fills
  const proc = spawn(FFMPEG_PATH, args, {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });

  return { stream: proc.stdout, contentType: 'video/mp4', process: proc };
}

/**
 * Capture a single snapshot from an RTSP stream.
 */
export function captureRTSPSnapshot(rtspUrl) {
  if (!isBinAvailable(FFMPEG_PATH)) {
    return Promise.reject(new Error('ffmpeg not found'));
  }

  ensureCacheDir();
  const key = crypto.createHash('md5').update(rtspUrl).digest('hex');
  const outFile = join(CACHE_DIR, `rtsp_${key}.jpg`);

  return dedupeInFlight(`rtsp:${key}`, () => new Promise((resolve, reject) => {
    const tmpFile = join(CACHE_DIR, `rtsp_${key}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`);
    const args = [
      '-rtsp_transport', 'tcp',
      '-i', rtspUrl,
      '-vframes', '1',
      '-q:v', '2',
      '-f', 'image2',
      '-y',
      tmpFile,
    ];

    execFile(FFMPEG_PATH, args, { timeout: 15000, windowsHide: true }, (err) => {
      if (err || !existsSync(tmpFile)) {
        try { if (existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
        return reject(new Error(err ? `RTSP snapshot error: ${err.message}` : 'Snapshot not created'));
      }
      atomicRename(tmpFile, outFile);
      resolve({ path: outFile, mime: 'image/jpeg' });
    });
  }));
}

/**
 * Get duration of media file quickly (faster than full metadata).
 */
export function getDuration(inputPath) {
  return new Promise((resolve, reject) => {
    if (!isBinAvailable(FFPROBE_PATH)) {
      return reject(new Error('ffprobe not found'));
    }

    execFile(FFPROBE_PATH, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'csv=p=0',
      inputPath,
    ], { timeout: 10000, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      const dur = parseFloat(stdout.trim());
      resolve(isNaN(dur) ? 0 : dur);
    });
  });
}

/**
 * Generate a sprite sheet of video thumbnails at regular intervals.
 */
export async function generateSprite(inputPath, options = {}) {
  if (!isBinAvailable(FFMPEG_PATH)) {
    throw new Error('ffmpeg not found');
  }

  ensureCacheDir();
  cleanExpiredCache();

  const requestedInterval = Math.max(1, Number(options.interval) || 10);
  const thumbWidth = Math.min(320, Math.max(40, parseInt(options.thumbWidth, 10) || 160));
  const cols = Math.min(20, Math.max(1, parseInt(options.cols, 10) || 10));

  let duration;
  try {
    duration = await getDuration(inputPath);
  } catch {
    throw new Error('无法获取视频时长');
  }
  if (!duration || duration <= 0) {
    throw new Error('无效的视频时长');
  }

  // Clamp total thumbnails so WebP canvas never exceeds 16383px or consumes huge RAM
  const MAX_THUMBS = 200;
  let interval = requestedInterval;
  if (Math.ceil(duration / interval) > MAX_THUMBS) {
    interval = Math.ceil(duration / MAX_THUMBS);
  }

  const key = cacheKey(inputPath, { sprite: true, interval, thumbWidth, cols });
  const outFile = join(CACHE_DIR, `${key}.webp`);

  if (existsSync(outFile)) {
    try {
      const stat = fs.statSync(outFile);
      if (Date.now() - stat.mtimeMs < CACHE_TTL && stat.size > 0) {
        const meta = JSON.parse(fs.readFileSync(outFile + '.json', 'utf8'));
        return { path: outFile, mime: 'image/webp', ...meta };
      }
    } catch {}
  }

  const totalThumbs = Math.max(1, Math.ceil(duration / interval));
  const rows = Math.ceil(totalThumbs / cols);

  return dedupeInFlight(`sprite:${key}`, () => new Promise((resolve, reject) => {
    const tmpFile = join(CACHE_DIR, `${key}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.webp`);
    const args = [
      '-ss', '0',
      '-i', inputPath,
      '-vf', `fps=1/${interval},scale=${thumbWidth}:-1,tile=${cols}x${rows}`,
      '-vframes', '1',
      '-q:v', '5',
      '-f', 'webp',
      '-y',
      tmpFile,
    ];

    execFile(FFMPEG_PATH, args, { timeout: 60000, windowsHide: true }, (err) => {
      if (err || !existsSync(tmpFile)) {
        try { if (existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
        return reject(new Error(err ? `ffmpeg sprite error: ${err.message}` : 'Sprite file was not created'));
      }
      atomicRename(tmpFile, outFile);
      const meta = { interval, cols, rows, thumbWidth, totalThumbs };
      try { fs.writeFileSync(outFile + '.json', JSON.stringify(meta)); } catch {}
      resolve({ path: outFile, mime: 'image/webp', ...meta });
    });
  }));
}
