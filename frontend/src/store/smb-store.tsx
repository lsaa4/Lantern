import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { api } from './api';

export interface SmbFile {
  id: string;
  name: string;
  type: 'file' | 'folder';
  size: number;
  modified: string;
  ext: string;
}

export interface Mount {
  mountId: string;
  label: string;
  share: string;
  host: string;
  shareName: string;
  connectedAt: string;
}

export type ViewMode = 'list' | 'grid';
export type SortKey = 'name' | 'size' | 'modified';
export type SortDir = 'asc' | 'desc';

const LS_MOUNT = 'lantern_smb_mount';
const LS_PATH = 'lantern_smb_path';
const LS_VIEW = 'lantern_smb_view';
const LS_SORT = 'lantern_smb_sort';

export interface SmbContextValue {
  mounts: Mount[];
  currentMountId: string | null;
  path: string;
  files: SmbFile[];
  loading: boolean;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  sortKey: SortKey;
  sortDir: SortDir;
  setSort: (k: SortKey, d: SortDir) => void;
  selectedFile: SmbFile | null;
  setSelectedFile: (f: SmbFile | null) => void;
  videoFile: { file: SmbFile; smbPath: string } | null;
  setVideoFile: (f: { file: SmbFile; smbPath: string } | null) => void;
  audioFile: { file: SmbFile; smbPath: string } | null;
  setAudioFile: (f: { file: SmbFile; smbPath: string } | null) => void;
  previewFile: { file: SmbFile; smbPath: string; kind: 'image' | 'text' } | null;
  setPreviewFile: (f: { file: SmbFile; smbPath: string; kind: 'image' | 'text' } | null) => void;
  showConnectModal: boolean;
  setShowConnectModal: (v: boolean) => void;
  ensureMounts: () => void;
  loadFiles: (dirPath: string, mountId?: string) => Promise<void>;
  handleConnect: (cfg: { share: string; username: string; password: string; domain: string; label: string }) => Promise<void>;
  handleDisconnect: (mountId: string) => Promise<void>;
  switchMount: (mountId: string) => void;
  navigateTo: (dirPath: string) => void;
  navigateUp: () => void;
  makeSmbPath: (file: SmbFile) => string;
  handleDelete: (file: SmbFile) => Promise<void>;
  handleSaveFile: (smbPath: string, content: string) => Promise<void>;
}

const SmbContext = createContext<SmbContextValue | null>(null);

