import { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import {
  Download, Upload, Activity,
  Lock, Wifi, WifiOff, CheckCircle,
  Database, ArrowUpCircle, ArrowDownCircle,
  HardDrive, Tag, Pause, Clock,
} from 'lucide-react';
import { api, type DiscoveredService } from '../store/api';

interface TorrentItem {
  hash: string;
  name: string;
  progress: number;
  size: string;
  totalSize: string;
  dlSpeed: string;
  upSpeed: string;
  status: 'downloading' | 'paused' | 'seeding' | 'queued';
  eta: string;
  ratio: string;
  uploaded: string;
  downloaded: string;
  seeds: number;
  peers: number;
  category: string;
}

function formatBytes(bytes: number, precision = 1): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(Math.min(precision, i))) + ' ' + sizes[i];
}

function formatEta(eta: number): string {
  if (eta == null || eta < 0 || eta === 8640000) return '\u221e';
  if (eta < 60) return eta + 's';
  if (eta < 3600) return Math.floor(eta / 60) + 'm' + (eta % 60) + 's';
  if (eta < 86400) return Math.floor(eta / 3600) + 'h' + Math.floor((eta % 3600) / 60) + 'm';
  return Math.floor(eta / 86400) + 'd' + Math.floor((eta % 86400) / 3600) + 'h';
}

function mapQbStatus(state: string): TorrentItem['status'] {
  switch (state) {
    case 'pausedDL': case 'pausedUP': return 'paused';
    case 'uploading': case 'forcedUP': case 'stalledUP': return 'seeding';
    case 'stalledDL': case 'downloading': case 'forcedDL': case 'metaDL': case 'forcedMetaDL': return 'downloading';
    case 'queuedDL': case 'queuedUP': case 'checkingDL': case 'checkingUP': case 'checkingResumeData': return 'queued';
    default: return 'paused';
  }
}

const STATUS_LABELS: Record<string, string> = {
  downloading: '\u4e0b\u8f7d\u4e2d',
  paused: '\u5df2\u6682\u505c',
  seeding: '\u505a\u79cd\u4e2d',
  queued: '\u6392\u961f\u4e2d',
};
const STATUS_COLORS: Record<string, "success" | "warning" | "primary" | "default"> = {
  downloading: 'success',
  paused: 'warning',
  seeding: 'primary',
  queued: 'default',
};

interface Props {
  service: DiscoveredService;
}

function StatCard({ icon, label, value, sub, color }: {
  icon: React.ReactNode; label: string; value: string; sub?: string; color: string;
}) {
  return (
    <div className="flex items-center gap-4 p-4 rounded-xl bg-white/60 dark:bg-gray-900/40 border border-gray-100 dark:border-gray-800">
      <div className="flex-shrink-0" style={{ color }}>{icon}</div>
      <div className="min-w-0">
        <p className="text-xs text-gray-400 leading-tight">{label}</p>
        <p className="text-lg font-bold font-mono text-primary-900 dark:text-white leading-tight">{value}</p>
        {sub && <p className="text-[10px] text-gray-400 mt-0.5 leading-tight">{sub}</p>}
      </div>
    </div>
  );
}

