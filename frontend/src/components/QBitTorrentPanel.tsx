import { useState, useEffect, useCallback, useRef } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Table, TableHeader, TableBody, TableColumn, TableRow, TableCell } from '@heroui/table';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import toast from 'react-hot-toast';
import {
  Download, Upload, Activity, Pause,
  Plus, Trash2, Play, Zap, LogOut, FileUp, Lock,
} from 'lucide-react';
import { api, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';

interface TorrentItem {
  id: string;
  name: string;
  hash: string;
  progress: number;
  size: string;
  speed: string;
  uploadSpeed: string;
  status: 'downloading' | 'paused' | 'seeding' | 'queued';
  eta: string;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatEta(eta: number): string {
  if (eta == null || eta < 0 || eta === 8640000) return '--';
  if (eta < 60) return eta + 's';
  if (eta < 3600) return Math.floor(eta / 60) + 'm ' + (eta % 60) + 's';
  if (eta < 86400) return Math.floor(eta / 3600) + 'h ' + Math.floor((eta % 3600) / 60) + 'm';
  return Math.floor(eta / 86400) + 'd ' + Math.floor((eta % 86400) / 3600) + 'h';
}

function mapQbStatus(state: string): TorrentItem['status'] {
  switch (state) {
    case 'pausedDL': case 'pausedUP': return 'paused';
    case 'stalledDL': case 'downloading': case 'forcedDL': case 'metaDL': case 'forcedMetaDL': return 'downloading';
    case 'uploading': case 'forcedUP': case 'stalledUP': return 'seeding';
    case 'queuedDL': case 'queuedUP': case 'checkingDL': case 'checkingUP': case 'checkingResumeData': return 'queued';
    default: return 'paused';
  }
}

const STATUS_LABELS: Record<string, string> = {
  downloading: '下载中',
  paused: '已暂停',
  seeding: '做种中',
  queued: '排队中',
};
const STATUS_COLORS: Record<string, "success" | "warning" | "danger" | "default" | "primary" | "secondary"> = {
  downloading: 'success',
  paused: 'warning',
  seeding: 'primary',
  queued: 'default',
};

interface Props {
  isOpen: boolean;
  service: DiscoveredService;
  onClose: () => void;
}

export default function QBitTorrentPanel({ isOpen, service, onClose }: Props) {
  const { t } = useT();
  const [authed, setAuthed] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [torrents, setTorrents] = useState<TorrentItem[]>([]);
  const [realStats, setRealStats] = useState({ dlSpeed: '--', ulSpeed: '--' });
  const [dlLimit, setDlLimit] = useState(0);
  const [ulLimit, setUpLimit] = useState(0);
  const [magnetInput, setMagnetInput] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [actingHashes, setActingHashes] = useState<Set<string>>(new Set());
  const [uploadingFile, setUploadingFile] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── qb-proxy: call qBittorrent API via authenticated backend proxy ──
  const qbProxy = useCallback(async (path: string, method = 'GET', body?: any, contentType = 'form'): Promise<any> => {
    try {
      const { data } = await api.post(`/services/${service.id}/qb-proxy`, { path, method, body, contentType });
      return data;
    } catch {
      return null;
    }
  }, [service?.id]);

  // ── qb-check: test qBittorrent reachability (no session needed) ──
  const qbCheck = useCallback(async (): Promise<any> => {
    try {
      const { data } = await api.post(`/services/${service.id}/qb-check`, {});
      return data;
    } catch {
      return null;
    }
  }, [service?.id]);

  // ─ qb-login with credentials ──
  const doLogin = useCallback(async (username: string, password: string): Promise<boolean> => {
    try {
      const { data } = await api.post(`/services/${service.id}/qb-login`, { username, password });
      if (data?.success) return true;
      return false;
    } catch {
      return false;
    }
  }, [service?.id]);

  // ── Check auth status on open ──
  // Flow: qb-check → reachable? → needsAuth? → try auto-login with saved creds → show login form
  const checkAuth = useCallback(async () => {
    if (!service) return;
    setCheckingAuth(true);
    setConnectionError('');

    const check = await qbCheck();
    setCheckingAuth(false);

    if (!check || !check.reachable) {
      setConnectionError(t('qb.connectionFailed'));
      setAuthed(false);
      setShowLogin(false);
      return;
    }

    // Auth disabled — directly usable
    if (!check.needsAuth) {
      setAuthed(true);
      setShowLogin(false);
      return;
    }

    // Auth required — try auto-login with saved credentials
    if (check.hasSavedCredentials) {
      setCheckingAuth(true);
      try {
        const { data: credData } = await api.get(`/services/${service.id}/qb-credentials`);
        const creds = credData?.credentials;
        if (creds && creds.username != null) {
          const ok = await doLogin(creds.username, creds.password || '');
          if (ok) {
            setAuthed(true);
            setShowLogin(false);
            setCheckingAuth(false);
            return;
          }
        }
      } catch {}
      setCheckingAuth(false);
    }

    // No saved creds or auto-login failed — show login form
    setAuthed(false);
    setShowLogin(true);
  }, [service?.id, qbCheck, doLogin, t]);

  // ── Login to qBittorrent (manual) ──
  const handleLogin = async () => {
    setLoginLoading(true);
    setConnectionError('');
    try {
      const { data } = await api.post(`/services/${service.id}/qb-login`, {
        username: loginUser,
        password: loginPass,
      });
      if (data?.success) {
        setAuthed(true);
        setShowLogin(false);
        toast.success(t('qb.login'));
        setLoginUser('');
        setLoginPass('');
      } else {
        toast.error(data?.error || t('qb.loginFailed'));
      }
    } catch (e: any) {
      const errData = e?.response?.data;
      if (errData?.host) {
        // Connection refused — show diagnostic info
        setConnectionError(`${errData.error || t('qb.connectionFailed')}`);
      }
      toast.error(errData?.error || t('qb.loginFailed'));
    } finally {
      setLoginLoading(false);
    }
  };

  // ── Logout ──
  const handleLogout = async () => {
    await qbProxy('/api/v2/auth/logout', 'POST');
    // Clear saved credentials on explicit logout
    try { await api.delete(`/services/${service.id}/qb-credentials`); } catch {}
    setAuthed(false);
    setShowLogin(true);
    setTorrents([]);
    setRealStats({ dlSpeed: '--', ulSpeed: '--' });
    toast.success(t('qb.logout'));
  };

  // ── Load torrents + transfer stats ──
  const loadData = useCallback(async () => {
    if (!service || !authed) return;

    qbProxy('/api/v2/torrents/info', 'GET').then((data) => {
      if (data?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
      if (data?.reachable === false) { setAuthed(false); setConnectionError(t('qb.connectionFailed')); return; }
      let parsed: any[] = [];
      try { parsed = typeof data?.data === 'string' ? JSON.parse(data.data) : (Array.isArray(data?.data) ? data.data : []); } catch {}
      if (Array.isArray(parsed)) {
        const real: TorrentItem[] = parsed.map((t: any) => ({
          id: t.hash || '',
          name: t.name || 'Unknown',
          hash: t.hash || '',
          progress: (t.progress || 0) * 100,
          size: formatBytes(t.size || 0),
          speed: formatBytes(t.dlspeed || 0) + '/s',
          uploadSpeed: formatBytes(t.upspeed || 0) + '/s',
          status: mapQbStatus(t.state || ''),
          eta: formatEta(t.eta),
        }));
        setTorrents(real);
      } else {
        setTorrents([]);
      }
    });

    qbProxy('/api/v2/transfer/info', 'GET').then((data) => {
      if (data?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
      if (data?.reachable === false) return;
      let info: any = {};
      try { info = typeof data?.data === 'string' ? JSON.parse(data.data) : (data?.data || {}); } catch {}
      setRealStats({
        dlSpeed: formatBytes(info.dl_info_speed || 0) + '/s',
        ulSpeed: formatBytes(info.up_info_speed || 0) + '/s',
      });
    });
  }, [service?.id, authed, qbProxy]);

  // ── Load speed limits from preferences ──
  const loadLimits = useCallback(async () => {
    if (!service || !authed) return;
    const data = await qbProxy('/api/v2/app/preferences', 'GET');
    if (data?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
    if (data?.reachable === false) return;
    let prefs: any = {};
    try { prefs = typeof data?.data === 'string' ? JSON.parse(data.data) : (data?.data || {}); } catch {}
    if (typeof prefs.dl_limit === 'number') setDlLimit(Math.round(prefs.dl_limit / 1024));
    if (typeof prefs.up_limit === 'number') setUpLimit(Math.round(prefs.up_limit / 1024));
  }, [service?.id, authed, qbProxy]);

  // ── Auth check on open ──
  useEffect(() => {
    if (!isOpen || !service) return;
    setAuthed(false);
    setShowLogin(false);
    setConnectionError('');
    setTorrents([]);
    checkAuth();
  }, [isOpen, service?.id, checkAuth]);

  // ── Poll data when authed ──
  useEffect(() => {
    if (!isOpen || !service || !authed) return;
    loadData();
    loadLimits();
    pollRef.current = setInterval(() => { loadData(); }, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [isOpen, service?.id, authed, loadData, loadLimits]);

  // ── Add magnet/URL task ──
  const handleAddTask = async () => {
    if (!magnetInput.trim()) return;
    setAddingTask(true);
    const result = await qbProxy('/api/v2/torrents/add', 'POST', { urls: magnetInput.trim() }, 'form');
    if (result?.statusCode === 200) {
      toast.success(t('services.taskAdded'));
      setMagnetInput('');
      setTimeout(() => loadData(), 500);
    } else if (result?.needsAuth) {
      setAuthed(false);
      setShowLogin(true);
      toast.error(t('qb.needsAuth'));
    } else {
      toast.error('添加任务失败');
    }
    setAddingTask(false);
  };

  // ── Pause torrent ──
  const handlePause = async (id: string) => {
    const torrent = torrents.find(x => x.id === id);
    if (!torrent?.hash) return;
    setActingHashes(prev => new Set(prev).add(id));
    try {
      const result = await qbProxy('/api/v2/torrents/pause', 'POST', { hashes: torrent.hash }, 'form');
      if (result?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
      if (result?.statusCode !== 200) { toast.error('暂停失败'); return; }
      await new Promise(r => setTimeout(r, 300));
      setTorrents(prev => prev.map(x => x.id === id ? { ...x, status: 'paused' as const, speed: '0 B/s' } : x));
      toast.success(t('services.taskPaused'));
    } finally {
      setActingHashes(prev => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  // ── Resume torrent ──
  const handleResume = async (id: string) => {
    const torrent = torrents.find(x => x.id === id);
    if (!torrent?.hash) return;
    setActingHashes(prev => new Set(prev).add(id));
    try {
      const result = await qbProxy('/api/v2/torrents/resume', 'POST', { hashes: torrent.hash }, 'form');
      if (result?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
      if (result?.statusCode !== 200) { toast.error('恢复失败'); return; }
      await new Promise(r => setTimeout(r, 300));
      setTorrents(prev => prev.map(x => x.id === id ? { ...x, status: 'downloading' as const } : x));
      toast.success(t('services.taskResumed'));
    } finally {
      setActingHashes(prev => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  // ── Delete torrent ──
  const handleDelete = async (id: string) => {
    const torrent = torrents.find(x => x.id === id);
    if (!torrent?.hash) return;
    if (!confirm(t('confirmDelete', { ip: torrent.name }))) return;
    setActingHashes(prev => new Set(prev).add(id));
    try {
      const result = await qbProxy('/api/v2/torrents/delete', 'POST', { hashes: torrent.hash, deleteFiles: 'false' }, 'form');
      if (result?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
      if (result?.statusCode !== 200) { toast.error('删除失败'); return; }
      await new Promise(r => setTimeout(r, 300));
      setTorrents(prev => prev.filter(x => x.id !== id));
      toast.success(t('services.taskDeleted'));
    } finally {
      setActingHashes(prev => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  // ── Apply speed limits (correct API: /api/v2/app/setPreferences) ──
  const handleApplyLimits = async () => {
    const prefs = { dl_limit: dlLimit * 1024, up_limit: ulLimit * 1024 };
    const result = await qbProxy('/api/v2/app/setPreferences', 'POST', { json: JSON.stringify(prefs) }, 'form');
    if (result?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
    if (result?.statusCode === 200) {
      toast.success(t('services.limitsSet'));
    } else {
      toast.error('限速设置失败');
    }
  };

  // ── Upload .torrent file ──
  const handleFileUpload = async (file: File) => {
    if (!file.name.endsWith('.torrent')) {
      toast.error('请选择 .torrent 种子文件');
      return;
    }
    setUploadingFile(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const token = localStorage.getItem('lantern_auth_token') || '';
      const res = await fetch(`/api/services/${service.id}/qb-upload`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: arrayBuffer,
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.success) {
          toast.success(t('qb.uploadSuccess'));
          setTimeout(() => loadData(), 500);
        } else {
          toast.error(data?.error || t('qb.uploadFailed'));
        }
      } else if (res.status === 401) {
        setAuthed(false);
        setShowLogin(true);
        toast.error(t('qb.needsAuth'));
      } else {
        const errData = await res.json().catch(() => null);
        toast.error(errData?.error || t('qb.uploadFailed'));
      }
    } catch {
      toast.error(t('qb.uploadFailed'));
    } finally {
      setUploadingFile(false);
    }
  };

  const stats = {
    dlSpeed: realStats.dlSpeed,
    ulSpeed: realStats.ulSpeed,
    active: torrents.filter(t => t.status === 'downloading').length,
    paused: torrents.filter(t => t.status === 'paused').length,
    seeding: torrents.filter(t => t.status === 'seeding').length,
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl" className="bg-white dark:bg-content1 max-h-[90vh]">
      <ModalContent>
        <ModalHeader>
          <div className="flex items-center gap-3 w-full">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: `${service.color}18`, color: service.color }}>
              <Zap size={18} />
            </div>
            <div className="flex-1">
              <h2 className="text-lg font-bold">{service.service_name} — {t('services.control')}</h2>
              <p className="text-xs text-gray-400 font-mono">{service.device_ip}:{service.port}</p>
            </div>
            {authed && (
              <Tooltip content={t('qb.logout')} delay={300}>
                <Button isIconOnly size="sm" variant="light" color="danger" onPress={handleLogout}>
                  <LogOut size={16} />
                </Button>
              </Tooltip>
            )}
          </div>
        </ModalHeader>
        <ModalBody className="overflow-y-auto pb-6 space-y-4">
          {/* ── Loading auth check ── */}
          {checkingAuth && (
            <div className="flex items-center justify-center py-12">
              <Spinner size="lg" color="primary" />
            </div>
          )}

          {/* ── Connection error ── */}
          {!checkingAuth && connectionError && !authed && (
            <div className="max-w-sm mx-auto py-6 space-y-4">
              <div className="text-center">
                <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                  <Zap size={24} className="text-red-500" />
                </div>
                <h3 className="text-base font-semibold text-red-600">{t('qb.connectionFailed')}</h3>
                <p className="text-xs text-gray-400 mt-2 break-all">{connectionError}</p>
                <p className="text-[11px] text-gray-400 mt-2 leading-relaxed">
                  请检查：
                  <br />1. qBittorrent Web UI 是否已启用（工具 → 选项 → Web UI）
                  <br />2. Web UI 端口是否为 {service?.port}
                  <br />3. qBittorrent 是否允许来自局域网的连接（取消"仅本地主机"）
                  <br />4. 服务卡片中的 IP 和端口是否正确
                </p>
              </div>
              <Button
                fullWidth
                size="lg"
                color="primary"
                variant="flat"
                onPress={() => { setConnectionError(''); checkAuth(); }}
                radius="lg"
              >
                {t('services.retry')}
              </Button>
            </div>
          )}

          {/* ── Login form ── */}
          {!checkingAuth && showLogin && !connectionError && (
            <div className="max-w-sm mx-auto py-6 space-y-4">
              <div className="text-center">
                <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center">
                  <Lock size={24} className="text-primary-600" />
                </div>
                <h3 className="text-base font-semibold">{t('qb.login')}</h3>
                <p className="text-xs text-gray-400 mt-1">{t('qb.loginHint')}</p>
                <p className="text-[11px] text-gray-400 mt-1">{t('qb.loginNoAuth')}</p>
              </div>
              <Input
                placeholder={t('qb.username')}
                value={loginUser}
                onChange={e => setLoginUser(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }}
                size="lg"
                variant="bordered"
                radius="lg"
                isDisabled={loginLoading}
              />
              <Input
                type="password"
                placeholder={t('qb.password')}
                value={loginPass}
                onChange={e => setLoginPass(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }}
                size="lg"
                variant="bordered"
                radius="lg"
                isDisabled={loginLoading}
              />
              <Button
                fullWidth
                size="lg"
                color="primary"
                onPress={handleLogin}
                isDisabled={loginLoading}
                startContent={loginLoading ? <Spinner size="sm" color="white" /> : <Lock size={16} />}
                className="bg-gradient-to-r from-primary-400 to-primary-600 text-white font-semibold"
                radius="lg"
              >
                {loginLoading ? t('qb.loggingIn') : t('qb.loginBtn')}
              </Button>
            </div>
          )}

          {/* ── Control panel (authed) ── */}
          {!checkingAuth && authed && (
            <>
              {/* Stats cards */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                <Card className="bg-green-50/50 dark:bg-green-900/10 border border-green-200/20"><CardBody className="p-3 text-center"><Download size={16} className="text-green-500 mx-auto mb-1" /><p className="text-lg font-bold text-green-600">{stats.dlSpeed}</p><p className="text-[10px] text-gray-400">下载速度</p></CardBody></Card>
                <Card className="bg-blue-50/50 dark:bg-blue-900/10 border border-blue-200/20"><CardBody className="p-3 text-center"><Upload size={16} className="text-blue-500 mx-auto mb-1" /><p className="text-lg font-bold text-blue-600">{stats.ulSpeed}</p><p className="text-[10px] text-gray-400">{t('qb.colUploadSpeed')}</p></CardBody></Card>
                <Card className="bg-primary-50/50 dark:bg-primary-900/20 border border-primary-200/20"><CardBody className="p-3 text-center"><Activity size={16} className="text-primary-600 mx-auto mb-1" /><p className="text-lg font-bold text-primary-600">{stats.active}</p><p className="text-[10px] text-gray-400">活跃任务</p></CardBody></Card>
                <Card className="bg-amber-50/50 dark:bg-amber-900/10 border border-amber-200/20"><CardBody className="p-3 text-center"><Pause size={16} className="text-amber-500 mx-auto mb-1" /><p className="text-lg font-bold text-amber-600">{stats.paused}</p><p className="text-[10px] text-gray-400">暂停任务</p></CardBody></Card>
                <Card className="bg-purple-50/50 dark:bg-purple-900/10 border border-purple-200/20"><CardBody className="p-3 text-center"><Play size={16} className="text-purple-500 mx-auto mb-1" /><p className="text-lg font-bold text-purple-600">{stats.seeding}</p><p className="text-[10px] text-gray-400">做种中</p></CardBody></Card>
              </div>

              {/* Speed limits */}
              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4">
                <h4 className="text-xs font-semibold mb-3">{t('services.speedLimits')}</h4>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] text-gray-400 mb-1 block">{t('services.dlLimit')}</label>
                    <Input size="sm" type="number" value={String(dlLimit)} onChange={e => setDlLimit(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-400 mb-1 block">{t('services.ulLimit')}</label>
                    <Input size="sm" type="number" value={String(ulLimit)} onChange={e => setUpLimit(Number(e.target.value))} />
                  </div>
                </div>
                <Button size="sm" color="primary" variant="flat" className="mt-3" startContent={<Zap size={12} />}
                  onPress={handleApplyLimits}
                >
                  {t('services.applyLimits')}
                </Button>
              </div>

              {/* Add task + file upload */}
              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold flex items-center gap-1"><Plus size={14} />{t('services.addTask')}</h4>
                <div className="flex gap-2">
                  <Input size="sm" placeholder="magnet:?xt=urn:btih:... 或 HTTPS URL" value={magnetInput}
                    onChange={e => setMagnetInput(e.target.value)} className="flex-1"
                    onKeyDown={e => { if (e.key === 'Enter') handleAddTask(); }} />
                  <Button size="sm" color="primary" startContent={addingTask ? <Spinner size="sm" color="white" /> : <Plus size={14} />}
                    onPress={handleAddTask} isDisabled={addingTask || !magnetInput.trim()}>
                    {addingTask ? t('services.adding') : t('services.add')}
                  </Button>
                </div>

                {/* File upload drop zone */}
                <div
                  className={`border-2 border-dashed rounded-xl p-4 text-center transition-colors cursor-pointer ${
                    dragOver ? 'border-primary-500 bg-primary-50/50 dark:bg-primary-900/20' : 'border-gray-200 dark:border-gray-700 hover:border-primary-300'
                  }`}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files[0];
                    if (file) handleFileUpload(file);
                  }}
                >
                  {uploadingFile ? (
                    <div className="flex items-center justify-center gap-2 text-primary-600">
                      <Spinner size="sm" color="primary" />
                      <span className="text-xs">{t('qb.uploading')}</span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-2 text-gray-400">
                      <FileUp size={18} />
                      <span className="text-xs">{t('qb.uploadHint')}</span>
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".torrent"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFileUpload(file);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                  />
                </div>
              </div>

              {/* Torrent list */}
              <div>
                <h4 className="text-xs font-semibold mb-2">{t('services.taskList')}</h4>
                <Table aria-label="下载任务" removeWrapper className="text-xs">
                  <TableHeader>
                    <TableColumn>任务名</TableColumn>
                    <TableColumn>进度</TableColumn>
                    <TableColumn>大小</TableColumn>
                    <TableColumn>下载</TableColumn>
                    <TableColumn>上传</TableColumn>
                    <TableColumn>状态</TableColumn>
                    <TableColumn>ETA</TableColumn>
                    <TableColumn>操作</TableColumn>
                  </TableHeader>
                  <TableBody emptyContent="暂无下载任务">
                    {torrents.map(t => (
                      <TableRow key={t.id}>
                        <TableCell><span className="truncate max-w-[120px] block" title={t.name}>{t.name}</span></TableCell>
                        <TableCell>
                          <div className="w-20 bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                            <div className="bg-green-500 h-2 rounded-full transition-all" style={{ width: `${t.progress}%` }} />
                          </div>
                          <span className="text-[10px] text-gray-400">{t.progress.toFixed(1)}%</span>
                        </TableCell>
                        <TableCell><span className="text-[10px]">{t.size}</span></TableCell>
                        <TableCell><span className="text-[10px] font-mono text-green-500">{t.speed}</span></TableCell>
                        <TableCell><span className="text-[10px] font-mono text-blue-500">{t.uploadSpeed}</span></TableCell>
                        <TableCell>
                          <Chip size="sm" variant="flat" color={STATUS_COLORS[t.status]} className="text-[10px] h-4">
                            {STATUS_LABELS[t.status]}
                          </Chip>
                        </TableCell>
                        <TableCell><span className="text-[10px] text-gray-400">{t.eta}</span></TableCell>
                        <TableCell>
                          <div className="flex gap-0.5">
                            {t.status === 'paused' ? (
                              <Button isIconOnly size="sm" variant="light" color="success"
                                isDisabled={actingHashes.has(t.id)}
                                onPress={() => handleResume(t.id)}>
                                {actingHashes.has(t.id) ? <Spinner size="sm" /> : <Play size={12} />}
                              </Button>
                            ) : t.status === 'downloading' ? (
                              <Button isIconOnly size="sm" variant="light" color="warning"
                                isDisabled={actingHashes.has(t.id)}
                                onPress={() => handlePause(t.id)}>
                                {actingHashes.has(t.id) ? <Spinner size="sm" /> : <Pause size={12} />}
                              </Button>
                            ) : null}
                            <Button isIconOnly size="sm" variant="light" color="danger"
                              isDisabled={actingHashes.has(t.id)}
                              onPress={() => handleDelete(t.id)}>
                              {actingHashes.has(t.id) ? <Spinner size="sm" /> : <Trash2 size={12} />}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
