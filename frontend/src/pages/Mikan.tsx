import { useState, useEffect, } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { Input } from '@heroui/input';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import toast from 'react-hot-toast';
import {
  RefreshCw, Download, Tv, ChevronDown, WifiOff, FolderDown,
  AlertCircle, LogOut, User, Key, Search, Hash, Film, Clock, HardDrive,
  ChevronRight, Layers,
} from 'lucide-react';
import { MikanProvider, useMikan } from '../store/mikan-store';
import type { MikanAnime, MikanTorrentItem } from '../types/mikan';

// ── Color palette for subtitle groups ────────────────────────
const GROUP_COLORS = [
  'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-300',
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
];

const groupColorMap: Record<string, string> = {};
let colorIdx = 0;
function getGroupColor(name: string) {
  if (!groupColorMap[name]) {
    groupColorMap[name] = GROUP_COLORS[colorIdx % GROUP_COLORS.length];
    colorIdx++;
  }
  return groupColorMap[name];
}

// ── Helpers ──────────────────────────────────────────────────
function fmtDate(d: string) {
  if (!d) return '';
  try { return new Date(d).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
  catch { return d; }
}

function fmtDateRelative(d: string) {
  if (!d) return '';
  try {
    const now = Date.now();
    const t = new Date(d).getTime();
    const diff = now - t;
    if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '小时前';
    if (diff < 604800000) return Math.floor(diff / 86400000) + '天前';
    return new Date(d).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  } catch { return d; }
}

// ═══════════════════ Login Form ═══════════════════════════════
function MikanLoginForm() {
  const { login, loginLoading, loginError, logout, loginStatus } = useMikan();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) return;
    const ok = await login(username.trim(), password);
    if (ok) toast.success('登录成功！已获取订阅');
  };

  const handleLogout = async () => {
    await logout();
    setUsername('');
    setPassword('');
    toast.success('已登出');
  };

  if (loginStatus?.loggedIn) {
    return (
      <Card className="border border-green-200/30 dark:border-green-800/30 shadow-sm bg-gradient-to-r from-green-50/50 to-transparent dark:from-green-950/20" radius="lg">
        <CardBody className="py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-green-100 dark:bg-green-900/50 flex items-center justify-center">
                <User size={18} className="text-green-600 dark:text-green-400" />
              </div>
              <div>
                <p className="font-semibold text-sm text-primary-900 dark:text-white">蜜柑账号已登录</p>
                <p className="text-xs text-gray-400">{loginStatus.subscriptionCount} 个订阅番剧</p>
              </div>
            </div>
            <Button size="sm" color="danger" variant="light" onPress={handleLogout} startContent={<LogOut size={13} />}>登出</Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card className="border border-primary-200/20 dark:border-primary-800/20 shadow-sm bg-gradient-to-b from-primary-50/30 to-transparent dark:from-primary-950/10" radius="lg">
      <CardHeader className="pb-1">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-primary-100 dark:bg-primary-900/50 flex items-center justify-center">
            <Key size={16} className="text-primary-600 dark:text-primary-400" />
          </div>
          <h3 className="font-semibold text-primary-900 dark:text-white">登录蜜柑计划</h3>
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
          使用你的 <a href="https://mikanime.tv" target="_blank" rel="noopener noreferrer" className="text-primary-500 underline font-medium">mikanime.tv</a> 账号登录，自动获取已订阅番剧的种子列表。
        </p>
        <div className="flex gap-3">
          <Input size="sm" type="text" label="用户名" labelPlacement="outside" placeholder="蜜柑用户名"
            value={username} onChange={e => setUsername(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }} className="flex-1" />
          <Input size="sm" type="password" label="密码" labelPlacement="outside" placeholder="蜜柑密码"
            value={password} onChange={e => setPassword(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }} className="flex-1" />
        </div>
        {loginError && (
          <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}
            className="text-xs text-danger flex items-center gap-1.5 bg-danger-50 dark:bg-danger-900/20 rounded-lg px-3 py-2">
            <AlertCircle size={12} />{loginError}
          </motion.p>
        )}
        <Button size="sm" color="primary" onPress={handleLogin}
          isDisabled={loginLoading || !username.trim() || !password.trim()}
          startContent={loginLoading ? <Spinner size="sm" color="white" /> : <Key size={14} />}
          className="w-full font-medium">
          {loginLoading ? '登录中...' : '登录并获取订阅'}
        </Button>
      </CardBody>
    </Card>
  );
}

