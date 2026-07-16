import { spawn, execFile } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import crypto from 'crypto';
import fs from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..', '..');
const FFMPEG_PATH = join(PROJECT_ROOT, 'runtime', 'ffmpeg', 'ffmpeg.exe');
const FFPROBE_PATH = join(PROJECT_ROOT, 'runtime', 'ffmpeg', 'ffprobe.exe');

const CACHE_DIR = join(PROJECT_ROOT, 'backend', 'media_cache');
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function cacheKey(inputPath, options = {}) {
  const hash = crypto.createHash('md5');
  hash.update(inputPath);
  if (options.time) hash.update(`time=${options.time}`);
  if (options.format) hash.update(`format=${options.format}`);
  if (options.quality) hash.update(`quality=${options.quality}`);
  if (options.width) hash.update(`w=${options.width}`);
  if (options.height) hash.update(`h=${options.height}`);
  if (options.sprite) hash.update(`sprite_i=${options.interval}_tw=${options.thumbWidth}_c=${options.cols}`);
  return hash.digest('hex');
}

function cleanExpiredCache() {
  try {
    if (!existsSync(CACHE_DIR)) return;
    const now = Date.now();
    for (const file of fs.readdirSync(CACHE_DIR)) {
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

/**
 * Get media file metadata using ffprobe.
 * @param {string} filePath - absolute path to media file
 * @returns {Promise<object>} metadata
 */
export function getMediaInfo(filePath) {
  return new Promise((resolve, reject) => {
    if (!existsSync(FFPROBE_PATH)) {
      return reject(new Error('ffprobe not found'));
    }

    const args = [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ];

    execFile(FFPROBE_PATH, args, { timeout: 15000 }, (err, stdout, stderr) => {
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
        const size = parseInt(format.size) || 0;
        const duration = parseFloat(format.duration) || 0;
        const bitrate = parseInt(format.bit_rate) || 0;

        resolve({
          filename: format.filename || filePath,
          size,
          duration,
          bitrate,
          format_name: format.format_name || '',
          format_long: format.format_long_name || '',
          streams: {
            video: video ? {
              codec: video.codec_name,
              codec_long: video.codec_long_name,
              width: video.width,
              height: video.height,
              fps: evalFps(video),
              aspect: video.display_aspect_ratio,
              pixel_format: video.pix_fmt,
              bitrate: parseInt(video.bit_rate) || 0,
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
              sample_rate: parseInt(audio.sample_rate) || 0,
              bitrate: parseInt(audio.bit_rate) || 0,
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

function evalFps(stream) {
  // Evaluate FPS from r_frame_rate or avg_frame_rate string like "30000/1001"
  const raw = stream.r_frame_rate || stream.avg_frame_rate;
  if (!raw) return 0;
  const parts = raw.split('/');
  if (parts.length === 2 && parts[1] !== '0') {
    return Math.round((parseFloat(parts[0]) / parseFloat(parts[1])) * 100) / 100;
  }
  return parseFloat(raw) || 0;
}

/**
 * Generate a thumbnail from a video file.
 * @param {string} inputPath - absolute path to video
 * @param {object} options - { time: seconds, width: px }
 * @returns {Promise<{ path: string, mime: string }>}
 */
export function generateThumbnail(inputPath, options = {}) {
  return new Promise((resolve, reject) => {
    if (!existsSync(FFMPEG_PATH)) {
      return reject(new Error('ffmpeg not found'));
    }

    ensureCacheDir();
    cleanExpiredCache();

    const time = options.time || 10;
    const key = cacheKey(inputPath, { time, width: options.width });
    const ext = 'jpg';
    const outFile = join(CACHE_DIR, `${key}.${ext}`);

    if (existsSync(outFile)) {
      const stat = fs.statSync(outFile);
      if (Date.now() - stat.mtimeMs < CACHE_TTL) {
        return resolve({ path: outFile, mime: 'image/jpeg' });
      }
    }

    const args = [
      '-ss', String(time),
      '-i', inputPath,
      '-vframes', '1',
      '-q:v', '2',
      '-vf', options.width ? `scale=${options.width}:-1` : 'scale=320:-1',
      '-y',
      outFile,
    ];

    execFile(FFMPEG_PATH, args, { timeout: 30000 }, (err, stdout, stderr) => {
      if (err) {
        return reject(new Error(`ffmpeg thumbnail error: ${err.message}`));
      }
      if (!existsSync(outFile)) {
        return reject(new Error('Thumbnail file was not created'));
      }
      resolve({ path: outFile, mime: 'image/jpeg' });
    });
  });
}

/**
 * RTSP camera stream to HLS.
 * @param {string} rtspUrl - RTSP camera URL
 * @param {object} options - { resolution: '720p' }
 * @returns {{ stream: Readable, contentType: string }}
 */
export function streamRTSP(rtspUrl, options = {}) {
  if (!existsSync(FFMPEG_PATH)) {
    throw new Error('ffmpeg not found');
  }

  const vf = options.resolution === '480p' ? 'scale=-2:480'
    : options.resolution === '1080p' ? 'scale=-2:1080'
    : 'scale=-2:720';

  const args = [
    '-rtsp_transport', 'tcp',
    '-i', rtspUrl,
    '-vf', vf,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-tune', 'zerolatency',
    '-crf', '28',
    '-f', 'mpegts',
    '-an',
    'pipe:1',
  ];

  const proc = spawn(FFMPEG_PATH, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  return { stream: proc.stdout, contentType: 'video/mp2t', process: proc };
}

/**
 * Capture a single snapshot from an RTSP stream.
 */
export function captureRTSPSnapshot(rtspUrl) {
  return new Promise((resolve, reject) => {
    if (!existsSync(FFMPEG_PATH)) {
      return reject(new Error('ffmpeg not found'));
    }

    ensureCacheDir();
    const key = crypto.createHash('md5').update(rtspUrl).digest('hex');
    const outFile = join(CACHE_DIR, `rtsp_${key}.jpg`);

    const args = [
      '-rtsp_transport', 'tcp',
      '-i', rtspUrl,
      '-vframes', '1',
      '-q:v', '2',
      '-y',
      outFile,
    ];

    execFile(FFMPEG_PATH, args, { timeout: 15000 }, (err) => {
      if (err) return reject(new Error(`RTSP snapshot error: ${err.message}`));
      if (!existsSync(outFile)) return reject(new Error('Snapshot not created'));
      resolve({ path: outFile, mime: 'image/jpeg' });
    });
  });
}

/**
 * Get duration of media file quickly (faster than full metadata).
 */
export function getDuration(inputPath) {
  return new Promise((resolve, reject) => {
    if (!existsSync(FFPROBE_PATH)) {
      return reject(new Error('ffprobe not found'));
    }

    execFile(FFPROBE_PATH, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'csv=p=0',
      inputPath,
    ], { timeout: 10000 }, (err, stdout) => {
      if (err) return reject(err);
      const dur = parseFloat(stdout.trim());
      resolve(isNaN(dur) ? 0 : dur);
    });
  });
}

/**
 * Generate a sprite sheet of video thumbnails at regular intervals.
 * @param {string} inputPath - absolute path to video file
 * @param {object} options - { interval: seconds, thumbWidth: px, cols: number }
 * @returns {Promise<{ path: string, mime: string, interval: number, cols: number, rows: number, thumbWidth: number, thumbHeight: number, totalThumbs: number }>}
 */
export function generateSprite(inputPath, options = {}) {
  return new Promise(async (resolve, reject) => {
    if (!existsSync(FFMPEG_PATH)) {
      return reject(new Error('ffmpeg not found'));
    }

    ensureCacheDir();

    const interval = options.interval || 10;
    const thumbWidth = options.thumbWidth || 160;
    const cols = options.cols || 10;

    const key = cacheKey(inputPath, { sprite: true, interval, thumbWidth, cols });
    const ext = 'webp';
    const outFile = join(CACHE_DIR, `${key}.${ext}`);

    if (existsSync(outFile)) {
      const stat = fs.statSync(outFile);
      if (Date.now() - stat.mtimeMs < CACHE_TTL) {
        try {
          const meta = JSON.parse(fs.readFileSync(outFile + '.json', 'utf8'));
          return resolve({ path: outFile, mime: 'image/webp', ...meta });
        } catch {}
      }
    }

    let duration;
    try {
      duration = await getDuration(inputPath);
    } catch {
      return reject(new Error('无法获取视频时长'));
    }
    if (!duration || duration <= 0) {
      return reject(new Error('无效的视频时长'));
    }

    const totalThumbs = Math.max(1, Math.ceil(duration / interval));
    const rows = Math.ceil(totalThumbs / cols);

    const args = [
      '-ss', '0',
      '-i', inputPath,
      '-vf', `fps=1/${interval},scale=${thumbWidth}:-1,tile=${cols}x${rows}`,
      '-vframes', '1',
      '-q:v', '5',
      '-y',
      outFile,
    ];

    execFile(FFMPEG_PATH, args, { timeout: 60000 }, (err) => {
      if (err) {
        return reject(new Error(`ffmpeg sprite error: ${err.message}`));
      }
      if (!existsSync(outFile)) {
        return reject(new Error('Sprite file was not created'));
      }
      const meta = { interval, cols, rows, thumbWidth, totalThumbs };
      try { fs.writeFileSync(outFile + '.json', JSON.stringify(meta)); } catch {}
      resolve({ path: outFile, mime: 'image/webp', ...meta });
    });
  });
}