export function SmbProvider({ children }: { children: ReactNode }) {
  const [mounts, setMounts] = useState<Mount[]>([]);
  const [currentMountId, setCurrentMountId] = useState<string | null>(() => localStorage.getItem(LS_MOUNT));
  const [path, setPath] = useState(() => localStorage.getItem(LS_PATH) || '');
  const [files, setFiles] = useState<SmbFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewModeState] = useState<ViewMode>(() => (localStorage.getItem(LS_VIEW) as ViewMode) || 'list');
  const [sortKey, setSortKey] = useState<SortKey>(() => {
    try { const r = JSON.parse(localStorage.getItem(LS_SORT) || '{}'); return r.key || 'name'; } catch { return 'name'; }
  });
  const [sortDir, setSortDir] = useState<SortDir>(() => {
    try { const r = JSON.parse(localStorage.getItem(LS_SORT) || '{}'); return r.dir || 'asc'; } catch { return 'asc'; }
  });
  const [selectedFile, setSelectedFile] = useState<SmbFile | null>(null);
  const [videoFile, setVideoFile] = useState<{ file: SmbFile; smbPath: string } | null>(null);
  const [audioFile, setAudioFile] = useState<{ file: SmbFile; smbPath: string } | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: SmbFile; smbPath: string; kind: 'image' | 'text' } | null>(null);
  const [showConnectModal, setShowConnectModal] = useState(false);

  const mountsLoadedRef = useRef(false);
  const mountsRef = useRef<Mount[]>([]);
  mountsRef.current = mounts;
  const currentMountIdRef = useRef<string | null>(currentMountId);
  currentMountIdRef.current = currentMountId;
  const loadFilesRef = useRef<(dirPath: string, mountId?: string) => Promise<void>>(async () => {});

  const setViewMode = useCallback((m: ViewMode) => { setViewModeState(m); localStorage.setItem(LS_VIEW, m); }, []);
  const setSort = useCallback((k: SortKey, d: SortDir) => {
    setSortKey(k); setSortDir(d); localStorage.setItem(LS_SORT, JSON.stringify({ key: k, dir: d }));
  }, []);

  const persistPath = useCallback((p: string) => { setPath(p); localStorage.setItem(LS_PATH, p); }, []);
  const persistMount = useCallback((m: string | null) => {
    setCurrentMountId(m);
    if (m) localStorage.setItem(LS_MOUNT, m); else localStorage.removeItem(LS_MOUNT);
  }, []);

  const removeLocalMount = useCallback((mountId: string) => {
    const next = mountsRef.current.filter(m => m.mountId !== mountId);
    setMounts(next);
    if (currentMountIdRef.current === mountId) {
      if (next.length > 0) {
        persistMount(next[0].mountId);
        loadFilesRef.current('', next[0].mountId);
      } else {
        persistMount(null);
        setFiles([]);
        persistPath('');
      }
    }
  }, [persistMount, persistPath]);

  const handleDisconnect = useCallback(async (mountId: string) => {
    try { await api.post('/smb/disconnect', { mountId }); }
    catch (e: any) { toast.error(e?.response?.data?.error || e?.message || '断开连接失败'); return; }
    removeLocalMount(mountId);
  }, [removeLocalMount]);

  const loadFiles = useCallback(async (dirPath: string, mountId?: string) => {
    const mid = mountId || currentMountIdRef.current;
    if (!mid) return;
    setLoading(true);
    try {
      const { data } = await api.get('/smb/list', { params: { path: dirPath, mountId: mid } });
      setFiles(data.files || []);
      persistPath(data.path || dirPath);
    } catch (err: any) {
      const status = err?.response?.status;
      const code = err?.response?.data?.code;
      if (status === 409 || code === 'SMB_NOT_CONNECTED') {
        removeLocalMount(mid);
        toast.error(err?.response?.data?.error || 'SMB 连接已断开，请重新挂载');
      } else if (status !== 401) {
        // 失败时保持当前 dirPath，不重置为根目录
        toast.error(err?.response?.data?.error || '加载文件列表失败');
      }
    } finally { setLoading(false); }
  }, [persistPath, removeLocalMount]);
  loadFilesRef.current = loadFiles;

  const ensureMounts = useCallback(() => {
    if (mountsLoadedRef.current) return;
    mountsLoadedRef.current = true;
    api.get('/smb/mounts').then(({ data }) => {
      if (data.mounts?.length > 0) {
        setMounts(data.mounts);
        const savedMount = localStorage.getItem(LS_MOUNT);
        const target = data.mounts.find((m: Mount) => m.mountId === savedMount) || data.mounts[0];
        persistMount(target.mountId);
        const savedPath = localStorage.getItem(LS_PATH) || '';
        loadFiles(savedPath, target.mountId);
      }
    }).catch((err: any) => {
      // 失败时重置标记，允许后续重试
      mountsLoadedRef.current = false;
      toast.error(err?.response?.data?.error || '获取挂载列表失败');
    });
  }, [loadFiles, persistMount]);

  const handleConnect = useCallback(async (cfg: { share: string; username: string; password: string; domain: string; label: string }) => {
    const { data } = await api.post('/smb/connect', cfg);
    const newMount: Mount = {
      mountId: data.mountId, label: data.label, share: cfg.share,
      host: data.host || '', shareName: data.shareName || '', connectedAt: new Date().toISOString(),
    };
    setMounts(prev => [...prev, newMount]);
    persistMount(data.mountId);
    setFiles(data.files || []);
    persistPath('');
    setShowConnectModal(false);
    toast.success(`已挂载: ${data.label}`);
  }, [persistMount, persistPath]);

  const switchMount = useCallback((mountId: string) => {
    persistMount(mountId);
    setSelectedFile(null);
    persistPath('');
    loadFiles('', mountId);
  }, [loadFiles, persistMount, persistPath]);

  const navigateTo = useCallback((dirPath: string) => loadFiles(dirPath), [loadFiles]);
  const navigateUp = useCallback(() => {
    const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
    parts.pop();
    navigateTo(parts.join('/'));
  }, [path, navigateTo]);

  const makeSmbPath = useCallback((file: SmbFile) => path ? `${path.replace(/\\/g, '/')}/${file.name}` : file.name, [path]);

  const handleDelete = useCallback(async (file: SmbFile) => {
    if (!confirm(`确定删除 ${file.name}？`)) return;
    const smbPath = path ? `${path.replace(/\\/g, '/')}/${file.name}` : file.name;
    try {
      await api.delete('/smb/delete', { params: { path: smbPath, mountId: currentMountId } });
      toast.success('已删除');
      setSelectedFile(null);
      loadFiles(path);
    } catch { toast.error('删除失败'); }
  }, [path, currentMountId, loadFiles]);

  const handleSaveFile = useCallback(async (smbPath: string, content: string) => {
    const token = localStorage.getItem('lantern_auth_token') || '';
    const res = await fetch('/api/smb/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ path: smbPath, content, mountId: currentMountId }),
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || '保存失败'); }
    loadFiles(path);
  }, [currentMountId, path, loadFiles]);

  const value: SmbContextValue = {
    mounts, currentMountId, path, files, loading, viewMode, setViewMode,
    sortKey, sortDir, setSort, selectedFile, setSelectedFile,
    videoFile, setVideoFile, audioFile, setAudioFile, previewFile, setPreviewFile,
    showConnectModal, setShowConnectModal,
    ensureMounts, loadFiles, handleConnect, handleDisconnect, switchMount,
    navigateTo, navigateUp, makeSmbPath, handleDelete, handleSaveFile,
  };

  return <SmbContext.Provider value={value}>{children}</SmbContext.Provider>;
}

export function useSmb() {
  const ctx = useContext(SmbContext);
  if (!ctx) throw new Error('useSmb must be used within a SmbProvider');
  return ctx;
}
