import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import toast from 'react-hot-toast';
import {
  HardDrive, FolderOpen, File, FolderPlus, RefreshCw,
  LayoutGrid, List, ChevronLeft, ChevronRight,
  Download, Trash2, Pencil, Upload, Play, X, Check,
  Monitor, Server, Video, Image, Wifi, WifiOff,
  Plus, Folder, ExternalLink,
} from 'lucide-react';
import { api, getThumbnailUrl, getVideoDuration } from '../store/api';
import { useSmb, type SmbFile, type Mount, type ViewMode } from '../store/smb-store';
import { useT } from '../store/i18n';
import { getFileEmoji } from '../utils/file-icons';
import NativeVideoPlayer from '../components/NativeVideoPlayer';

type ViewModeUnused = ViewMode;

function formatSize(bytes: number): string {
  if (bytes === 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(iso: string): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function getFileIcon(file: SmbFile): string {
  return getFileEmoji(file.type, file.ext);
}

function isVideo(file: SmbFile): boolean {
  return ['mp4', 'mkv', 'webm', 'avi', 'mov'].includes(file.ext);
}

function isAudio(file: SmbFile): boolean {
  return ['mp3', 'flac', 'wav', 'aac', 'ogg', 'wma'].includes(file.ext);
}

function isImage(file: SmbFile): boolean {
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(file.ext);
}

function isText(file: SmbFile): boolean {
  return ['txt', 'md', 'json', 'js', 'ts', 'jsx', 'tsx', 'css', 'html', 'xml', 'yaml', 'yml', 'log', 'csv'].includes(file.ext);
}

function getSmbReadUrl(smbPath: string, mountId: string): string {
  const token = localStorage.getItem('lantern_auth_token') || '';
  const url = `/api/smb/read?path=${encodeURIComponent(smbPath)}&mountId=${encodeURIComponent(mountId)}&token=${encodeURIComponent(token)}`;
  console.log('[SMB Player] URL:', url);
  return url;
}

const VIDEO_MIME_TYPES: Record<string, string> = {
  mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
  avi: 'video/x-msvideo', mov: 'video/quicktime',
};

function VideoDurationLazy({ path, mountId }: { path: () => string; mountId?: string }) {
  const [dur, setDur] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const p = path();
    if (!p) return;
    getVideoDuration(p, mountId).then(d => { if (!cancelled && d > 0) setDur(fmtDuration(d)); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!dur) return null;
  return <div className="text-[10px] text-gray-400">{dur}</div>;
}

function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}

function VideoPlayer({ file, smbPath, mountId, onClose }: { file: SmbFile; smbPath: string; mountId: string; onClose: () => void }) {
  const videoUrl = getSmbReadUrl(smbPath, mountId);
  const mimeType = VIDEO_MIME_TYPES[file.ext] || 'video/mp4';

  return (
    <NativeVideoPlayer
      src={videoUrl}
      type={mimeType}
      title={file.name}
      onClose={onClose}
      filePath={smbPath}
      mountId={mountId}
      maxWidth="5xl"
    />
  );
}

function AudioPlayer({ file, smbPath, mountId, onClose }: { file: SmbFile; smbPath: string; mountId: string; onClose: () => void }) {
  const audioUrl = getSmbReadUrl(smbPath, mountId);
  const [error, setError] = useState<string | null>(null);
  return (
    <motion.div
      initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 50 }}
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[200] bg-white dark:bg-content1 rounded-xl shadow-2xl border border-primary-200/30 p-4 flex items-center gap-4 min-w-[400px]"
    >
      <span className="text-2xl font-bold text-gray-400">AUD</span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{file.name}</p>
        {error ? (
          <p className="text-xs text-red-500 mt-1">
            ! {error}
            <button onClick={() => { setError(null); }} className="ml-1 underline">重试</button>
          </p>
        ) : (
          <audio controls autoPlay className="w-full mt-1" style={{ height: 32 }}
            onError={(e) => {
              const a = e.currentTarget;
              setError(`播放失败 (${a.error?.code || '未知'})`);
            }}>
            <source src={audioUrl} />
          </audio>
        )}
      </div>
      <button onClick={onClose} className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded"><X size={16} /></button>
    </motion.div>
  );
}

