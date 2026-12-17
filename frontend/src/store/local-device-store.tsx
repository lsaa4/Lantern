import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import {
  fetchLocalDeviceInfo,
  fetchLocalFsList,
  fetchLocalFsDrives,
  createLocalFsDir,
  deleteLocalFsEntry,
  renameLocalFsEntry,
  getLocalDeviceMediaUrl,
  clearStorageToken,
  isStorageAuthenticated,
  type LocalDeviceInfo,
} from './api';

export interface LocalFile {
  id: string;
  name: string;
  type: 'file' | 'folder';
  size: number;
  modified: string;
  ext?: string;
}
export type ViewMode = 'list' | 'grid';

const AUDIO_EXTS = ['mp3', 'flac', 'wav', 'aac', 'ogg', 'wma'];
const VIDEO_EXTS = ['mp4', 'mkv', 'avi', 'mov', 'webm'];
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'svg', 'gif', 'bmp', 'dng'];

export function isMediaFile(file: LocalFile): 'audio' | 'video' | 'image' | null {
  const ext = file.ext || '';
  if (AUDIO_EXTS.includes(ext)) return 'audio';
  if (VIDEO_EXTS.includes(ext)) return 'video';
  if (IMAGE_EXTS.includes(ext)) return 'image';
  return null;
}

const LS_PATH = 'lantern_localdevice_path';
const LS_VIEW = 'lantern_localdevice_view';

export interface LocalDeviceContextValue {
  info: LocalDeviceInfo | null;
  loading: boolean;
  error: string;
  ensureStarted: () => void;
  fetchInfo: () => Promise<void>;

  showStorage: boolean;
  setShowStorage: (v: boolean) => void;
  storageAuthed: boolean;
  showAuth: boolean;
  setShowAuth: (v: boolean) => void;
  handleOpenStorage: () => void;
  handleAuthSuccess: () => void;
  handleLock: () => void;
  resetStorageLogout: () => void;

  fbPath: string;
  fbFiles: LocalFile[];
  fbLoading: boolean;
  fbViewMode: ViewMode;
  setFbViewMode: (m: ViewMode) => void;
  fbSelectedFile: LocalFile | null;
  setFbSelectedFile: (f: LocalFile | null) => void;
  loadFiles: (fsPath: string) => Promise<void>;
  navigateTo: (fsPath: string) => void;
  navigateUp: () => void;
  handleCreateFolder: () => Promise<void>;
  handleDelete: (file: LocalFile) => Promise<void>;
  handleRename: (file: LocalFile) => Promise<void>;

  mediaUrl: string | null;
  mediaType: 'audio' | 'video' | 'image' | null;
  showImage: boolean;
  videoPath: string;
  handlePlayMedia: (file: LocalFile) => void;
  closeMedia: () => void;
}

const LocalDeviceContext = createContext<LocalDeviceContextValue | null>(null);

