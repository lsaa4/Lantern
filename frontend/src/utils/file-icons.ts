const AUDIO_EXTS = ['mp3', 'flac', 'wav', 'aac', 'ogg', 'wma', 'm4a', 'ape'];
const VIDEO_EXTS = ['mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'wmv', 'm4v'];
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'svg', 'gif', 'bmp', 'dng', 'heic', 'tiff'];
const ARCHIVE_EXTS = ['zip', 'rar', '7z', 'gz', 'tar', 'bz2', 'xz', 'dump'];
const DOC_EXTS = ['doc', 'docx'];
const SHEET_EXTS = ['xls', 'xlsx', 'csv'];
const TEXT_EXTS = ['txt', 'md', 'json', 'js', 'ts', 'jsx', 'tsx', 'css', 'html', 'xml', 'yaml', 'yml', 'log', 'ini', 'conf'];
const APP_EXTS = ['exe', 'dll', 'msi', 'app', 'deb', 'rpm', 'dmg', 'pkg', 'bat', 'ps1', 'sh'];

export function getFileEmoji(type: 'file' | 'folder', ext?: string): string {
  if (type === 'folder') return '📁';
  const e = (ext || '').toLowerCase();
  if (AUDIO_EXTS.includes(e)) return '🎵';
  if (VIDEO_EXTS.includes(e)) return '🎬';
  if (IMAGE_EXTS.includes(e)) return '🖼️';
  if (e === 'pdf') return '📕';
  if (DOC_EXTS.includes(e)) return '📄';
  if (SHEET_EXTS.includes(e)) return '📊';
  if (TEXT_EXTS.includes(e)) return '📝';
  if (ARCHIVE_EXTS.includes(e)) return '📦';
  if (APP_EXTS.includes(e)) return '⚙️';
  if (e === 'iso' || e === 'img') return '💿';
  if (e === 'torrent') return '🧲';
  return '📄';
}