// ═══════════════════ Torrent Row ══════════════════════════════
function TorrentRow({ item, downloading, onDownload }: {
  item: MikanTorrentItem; downloading: string | null;
  onDownload: (item: MikanTorrentItem) => void;
}) {
  const { selectedQbId } = useMikan();
  const fname = item.title.replace(/[\/\\:*?"<>|]/g, '_') + '.torrent';
  const isDown = downloading === fname;

  // Extract episode number from title
  const epMatch = item.title.match(/[\[【\s](\d{1,3})(?:v\d+)?[\]】\s]/);
  const epNum = epMatch ? epMatch[1] : null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="flex items-center gap-3 px-3 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors group">
      {epNum && (
        <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
          <span className="text-[11px] font-bold text-gray-500 dark:text-gray-400 tabular-nums">{epNum}</span>
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-primary-900 dark:text-white truncate leading-relaxed" title={item.title}>{item.title}</p>
        <div className="flex items-center gap-2 mt-0.5">
          {item.size && (
            <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
              <HardDrive size={10} />{item.size}
            </span>
          )}
          {item.pubDate && (
            <span className="inline-flex items-center gap-1 text-[10px] text-gray-400">
              <Clock size={10} />{fmtDateRelative(item.pubDate)}
            </span>
          )}
        </div>
      </div>
      <Tooltip content={selectedQbId ? '下载到 qBittorrent' : '请先选择 qBittorrent'} delay={300}>
        <Button size="sm" color={selectedQbId ? 'primary' : 'warning'} variant="flat" onPress={() => onDownload(item)}
          isDisabled={!!downloading} className="flex-shrink-0"
          startContent={isDown ? <Spinner size="sm" color="current" /> : <Download size={13} />}>
          {isDown ? '添加中' : '下载'}
        </Button>
      </Tooltip>
    </motion.div>
  );
}

// ═══════════════════ Anime Card ═══════════════════════════════
function AnimeCard({ anime, index }: { anime: MikanAnime; index: number }) {
  const [expanded, setExpanded] = useState(index < 2);
  const { downloading, downloadToQb, selectedQbId: qbId } = useMikan();

  // Count unique subtitle groups
  const groupNames = Object.keys(anime.groups);
  const totalEpisodes = anime.items.length;

  const handleDownload = async (item: MikanTorrentItem) => {
    if (qbId == null) { toast.error('请先在下方选择 qBittorrent 实例'); return; }
    const name = item.title.replace(/[\/\\:*?"<>|]/g, '_') + '.torrent';
    const result = await downloadToQb(item.torrentUrl, qbId, name);
    if (result.ok) toast.success('已添加: ' + item.title.slice(0, 40) + '...');
    else toast.error(result.error || '下载失败');
  };

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05 }}>
      <Card className="border border-gray-200/50 dark:border-gray-800/50 shadow-sm hover:shadow-md transition-shadow overflow-hidden" radius="lg">
        <button onClick={() => setExpanded(!expanded)} className="w-full text-left">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex-shrink-0 w-10 h-10 rounded-xl bg-gradient-to-br from-primary-100 to-primary-200 dark:from-primary-900/40 dark:to-primary-800/40 flex items-center justify-center">
                  <Film size={18} className="text-primary-600 dark:text-primary-400" />
                </div>
                <div className="min-w-0">
                  <h4 className="font-semibold text-sm text-primary-900 dark:text-white truncate">{anime.title}</h4>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[11px] text-gray-400 flex items-center gap-1">
                      <Hash size={10} />{totalEpisodes} 集
                    </span>
                    <span className="text-[11px] text-gray-400 flex items-center gap-1">
                      <Layers size={10} />{groupNames.length} 个字幕组
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <div className="hidden sm:flex gap-1">
                  {groupNames.slice(0, 3).map(g => (
                    <span key={g} className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${getGroupColor(g)}`}>{g}</span>
                  ))}
                  {groupNames.length > 3 && <span className="text-[10px] text-gray-400">+{groupNames.length - 3}</span>}
                </div>
                <ChevronDown size={16} className={`text-gray-400 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
              </div>
            </div>
          </CardHeader>
        </button>
        <AnimatePresence>
          {expanded && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
              <CardBody className="pt-0">
                <div className="space-y-3">
                  {Object.entries(anime.groups).map(([grp, items]) => (
                    <div key={grp}>
                      <div className="flex items-center gap-2 mb-1.5 pl-1">
                        <ChevronRight size={12} className="text-gray-300" />
                        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${getGroupColor(grp)}`}>
                          {grp}
                        </span>
                        <span className="text-[10px] text-gray-400">{items.length} 集</span>
                      </div>
                      <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-100 dark:border-gray-800 rounded-xl overflow-hidden bg-white dark:bg-gray-900/30">
                        {[...items]
                          .sort((a, b) => (b.pubDate || '').localeCompare(a.pubDate || ''))
                          .map((item) => (
                            <TorrentRow key={item.torrentUrl} item={item} downloading={downloading} onDownload={handleDownload} />
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CardBody>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>
    </motion.div>
  );
}

// ═══════════════════ Toolbar ══════════════════════════════════
function Toolbar() {
  const { fetchRSS, rssLoading, rssAnimes } = useMikan();

  return (
    <Card className="border border-gray-200/50 dark:border-gray-800/50 shadow-sm sticky top-0 z-10 bg-white/80 dark:bg-gray-950/80 backdrop-blur-md" radius="lg">
      <CardBody className="py-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
              <Film size={15} className="text-primary-500" />
              {rssAnimes.length} 个番剧
            </span>
            <span className="text-[11px] text-gray-400">
              {rssAnimes.reduce((sum, a) => sum + a.items.length, 0)} 个种子
            </span>
          </div>
          <Button size="sm" variant="flat" color="primary" onPress={() => fetchRSS()} isDisabled={rssLoading}
            startContent={<RefreshCw size={13} className={rssLoading ? 'animate-spin' : ''} />}>
            刷新
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

// ═══════════════════ QB Selector ══════════════════════════════
function QbSelector() {
  const { qbInstances, qbLoading, fetchQbInstances, selectedQbId, setSelectedQbId } = useMikan();

  useEffect(() => { fetchQbInstances(); }, [fetchQbInstances]);
  useEffect(() => {
    if (qbInstances.length > 0 && selectedQbId == null) setSelectedQbId(qbInstances[0].id);
  }, [qbInstances, selectedQbId, setSelectedQbId]);

  const qbName = qbInstances.find(q => q.id === selectedQbId)?.name || '';

  return (
    <Card className="border border-gray-200/50 dark:border-gray-800/50 shadow-sm" radius="lg">
      <CardBody className="py-2.5">
        <div className="flex items-center gap-3">
          <FolderDown size={15} className="text-gray-400 flex-shrink-0" />
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 flex-shrink-0">下载到</span>
          {qbLoading ? (
            <Spinner size="sm" />
          ) : qbInstances.length === 0 ? (
            <div className="flex items-center gap-2">
              <Chip size="sm" color="warning" variant="flat" startContent={<WifiOff size={10} />} className="text-[10px] h-5">未连接</Chip>
              <span className="text-[10px] text-gray-400">请在「工具」中登录 qBittorrent</span>
            </div>
          ) : (
            <Dropdown>
              <DropdownTrigger>
                <Button size="sm" variant="flat" className="justify-between min-w-[140px] text-xs h-7">
                  {qbName || '选择实例'} <ChevronDown size={12} />
                </Button>
              </DropdownTrigger>
              <DropdownMenu aria-label="qBittorrent" selectionMode="single"
                selectedKeys={selectedQbId != null ? new Set([String(selectedQbId)]) : new Set()}
                onSelectionChange={keys => { const arr = [...(keys as Set<string>)]; if (arr.length > 0) setSelectedQbId(Number(arr[0])); }}>
                {qbInstances.map(qb => <DropdownItem key={String(qb.id)} className="text-xs">{qb.name} ({qb.host}:{qb.port})</DropdownItem>)}
              </DropdownMenu>
            </Dropdown>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

// ═══════════════════ Main ═════════════════════════════════════
function MikanInner() {
  const { loginStatus, checkStatus, fetchRSS, rssAnimes, rssLoading, rssError } = useMikan();
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    checkStatus().then(() => setInitialized(true));
  }, [checkStatus]);

  useEffect(() => {
    if (loginStatus?.loggedIn) fetchRSS();
  }, [loginStatus?.loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!initialized) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner size="lg" color="primary" />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col max-w-4xl mx-auto">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="mb-5">
        <div className="flex items-center gap-3 mb-1">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-400 to-orange-500 flex items-center justify-center shadow-sm">
            <Tv size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-primary-900 dark:text-white">蜜柑计划</h1>
            <p className="text-xs text-gray-400">Mikan Project</p>
          </div>
        </div>
      </motion.div>

      <div className="flex-1 overflow-y-auto space-y-4">
        <MikanLoginForm />

        {loginStatus?.loggedIn && (
          <>
            <QbSelector />
            <Toolbar />

            {rssLoading ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3">
                <Spinner size="lg" color="primary" />
                <p className="text-sm text-gray-400">正在获取番剧数据...</p>
              </div>
            ) : rssError && rssAnimes.length === 0 ? (
              <div className="text-center py-20">
                <div className="w-16 h-16 rounded-full bg-danger-50 dark:bg-danger-900/20 flex items-center justify-center mx-auto mb-4">
                  <AlertCircle size={28} className="text-danger-400" />
                </div>
                <p className="text-sm text-gray-500 mb-4">{rssError}</p>
                <Button size="sm" variant="flat" color="primary" onPress={() => fetchRSS()}>重试</Button>
              </div>
            ) : rssAnimes.length === 0 ? (
              <div className="text-center py-20">
                <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center mx-auto mb-4">
                  <Tv size={28} className="text-gray-300" />
                </div>
                <p className="text-sm text-gray-400">暂无数据，点击刷新获取最新番剧</p>
              </div>
            ) : (
              <motion.div className="space-y-3 pb-8" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                {rssError && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-300">
                    <AlertCircle size={14} className="flex-shrink-0" />
                    <span className="truncate">{rssError}</span>
                  </div>
                )}
                {rssAnimes.map((anime, i) => (
                  <AnimeCard key={anime.title + '-' + (anime.items[0]?.torrentUrl || '')} anime={anime} index={i} />
                ))}
              </motion.div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ═══════════════════ Export ═══════════════════════════════════

export default function MikanPage() {
  return <MikanProvider><MikanInner /></MikanProvider>;
}
