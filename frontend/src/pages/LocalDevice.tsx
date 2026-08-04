import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Card, CardBody } from '@heroui/card';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Tooltip } from '@heroui/tooltip';
import { Spinner } from '@heroui/spinner';

import toast from 'react-hot-toast';
import {
  Monitor, Cpu, HardDrive, MemoryStick,
  Clock, Server, FolderOpen, File,
  FolderPlus, RefreshCw, LayoutGrid, List,
  ArrowUp, Music, Image,
  Download, Trash2, X, Check,
  Shield, Lock, Terminal,
  Play, Pencil,
} from 'lucide-react';
import {
  getLocalDeviceDownloadUrl,
  loginStorage,
  getThumbnailUrl,
  getVideoDuration,
} from '../store/api';
import { useLocalDevice, isMediaFile, type LocalFile } from '../store/local-device-store';
import { getFileEmoji } from '../utils/file-icons';
import NativeVideoPlayer from '../components/NativeVideoPlayer';

function formatSize(bytes: number): string {
  if (bytes === 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function getFileIcon(file: LocalFile): string {
  return getFileEmoji(file.type, file.ext);
}

type LocalDeviceInfo = import('../store/api').LocalDeviceInfo;

// 字段缺失时的兜底默认值，避免 info 子字段为空导致崩溃
const EMPTY_INFO: LocalDeviceInfo = {
  uptime: { seconds: 0, days: 0, hours: 0, minutes: 0, label: '--' },
  cpu: { model: '未知', cores: 0, physicalCores: 0, usagePercent: 0 },
  memory: { total: 0, used: 0, free: 0, percent: 0, totalFormatted: '--', usedFormatted: '--', freeFormatted: '--' },
  gpu: { gpus: [] },
  os: { platform: '', name: '未知', version: '', arch: '', hostname: '--' },
  disks: { disks: [] },
  timestamp: '',
};

function UptimeCard({ uptime }: { uptime: LocalDeviceInfo['uptime'] }) {
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/20">
            <Clock size={20} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-400">运行时长</p>
            <p className="text-2xl font-bold text-primary-900 dark:text-white">{uptime.days}<span className="text-sm font-normal text-gray-400">天</span></p>
          </div>
        </div>
        <div className="text-xs text-gray-400 mt-2">
          已连续运行 {uptime.hours} 小时 {uptime.minutes} 分钟
        </div>
      </CardBody>
    </Card>
  );
}

function CPUCard({ cpu }: { cpu: LocalDeviceInfo['cpu'] }) {
  const getColor = (pct: number) => {
    if (pct < 30) return 'from-green-400 to-green-600';
    if (pct < 60) return 'from-yellow-400 to-yellow-600';
    return 'from-red-400 to-red-600';
  };
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400 to-cyan-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Cpu size={20} className="text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-gray-400">CPU</p>
            <p className="text-sm font-semibold text-primary-900 dark:text-white truncate">{cpu.model}</p>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-gray-400">使用率</span>
            <span className={`font-bold ${cpu.usagePercent > 60 ? 'text-red-500' : cpu.usagePercent > 30 ? 'text-yellow-500' : 'text-green-500'}`}>
              {cpu.usagePercent}%
            </span>
          </div>
          <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
            <div className={`h-full rounded-full bg-gradient-to-r ${getColor(cpu.usagePercent)} transition-all duration-500`} style={{ width: `${cpu.usagePercent}%` }} />
          </div>
          <div className="text-xs text-gray-400">
            {cpu.physicalCores} 物理核心 / {cpu.cores} 逻辑核心
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function MemoryCard({ mem }: { mem: LocalDeviceInfo['memory'] }) {
  const getColor = (pct: number) => {
    if (pct < 50) return 'from-purple-400 to-purple-600';
    if (pct < 80) return 'from-yellow-400 to-yellow-600';
    return 'from-red-400 to-red-600';
  };
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-400 to-purple-600 flex items-center justify-center shadow-lg shadow-purple-500/20">
            <MemoryStick size={20} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-400">内存</p>
            <p className="text-lg font-bold text-primary-900 dark:text-white">{mem.usedFormatted} / {mem.totalFormatted}</p>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-gray-400">已用</span>
            <span className="font-bold">{mem.percent}%</span>
          </div>
          <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
            <div className={`h-full rounded-full bg-gradient-to-r ${getColor(mem.percent)} transition-all duration-500`} style={{ width: `${mem.percent}%` }} />
          </div>
          <div className="flex justify-between text-xs text-gray-400">
            <span>可用: {mem.freeFormatted}</span>
            <span>已用: {mem.usedFormatted}</span>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function GPUCard({ gpu }: { gpu: LocalDeviceInfo['gpu'] }) {
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <Monitor size={20} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-400">GPU</p>
            {gpu.gpus.length > 0 ? (
              <p className="text-sm font-semibold text-primary-900 dark:text-white">{gpu.gpus[0].name}</p>
            ) : (
              <p className="text-sm text-gray-400">未检测到</p>
            )}
          </div>
        </div>
        {gpu.gpus.length > 0 && (
          <div className="space-y-1.5 text-xs">
            {gpu.gpus.map((g, i) => (
              <div key={i} className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-2.5 space-y-1">
                <p className="font-medium text-primary-900 dark:text-white">{g.name}</p>
                <div className="flex justify-between text-gray-400">
                  <span>显存</span>
                  <span>{g.vram}</span>
                </div>
                {g.driverVersion && (
                  <div className="flex justify-between text-gray-400">
                    <span>驱动版本</span>
                    <span className="text-[10px]">{g.driverVersion}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function DiskCard({ disks }: { disks: LocalDeviceInfo['disks'] }) {
  const getColor = (pct: number) => {
    if (pct < 60) return 'from-amber-400 to-amber-600';
    if (pct < 85) return 'from-yellow-400 to-yellow-600';
    return 'from-red-400 to-red-600';
  };
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <HardDrive size={20} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-400">磁盘</p>
            <p className="text-sm font-semibold text-primary-900 dark:text-white">{disks.disks.length} 个分区</p>
          </div>
        </div>
        <div className="space-y-2 max-h-[240px] overflow-y-auto">
          {disks.disks.map((disk, i) => (
            <div key={i} className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-2.5 space-y-1">
              <div className="flex justify-between items-center">
                <span className="font-medium text-xs text-primary-900 dark:text-white">{disk.label} ({disk.drive})</span>
                <span className="text-xs text-gray-400">{disk.percent}%</span>
              </div>
              <div className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                <div className={`h-full rounded-full bg-gradient-to-r ${getColor(disk.percent)}`} style={{ width: `${disk.percent}%` }} />
              </div>
              <div className="flex justify-between text-[10px] text-gray-400">
                <span>已用 {disk.usedFormatted}</span>
                <span>可用 {disk.freeFormatted}</span>
              </div>
            </div>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

function OSCard({ os }: { os: LocalDeviceInfo['os'] }) {
  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-slate-400 to-slate-600 flex items-center justify-center shadow-lg shadow-slate-500/20">
            <Server size={20} className="text-white" />
          </div>
          <div>
            <p className="text-xs text-gray-400">系统信息</p>
            <p className="text-sm font-semibold text-primary-900 dark:text-white">{os.hostname}</p>
          </div>
        </div>
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-gray-400">操作系统</span>
            <span className="text-primary-900 dark:text-white">{os.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">版本</span>
            <span className="text-primary-900 dark:text-white">{os.version}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">架构</span>
            <span className="text-primary-900 dark:text-white">{os.arch}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-400">主机名</span>
            <span className="text-primary-900 dark:text-white">{os.hostname}</span>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function StorageAuthModal({ onAuth, onDismiss }: { onAuth: () => void; onDismiss: () => void }) {
  const [inputKey, setInputKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const handleSubmit = async () => {
    if (!inputKey.trim()) { setError('请输入存储访问密钥'); return; }
    setLoading(true);
    setError('');
    try {
      await loginStorage(inputKey.trim());
      onAuth();
      toast.success('验证成功');
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 429) setError('尝试次数过多，请稍后再试');
      else if (status === 403) setError('存储密钥错误，请检查后重试');
      else setError('无法连接后端服务');
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onDismiss}
    >
      <motion.div
        initial={{ scale: 0.9, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
        className="w-full max-w-md mx-4"
        onClick={e => e.stopPropagation()}
      >
        <Card className="bg-white/95 dark:bg-content1/95 backdrop-blur-xl border border-primary-200/30 dark:border-content2 shadow-2xl" radius="lg">
          <CardBody className="p-6 space-y-5">
            <div className="text-center relative">
              {onDismiss && (
                <button onClick={onDismiss} className="absolute right-0 top-0 p-1 text-gray-400 hover:text-gray-600">
                  <X size={20} />
                </button>
              )}
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center shadow-lg shadow-primary-400/30">
                <Shield size={28} className="text-white" />
              </div>
              <h2 className="text-xl font-bold text-primary-900 dark:text-white">存储安全验证</h2>
              <p className="text-xs text-gray-400 mt-1">
                访问本地设备存储需要独立的存储密钥，登录后 120 小时内免验证
              </p>
            </div>

            <div className="rounded-xl bg-[#0c0c0c] border border-gray-700 overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2 bg-[#1a1a1a] border-b border-gray-700">
                <span className="w-3 h-3 rounded-full bg-red-500" />
                <span className="w-3 h-3 rounded-full bg-yellow-500" />
                <span className="w-3 h-3 rounded-full bg-green-500" />
                <span className="text-[10px] text-gray-400 ml-2 font-mono">后端控制台</span>
              </div>
              <div className="p-4 font-mono text-xs text-green-400 min-h-[60px] flex flex-col justify-center">
                <div className="flex items-center gap-2 mb-2">
                  <Terminal size={14} className="text-gray-500 flex-shrink-0" />
                  <span className="text-gray-400">密钥来源：后端控制台窗口</span>
                </div>
                <div className="text-gray-500 leading-relaxed">
                  <div>1. 查看运行后端的 CMD 窗口中的 "Storage Key:" 行</div>
                  <div>2. 或浏览器打开 <span className="text-yellow-500">http://localhost:3001/api/auth/storage-key</span></div>
                  <div className="mt-1 text-[10px] text-gray-600">（独立于登录密钥，格式: ST-XXXXXXXXXXXXXXXXXXXXXXXX）</div>
                </div>
              </div>
            </div>

            <div>
              <Input
                ref={inputRef}
                placeholder="请输入存储访问密钥..."
                value={inputKey}
                onChange={e => { setInputKey(e.target.value); setError(''); }}
                onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                isInvalid={!!error}
                errorMessage={error}
                size="lg"
                variant="bordered"
                radius="lg"
                isDisabled={loading}
                classNames={{
                  input: 'font-mono tracking-wider text-center',
                  inputWrapper: 'border-primary-200/50 dark:border-content2',
                }}
              />
            </div>

            <Button
              fullWidth
              size="lg"
              color="primary"
              onPress={handleSubmit}
              isDisabled={loading}
              startContent={loading ? <Spinner size="sm" color="white" /> : <Lock size={18} />}
              className="bg-gradient-to-r from-primary-400 to-primary-600 shadow-lg shadow-primary-400/30 text-white font-semibold"
              radius="lg"
            >
              {loading ? '验证中...' : '验证并访问存储'}
            </Button>
            {onDismiss && (
              <Button fullWidth size="sm" variant="light" onPress={onDismiss} className="text-gray-400 text-xs mt-2">
                取消
              </Button>
            )}
          </CardBody>
        </Card>
      </motion.div>
    </motion.div>
  );
}

function VideoDurationLazy({ path }: { path: () => string }) {
  const [dur, setDur] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const p = path();
    if (!p) return;
    getVideoDuration(p).then(d => { if (!cancelled && d > 0) setDur(fmtDuration(d)); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!dur) return null;
  return <div className="text-[10px] text-gray-400">{dur}</div>;
}

function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}

function FileBrowser({ onLock }: { onLock: () => void }) {
  const {
    fbPath: currentPath, fbFiles: files, fbLoading: loading, fbViewMode: viewMode, setFbViewMode,
    fbSelectedFile: selectedFile, setFbSelectedFile: setSelectedFile,
    loadFiles, navigateTo, navigateUp, handleCreateFolder, handleDelete, handleRename,
    mediaUrl, videoPath,
    mediaType, showImage, handlePlayMedia, closeMedia,
  } = useLocalDevice();

  const [tokenRemaining, setTokenRemaining] = useState(0);
  useEffect(() => {
    const updateRemaining = () => {
      const token = localStorage.getItem('lantern_storage_token');
      if (!token) { setTokenRemaining(0); return; }
      try {
        const parts = token.split('.');
        if (parts.length !== 3) { setTokenRemaining(0); return; }
        const payload = JSON.parse(atob(parts[1]));
        setTokenRemaining(Math.max(0, payload.exp - Date.now()));
      } catch { setTokenRemaining(0); }
    };
    updateRemaining();
    const t = setInterval(updateRemaining, 10000);
    return () => clearInterval(t);
  }, []);

  const h = Math.floor(tokenRemaining / 3600000);
  const m = Math.floor((tokenRemaining % 3600000) / 60000);

  const breadcrumbs = [
    { name: '此电脑', path: '' },
    ...(currentPath ? currentPath.replace(/\\/g, '/').split('/').filter(Boolean).map((name, i, arr) => ({
      name,
      path: arr.slice(0, i + 1).join('/'),
    })) : []),
  ];

  const sortedFiles = [...files].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  });

  return (
    <div className="flex flex-col h-full rounded-xl overflow-hidden border border-primary-200/30 dark:border-content2 bg-white/50 dark:bg-content1/50">
      <div className="flex items-center justify-between px-4 py-2 bg-white/80 dark:bg-content1/80 border-b border-primary-200/20 dark:border-content2">
        <div className="flex items-center gap-3">
          <Chip size="sm" variant="flat" color="success" startContent={<Check size={12} />}>已认证</Chip>
          <span className="text-xs text-gray-400 flex items-center gap-1"><Clock size={12} />剩余 {h}h {m}m</span>
          <Chip size="sm" variant="flat" className="text-[10px]" startContent={<HardDrive size={12} />}>
            {currentPath ? currentPath.replace(/\\/g, '/').split('/').pop() || '此电脑' : '此电脑'}
          </Chip>
        </div>
        <Button size="sm" variant="flat" color="danger" startContent={<Lock size={14} />} onPress={onLock}>锁定</Button>
      </div>

      <div className="flex items-center gap-1 px-3 py-2 text-sm overflow-x-auto border-b border-primary-200/20 dark:border-content2">
        {breadcrumbs.map((crumb, i) => (
          <span key={i} className="flex items-center gap-1 flex-shrink-0">
            {i > 0 && <span className="text-gray-300 dark:text-gray-600">›</span>}
            <button onClick={() => navigateTo(crumb.path)}
              className={`px-1.5 py-0.5 rounded-md transition-colors ${i === breadcrumbs.length - 1 ? 'text-primary-600 font-medium' : 'text-gray-500 hover:text-primary-600 hover:bg-primary-100/50 dark:hover:bg-content2/50'}`}>
              {crumb.name}
            </button>
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2 px-4 py-2 bg-white/50 dark:bg-content1/50 border-b border-primary-200/20 dark:border-content2">
        <Tooltip content="新建文件夹"><Button size="sm" variant="light" isIconOnly onPress={handleCreateFolder}><FolderPlus size={18} /></Button></Tooltip>
        <span className="w-px h-5 bg-gray-200 dark:bg-gray-700 mx-1" />
        <Tooltip content="返回上级"><Button size="sm" variant="light" isIconOnly isDisabled={!currentPath} onPress={navigateUp}><ArrowUp size={18} /></Button></Tooltip>
        <Tooltip content="刷新"><Button size="sm" variant="light" isIconOnly onPress={() => loadFiles(currentPath)}><RefreshCw size={18} className={loading ? 'animate-spin' : ''} /></Button></Tooltip>
        <span className="flex-1" />
        <Tooltip content={viewMode === 'list' ? '网格视图' : '列表视图'}>
          <Button size="sm" variant="light" isIconOnly onPress={() => setFbViewMode(viewMode === 'list' ? 'grid' : 'list')}>
            {viewMode === 'list' ? <LayoutGrid size={18} /> : <List size={18} />}
          </Button>
        </Tooltip>
      </div>

      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex items-center justify-center h-full p-8">
            <Spinner size="lg" color="primary" />
          </div>
        ) : viewMode === 'list' ? (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white/80 dark:bg-content1/80 backdrop-blur z-10">
              <tr className="border-b border-primary-200/20 dark:border-content2 text-left text-xs text-gray-400 uppercase">
                <th className="px-4 py-2 w-8">名称</th>
                <th className="px-4 py-2 w-20 hidden sm:table-cell">大小</th>
                <th className="px-4 py-2 w-24 hidden md:table-cell">类型</th>
                <th className="px-4 py-2 w-32 hidden lg:table-cell">修改时间</th>
                <th className="px-4 py-2 w-20" />
              </tr>
            </thead>
            <tbody>
              {sortedFiles.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-12 text-gray-400"><FolderOpen size={40} className="mx-auto mb-2 opacity-30" /><p>此文件夹为空</p></td></tr>
              ) : sortedFiles.map(file => (
                <tr key={file.id} className={`border-b border-gray-50 dark:border-gray-800/30 cursor-pointer transition-colors ${selectedFile?.id === file.id ? 'bg-primary-100/50 dark:bg-primary-800/20' : 'hover:bg-gray-50 dark:hover:bg-gray-800/30'}`}
                  onClick={() => setSelectedFile(file)}
                  onDoubleClick={() => {
                    if (file.type === 'folder') {
                      navigateTo(currentPath ? `${currentPath.replace(/\\/g, '/')}/${file.name}` : file.name);
                    } else {
                      handlePlayMedia(file);
                    }
                  }}>
                  <td className="px-4 py-2.5"><span className="flex items-center gap-2"><span className="text-lg">{getFileIcon(file)}</span><span className="truncate max-w-[200px] sm:max-w-[300px]">{file.name}</span></span></td>
                  <td className="px-4 py-2.5 text-gray-500 hidden sm:table-cell">{file.type === 'folder' ? '-' : formatSize(file.size)}</td>
                  <td className="px-4 py-2.5 hidden md:table-cell"><Chip size="sm" variant="flat" className="text-[10px]">{file.type === 'folder' ? '文件夹' : (file.ext?.toUpperCase() || '文件')}</Chip></td>
                  <td className="px-4 py-2.5 text-gray-400 text-xs hidden lg:table-cell">{formatDate(file.modified)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1">
                      {file.type === 'file' && isMediaFile(file) && (
                        <Tooltip content="播放"><Button size="sm" variant="light" isIconOnly onPress={() => handlePlayMedia(file)}><Play size={14} /></Button></Tooltip>
                      )}
                      {file.type === 'file' && (
                        <Tooltip content="下载"><Button size="sm" variant="light" isIconOnly onPress={() => {
                          const filePath = currentPath ? `${currentPath.replace(/\\/g, '/')}/${file.name}` : file.name;
                          window.open(getLocalDeviceDownloadUrl(filePath, true), '_blank');
                        }}><Download size={14} /></Button></Tooltip>
                      )}
                      <Tooltip content="重命名"><Button size="sm" variant="light" isIconOnly onPress={() => handleRename(file)}><Pencil size={14} /></Button></Tooltip>
                      <Tooltip content="删除"><Button size="sm" variant="light" isIconOnly color="danger" onPress={() => handleDelete(file)}><Trash2 size={14} /></Button></Tooltip>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="p-4">
            {sortedFiles.length === 0 ? (
              <div className="text-center py-12 text-gray-400"><FolderOpen size={40} className="mx-auto mb-2 opacity-30" /><p>此文件夹为空</p></div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {sortedFiles.map(file => (
                  <motion.div key={file.id} whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
                    className={`p-3 rounded-xl cursor-pointer transition-all text-center ${selectedFile?.id === file.id ? 'bg-primary-100/70 dark:bg-primary-800/30 ring-2 ring-primary-600' : 'bg-white/50 dark:bg-content1/50 hover:bg-gray-50 dark:hover:bg-gray-800/50'}`}
                    onClick={() => setSelectedFile(file)}
                    onDoubleClick={() => {
                      if (file.type === 'folder') navigateTo(currentPath ? `${currentPath.replace(/\\/g, '/')}/${file.name}` : file.name);
                      else handlePlayMedia(file);
                    }}>
                    {file.type === 'file' && isMediaFile(file) === 'video' ? (
                      <img src={(() => {
                        const fp = currentPath ? `${currentPath.replace(/\\/g, '/')}/${file.name}` : file.name;
                        return getThumbnailUrl(fp, { time: 5, width: 240 });
                      })()}
                        className="w-full aspect-video object-cover rounded-lg mb-1 bg-gray-100 dark:bg-gray-800"
                        alt={file.name} loading="lazy"
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    ) : null}
                    {(file.type !== 'file' || isMediaFile(file) !== 'video') && <div className="text-3xl mb-1">{getFileIcon(file)}</div>}
                    <p className="text-xs font-medium truncate">{file.name}</p>
                    <p className="text-[10px] text-gray-400">{file.type === 'folder' ? '' : formatSize(file.size)}</p>
                    {file.type === 'file' && isMediaFile(file) === 'video' ? <VideoDurationLazy path={() => {
                      const fp = currentPath ? `${currentPath.replace(/\\/g, '/')}/${file.name}` : file.name;
                      return fp;
                    }} /> : null}
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <AnimatePresence>
        {mediaUrl && mediaType === 'audio' && (
          <motion.div
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            className="border-t border-primary-200/30 dark:border-content2 bg-white/95 dark:bg-content1/95 p-3 flex items-center gap-3"
          >
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-400/30 to-primary-600/30 flex items-center justify-center flex-shrink-0">
              <Music size={16} className="text-primary-600" />
            </div>
            <div className="min-w-0 flex-1">
              <audio controls autoPlay className="w-full h-8"
                onEnded={closeMedia}>
                <source src={mediaUrl} />
              </audio>
            </div>
            <button onClick={closeMedia} className="p-1 text-gray-400 hover:text-red-500">
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {mediaUrl && mediaType === 'video' && (
          <NativeVideoPlayer
            src={mediaUrl}
            title={selectedFile?.name || ''}
            onClose={closeMedia}
            filePath={videoPath}
            maxWidth="4xl"
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showImage && mediaUrl && mediaType === 'image' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[90] bg-black/90 flex items-center justify-center"
            onClick={closeMedia}
          >
            <div className="relative max-w-[90vw] max-h-[90vh]" onClick={e => e.stopPropagation()}>
              <img src={mediaUrl} alt="preview" className="max-w-full max-h-[90vh] object-contain rounded-xl" />
              <button onClick={closeMedia} className="absolute top-4 right-4 p-2 bg-white/10 rounded-full text-white hover:bg-white/20">
                <X size={20} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function LocalDevicePage() {
  const {
    info, loading, error, ensureStarted, fetchInfo,
    showStorage, setShowStorage, storageAuthed, showAuth, setShowAuth,
    handleOpenStorage, handleAuthSuccess, handleLock, resetStorageLogout,
  } = useLocalDevice();

  useEffect(() => { ensureStarted(); }, [ensureStarted]);

  useEffect(() => {
    const onStorageLogout = () => resetStorageLogout();
    window.addEventListener('storage:logout', onStorageLogout);
    return () => window.removeEventListener('storage:logout', onStorageLogout);
  }, [resetStorageLogout]);

  if (loading && !info) {
    return (
      <div className="flex items-center justify-center h-[calc(100vh-4rem)]">
        <div className="text-center">
          <Spinner size="lg" color="primary" />
          <p className="text-sm text-gray-400 mt-3">加载系统信息...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] gap-4">
        <Server size={48} className="text-gray-300" />
        <div className="text-center">
          <h2 className="text-lg font-bold text-primary-900 dark:text-white">加载失败</h2>
          <p className="text-sm text-gray-400 mt-1">{error}</p>
        </div>
        <Button color="primary" variant="flat" onPress={fetchInfo}>重试</Button>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-primary-900 dark:text-white flex items-center gap-2">
              <Monitor size={24} className="text-primary-600" />
              本地设备
            </h1>
            <p className="text-sm text-gray-400 mt-1">
              {info?.os.hostname} · {info?.os.name} · {info?.os.arch}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Chip size="sm" variant="flat" color="success" startContent={<Check size={12} />}>实时监控中</Chip>
            <Button size="sm" variant="light" isIconOnly onPress={fetchInfo}><RefreshCw size={16} /></Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <UptimeCard uptime={info?.uptime ?? EMPTY_INFO.uptime} />
          <CPUCard cpu={info?.cpu ?? EMPTY_INFO.cpu} />
          <MemoryCard mem={info?.memory ?? EMPTY_INFO.memory} />
          <GPUCard gpu={info?.gpu ?? EMPTY_INFO.gpu} />
          <DiskCard disks={info?.disks ?? EMPTY_INFO.disks} />
          <OSCard os={info?.os ?? EMPTY_INFO.os} />
        </div>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-bold text-primary-900 dark:text-white flex items-center gap-2">
              <HardDrive size={20} className="text-primary-600" />
              设备存储
            </h2>
            {!showStorage ? (
              <Button
                size="lg"
                color="primary"
                startContent={<FolderOpen size={18} />}
                onPress={handleOpenStorage}
                className="bg-gradient-to-r from-primary-400 to-primary-600 shadow-lg shadow-primary-400/30 text-white font-semibold"
                radius="lg"
              >
                {storageAuthed ? '打开文件浏览器' : '验证并打开存储'}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="flat"
                color="danger"
                startContent={<Lock size={14} />}
                onPress={handleLock}
              >
                锁定并关闭
              </Button>
            )}
          </div>
          <AnimatePresence mode="wait">
            {showStorage && storageAuthed ? (
              <motion.div
                key="browser"
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="h-[500px]"
              >
                <FileBrowser onLock={handleLock} />
              </motion.div>
            ) : (
              <motion.div
                key="placeholder"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <Card className="bg-white/50 dark:bg-content1/50 border border-dashed border-primary-200/30 dark:border-content2" radius="lg">
                  <CardBody className="py-12 text-center">
                    <HardDrive size={48} className="mx-auto mb-3 text-gray-300" />
                    <p className="text-gray-400 text-sm">
                      {storageAuthed ? '点击上方按钮打开文件浏览器' : '需要密钥验证后访问本地磁盘文件'}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      支持浏览、读取、修改文件，播放音视频和查看图片
                    </p>
                  </CardBody>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {showAuth && (
        <StorageAuthModal
          onAuth={handleAuthSuccess}
          onDismiss={() => setShowAuth(false)}
        />
      )}
    </>
  );
}
