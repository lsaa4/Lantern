import { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { Tabs, Tab } from '@heroui/tabs';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import { motion } from 'motion/react';
import toast from 'react-hot-toast';
import {
  Download, Upload, Activity, Pause, Play, Trash2,
  Settings as SettingsIcon, Wifi, WifiOff, Check, Plus,
  Search, X, Eye, BarChart3, AlertTriangle,
  ChevronUp, ChevronDown, MoreVertical, RefreshCw,
} from 'lucide-react';
import {
  autoConnect, getVersion, getGlobalStat, tellActive, tellWaiting, tellStopped,
  pauseTask, forcePauseTask, unpauseTask, removeTask, pauseAll, forcePauseAll, unpauseAll,
  purgeDownloadResult, getSessionInfo, saveSession, shutdown, changePosition,
  updateConnection, getGlobalOption, changeGlobalOption,
  formatBytes, formatEta, formatRatio,
} from '../store/aria2-api';
import type { DiscoveredService } from '../store/api';
import type { Aria2Connection } from '../store/aria2-api';
import SpeedGraph from './Aria2/SpeedGraph';
import AddTaskModal from './Aria2/AddTaskModal';
import TaskDetailDrawer from './Aria2/TaskDetailDrawer';
import GlobalSettingsModal from './Aria2/GlobalSettingsModal';
import ConnectionModal from './Aria2/ConnectionModal';

interface Aria2Task {
  gid: string;
  name: string;
  size: string;
  progress: number;
  downloadSpeed: string;
  uploadSpeed: string;
  status: string;
  totalLength: number;
  completedLength: number;
  uploadLength: number;
  eta: string;
  ratio: string;
  dir: string;
  connections: number;
  numSeeders: number;
  numPieces: number;
  pieceLength: number;
  errorCode: string;
  errorMessage: string;
  infoHash: string;
  isBT: boolean;
  createdAt: string;
}

const STATUS_LABELS: Record<string, string> = { active: '下载中', waiting: '等待中', paused: '已暂停', complete: '已完成', error: '错误' };
const STATUS_COLORS: Record<string, 'success' | 'warning' | 'danger' | 'default' | 'primary'> = {
  active: 'success', waiting: 'warning', paused: 'default', complete: 'primary', error: 'danger',
};

function mapTask(item: any): Aria2Task {
  const total = parseInt(item.totalLength || '0');
  const completed = parseInt(item.completedLength || '0');
  const uploaded = parseInt(item.uploadLength || '0');
  const dlSpeed = parseInt(item.downloadSpeed || '0');
  const remaining = total > completed && dlSpeed > 0 ? (total - completed) / dlSpeed : -1;
  const dir = item.dir || (item.files?.[0]?.path || '').split('/').slice(0, -1).join('/') || '';
  const isBT = !!(item.bittorrent && Object.keys(item.bittorrent).length > 0);
  return {
    gid: item.gid,
    name: item.files?.[0]?.path?.split('/')?.pop() || item.gid,
    size: formatBytes(total),
    progress: total > 0 ? (completed / total) * 100 : 0,
    downloadSpeed: formatBytes(dlSpeed) + '/s',
    uploadSpeed: formatBytes(parseInt(item.uploadSpeed || '0')) + '/s',
    status: item.status,
    totalLength: total,
    completedLength: completed,
    uploadLength: uploaded,
    eta: formatEta(remaining),
    ratio: formatRatio(uploaded, completed),
    dir,
    connections: parseInt(item.connections || '0'),
    numSeeders: parseInt(item.numSeeders || '0'),
    numPieces: parseInt(item.numPieces || '0'),
    pieceLength: parseInt(item.pieceLength || '0'),
    errorCode: String(item.errorCode || ''),
    errorMessage: String(item.errorMessage || ''),
    infoHash: item.infoHash || (item.bittorrent?.infoHash || ''),
    isBT,
    createdAt: new Date(parseInt(item.createdAt || '0') * 1000).toLocaleString('zh-CN'),
  };
}

interface Props {
  service?: DiscoveredService;
  conn?: Aria2Connection;
}

export default function Aria2Monitor({ service, conn }: Props) {
  const [state, setState] = useState<'connecting' | 'needSecret' | 'connected' | 'error'>('connecting');
  const [connId, setConnId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [secret, setSecret] = useState('');
  const [secretLoading, setSecretLoading] = useState(false);
  const [version, setVersion] = useState('');
  const [features, setFeatures] = useState<string[]>([]);
  const [sessionInfo, setSessionInfo] = useState<any>(null);
  const [connRecord, setConnRecord] = useState<any>(null);

  const [tab, setTab] = useState('active');
  const [activeTask, setActiveTask] = useState<Aria2Task[]>([]);
  const [waitingTask, setWaitingTask] = useState<Aria2Task[]>([]);
  const [stoppedTask, setStoppedTask] = useState<Aria2Task[]>([]);
  const [stats, setStats] = useState({ dlSpeed: '--', ulSpeed: '--', active: 0, waiting: 0, stopped: 0 });
  const [loading, setLoading] = useState(false);
  const [selectedGids, setSelectedGids] = useState<Set<string>>(new Set());
  const [actingGids, setActingGids] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showConnModal, setShowConnModal] = useState(false);
  const [detailGid, setDetailGid] = useState<string | null>(null);
  const [waitingOffset, setWaitingOffset] = useState(0);
  const [stoppedOffset, setStoppedOffset] = useState(0);
  const [canLoadMoreW, setCanLoadMoreW] = useState(true);
  const [canLoadMoreS, setCanLoadMoreS] = useState(true);
  const [globalLimits, setGlobalLimits] = useState<{ dl: string; ul: string }>({ dl: '', ul: '' });
  const [editLimits, setEditLimits] = useState<{ dl: string; ul: string }>({ dl: '', ul: '' });
  const [savingLimits, setSavingLimits] = useState(false);

  const speedBuf = useRef<{ dlSpeed: number; ulSpeed: number; tick: number }[]>([]);
  const failCountRef = useRef(0);
  const [, forceRender] = useState(0);
  const hostLabel = service ? `${service.device_ip}:${service.port}` : conn ? `${conn.host}:${conn.port}` : '--';

  // ── Auto-connect ──
  const connect = useCallback(async () => {
    setState('connecting');
    try {
      let connRecord: Aria2Connection | null = null;
      if (conn) {
        connRecord = conn;
      } else if (service) {
        connRecord = await autoConnect(service.device_ip, service.port, service.protocol);
      } else {
        throw new Error('缺少 service 或 conn 参数');
      }
      setConnId(connRecord.id);
      setConnRecord(connRecord);
      try {
        const v = await getVersion(connRecord.id);
        setVersion(v?.version || '');
        setFeatures(v?.enabledFeatures || []);
        const si = await getSessionInfo(connRecord.id);
        setSessionInfo(si);
        setState('connected');
      } catch (e: any) {
        if (e.needSecret) {
          setState('needSecret');
          return;
        }
        throw e;
      }
    } catch (e: any) {
      setErrorMsg(e?.message || e?.response?.data?.error || '无法连接 Aria2');
      setState('error');
    }
  }, [conn, service?.device_ip, service?.port, service?.protocol]);

  useEffect(() => { connect(); }, [connect]);

  useEffect(() => {
    if (state !== 'connected' || !connId) return;
    getGlobalOption(connId).then(opts => {
      if (!opts) return;
      const dl = String(opts['max-overall-download-limit'] || '0');
      const ul = String(opts['max-overall-upload-limit'] || '0');
      setGlobalLimits({ dl, ul });
      setEditLimits({ dl, ul });
    }).catch(() => {});
  }, [state, connId]);

  const handleSaveLimits = async () => {
    if (!connId) return;
    setSavingLimits(true);
    try {
      const changes: Record<string, string> = {};
      if (editLimits.dl !== globalLimits.dl) changes['max-overall-download-limit'] = editLimits.dl || '0';
      if (editLimits.ul !== globalLimits.ul) changes['max-overall-upload-limit'] = editLimits.ul || '0';
      if (Object.keys(changes).length === 0) { setSavingLimits(false); return; }
      await changeGlobalOption(connId, changes);
      setGlobalLimits({ ...editLimits });
      toast.success('全局限速已更新');
    } catch { toast.error('保存限速失败'); setEditLimits({ ...globalLimits }); }
    finally { setSavingLimits(false); }
  };

  const handleSetSecret = async () => {
    if (!connId || !secret.trim()) return;
    setSecretLoading(true);
    try {
      await updateConnection(connId, { secret });
      await connect();
    } catch { toast.error('设置 secret 失败'); }
    finally { setSecretLoading(false); setSecret(''); }
  };

  // ── Poll data ──
  const loadTasks = useCallback(async (override?: { waitingOffset?: number; stoppedOffset?: number }) => {
    if (!connId) return;
    const wOff = override?.waitingOffset ?? waitingOffset;
    const sOff = override?.stoppedOffset ?? stoppedOffset;
    // 只有用户点击"加载更多"（显式传入 override）时合并，轮询一律替换列表
    const isAppendW = override?.waitingOffset !== undefined && override.waitingOffset > 0;
    const isAppendS = override?.stoppedOffset !== undefined && override.stoppedOffset > 0;
    try {
      const [active, waiting, stopped, stat] = await Promise.all([
        tellActive(connId),
        tellWaiting(connId, wOff),
        tellStopped(connId, sOff),
        getGlobalStat(connId),
      ]);
      failCountRef.current = 0;
      setActiveTask((Array.isArray(active) ? active : []).map(mapTask));
      setWaitingTask(prev => {
        const mapped = (Array.isArray(waiting) ? waiting : []).map(mapTask);
        if (!(isAppendW && tab === 'waiting')) return mapped;
        const seen = new Set(prev.map(t => t.gid));
        return [...prev, ...mapped.filter(t => !seen.has(t.gid))];
      });
      setStoppedTask(prev => {
        const mapped = (Array.isArray(stopped) ? stopped : []).map(mapTask);
        if (!(isAppendS && tab === 'stopped')) return mapped;
        const seen = new Set(prev.map(t => t.gid));
        return [...prev, ...mapped.filter(t => !seen.has(t.gid))];
      });
      // 返回空数组说明没有更多可加载
      setCanLoadMoreW((Array.isArray(waiting) ? waiting : []).length > 0);
      setCanLoadMoreS((Array.isArray(stopped) ? stopped : []).length > 0);
      const dl = parseInt(stat?.downloadSpeed || '0');
      const ul = parseInt(stat?.uploadSpeed || '0');
      setStats({
        dlSpeed: formatBytes(dl) + '/s', ulSpeed: formatBytes(ul) + '/s',
        active: (Array.isArray(active) ? active : []).filter((t: any) => t.status === 'active').length,
        waiting: (Array.isArray(waiting) ? waiting : []).length,
        stopped: (Array.isArray(stopped) ? stopped : []).length,
      });
      speedBuf.current.push({ dlSpeed: dl, ulSpeed: ul, tick: Date.now() });
      if (speedBuf.current.length > 60) speedBuf.current.shift();
      forceRender(n => n + 1);
    } catch {
      failCountRef.current++;
      if (failCountRef.current >= 3) {
        setState('error');
        setErrorMsg('与 Aria2 连接丢失，请检查网络或服务状态后重试');
      }
    }
  }, [connId, waitingOffset, stoppedOffset, tab]);

  useEffect(() => {
    if (state !== 'connected') return;
    setLoading(true);
    loadTasks().finally(() => setLoading(false));
    let timer = setInterval(() => { loadTasks(); }, 2000);
    const onVis = () => {
      if (document.hidden) clearInterval(timer);
      else if (document.visibilityState === 'visible') {
        clearInterval(timer);
        timer = setInterval(() => { loadTasks(); }, 2000);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [state, loadTasks]);

  // ── Actions ──
  const tasks = tab === 'active' ? activeTask : tab === 'waiting' ? waitingTask : stoppedTask;
  const filtered = tasks.filter(t => !search || t.name.toLowerCase().includes(search.toLowerCase()));

  const toggleSelect = (gid: string) => {
    setSelectedGids(prev => { const n = new Set(prev); if (n.has(gid)) n.delete(gid); else n.add(gid); return n; });
  };
  const selectAll = () => selectedGids.size === filtered.length && filtered.length > 0 ? setSelectedGids(new Set()) : setSelectedGids(new Set(filtered.map(t => t.gid)));

  const handleAction = async (gids: string[], action: string) => {
    setActingGids(prev => { const s = new Set(prev); gids.forEach(g => s.add(g)); return s; });
    try {
      for (const gid of gids) {
        if (action === 'pause') await pauseTask(connId!, gid);
        else if (action === 'forcePause') await forcePauseTask(connId!, gid);
        else if (action === 'unpause') await unpauseTask(connId!, gid);
        else if (action === 'remove') await removeTask(connId!, gid);
        else if (action === 'forceRemove') await removeTask(connId!, gid, true);
      }
      setSelectedGids(new Set());
      loadTasks();
    } catch { toast.error('操作失败'); }
    finally { setActingGids(prev => { const s = new Set(prev); gids.forEach(g => s.delete(g)); return s; }); }
  };

  const handleChangePosition = async (gid: string, delta: number) => {
    if (!connId) return;
    setActingGids(prev => { const s = new Set(prev); s.add(gid); return s; });
    try {
      await changePosition(connId, gid, delta, 'POS_CUR');
      loadTasks();
    } catch { toast.error('调整位置失败'); }
    finally { setActingGids(prev => { const s = new Set(prev); s.delete(gid); return s; }); }
  };

  const handleShutdown = async (force = false) => {
    if (!confirm(`确定要${force ? '强制' : ''}关闭远程 Aria2 服务吗？此操作不可撤销。`)) return;
    try {
      await shutdown(connId!, force);
      toast.success('Aria2 已关闭');
      setState('error');
      setErrorMsg('Aria2 已远程关闭');
    } catch { toast.error('关闭失败'); }
  };

  const allChecked = filtered.length > 0 && selectedGids.size === filtered.length;

  // ── Render states ──

  if (state === 'connecting') {
    return (
      <Card className="bg-white/50 dark:bg-content1/50" radius="lg">
        <CardBody className="p-8 flex items-center justify-center gap-3">
          <Spinner size="md" color="primary" />
          <span className="text-sm text-gray-400">正在连接 Aria2 ({hostLabel})...</span>
        </CardBody>
      </Card>
    );
  }

  if (state === 'error') {
    return (
      <Card className="bg-amber-50/80 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800" radius="lg">
        <CardBody className="p-5">
          <div className="flex items-center gap-3">
            <WifiOff size={22} className="text-amber-500 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">{errorMsg}</p>
              <p className="text-xs text-amber-500 mt-0.5">{hostLabel}</p>
            </div>
            <Button size="sm" color="warning" variant="flat" onPress={connect}>重试</Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  if (state === 'needSecret') {
    return (
      <Card className="bg-white/90 dark:bg-content1/90 shadow-sm border border-gray-100 dark:border-gray-800" radius="lg">
        <CardHeader className="pb-0"><p className="text-base font-semibold text-primary-900 dark:text-white">Aria2 需要 RPC Secret</p></CardHeader>
        <CardBody className="pt-3">
          <div className="flex gap-2">
            <Input size="sm" placeholder="RPC Secret (--rpc-secret 的值)" value={secret}
              onChange={e => setSecret(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleSetSecret(); }}
              className="w-64" />
            <Button size="sm" color="primary" isDisabled={secretLoading || !secret.trim()} onPress={handleSetSecret}>
              {secretLoading ? <Spinner size="sm" color="white" /> : '确认'}
            </Button>
            <Button size="sm" variant="flat" onPress={() => setShowConnModal(true)}>手动配置</Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card className="w-full bg-white/90 dark:bg-content1/90 shadow-sm border border-gray-100 dark:border-gray-800" radius="lg">
      <CardHeader className="pb-2 flex items-center justify-between px-6 pt-5 flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <Download size={22} className="text-primary-500" />
          <span className="text-lg font-bold text-primary-900 dark:text-white">Aria2 控制面板</span>
          {version && <Chip size="sm" variant="flat" className="text-xs text-gray-400">v{version}</Chip>}
          <Chip size="sm" variant="flat" color="success" startContent={<Wifi size={12} />} className="text-xs">已连接</Chip>
          {features.length > 0 && (
            <div className="hidden lg:flex gap-1">
              {features.slice(0, 4).map(f => <Chip key={f} size="sm" variant="flat" className="h-4 text-[9px]">{f}</Chip>)}
              {features.length > 4 && <Chip size="sm" variant="flat" className="h-4 text-[9px]">+{features.length - 4}</Chip>}
            </div>
          )}
          <span className="text-xs text-gray-400">{hostLabel}</span>
          <div className="hidden md:flex items-center gap-1 ml-2 px-2 py-0.5 rounded-lg bg-gray-50 dark:bg-background/50 border border-gray-200/30 dark:border-content2">
            <span className="text-[10px] text-gray-400">↓限速</span>
            <input
              className="w-14 text-[10px] font-mono bg-transparent text-gray-600 dark:text-gray-300 outline-none border-b border-transparent focus:border-primary-400"
              value={editLimits.dl}
              onChange={e => setEditLimits(prev => ({ ...prev, dl: e.target.value }))}
              placeholder="0"
              title="全局限速（如 1M, 500K, 0=不限）"
            />
            <span className="text-[10px] text-gray-400">↑</span>
            <input
              className="w-14 text-[10px] font-mono bg-transparent text-gray-600 dark:text-gray-300 outline-none border-b border-transparent focus:border-primary-400"
              value={editLimits.ul}
              onChange={e => setEditLimits(prev => ({ ...prev, ul: e.target.value }))}
              placeholder="0"
              title="全局上传限速（如 1M, 500K, 0=不限）"
            />
            {(editLimits.dl !== globalLimits.dl || editLimits.ul !== globalLimits.ul) && (
              <Button size="sm" variant="flat" color="primary" className="h-4 min-w-0 px-1 text-[9px]"
                isDisabled={savingLimits} onPress={handleSaveLimits}>
                {savingLimits ? '...' : '存'}
              </Button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Tooltip content="刷新" delay={300}><Button size="sm" variant="light" isIconOnly onPress={() => { setLoading(true); loadTasks().finally(() => setLoading(false)); }} isDisabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></Button></Tooltip>
          <Button size="sm" variant="light" isIconOnly onPress={() => setShowConnModal(true)}><SettingsIcon size={14} /></Button>
          <Button size="sm" color="primary" variant="shadow" startContent={<SettingsIcon size={14} />} onPress={() => setShowSettings(true)}>全局设置</Button>
          <Button size="sm" color="primary" variant="shadow" startContent={<Plus size={14} />} onPress={() => setShowAdd(true)}>添加任务</Button>
        </div>
      </CardHeader>

      <CardBody className="px-6 pb-6 pt-2 space-y-4">
        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <StatBlock icon={<Download size={16} />} label="下载速度" value={stats.dlSpeed} color="text-green-600" bg="bg-green-50/50 dark:bg-green-900/10" />
          <StatBlock icon={<Upload size={16} />} label="上传速度" value={stats.ulSpeed} color="text-blue-600" bg="bg-blue-50/50 dark:bg-blue-900/10" />
          <StatBlock icon={<Play size={16} />} label="活跃" value={String(stats.active)} color="text-primary-600" bg="bg-primary-50/50 dark:bg-primary-900/20" />
          <StatBlock icon={<Pause size={16} />} label="等待" value={String(stats.waiting)} color="text-amber-600" bg="bg-amber-50/50 dark:bg-amber-900/10" />
          <StatBlock icon={<Check size={16} />} label="已停止" value={String(stats.stopped)} color="text-purple-600" bg="bg-purple-50/50 dark:bg-purple-900/10" />
        </div>

        {sessionInfo && (
          <div className="flex items-center gap-3 text-xs text-gray-400">
            <span>会话: <span className="font-mono text-gray-600">{sessionInfo.sessionId?.slice(0, 12)}</span></span>
            <span onClick={async () => { await saveSession(connId!); toast.success('已保存'); }} className="cursor-pointer hover:text-primary-500">💾 保存</span>
          </div>
        )}

        {/* Speed graph */}
        <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-2">
          <SpeedGraph data={speedBuf.current.map((d, i) => ({ ...d, tick: i }))} />
        </div>

        {/* Toolbar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Tabs selectedKey={tab} onSelectionChange={k => { setTab(String(k)); setSelectedGids(new Set()); setWaitingOffset(0); setStoppedOffset(0); }} variant="underlined" color="primary" size="sm">
            <Tab key="active" title={`活跃 (${activeTask.length})`} />
            <Tab key="waiting" title={`等待 (${waitingTask.length})`} />
            <Tab key="stopped" title={`已停止 (${stoppedTask.length})`} />
          </Tabs>
          <Input size="sm" placeholder="搜索..." className="w-36" value={search}
            startContent={<Search size={14} className="text-gray-400" />}
            endContent={search ? <X size={14} className="cursor-pointer text-gray-400" onClick={() => setSearch('')} /> : null}
            onChange={e => setSearch(e.target.value)} />
        </div>

        {/* Bulk actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {selectedGids.size > 0 && (
            <div className="flex items-center gap-2 bg-amber-50 dark:bg-amber-900/10 border border-amber-200/20 rounded-xl px-3 py-1.5">
              <span className="text-xs text-amber-600 font-medium">已选 {selectedGids.size} 项</span>
              <Dropdown>
                <DropdownTrigger>
                  <Button size="sm" variant="flat" color="warning" startContent={<Pause size={12} />}>暂停</Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="批量暂停" onAction={(key) => handleAction([...selectedGids], String(key))}>
                  <DropdownItem key="pause">暂停</DropdownItem>
                  <DropdownItem key="forcePause" className="text-danger">强制暂停</DropdownItem>
                </DropdownMenu>
              </Dropdown>
              <Button size="sm" variant="flat" color="success" onPress={() => handleAction([...selectedGids], 'unpause')}>恢复</Button>
              <Dropdown>
                <DropdownTrigger>
                  <Button size="sm" variant="flat" color="danger" startContent={<Trash2 size={12} />}>删除</Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="批量删除" onAction={(key) => handleAction([...selectedGids], String(key))}>
                  <DropdownItem key="remove">删除</DropdownItem>
                  <DropdownItem key="forceRemove" className="text-danger">强制删除</DropdownItem>
                </DropdownMenu>
              </Dropdown>
              <Button size="sm" variant="light" onPress={() => setSelectedGids(new Set())}><X size={14} /></Button>
            </div>
          )}
          <Dropdown>
            <DropdownTrigger>
              <Button size="sm" variant="flat" startContent={<Pause size={12} />}>暂停全部</Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="暂停全部" onAction={(key) => { (key === 'forcePauseAll' ? forcePauseAll(connId!) : pauseAll(connId!)).then(() => loadTasks()); }}>
              <DropdownItem key="pauseAll">暂停全部</DropdownItem>
              <DropdownItem key="forcePauseAll" className="text-danger">强制暂停全部</DropdownItem>
            </DropdownMenu>
          </Dropdown>
          <Button size="sm" variant="flat" onPress={async () => { await unpauseAll(connId!); loadTasks(); }} startContent={<Play size={12} />}>恢复全部</Button>
          <Button size="sm" variant="flat" color="danger" onPress={async () => { await purgeDownloadResult(connId!); loadTasks(); }} startContent={<Trash2 size={12} />}>清理已完成</Button>
          <Dropdown>
            <DropdownTrigger>
              <Button size="sm" variant="flat" color="danger" startContent={<AlertTriangle size={12} />}>关闭Aria2</Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="关闭操作" onAction={(key) => handleShutdown(key === 'forceShutdown')}>
              <DropdownItem key="shutdown">正常关闭</DropdownItem>
              <DropdownItem key="forceShutdown" className="text-danger" description="强制关闭，不等待完成">强制关闭</DropdownItem>
            </DropdownMenu>
          </Dropdown>
        </div>

        {/* Task table */}
        <div className="bg-white/70 dark:bg-content1/70 rounded-2xl overflow-hidden border border-primary-200/20">
          <div className="grid grid-cols-16 gap-2 px-4 py-2 text-xs text-gray-400 font-medium border-b border-primary-200/10 bg-gray-50/50 dark:bg-background/50">
            <div className="col-span-1"><input type="checkbox" checked={allChecked} onChange={selectAll} className="w-3.5 h-3.5 rounded cursor-pointer" /></div>
            <div className="col-span-5">文件名</div>
            <div className="col-span-1 text-right">大小</div>
            <div className="col-span-2">进度</div>
            <div className="col-span-1">↓速度</div>
            <div className="col-span-1">ETA</div>
            <div className="col-span-1">比率</div>
            <div className="col-span-1">状态</div>
            <div className="col-span-3 text-right">操作</div>
          </div>
          <div className="max-h-[40vh] overflow-y-auto">
            {loading && filtered.length === 0 ? (
              <div className="flex justify-center py-8"><Spinner /></div>
            ) : filtered.length === 0 ? (
              <p className="text-center py-8 text-gray-400 text-sm">暂无任务</p>
            ) : (
              filtered.map(t => (
                <motion.div key={t.gid} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  className="grid grid-cols-16 gap-2 px-4 py-2 border-b border-primary-200/5 hover:bg-primary-50/30 dark:hover:bg-content2/30 transition-colors items-center"
                >
                  <div className="col-span-1">
                    <input type="checkbox" checked={selectedGids.has(t.gid)} onChange={() => toggleSelect(t.gid)} className="w-3.5 h-3.5 rounded cursor-pointer" />
                  </div>
                  <div className="col-span-5 min-w-0">
                    <Tooltip content={
                      <div className="max-w-xs">
                        <p className="font-mono text-[10px] break-all">{t.name}</p>
                        {t.dir && <p className="text-[10px] mt-1 text-gray-400">目录: {t.dir}</p>}
                        {t.isBT && <p className="text-[10px] mt-1 text-blue-400">BT · InfoHash: {t.infoHash.slice(0, 16)}...</p>}
                        {t.errorCode && t.errorCode !== '0' && <p className="text-[10px] mt-1 text-red-400">错误 {t.errorCode}: {t.errorMessage}</p>}
                        {t.numPieces > 0 && <p className="text-[10px] mt-1 text-gray-400">分块: {t.numPieces} × {formatBytes(t.pieceLength)}</p>}
                        {t.connections > 0 && <p className="text-[10px] mt-1 text-gray-400">连接数: {t.connections}</p>}
                      </div>
                    } delay={500}>
                      <span className="text-sm truncate block flex items-center gap-1">
                        {t.isBT && <span title="BT 任务" className="text-[#6d28d9]">🧲</span>}
                        {t.name}
                      </span>
                    </Tooltip>
                  </div>
                  <div className="col-span-1 text-right text-xs font-mono text-gray-500">{t.size}</div>
                  <div className="col-span-2">
                    <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                      <div className="h-1.5 rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, t.progress)}%`,
                          background: t.status === 'error' ? '#ef4444' : t.status === 'complete' ? '#3b82f6' : 'linear-gradient(90deg, #16a34a, #22c55e)',
                        }}
                      />
                    </div>
                    <span className="text-[10px] text-gray-400">{t.progress.toFixed(1)}%</span>
                  </div>
                  <div className="col-span-1 text-xs font-mono text-green-600">{t.downloadSpeed}</div>
                  <div className="col-span-1 text-xs font-mono text-gray-500">{t.eta}</div>
                  <div className="col-span-1 text-xs font-mono text-gray-500">{t.ratio}</div>
                  <div className="col-span-1"><Chip size="sm" variant="flat" color={STATUS_COLORS[t.status] || 'default'} className="text-[10px] h-4">{STATUS_LABELS[t.status] || t.status}</Chip></div>
                  <div className="col-span-3 flex justify-end gap-0.5">
                    <Tooltip content="详情"><Button isIconOnly size="sm" variant="light" onPress={() => setDetailGid(t.gid)}><Eye size={12} /></Button></Tooltip>
                    {tab === 'waiting' && (
                      <>
                        <Tooltip content="上移"><Button isIconOnly size="sm" variant="light" isDisabled={actingGids.has(t.gid)}
                          onPress={() => handleChangePosition(t.gid, -1)}>{actingGids.has(t.gid) ? <Spinner size="sm" /> : <ChevronUp size={12} />}</Button></Tooltip>
                        <Tooltip content="下移"><Button isIconOnly size="sm" variant="light" isDisabled={actingGids.has(t.gid)}
                          onPress={() => handleChangePosition(t.gid, 1)}>{actingGids.has(t.gid) ? <Spinner size="sm" /> : <ChevronDown size={12} />}</Button></Tooltip>
                      </>
                    )}
                    {t.status === 'paused' ? (
                      <Button isIconOnly size="sm" variant="light" color="success" isDisabled={actingGids.has(t.gid)}
                        onPress={() => handleAction([t.gid], 'unpause')}>{actingGids.has(t.gid) ? <Spinner size="sm" /> : <Play size={12} />}</Button>
                    ) : t.status === 'active' ? (
                      <Dropdown>
                        <DropdownTrigger>
                          <Button isIconOnly size="sm" variant="light" color="warning" isDisabled={actingGids.has(t.gid)}>
                            {actingGids.has(t.gid) ? <Spinner size="sm" /> : <Pause size={12} />}
                          </Button>
                        </DropdownTrigger>
                        <DropdownMenu aria-label="暂停操作" onAction={(key) => handleAction([t.gid], String(key))}>
                          <DropdownItem key="pause">暂停</DropdownItem>
                          <DropdownItem key="forcePause" className="text-danger" description="忽略状态强制暂停">强制暂停</DropdownItem>
                        </DropdownMenu>
                      </Dropdown>
                    ) : null}
                    <Dropdown>
                      <DropdownTrigger>
                        <Button isIconOnly size="sm" variant="light" color="danger" isDisabled={actingGids.has(t.gid)}>
                          {actingGids.has(t.gid) ? <Spinner size="sm" /> : <Trash2 size={12} />}
                        </Button>
                      </DropdownTrigger>
                      <DropdownMenu aria-label="删除操作" onAction={(key) => handleAction([t.gid], String(key))}>
                        <DropdownItem key="remove">删除</DropdownItem>
                        <DropdownItem key="forceRemove" className="text-danger" description="忽略状态强制删除">强制删除</DropdownItem>
                      </DropdownMenu>
                    </Dropdown>
                  </div>
                </motion.div>
              ))
            )}
            {tab !== 'active' && filtered.length > 0 && (tab === 'waiting' ? canLoadMoreW : canLoadMoreS) && (
              <div className="py-3 text-center">
                <Button size="sm" variant="flat" isDisabled={tab === 'waiting' ? !canLoadMoreW : !canLoadMoreS} onPress={() => {
                  if (tab === 'waiting') { const o = waitingOffset + 1000; setWaitingOffset(o); loadTasks({ waitingOffset: o }); }
                  else { const o = stoppedOffset + 1000; setStoppedOffset(o); loadTasks({ stoppedOffset: o }); }
                }}>
                  加载更多
                </Button>
              </div>
            )}
          </div>
        </div>
      </CardBody>

      {detailGid && <div className="fixed inset-0 bg-black/20 z-40" onClick={() => setDetailGid(null)} />}
      <AddTaskModal isOpen={showAdd} connId={connId!} onClose={() => setShowAdd(false)} onAdded={loadTasks} />
      <TaskDetailDrawer visible={!!detailGid} connId={connId!} gid={detailGid || ''} onClose={() => setDetailGid(null)} onRemoved={loadTasks} />
      <GlobalSettingsModal isOpen={showSettings} connId={connId!} onClose={() => setShowSettings(false)} />
      <ConnectionModal isOpen={showConnModal} editing={connRecord} onClose={() => setShowConnModal(false)} onSaved={connect} />
    </Card>
  );
}

function StatBlock({ icon, label, value, color, bg }: { icon: React.ReactNode; label: string; value: string; color: string; bg: string }) {
  return (
    <div className={`${bg} border border-primary-200/10 rounded-xl p-3 text-center`}>
      <div className={`${color} flex justify-center mb-1`}>{icon}</div>
      <p className={`text-lg font-bold ${color}`}>{value}</p>
      <p className="text-[10px] text-gray-400">{label}</p>
    </div>
  );
}