export default function QBitTorrentMonitor({ service }: Props) {
  const [authed, setAuthed] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [connectionError, setConnectionError] = useState('');

  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [torrents, setTorrents] = useState<TorrentItem[]>([]);
  const [dlSpeed, setDlSpeed] = useState('--');
  const [ulSpeed, setUpSpeed] = useState('--');
  const [totalDownloaded, setTotalDownloaded] = useState('--');
  const [totalUploaded, setTotalUploaded] = useState('--');
  const [connectionStatus, setConnectionStatus] = useState('');
  const [dlLimit, setDlLimit] = useState<number | null>(null);
  const [upLimit, setUpLimit] = useState<number | null>(null);
  const [freeSpace, setFreeSpace] = useState('--');
  const [version, setVersion] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const qbProxy = useCallback(async (path: string, method = 'GET', body?: any): Promise<any> => {
    try {
      const { data } = await api.post(`/services/${service.id}/qb-proxy`, { path, method, body });
      return data;
    } catch {
      return null;
    }
  }, [service.id]);

  const checkAuth = useCallback(async () => {
    setCheckingAuth(true);
    setConnectionError('');
    try {
      const { data } = await api.post(`/services/${service.id}/qb-check`, {});
      setCheckingAuth(false);
      if (!data?.reachable) {
        setConnectionError('\u65e0\u6cd5\u8fde\u63a5 qBittorrent');
        return;
      }
      if (!data.needsAuth) {
        setAuthed(true);
        return;
      }
      if (data.hasSavedCredentials) {
        setCheckingAuth(true);
        try {
          const credResp = await api.get(`/services/${service.id}/qb-credentials`);
          const creds = credResp.data?.credentials;
          if (creds?.username != null) {
            const loginResp = await api.post(`/services/${service.id}/qb-login`, {
              username: creds.username,
              password: creds.password || '',
            });
            if (loginResp.data?.success) {
              setAuthed(true);
              setCheckingAuth(false);
              return;
            }
          }
        } catch {}
        setCheckingAuth(false);
      }
      setShowLogin(true);
    } catch {
      setCheckingAuth(false);
      setConnectionError('\u65e0\u6cd5\u8fde\u63a5 qBittorrent');
    }
  }, [service.id]);

  const handleLogin = async () => {
    setLoginLoading(true);
    setLoginError('');
    try {
      const { data } = await api.post(`/services/${service.id}/qb-login`, {
        username: loginUser,
        password: loginPass,
      });
      if (data?.success) {
        setAuthed(true);
        setShowLogin(false);
        setLoginUser('');
        setLoginPass('');
        setLoginError('');
      } else {
        setLoginError(data?.error || '\u767b\u5f55\u5931\u8d25');
      }
    } catch (e: any) {
      setLoginError(e?.response?.data?.error || '\u767b\u5f55\u5931\u8d25');
    } finally {
      setLoginLoading(false);
    }
  };

  const loadData = useCallback(async () => {
    if (!authed) return;

    const infoData = await qbProxy('/api/v2/torrents/info', 'GET');
    if (infoData?.needsAuth) { setAuthed(false); setShowLogin(true); return; }
    if (infoData?.reachable === false) { setConnectionError('\u8fde\u63a5\u4e2d\u65ad'); return; }

    let parsed: any[] = [];
    try { parsed = typeof infoData?.data === 'string' ? JSON.parse(infoData.data) : (Array.isArray(infoData?.data) ? infoData.data : []); } catch {}
    if (Array.isArray(parsed)) {
      setTorrents(parsed.map((t: any) => ({
        hash: t.hash || '',
        name: t.name || 'Unknown',
        progress: (t.progress || 0) * 100,
        size: formatBytes(t.size || 0),
        totalSize: formatBytes(t.total_size || t.size || 0),
        dlSpeed: formatBytes(t.dlspeed || 0) + '/s',
        upSpeed: formatBytes(t.upspeed || 0) + '/s',
        status: mapQbStatus(t.state || ''),
        eta: formatEta(t.eta),
        ratio: typeof t.ratio === 'number' ? t.ratio.toFixed(2) : '--',
        uploaded: formatBytes(t.uploaded || 0),
        downloaded: formatBytes(t.downloaded || 0),
        seeds: t.num_seeds || 0,
        peers: t.num_leechs || 0,
        category: t.category || '',
      })));
    }

    const trData = await qbProxy('/api/v2/transfer/info', 'GET');
    if (trData?.reachable === false) return;
    let transferInfo: any = {};
    try { transferInfo = typeof trData?.data === 'string' ? JSON.parse(trData.data) : (trData?.data || {}); } catch {}
    setDlSpeed(formatBytes(transferInfo.dl_info_speed || 0) + '/s');
    setUpSpeed(formatBytes(transferInfo.up_info_speed || 0) + '/s');
    setTotalDownloaded(formatBytes(transferInfo.dl_info_data || 0));
    setTotalUploaded(formatBytes(transferInfo.up_info_data || 0));
    if (transferInfo.connection_status) {
      setConnectionStatus(transferInfo.connection_status);
    }

    const prefData = await qbProxy('/api/v2/app/preferences', 'GET');
    if (prefData?.reachable === false) return;
    let prefs: any = {};
    try { prefs = typeof prefData?.data === 'string' ? JSON.parse(prefData.data) : (prefData?.data || {}); } catch {}
    if (typeof prefs.dl_limit === 'number') setDlLimit(prefs.dl_limit > 0 ? Math.round(prefs.dl_limit / 1024) : null);
    if (typeof prefs.up_limit === 'number') setUpLimit(prefs.up_limit > 0 ? Math.round(prefs.up_limit / 1024) : null);

    const syncData = await qbProxy('/api/v2/sync/maindata?rid=0', 'GET');
    if (syncData?.reachable === false) return;
    let sync: any = {};
    try { sync = typeof syncData?.data === 'string' ? JSON.parse(syncData.data) : (syncData?.data || {}); } catch {}
    if (sync.server_state?.free_space_on_disk != null) {
      setFreeSpace(formatBytes(sync.server_state.free_space_on_disk));
    }

    const versData = await qbProxy('/api/v2/app/version', 'GET');
    if (versData?.reachable === false) return;
    if (typeof versData?.data === 'string' && versData.data.length < 30) {
      setVersion(versData.data);
    }
  }, [authed, qbProxy]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!authed) return;
    loadData();
    pollRef.current = setInterval(loadData, 2000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [authed, loadData]);

  if (connectionError) {
    return (
      <Card className="bg-amber-50/80 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800" radius="lg">
        <CardBody className="p-5">
          <div className="flex items-center gap-3">
            <WifiOff size={22} className="text-amber-500 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">{connectionError}</p>
              <p className="text-xs text-amber-500 mt-0.5">{service.device_ip}:{service.port}</p>
            </div>
            <Button size="md" color="warning" variant="flat" onPress={checkAuth}>重试</Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  if (checkingAuth) {
    return (
      <Card className="bg-white/50 dark:bg-content1/50" radius="lg">
        <CardBody className="p-8 flex items-center justify-center gap-3">
          <Spinner size="md" color="primary" />
          <span className="text-sm text-gray-400">正在连接 qBittorrent...</span>
        </CardBody>
      </Card>
    );
  }

  if (showLogin) {
    return (
      <Card className="bg-white/90 dark:bg-content1/90 shadow-sm border border-gray-100 dark:border-gray-800" radius="lg">
        <CardHeader className="pb-0">
          <div className="flex items-center gap-2">
            <Lock size={20} className="text-primary-500" />
            <p className="text-base font-semibold text-primary-900 dark:text-white">qBittorrent 需要登录</p>
          </div>
        </CardHeader>
        <CardBody className="pt-4 space-y-2">
          <div className="flex gap-2">
            <Input size="md" placeholder="用户名" value={loginUser} onChange={e => { setLoginUser(e.target.value); setLoginError(''); }}
              className="w-36" />
            <Input size="md" type="password" placeholder="密码" value={loginPass} onChange={e => { setLoginPass(e.target.value); setLoginError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }}
              className="w-36" />
            <Button size="md" color="primary" isDisabled={loginLoading} onPress={handleLogin}>
              {loginLoading ? <Spinner size="sm" color="white" /> : '登录'}
            </Button>
          </div>
          {loginError && <p className="text-xs text-danger">{loginError}</p>}
        </CardBody>
      </Card>
    );
  }

  const downloading = torrents.filter(t => t.status === 'downloading').length;
  const seeding = torrents.filter(t => t.status === 'seeding').length;
  const paused = torrents.filter(t => t.status === 'paused').length;
  const queued = torrents.filter(t => t.status === 'queued').length;

  return (
    <Card className="w-full bg-white/90 dark:bg-content1/90 shadow-sm border border-gray-100 dark:border-gray-800" radius="lg">
      <CardHeader className="pb-2 flex items-center justify-between px-6 pt-5">
        <div className="flex items-center gap-3">
          <Activity size={22} className="text-primary-500" />
          <span className="text-lg font-bold text-primary-900 dark:text-white">qBittorrent 实时监测</span>
          {version && <Chip size="sm" variant="flat" className="text-xs text-gray-400">v{version}</Chip>}
          {connectionStatus === 'connected' ? (
            <Chip size="sm" variant="flat" color="success" startContent={<Wifi size={12} />} className="text-xs">已连接</Chip>
          ) : connectionStatus === 'firewalled' ? (
            <Chip size="sm" variant="flat" color="warning" startContent={<WifiOff size={12} />} className="text-xs">防火墙</Chip>
          ) : null}
          <span className="text-xs text-gray-400">{service.device_ip}:{service.port}</span>
        </div>
      </CardHeader>

      <CardBody className="px-6 pb-6 pt-2 space-y-5">
        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
          <StatCard
            icon={<ArrowDownCircle size={22} />} label="下载速度"
            value={dlSpeed} color="#16a34a"
            sub={dlLimit ? `限速 ${formatBytes(dlLimit * 1024)}/s` : '不限速'}
          />
          <StatCard
            icon={<ArrowUpCircle size={22} />} label="上传速度"
            value={ulSpeed} color="#2563eb"
            sub={upLimit ? `限速 ${formatBytes(upLimit * 1024)}/s` : '不限速'}
          />
          <StatCard
            icon={<Database size={22} />} label="累计下载"
            value={totalDownloaded} color="#9333ea"
            sub="全时段总计"
          />
          <StatCard
            icon={<Database size={22} />} label="累计上传"
            value={totalUploaded} color="#0891b2"
            sub="全时段总计"
          />
          <StatCard
            icon={<HardDrive size={22} />} label="磁盘剩余"
            value={freeSpace} color="#f59e0b"
          />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard
            icon={<Activity size={20} />} label="活动任务"
            value={String(downloading + seeding)} color="#16a34a"
            sub={`总计 ${torrents.length}`}
          />
          <StatCard
            icon={<ArrowDownCircle size={20} />} label="下载中" value={String(downloading)}
            color="#16a34a"
          />
          <StatCard
            icon={<CheckCircle size={20} />} label="做种中" value={String(seeding)}
            color="#2563eb"
          />
          <StatCard
            icon={<Pause size={20} />} label="已暂停" value={String(paused)}
            color="#f59e0b"
          />
          <StatCard
            icon={<Clock size={20} />} label="排队中" value={String(queued)}
            color="#6b7280"
          />
        </div>

        {/* Torrent Table */}
        {torrents.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b-2 border-gray-100 dark:border-gray-800 text-left">
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-20">状态</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider min-w-[200px]">文件名</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-28">大小</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-40">进度</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-28">下载</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-28">上传</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-20">ETA</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-20">分享率</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-16">种子</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-16">用户</th>
                  <th className="pb-3 text-xs font-semibold text-gray-500 uppercase tracking-wider w-24">分类</th>
                </tr>
              </thead>
              <tbody>
                {torrents.map(t => (
                  <tr key={t.hash} className="border-b border-gray-50 dark:border-gray-800/50 hover:bg-gray-50 dark:hover:bg-gray-900/30 transition-colors">
                    <td className="py-3 pr-3">
                      <Chip size="md" variant="flat" color={STATUS_COLORS[t.status]} className="text-xs font-medium">
                        {STATUS_LABELS[t.status]}
                      </Chip>
                    </td>
                    <td className="py-3 pr-3">
                      <Tooltip content={t.name} delay={300}>
                        <span className="truncate block max-w-[300px] font-medium text-gray-800 dark:text-gray-200">{t.name}</span>
                      </Tooltip>
                      {t.category && (
                        <span className="text-[11px] text-gray-400 flex items-center gap-0.5 mt-0.5">
                          <Tag size={9} /> {t.category}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <Tooltip content={t.totalSize !== t.size ? `总大小 ${t.totalSize}` : undefined} delay={300}>
                        <span className="text-xs font-mono text-gray-500">{t.size}</span>
                      </Tooltip>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 bg-gray-100 dark:bg-gray-800 rounded-full h-2.5 min-w-[70px]">
                          <div
                            className="h-2.5 rounded-full transition-all duration-500"
                            style={{
                              width: `${Math.min(t.progress, 100)}%`,
                              background: t.status === 'downloading'
                                ? 'linear-gradient(90deg, #16a34a, #22c55e)'
                                : t.status === 'seeding'
                                  ? 'linear-gradient(90deg, #2563eb, #3b82f6)'
                                  : t.progress === 100
                                    ? '#16a34a'
                                    : '#d4d4d8',
                            }}
                          />
                        </div>
                        <span className="text-xs font-mono text-gray-600 w-10 text-right font-medium">
                          {Math.round(t.progress)}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      {t.status === 'downloading' && (
                        <span className="text-xs font-mono font-semibold text-green-600">{t.dlSpeed}</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      {(t.status === 'downloading' || t.status === 'seeding') && (
                        <span className="text-xs font-mono font-semibold text-blue-600">{t.upSpeed}</span>
                      )}
                      {t.status === 'seeding' && (
                        <span className="text-[10px] text-gray-400 block mt-0.5">已传 {t.uploaded}</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <span className="text-xs font-mono text-gray-500">{t.eta}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className={`text-xs font-mono font-semibold ${parseFloat(t.ratio) >= 1 ? 'text-green-600' : parseFloat(t.ratio) > 0 ? 'text-amber-500' : 'text-gray-400'}`}>
                        {t.ratio}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="text-xs font-mono text-gray-500">{t.seeds}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="text-xs font-mono text-gray-500">{t.peers}</span>
                    </td>
                    <td className="py-3">
                      {t.category ? (
                        <Chip size="sm" variant="flat" className="text-xs text-gray-400">{t.category}</Chip>
                      ) : (
                        <span className="text-xs text-gray-300">--</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-center py-10 text-gray-400">
            <Database size={40} className="mx-auto mb-3 opacity-30" />
            <p className="text-base font-medium">暂无活动任务</p>
            <p className="text-sm mt-1">qBittorrent 当前没有正在下载或做种的任务</p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
