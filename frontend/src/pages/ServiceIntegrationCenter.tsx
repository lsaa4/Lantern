import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import toast from 'react-hot-toast';
import {
  Search, RefreshCw, Settings, Star, ExternalLink,
  Copy, Check, Zap, Server, Wifi, HardDrive,
  FolderOpen, Download, Play, Shield, Box,
  X, ChevronDown, Monitor, Pencil, Trash2,
} from 'lucide-react';
import { fetchServices, discoverAllServices, deleteService, updateService, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';
import { CATEGORY_LABELS } from '../shared/service-defs';
import ServiceIframeView from '../components/ServiceIframeView';
import AListPanel from '../components/AListPanel';

const SERVICE_ICONS: Record<string, React.ReactNode> = {
  folder: <FolderOpen size={22} />,
  download: <Download size={22} />,
  magnet: <Download size={22} />,
  play: <Play size={22} />,
  home: <Monitor size={22} />,
  zap: <Zap size={22} />,
  shield: <Shield size={22} />,
  wifi: <Wifi size={22} />,
  'hard-drive': <HardDrive size={22} />,
  container: <Box size={22} />,
  server: <Server size={22} />,
};

const SERVICE_TYPE_OPTIONS = [
  { key: 'all', label: '全部' },
  { key: 'alist', label: 'AList' },
  { key: 'qbittorrent', label: 'qBittorrent' },
  { key: 'aria2', label: 'Aria2' },
  { key: 'transmission', label: 'Transmission' },
  { key: 'jellyfin', label: 'Jellyfin' },
  { key: 'emby', label: 'Emby' },
  { key: 'plex', label: 'Plex' },
  { key: 'homeassistant', label: 'Home Assistant' },
  { key: 'clash', label: 'Clash' },
  { key: 'adguard', label: 'AdGuard Home' },
  { key: 'openwrt', label: 'OpenWrt' },
  { key: 'synology', label: 'Synology' },
  { key: 'portainer', label: 'Portainer' },
  { key: 'proxmox', label: 'Proxmox' },
];

function ServiceCard({ svc, isFavorite, onToggleFavorite, onOpenIframe, onOpenAlist, onCopyUrl, onDelete, onUpdate }: {
  svc: DiscoveredService;
  isFavorite: boolean;
  onToggleFavorite: (id: number) => void;
  onOpenIframe: (svc: DiscoveredService) => void;
  onOpenAlist: (svc: DiscoveredService) => void;
  onCopyUrl: (url: string) => void;
  onDelete: (id: number) => void;
  onUpdate: (id: number, data: Partial<DiscoveredService>) => void;
}) {
  const navigate = useNavigate();
  const { t } = useT();
  const isOnline = svc.is_reachable === 1;
  const icon = SERVICE_ICONS[svc.icon] || <Server size={22} />;
  const isAlist = svc.service_id === 'alist';
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editIp, setEditIp] = useState(svc.device_ip);
  const [editPort, setEditPort] = useState(String(svc.port));
  const [editName, setEditName] = useState(svc.service_name);
  const [editProtocol, setEditProtocol] = useState(svc.protocol);

  const copy = (url: string) => {
    onCopyUrl(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = () => {
    const newPort = isNaN(parseInt(editPort)) ? svc.port : parseInt(editPort);
    const newProtocol = editProtocol || 'http';
    const newIp = editIp.trim();
    let newPath = '';
    try { newPath = new URL(svc.url).pathname + new URL(svc.url).search; } catch {}
    const newUrl = `${newProtocol}://${newIp}:${newPort}${newPath}`;
    onUpdate(svc.id, {
      device_ip: newIp,
      port: newPort,
      protocol: newProtocol,
      service_name: editName.trim() || svc.service_name,
      url: newUrl,
    });
    setEditing(false);
  };

  const handleDelete = () => {
    if (confirm(`删除服务 ${svc.service_name}？`)) {
      onDelete(svc.id);
    }
  };

  const startEdit = () => {
    setEditIp(svc.device_ip);
    setEditPort(String(svc.port));
    setEditName(svc.service_name);
    setEditProtocol(svc.protocol);
    setEditing(true);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      layout
    >
      <Card
        className={`border shadow-sm hover:shadow-md transition-all ${
          isOnline
            ? 'bg-white/70 dark:bg-content1/70 border-gray-100 dark:border-content2'
            : 'bg-gray-50/50 dark:bg-gray-900/30 border-gray-200 dark:border-gray-800 opacity-70'
        }`}
        radius="lg"
      >
        <CardBody className="p-4">
          <div className="flex items-start justify-between mb-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 relative"
                style={{
                  background: isOnline ? `${svc.color}18` : '#f1f5f9',
                  color: isOnline ? svc.color : '#94a3b8',
                }}
              >
                {icon}
                {isOnline && (
                  <span className="absolute -top-0.5 -right-0.5">
                    <span className="status-dot online animate-pulse" />
                  </span>
                )}
              </div>
              <div className="min-w-0">
                {editing ? (
                  <div className="space-y-1.5">
                    <Input size="sm" value={editName} onChange={e => setEditName(e.target.value)}
                      className="text-xs" placeholder="服务名称" />
                    <div className="flex gap-1">
                      <Input size="sm" value={editIp} onChange={e => setEditIp(e.target.value)}
                        className="text-xs flex-1" placeholder="IP" />
                      <Input size="sm" value={editPort} onChange={e => setEditPort(e.target.value)}
                        className="text-xs w-16" placeholder="端口" type="number" />
                    </div>
                    <div className="flex gap-1">
                      <Dropdown>
                        <DropdownTrigger>
                          <Button size="sm" variant="flat" className="text-xs h-7">{editProtocol.toUpperCase()}</Button>
                        </DropdownTrigger>
                        <DropdownMenu aria-label="协议" selectionMode="single"
                          selectedKeys={new Set([editProtocol])}
                          onSelectionChange={keys => setEditProtocol([...(keys as Set<string>)][0] || 'http')}>
                          <DropdownItem key="http">HTTP</DropdownItem>
                          <DropdownItem key="https">HTTPS</DropdownItem>
                        </DropdownMenu>
                      </Dropdown>
                      <Button size="sm" color="success" variant="flat" onPress={handleSave} className="text-xs h-7">保存</Button>
                      <Button size="sm" variant="light" onPress={() => setEditing(false)} className="text-xs h-7">取消</Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="font-semibold text-sm text-primary-900 dark:text-white truncate">
                      {svc.service_name}
                    </p>
                    <button
                      onClick={() => navigate(`/?deviceId=${svc.device_id}`)}
                      className="text-[10px] text-gray-400 hover:text-primary-600 truncate block text-left transition-colors"
                    >
                      {svc.device_name || svc.hostname || svc.device_ip}
                    </button>
                    <p className="text-[10px] text-gray-400 font-mono">
                      {svc.device_ip}:{svc.port} · {svc.protocol.toUpperCase()}
                    </p>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
              <button
                onClick={() => onToggleFavorite(svc.id)}
                className={`transition-colors ${isFavorite ? 'text-amber-400' : 'text-gray-300 hover:text-amber-400'}`}
              >
                <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
              </button>
              <Chip
                size="sm"
                variant="flat"
                color={isOnline ? 'success' : 'default'}
                startContent={<span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />}
                className="text-[10px] h-5"
              >
                {isOnline ? t('online') : t('offline')}
              </Chip>
            </div>
          </div>

          <div className="flex items-center gap-2 mb-3">
            <Chip size="sm" variant="flat" className="text-[10px] h-4 text-gray-400">
              {CATEGORY_LABELS[svc.category] || svc.category}
            </Chip>
            <span className="text-[10px] text-gray-400 truncate">{svc.description}</span>
          </div>

          <div className="flex items-center gap-1 pt-2 border-t border-gray-100 dark:border-gray-800">
            <Button size="sm" color="primary" variant="flat" startContent={<ExternalLink size={13} />}
              onPress={() => onOpenIframe(svc)} className="flex-1">
              {t('services.open') || '打开网页'}
            </Button>
            <Tooltip content="在新窗口打开" delay={300}>
              <Button isIconOnly size="sm" variant="light"
                onPress={() => window.open(svc.url, '_blank', 'noopener,noreferrer')}>
                <ExternalLink size={13} />
              </Button>
            </Tooltip>
            {isAlist && (
              <Tooltip content={t('services.fileBrowser')} delay={300}>
                <Button isIconOnly size="sm" variant="flat" color="secondary" onPress={() => onOpenAlist(svc)}>
                  <FolderOpen size={14} />
                </Button>
              </Tooltip>
            )}
            <Tooltip content={copied ? t('services.copied') : t('services.copy')} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={() => copy(svc.url)}>
                {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
              </Button>
            </Tooltip>
            <Tooltip content="编辑" delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={startEdit} className="text-gray-400 hover:text-primary-600">
                <Pencil size={13} />
              </Button>
            </Tooltip>
            <Tooltip content={t('delete') || '删除'} delay={300}>
              <Button isIconOnly size="sm" variant="light" color="danger" onPress={handleDelete}>
                <Trash2 size={13} />
              </Button>
            </Tooltip>
          </div>
        </CardBody>
      </Card>
    </motion.div>
  );
}

function EmptyState({ onDiscover, onGoSettings }: { onDiscover: () => void; onGoSettings: () => void }) {
  const { t } = useT();
  return (
    <div className="text-center py-20">
      <Search size={56} className="mx-auto mb-4 opacity-20 text-gray-400" />
      <p className="text-lg font-medium text-gray-400 mb-1">
        {t('services.empty') || '未发现自托管服务'}
      </p>
      <p className="text-sm text-gray-400 mb-6">
        {t('services.emptyHint') || '请先确认扫描设置，然后对在线设备执行服务发现'}
      </p>
      <div className="flex gap-3 justify-center">
        <Button color="primary" variant="shadow" startContent={<Search size={16} />} onPress={onDiscover}
          className="bg-gradient-to-r from-primary-400 to-primary-600 text-white">
          {t('services.discover') || '发现服务'}
        </Button>
        <Button variant="flat" startContent={<Settings size={16} />} onPress={onGoSettings}>
          {t('services.goSettings') || '进入设置'}
        </Button>
      </div>
    </div>
  );
}

export default function ServiceIntegrationCenter() {
  const { t } = useT();
  const navigate = useNavigate();
  const [services, setServices] = useState<DiscoveredService[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [favorites, setFavorites] = useState<Set<number>>(() => {
    try {
      const stored = localStorage.getItem('lantern_service_favorites');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch { return new Set(); }
  });
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const [iframeOpen, setIframeOpen] = useState(false);
  const [iframeSvc, setIframeSvc] = useState<DiscoveredService | null>(null);

  const [alistService, setAlistService] = useState<DiscoveredService | null>(null);

  const load = useCallback(async () => {
    try {
      setServices(await fetchServices());
    } catch {
      setServices([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleDiscover = async () => {
    setDiscovering(true);
    const loadingId = toast.loading(t('services.scanning') || '正在扫描局域网服务...');
    try {
      const result = await discoverAllServices();
      toast.dismiss(loadingId);
      toast.success(t('services.discoverDone', { total: result.total }));
      await load();
    } catch {
      toast.dismiss(loadingId);
      toast.error(t('services.discoverFailed'));
    } finally {
      setDiscovering(false);
    }
  };

  const handleGoSettings = () => {
    navigate('/settings?tab=services');
  };

  const toggleFavorite = (id: number) => {
    setFavorites(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      try { localStorage.setItem('lantern_service_favorites', JSON.stringify([...next])); } catch {}
      return next;
    });
  };

  const copyUrl = async (url: string) => {
    try { await navigator.clipboard.writeText(url); } catch {}
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  const openIframe = (svc: DiscoveredService) => {
    setIframeSvc(svc);
    setIframeOpen(true);
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteService(id);
      toast.success('已删除');
      load();
    } catch { toast.error('删除失败'); }
  };

  const handleUpdate = async (id: number, data: Partial<DiscoveredService>) => {
    try {
      await updateService(id, data);
      toast.success('已更新');
      load();
    } catch { toast.error('更新失败'); }
  };

  const filtered = useMemo(() => {
    let result = [...services];

    if (search) {
      const s = search.toLowerCase();
      result = result.filter(svc =>
        svc.service_name.toLowerCase().includes(s) ||
        svc.device_ip.includes(s) ||
        (svc.device_name || svc.hostname || '').toLowerCase().includes(s) ||
        String(svc.port).includes(s)
      );
    }
    if (typeFilter !== 'all') {
      result = result.filter(svc => svc.service_id === typeFilter);
    }
    if (statusFilter === 'online') result = result.filter(svc => svc.is_reachable === 1);
    if (statusFilter === 'offline') result = result.filter(svc => svc.is_reachable === 0);

    result.sort((a, b) => {
      const aFav = favorites.has(a.id) ? 1 : 0;
      const bFav = favorites.has(b.id) ? 1 : 0;
      if (aFav !== bFav) return bFav - aFav;
      if (a.is_reachable !== b.is_reachable) return b.is_reachable - a.is_reachable;
      return a.service_name.localeCompare(b.service_name);
    });

    return result;
  }, [services, search, typeFilter, statusFilter, favorites]);

  const hasFilters = search || typeFilter !== 'all' || statusFilter !== 'all';
  const onlineCount = services.filter(s => s.is_reachable === 1).length;

  if (loading) return <div className="flex justify-center py-20"><Spinner size="lg" color="primary" /></div>;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="text-2xl font-bold text-primary-900 dark:text-white flex items-center gap-2">
          <Box className="text-tertiary" size={24} />
          {t('services.centerTitle') || '服务集成中心'}
        </h1>
        <p className="text-sm text-gray-400 mt-1">
          {services.length > 0
            ? t('services.onlineCount', { online: onlineCount, total: services.length })
            : t('services.empty') || '未发现自托管服务'}
        </p>
      </motion.div>

      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
        <div className="flex items-center gap-2 flex-1 flex-wrap">
          <Input
            size="sm"
            placeholder={t('services.searchPlaceholder') || '搜索服务名称、IP、端口...'}
            value={search}
            onChange={e => setSearch(e.target.value)}
            startContent={<Search size={14} className="text-gray-400" />}
            className="max-w-xs"
          />

          <Dropdown>
            <DropdownTrigger>
              <Button size="sm" variant="flat" className="justify-between min-w-[100px]">
                {SERVICE_TYPE_OPTIONS.find(o => o.key === typeFilter)?.label || '全部'}
                <ChevronDown size={14} />
              </Button>
            </DropdownTrigger>
            <DropdownMenu
              aria-label="服务类型"
              selectionMode="single"
              selectedKeys={new Set([typeFilter])}
              onSelectionChange={keys => setTypeFilter([...(keys as Set<string>)][0] || 'all')}
            >
              {SERVICE_TYPE_OPTIONS.map(o => (
                <DropdownItem key={o.key}>{o.label}</DropdownItem>
              ))}
            </DropdownMenu>
          </Dropdown>

          <div className="flex gap-1">
            {(['all', 'online', 'offline'] as const).map(s => (
              <Chip
                key={s}
                size="sm"
                variant={statusFilter === s ? 'solid' : 'flat'}
                color={statusFilter === s ? 'primary' : 'default'}
                className="cursor-pointer"
                onClick={() => setStatusFilter(s)}
              >
                {s === 'all' ? '全部' : s === 'online' ? t('online') : t('offline')}
              </Chip>
            ))}
          </div>

          {hasFilters && (
            <Chip
              size="sm" variant="flat" color="danger" className="cursor-pointer"
              onClick={() => { setSearch(''); setTypeFilter('all'); setStatusFilter('all'); }}
              startContent={<X size={12} />}
            >
              {t('dashboard.filtered')?.split('·')[1]?.trim() || '清除'}
            </Chip>
          )}
        </div>

        <div className="flex gap-2 flex-shrink-0">
          <Button
            size="sm"
            variant="flat"
            startContent={discovering ? <Spinner size="sm" color="current" /> : <RefreshCw size={14} />}
            onPress={handleDiscover}
            isDisabled={discovering}
          >
            {discovering ? t('services.scanning') : (t('services.discover') || '扫描服务')}
          </Button>
          <Button
            size="sm"
            variant="light"
            startContent={<Settings size={14} />}
            onPress={handleGoSettings}
          >
            {t('services.serviceSettings') || '服务设置'}
          </Button>
        </div>
      </div>

      {services.length === 0 && !loading ? (
        <EmptyState onDiscover={handleDiscover} onGoSettings={handleGoSettings} />
      ) : filtered.length === 0 && !loading ? (
        <div className="text-center py-16 text-gray-400">
          <Search size={48} className="mx-auto mb-4 opacity-20" />
          <p className="text-lg font-medium mb-1">没有匹配的服务</p>
          <p className="text-sm mb-4">试试清除筛选条件</p>
          <Button size="sm" variant="flat" color="danger"
            startContent={<X size={14} />}
            onPress={() => { setSearch(''); setTypeFilter('all'); setStatusFilter('all'); }}>
            清除筛选
          </Button>
        </div>
      ) : filtered.length > 0 ? (
        <motion.div layout className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <AnimatePresence mode="popLayout">
            {filtered.map(svc => (
              <ServiceCard
                key={svc.id}
                svc={svc}
                isFavorite={favorites.has(svc.id)}
                onToggleFavorite={toggleFavorite}
                onOpenIframe={openIframe}
                onOpenAlist={(s) => setAlistService(s)}
                onCopyUrl={copyUrl}
                onDelete={handleDelete}
                onUpdate={handleUpdate}
              />
            ))}
          </AnimatePresence>
        </motion.div>
      ) : null}

      {iframeSvc && (
        <ServiceIframeView
          visible={iframeOpen}
          url={iframeSvc.url}
          title={`${iframeSvc.service_name} — ${iframeSvc.device_name || iframeSvc.hostname || iframeSvc.device_ip}`}
          serviceId={iframeSvc.service_id}
          onClose={() => { setIframeOpen(false); setIframeSvc(null); }}
        />
      )}
      {alistService && (
        <AListPanel
          isOpen={true}
          service={alistService}
          onClose={() => setAlistService(null)}
          onOpenWeb={() => { setIframeSvc(alistService); setIframeOpen(true); }}
        />
      )}
    </div>
  );
}