function ImageViewer({ file, smbPath, mountId, onClose }: { file: SmbFile; smbPath: string; mountId: string; onClose: () => void }) {
  const imageUrl = getSmbReadUrl(smbPath, mountId);
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
        className="relative max-w-full max-h-full" onClick={e => e.stopPropagation()}
      >
        <button onClick={onClose} className="absolute -top-10 right-0 p-2 text-white hover:bg-white/10 rounded-lg">
          <X size={24} />
        </button>
        <img src={imageUrl} alt={file.name} className="max-w-full max-h-[85vh] rounded-xl object-contain shadow-2xl" />
      </motion.div>
    </motion.div>
  );
}

function TextEditor({ file, smbPath, mountId, onClose, onSave }: {
  file: SmbFile; smbPath: string; mountId: string; onClose: () => void;
  onSave?: (smbPath: string, content: string) => Promise<void>;
}) {
  const MAX_SIZE = 5 * 1024 * 1024; // 5MB
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [tooLarge, setTooLarge] = useState(false);
  const [fileSizeBytes, setFileSize] = useState<number | null>(null);
  const [showLargeFilePrompt, setShowLargeFilePrompt] = useState(false);

  // Step 1: check file size via /api/smb/info before fetching content
  useEffect(() => {
    let cancelled = false;
    api.get('/smb/info', { params: { path: smbPath, mountId } })
      .then(({ data }) => {
        if (cancelled) return;
        const size = data.size || 0;
        setFileSize(size);
        if (size > MAX_SIZE) {
          setShowLargeFilePrompt(true);
          setLoading(false);
        } else {
          fetchContent();
        }
      })
      .catch(() => {
        if (cancelled) return;
        fetchContent();
      });
    return () => { cancelled = true; };
  }, [smbPath, mountId]);

  function fetchContent() {
    let cancelled = false;
    const token = localStorage.getItem('lantern_auth_token') || '';
    setLoading(true);
    fetch(`/api/smb/read?path=${encodeURIComponent(smbPath)}&mountId=${encodeURIComponent(mountId)}&token=${encodeURIComponent(token)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async r => {
        if (!r.ok) throw new Error(await r.text());
        return r.text();
      })
      .then(text => {
        if (!cancelled) {
          if (text.length > MAX_SIZE && fileSizeBytes === null) {
            setContent(text.slice(0, MAX_SIZE));
            setTooLarge(true);
          } else {
            setContent(text);
          }
          setLoading(false);
        }
      })
      .catch(err => { if (!cancelled) { setError(err.message); setLoading(false); } });
    return () => { cancelled = true; };
  }

  const handlePreviewLargeFile = () => {
    setShowLargeFilePrompt(false);
    setTooLarge(true);
    setLoading(true);
    let cancelled = false;
    const token = localStorage.getItem('lantern_auth_token') || '';
    fetch(`/api/smb/read?path=${encodeURIComponent(smbPath)}&mountId=${encodeURIComponent(mountId)}&token=${encodeURIComponent(token)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async r => {
        if (!r.ok) throw new Error(await r.text());
        const text = await r.text();
        if (cancelled) return;
        setContent(text.slice(0, MAX_SIZE));
        setLoading(false);
      })
      .catch(err => { if (!cancelled) { setError(err.message); setLoading(false); } });
    return () => { cancelled = true; };
  };

  const handleDownloadLargeFile = () => {
    const downloadUrl = getSmbReadUrl(smbPath, mountId) + '&download=1';
    window.open(downloadUrl, '_blank');
  };

  const handleStartEdit = () => {
    if (tooLarge) return;
    setEditContent(content);
    setEditing(true);
  };

  const handleSave = async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(smbPath, editContent);
      setContent(editContent);
      setEditing(false);
      toast.success('文件已保存');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  if (showLargeFilePrompt) {
    return (
      <Modal isOpen onClose={onClose} size="md" placement="center">
        <ModalContent>
          <ModalHeader>
            <span className="truncate">{file.name}</span>
          </ModalHeader>
          <ModalBody className="pb-6 space-y-4">
            <div className="flex items-start gap-3 p-4 bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-200 dark:border-amber-800">
              <span className="text-2xl shrink-0">⚠️</span>
              <div>
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">文件过大，无法在浏览器中完整编辑</p>
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                  该文件大小为 {fileSizeBytes ? formatFileSize(fileSizeBytes) : `超过 ${formatFileSize(MAX_SIZE)}`}，超过编辑器支持的 {formatFileSize(MAX_SIZE)} 上限。
                </p>
                <p className="text-xs text-amber-500 dark:text-amber-500 mt-1">
                  编辑并保存大文件会截断内容，导致数据永久丢失。
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Button
                color="primary"
                variant="flat"
                onPress={handlePreviewLargeFile}
                startContent={<Monitor size={16} />}
              >
                仅预览前 {formatFileSize(MAX_SIZE)}（只读）
              </Button>
              <Button
                color="secondary"
                variant="flat"
                onPress={handleDownloadLargeFile}
                startContent={<Download size={16} />}
              >
                下载完整文件
              </Button>
              <Button
                variant="light"
                onPress={onClose}
              >
                关闭
              </Button>
            </div>
          </ModalBody>
        </ModalContent>
      </Modal>
    );
  }

  return (
    <Modal isOpen onClose={onClose} size="3xl" placement="center" scrollBehavior="inside">
      <ModalContent>
        <ModalHeader className="flex items-center justify-between">
          <span className="truncate">{file.name}</span>
          <div className="flex gap-2">
            {!editing ? (
              <Button size="sm" color="primary" onPress={handleStartEdit} isDisabled={tooLarge} startContent={<Pencil size={14} />}>
                编辑
              </Button>
            ) : (
              <>
                <Button size="sm" color="primary" onPress={handleSave} isDisabled={saving} startContent={saving ? <Spinner size="sm" color="white" /> : <Check size={14} />}>
                  {saving ? '保存中...' : '保存'}
                </Button>
                <Button size="sm" variant="light" onPress={() => setEditing(false)}>
                  取消
                </Button>
              </>
            )}
            <Button size="sm" variant="light" onPress={onClose}>
              <X size={14} />
            </Button>
          </div>
        </ModalHeader>
        <ModalBody className="pb-6">
          {loading ? <div className="flex justify-center py-8"><Spinner /></div> : error ? (
            <p className="text-red-500 text-sm">{error}</p>
          ) : (
            <>
              {tooLarge && (
                <div className="flex items-start gap-2 p-3 mb-3 bg-amber-50 dark:bg-amber-900/20 rounded-lg border border-amber-200 dark:border-amber-800">
                  <span className="text-sm shrink-0">⚠️</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-amber-800 dark:text-amber-200 font-medium">
                      文件超过 {formatFileSize(MAX_SIZE)}，仅显示前 {formatFileSize(MAX_SIZE)} 内容（只读模式）
                    </p>
                    <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                      编辑已禁用，以防保存时截断数据。如需编辑，请
                      <button onClick={handleDownloadLargeFile} className="underline mx-0.5 font-medium">下载完整文件</button>
                      后在本地编辑。
                    </p>
                  </div>
                </div>
              )}
              {editing ? (
                <textarea
                  value={editContent}
                  onChange={e => setEditContent(e.target.value)}
                  className="w-full min-h-[50vh] p-4 text-sm font-mono bg-gray-50 dark:bg-background border border-gray-200 dark:border-gray-700 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-secondary"
                  spellCheck={false}
                />
              ) : (
                <pre className="text-xs font-mono whitespace-pre-wrap break-words bg-gray-50 dark:bg-background p-4 rounded-xl max-h-[60vh] overflow-auto">
                  {content}
                </pre>
              )}
            </>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}


const SMB_SAVED_KEY = 'smb_saved_connections';

function loadSavedConnections(): Array<{ share: string; username: string; domain: string; label: string }> {
  try {
    const raw = localStorage.getItem(SMB_SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveConnection(cfg: { share: string; username: string; domain: string; label: string }) {
  const existing = loadSavedConnections();
  const filtered = existing.filter(c => c.share !== cfg.share);
  filtered.unshift(cfg);
  localStorage.setItem(SMB_SAVED_KEY, JSON.stringify(filtered.slice(0, 10)));
}

function ConnectForm({ onConnect, compact = false }: { onConnect: (cfg: { share: string; username: string; password: string; domain: string; label: string }) => Promise<void>; compact?: boolean }) {
  const savedConnections = loadSavedConnections();
  const [share, setShare] = useState(savedConnections[0]?.share || '');
  const [username, setUsername] = useState(savedConnections[0]?.username || '');
  const [password, setPassword] = useState('');
  const [domain, setDomain] = useState(savedConnections[0]?.domain || '');
  const [label, setLabel] = useState(savedConnections[0]?.label || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fillFromSaved = (idx: number) => {
    const c = savedConnections[idx];
    if (!c) return;
    setShare(c.share); setUsername(c.username); setDomain(c.domain); setLabel(c.label);
    setError('');
  };

  const handleSubmit = async () => {
    if (!share.trim()) { setError('请输入 SMB 共享地址'); return; }
    setLoading(true); setError('');
    try {
      await onConnect({ share: share.trim(), username: username.trim(), password, domain: domain.trim(), label: label.trim() });
      saveConnection({ share: share.trim(), username: username.trim(), domain: domain.trim(), label: label.trim() });
    } catch (err: any) {
      setError(err?.response?.data?.error || err.message || '连接失败');
    } finally { setLoading(false); }
  };

  return (
    <div className={`${compact ? '' : 'min-h-[calc(100vh-12rem)] flex items-center justify-center'}`}>
      <Card className={`w-full ${compact ? '' : 'max-w-lg'}`} radius="lg">
        <CardBody className={compact ? 'p-4 space-y-3' : 'p-8 space-y-5'}>
          {!compact && (
            <div className="text-center">
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-secondary to-secondary-400 flex items-center justify-center shadow-lg shadow-secondary/30">
                <HardDrive size={28} className="text-white" />
              </div>
              <h2 className="text-xl font-bold text-primary-900 dark:text-white">连接远程 SMB 共享</h2>
              <p className="text-xs text-gray-400 mt-1">输入 NAS 的 SMB 地址和凭据</p>
            </div>
          )}
          {compact && <h3 className="text-lg font-bold text-primary-900 dark:text-white">挂载新共享</h3>}
          {savedConnections.length > 0 && (
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-[10px] text-gray-400 self-center">最近连接:</span>
              {savedConnections.slice(0, 5).map((c, i) => (
                <button key={i} onClick={() => fillFromSaved(i)}
                  className="text-[10px] px-2 py-0.5 rounded-full bg-primary-100 dark:bg-primary-900 text-primary-600 hover:opacity-80 transition-opacity">
                  {c.label || c.share}
                </button>
              ))}
              <button onClick={() => {
                localStorage.removeItem(SMB_SAVED_KEY);
                window.location.reload();
              }} className="text-[10px] px-1.5 py-0.5 rounded-full text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950 transition-colors" title="清除所有记录">
                <X size={11} />
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="显示名称" placeholder="可选，如「NAS 电影盘」" value={label}
              onChange={e => setLabel(e.target.value)} size="sm" variant="bordered" radius="lg" />
            <Input label="SMB 地址" placeholder="例: \\192.168.1.50\Share" value={share}
              onChange={e => { setShare(e.target.value); setError(''); }} size="sm" variant="bordered" radius="lg" className="col-span-2 sm:col-span-1" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="用户名" placeholder="默认: guest" value={username}
              onChange={e => setUsername(e.target.value)} size="sm" variant="bordered" radius="lg" />
            <Input label="密码" type="password" placeholder="留空表示无密码" value={password}
              onChange={e => setPassword(e.target.value)} size="sm" variant="bordered" radius="lg" />
          </div>
          <Input label="域 (可选)" placeholder="WORKGROUP" value={domain}
            onChange={e => setDomain(e.target.value)} size="sm" variant="bordered" radius="lg" />
          {error && <p className="text-red-500 text-sm">{error}</p>}
          <Button fullWidth size={compact ? 'md' : 'lg'} color="primary" onPress={handleSubmit} isDisabled={loading}
            startContent={loading ? <Spinner size="sm" color="white" /> : <Server size={18} />}
            className="bg-gradient-to-r from-secondary to-secondary-400 shadow-lg text-white font-semibold" radius="lg">
            {loading ? '连接中...' : '连接'}
          </Button>
        </CardBody>
      </Card>
    </div>
  );
}

export default function SmbFileManager() {
  const { t } = useT();
  const {
    mounts, currentMountId, path, files, loading, viewMode, setViewMode,
    selectedFile, setSelectedFile, videoFile, setVideoFile, audioFile, setAudioFile,
    previewFile, setPreviewFile,
    showConnectModal, setShowConnectModal, ensureMounts, loadFiles, handleConnect,
    handleDisconnect, switchMount, navigateTo, navigateUp, makeSmbPath, handleDelete, handleSaveFile,
  } = useSmb();

  const [renameTarget, setRenameTarget] = useState<SmbFile | null>(null);
  const [renameName, setRenameName] = useState('');
  const [mkdirName, setMkdirName] = useState('');
  const [showMkdir, setShowMkdir] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => { ensureMounts(); }, [ensureMounts]);

  const handleFileClick = (file: SmbFile) => {
    if (file.type === 'folder') {
      navigateTo(makeSmbPath(file));
    } else {
      setSelectedFile(file);
      if (isImage(file)) {
        setPreviewFile({ file, smbPath: makeSmbPath(file), kind: 'image' });
      } else if (isText(file)) {
        setPreviewFile({ file, smbPath: makeSmbPath(file), kind: 'text' });
      }
    }
  };

  const handlePlay = (file: SmbFile) => {
    const smbPath = makeSmbPath(file);
    if (isVideo(file)) setVideoFile({ file, smbPath });
    else if (isAudio(file)) setAudioFile({ file, smbPath });
  };

  const handleDownload = (file: SmbFile) => {
    if (!currentMountId) return;
    const smbPath = makeSmbPath(file);
    const token = localStorage.getItem('lantern_auth_token') || '';
    const url = `/api/smb/read?path=${encodeURIComponent(smbPath)}&mountId=${encodeURIComponent(currentMountId)}&token=${encodeURIComponent(token)}&download=1`;
    const a = document.createElement('a');
    a.href = url; a.download = file.name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  const handleUpload = async (files: FileList | File[]) => {
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;
    if (!currentMountId) { toast.error('未连接 SMB，请先配置连接'); return; }
    const token = localStorage.getItem('lantern_auth_token') || '';
    for (const file of fileArr) {
      setUploading(true); setUploadProgress(0);
      try {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `/api/smb/upload?path=${encodeURIComponent(path)}&mountId=${encodeURIComponent(currentMountId)}`);
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100));
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(xhr.responseText || 'Upload failed'));
          };
          xhr.onerror = () => reject(new Error('上传失败'));
          xhr.send(file);
        });
        toast.success(`${file.name} 上传完成`);
      } catch { toast.error(`${file.name} 上传失败`); }
    }
    setUploading(false); setUploadProgress(0);
    loadFiles(path);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) handleUpload(e.target.files);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    if (e.dataTransfer.files?.length) handleUpload(e.dataTransfer.files);
  };

  const handleRename = async () => {
    if (!renameTarget || !renameName.trim()) return;
    const oldPath = path ? `${path.replace(/\\/g, '/')}/${renameTarget.name}` : renameTarget.name;
    try {
      await api.post('/smb/rename', { filePath: oldPath, newName: renameName.trim(), mountId: currentMountId });
      toast.success('已重命名');
      setRenameTarget(null); setRenameName('');
      loadFiles(path);
    } catch { toast.error('重命名失败'); }
  };

  const handleMkdir = async () => {
    if (!mkdirName.trim()) return;
    try {
      await api.post('/smb/mkdir', { parentPath: path, name: mkdirName.trim(), mountId: currentMountId });
      toast.success('文件夹已创建');
      setShowMkdir(false); setMkdirName('');
      loadFiles(path);
    } catch { toast.error('创建失败'); }
  };

  const pathParts = path ? path.replace(/\\/g, '/').split('/').filter(Boolean) : [];
  const breadcrumbs = [
    { name: '共享根目录', path: '' },
    ...pathParts.map((name, i) => ({ name, path: pathParts.slice(0, i + 1).join('/') })),
  ];

  if (mounts.length === 0 && !showConnectModal) {
    return (
      <div className="p-6">
        <ConnectForm onConnect={handleConnect} />
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col h-[calc(100vh-8rem)] p-6 relative ${dragOver ? 'ring-2 ring-secondary ring-inset' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div className="absolute inset-0 z-50 bg-secondary/10 backdrop-blur-sm flex items-center justify-center rounded-xl pointer-events-none">
          <div className="text-center">
            <Upload size={48} className="text-secondary mx-auto mb-2" />
            <p className="text-lg font-bold text-secondary">释放文件以上传</p>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <HardDrive className="text-secondary shrink-0" />
        <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0 scrollbar-hide">
          {mounts.map(m => (
            <div key={m.mountId} className={`flex items-center gap-0.5 shrink-0 px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
              m.mountId === currentMountId
                ? 'bg-secondary/15 text-secondary ring-1 ring-secondary/30'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}>
              <button onClick={() => switchMount(m.mountId)} className="flex items-center gap-1.5 truncate max-w-[160px]" title={m.share}>
                <Folder size={12} className="shrink-0" />
                <span className="truncate">{m.label}</span>
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); handleDisconnect(m.mountId); }}
                className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/30 hover:text-red-500 ml-0.5"
                title="断开挂载"
              ><X size={12} /></button>
            </div>
          ))}
          <Button size="sm" variant="light" isIconOnly onPress={() => setShowConnectModal(true)}
            className="shrink-0 min-w-[28px] h-[28px]" title="挂载新共享">
            <Plus size={14} />
          </Button>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button size="sm" variant="flat" onPress={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')} isIconOnly>
            {viewMode === 'list' ? <LayoutGrid size={16} /> : <List size={16} />}
          </Button>
          <Button size="sm" variant="flat" onPress={() => loadFiles(path)} startContent={<RefreshCw size={14} />}>刷新</Button>
        </div>
      </div>

      <div className="flex items-center gap-1 mb-3 text-sm text-gray-500 overflow-x-auto flex-wrap">
        {breadcrumbs.map((crumb, i) => (
          <span key={crumb.path} className="flex items-center gap-1 whitespace-nowrap">
            {i > 0 && <ChevronRight size={12} />}
            <button onClick={() => navigateTo(crumb.path)} className="hover:text-secondary hover:underline transition-colors">
              {crumb.name}
            </button>
          </span>
        ))}
        <span className="flex items-center gap-1 ml-2">
          <Button size="sm" variant="light" isIconOnly onPress={navigateUp} isDisabled={!path}>
            <ChevronLeft size={14} />
          </Button>
          <Button size="sm" variant="light" onPress={() => setShowMkdir(!showMkdir)} startContent={<FolderPlus size={14} />}>
            新建文件夹
          </Button>
          <Button size="sm" variant="light" onPress={() => uploadRef.current?.click()} startContent={<Upload size={14} />} isDisabled={uploading}>
            {uploading ? `上传中 ${uploadProgress}%` : '上传'}
          </Button>
          <input ref={uploadRef} type="file" className="hidden" onChange={handleFileInput} multiple />
        </span>
      </div>

      {showMkdir && (
        <div className="flex items-center gap-2 mb-3">
          <Input size="sm" placeholder="文件夹名称" value={mkdirName}
            onChange={e => setMkdirName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleMkdir(); }} className="w-48" />
          <Button size="sm" color="primary" onPress={handleMkdir}><Check size={14} /></Button>
          <Button size="sm" variant="light" onPress={() => { setShowMkdir(false); setMkdirName(''); }}><X size={14} /></Button>
        </div>
      )}

      {renameTarget && (
        <div className="flex items-center gap-2 mb-3">
          <Input size="sm" placeholder="新名称" value={renameName}
            onChange={e => setRenameName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleRename(); }} className="w-48" />
          <Button size="sm" color="primary" onPress={handleRename}><Check size={14} /></Button>
          <Button size="sm" variant="light" onPress={() => { setRenameTarget(null); setRenameName(''); }}><X size={14} /></Button>
        </div>
      )}

      {loading ? (
        <div className="flex-1 flex items-center justify-center"><Spinner size="lg" /></div>
      ) : files.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-gray-400">空目录</div>
      ) : viewMode === 'list' ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-gray-400 border-b border-gray-200 dark:border-gray-700 sticky top-0 bg-background dark:bg-background">
              <tr>
                <th className="py-2 px-2 w-8"></th>
                <th className="py-2 px-2">文件名</th>
                <th className="py-2 px-2 w-24 text-right">大小</th>
                <th className="py-2 px-2 w-40">修改时间</th>
                <th className="py-2 px-2 w-32 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {files.map(f => (
                <tr key={f.id}
                  className={`border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-900/50 cursor-pointer ${selectedFile?.id === f.id ? 'bg-secondary/10' : ''}`}
                  onClick={() => handleFileClick(f)}
                  onDoubleClick={() => f.type === 'folder' ? handleFileClick(f) : handlePlay(f)}>
                  <td className="py-2 px-2 text-lg">{getFileIcon(f)}</td>
                  <td className="py-2 px-2 font-medium truncate max-w-[300px]">{f.name}</td>
                  <td className="py-2 px-2 text-right text-gray-400">{f.type === 'folder' ? '-' : formatSize(f.size)}</td>
                  <td className="py-2 px-2 text-gray-400">{formatDate(f.modified)}</td>
                  <td className="py-2 px-2 text-right">
                    <div className="flex items-center justify-end gap-1" onClick={e => e.stopPropagation()}>
                      {f.type === 'file' && (isVideo(f) || isAudio(f)) && (
                        <Tooltip content="播放"><Button size="sm" variant="light" isIconOnly onPress={() => handlePlay(f)}><Play size={14} /></Button></Tooltip>
                      )}
                      {f.type === 'file' && (isImage(f) || isText(f)) && (
                        <Tooltip content="查看"><Button size="sm" variant="light" isIconOnly onPress={() => handleFileClick(f)}><Monitor size={14} /></Button></Tooltip>
                      )}
                      {f.type === 'file' && (
                        <Tooltip content="下载"><Button size="sm" variant="light" isIconOnly onPress={() => handleDownload(f)}><Download size={14} /></Button></Tooltip>
                      )}
                      <Tooltip content="重命名"><Button size="sm" variant="light" isIconOnly onPress={() => { setRenameTarget(f); setRenameName(f.name); }}><Pencil size={14} /></Button></Tooltip>
                      <Tooltip content="删除"><Button size="sm" variant="light" color="danger" isIconOnly onPress={() => handleDelete(f)}><Trash2 size={14} /></Button></Tooltip>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3">
            {files.map(f => (
              <motion.div key={f.id} whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
                className={`p-3 rounded-xl cursor-pointer border text-center ${selectedFile?.id === f.id ? 'bg-secondary/10 border-secondary/30' : 'border-transparent hover:bg-gray-100 dark:hover:bg-gray-900/50'}`}
                onClick={() => handleFileClick(f)}
                onDoubleClick={() => f.type === 'folder' ? handleFileClick(f) : handlePlay(f)}>
                {f.type === 'file' && isVideo(f) ? (
                  <img src={(() => { try { return getThumbnailUrl(atob(f.id), { time: 5, width: 240, mountId: currentMountId || undefined }); } catch { return ''; } })()}
                    className="w-full aspect-video object-cover rounded-lg mb-1 bg-gray-100 dark:bg-gray-800"
                    alt={f.name} loading="lazy"
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                ) : null}
                {(f.type !== 'file' || !isVideo(f)) && <div className="text-3xl mb-1">{getFileIcon(f)}</div>}
                <div className="text-xs font-medium truncate">{f.name}</div>
                <div className="text-[10px] text-gray-400">{f.type === 'folder' ? '' : formatSize(f.size)}</div>
                {f.type === 'file' && isVideo(f) ? <VideoDurationLazy path={() => { try { return atob(f.id); } catch { return ''; } }} mountId={currentMountId || undefined} /> : null}
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {selectedFile && selectedFile.type === 'file' && (
        <div className="border-t border-gray-200 dark:border-gray-700 mt-3 pt-3 flex items-center gap-3">
          <span className="text-2xl">{getFileIcon(selectedFile)}</span>
          <div className="flex-1 min-w-0">
            <p className="font-medium truncate">{selectedFile.name}</p>
            <p className="text-xs text-gray-400">{formatSize(selectedFile.size)} · {formatDate(selectedFile.modified)}</p>
          </div>
          <div className="flex gap-1">
            {(isVideo(selectedFile) || isAudio(selectedFile)) && (
              <Button size="sm" color="primary" onPress={() => handlePlay(selectedFile)} startContent={<Play size={14} />}>播放</Button>
            )}
            {(isImage(selectedFile) || isText(selectedFile)) && (
              <Button size="sm" color="primary" onPress={() => handleFileClick(selectedFile)} startContent={<Monitor size={14} />}>查看</Button>
            )}
            <Button size="sm" variant="flat" onPress={() => handleDownload(selectedFile)} startContent={<Download size={14} />}>下载</Button>
            <Button size="sm" variant="flat" color="danger" onPress={() => handleDelete(selectedFile)} startContent={<Trash2 size={14} />}>删除</Button>
          </div>
        </div>
      )}

      <Modal isOpen={showConnectModal} onClose={() => setShowConnectModal(false)} size="lg" placement="center">
        <ModalContent>
          <ModalHeader>挂载新 SMB 共享</ModalHeader>
          <ModalBody>
            <ConnectForm onConnect={handleConnect} compact />
          </ModalBody>
        </ModalContent>
      </Modal>

      <AnimatePresence>
        {videoFile && currentMountId && <VideoPlayer file={videoFile.file} smbPath={videoFile.smbPath} mountId={currentMountId} onClose={() => setVideoFile(null)} />}
        {audioFile && currentMountId && <AudioPlayer file={audioFile.file} smbPath={audioFile.smbPath} mountId={currentMountId} onClose={() => setAudioFile(null)} />}
        {previewFile && currentMountId && previewFile.kind === 'image' && (
          <ImageViewer file={previewFile.file} smbPath={previewFile.smbPath} mountId={currentMountId} onClose={() => setPreviewFile(null)} />
        )}
      </AnimatePresence>
      {previewFile && currentMountId && previewFile.kind === 'text' && (
        <TextEditor file={previewFile.file} smbPath={previewFile.smbPath} mountId={currentMountId} onClose={() => setPreviewFile(null)} onSave={handleSaveFile} />
      )}
    </div>
  );
}