export function LocalDeviceProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<LocalDeviceInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showStorage, setShowStorage] = useState(false);
  const [storageAuthed, setStorageAuthed] = useState(() => isStorageAuthenticated());
  const [showAuth, setShowAuth] = useState(false);

  const [fbPath, setFbPath] = useState(() => localStorage.getItem(LS_PATH) || '');
  const [fbFiles, setFbFiles] = useState<LocalFile[]>([]);
  const [fbLoading, setFbLoading] = useState(false);
  const [fbViewMode, setFbViewModeState] = useState<ViewMode>(() => (localStorage.getItem(LS_VIEW) as ViewMode) || 'list');
  const [fbSelectedFile, setFbSelectedFile] = useState<LocalFile | null>(null);

  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'audio' | 'video' | 'image' | null>(null);
  const [showImage, setShowImage] = useState(false);
  const [videoPath, setVideoPath] = useState('');
  const startedRef = useRef(false);
  const intervalsRef = useRef<ReturnType<typeof setInterval>[]>([]);
  useEffect(() => () => { intervalsRef.current.forEach(clearInterval); }, []);

  const setFbViewMode = useCallback((m: ViewMode) => {
    setFbViewModeState(m);
    localStorage.setItem(LS_VIEW, m);
  }, []);

  const fetchInfo = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchLocalDeviceInfo();
      setInfo(data);
    } catch (e: any) {
      if (!e?.response) setError('无法连接后端服务');
      else setError('获取系统信息失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const ensureStarted = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    fetchInfo();
    const id = setInterval(() => {
      if (document.hidden) return;
      fetchInfo();
    }, 10000);
    intervalsRef.current.push(id);
  }, [fetchInfo]);

  const loadFiles = useCallback(async (fsPath: string) => {
    setFbLoading(true);
    try {
      let result;
      if (!fsPath) {
        result = await fetchLocalFsDrives();
      } else {
        result = await fetchLocalFsList(fsPath);
      }
      setFbFiles(result.files);
    } catch {
      if (fsPath) {
        setFbPath('');
        localStorage.removeItem(LS_PATH);
        setFbFiles([]);
      } else {
        setFbFiles([]);
      }
      toast.error('加载文件列表失败');
    } finally {
      setFbLoading(false);
    }
  }, []);

  useEffect(() => {
    const onLogout = () => {
      setStorageAuthed(false);
      setShowStorage(false);
    };
    const onLogin = () => {
      setStorageAuthed(true);
    };
    window.addEventListener('storage:logout', onLogout);
    window.addEventListener('storage:login', onLogin);
    return () => {
      window.removeEventListener('storage:logout', onLogout);
      window.removeEventListener('storage:login', onLogin);
    };
  }, []);

  useEffect(() => {
    if (showStorage && storageAuthed) loadFiles(fbPath);
  }, [fbPath, showStorage, storageAuthed, loadFiles]);

  const navigateTo = useCallback((fsPath: string) => {
    setFbPath(fsPath);
    localStorage.setItem(LS_PATH, fsPath);
    setFbSelectedFile(null);
  }, []);

  const navigateUp = useCallback(() => {
    setFbPath(p => {
      const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
      parts.pop();
      const np = parts.join('/');
      localStorage.setItem(LS_PATH, np);
      return np;
    });
    setFbSelectedFile(null);
  }, []);

  const handleCreateFolder = useCallback(async () => {
    const name = prompt('输入文件夹名称：');
    if (!name?.trim()) return;
    try {
      await createLocalFsDir(fbPath, name.trim());
      await loadFiles(fbPath);
      toast.success('已创建');
    } catch (e: any) {
      toast.error(e?.response?.data?.error || '创建失败');
    }
  }, [fbPath, loadFiles]);

  const handleDelete = useCallback(async (file: LocalFile) => {
    if (!confirm(`确定删除 ${file.name}？`)) return;
    const filePath = fbPath ? `${fbPath.replace(/\\/g, '/')}/${file.name}` : file.name;
    try {
      await deleteLocalFsEntry(filePath);
      await loadFiles(fbPath);
      setFbSelectedFile(null);
      toast.success('已删除');
    } catch { toast.error('删除失败'); }
  }, [fbPath, loadFiles]);

  const handleRename = useCallback(async (file: LocalFile) => {
    const newName = prompt('新名称：', file.name);
    if (!newName?.trim() || newName === file.name) return;
    const filePath = fbPath ? `${fbPath.replace(/\\/g, '/')}/${file.name}` : file.name;
    try {
      await renameLocalFsEntry(filePath, newName.trim());
      await loadFiles(fbPath);
      toast.success('已重命名');
    } catch { toast.error('重命名失败'); }
  }, [fbPath, loadFiles]);

  const handlePlayMedia = useCallback((file: LocalFile) => {
    const mt = isMediaFile(file);
    if (!mt) return;
    const filePath = fbPath ? `${fbPath.replace(/\\/g, '/')}/${file.name}` : file.name;
    const url = getLocalDeviceMediaUrl(filePath);
    setMediaUrl(url);
    if (mt === 'image') { setMediaType('image'); setShowImage(true); }
    else if (mt === 'audio') setMediaType('audio');
    else if (mt === 'video') { setMediaType('video'); setVideoPath(filePath); }
  }, [fbPath]);

  const closeMedia = useCallback(() => {
    setMediaUrl(null); setMediaType(null); setShowImage(false); setVideoPath('');
  }, []);

  const handleOpenStorage = useCallback(() => {
    if (storageAuthed) setShowStorage(true);
    else setShowAuth(true);
  }, [storageAuthed]);

  const handleAuthSuccess = useCallback(() => {
    setStorageAuthed(true);
    setShowAuth(false);
    setShowStorage(true);
  }, []);

  const handleLock = useCallback(() => {
    clearStorageToken();
    setStorageAuthed(false);
    setShowStorage(false);
  }, []);

  const resetStorageLogout = useCallback(() => {
    setStorageAuthed(false);
    setShowStorage(false);
  }, []);

  const value: LocalDeviceContextValue = {
    info, loading, error, ensureStarted, fetchInfo,
    showStorage, setShowStorage, storageAuthed, showAuth, setShowAuth,
    handleOpenStorage, handleAuthSuccess, handleLock, resetStorageLogout,
    fbPath, fbFiles, fbLoading, fbViewMode, setFbViewMode, fbSelectedFile, setFbSelectedFile,
    loadFiles, navigateTo, navigateUp, handleCreateFolder, handleDelete, handleRename,
    mediaUrl, mediaType, showImage, videoPath,
    handlePlayMedia, closeMedia,
  };

  return <LocalDeviceContext.Provider value={value}>{children}</LocalDeviceContext.Provider>;
}

export function useLocalDevice() {
  const ctx = useContext(LocalDeviceContext);
  if (!ctx) throw new Error('useLocalDevice must be used within a LocalDeviceProvider');
  return ctx;
}
