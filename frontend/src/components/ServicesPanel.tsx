import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { Input } from '@heroui/input';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import toast from 'react-hot-toast';
import {
  ExternalLink, RefreshCw, Search, Zap, Shield,
  Server, Wifi, HardDrive, FolderOpen, Download,
  Play, Box, Monitor, X,
} from 'lucide-react';
import { fetchServices, discoverAllServices, checkServiceStatus, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';
import { CATEGORY_LABELS } from '../shared/service-defs';
import ServiceDetailModal from './ServiceDetailModal';

const SERVICE_ICONS: Record<string, React.ReactNode> = {
  folder: <FolderOpen size={24} />,
  download: <Download size={24} />,
  magnet: <Download size={24} />,
  play: <Play size={24} />,
  home: <Monitor size={24} />,
  zap: <Zap size={24} />,
  shield: <Shield size={24} />,
  wifi: <Wifi size={24} />,
  'hard-drive': <HardDrive size={24} />,
  container: <Box size={24} />,
  server: <Server size={24} />,
};

function ServiceCard({ svc, onCheck, onOpen, onSelect }: {
  svc: DiscoveredService;
  onCheck: (id: number) => void;
  onOpen: (url: string) => void;
  onSelect: (svc: DiscoveredService) => void;
}) {
  const { t } = useT();
  const isOnline = svc.is_reachable === 1;
  const icon = SERVICE_ICONS[svc.icon] || <Server size={24} />;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ y: -2 }}
      className="group"
    >
      <Card
        className={`border shadow-sm hover:shadow-md transition-all cursor-pointer ${
          isOnline
            ? 'bg-white/70 dark:bg-content1/70 border-gray-100 dark:border-content2'
            : 'bg-gray-50/50 dark:bg-gray-900/30 border-gray-200 dark:border-gray-800 opacity-70'
        }`}
        radius="lg"
        isPressable
        onPress={() => onSelect(svc)}
      >
        <CardBody className="p-4">
          <div className="flex items-start justify-between mb-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{
                  background: isOnline ? `${svc.color}18` : '#f1f5f9',
                  color: isOnline ? svc.color : '#94a3b8',
                }}
              >
                {icon}
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-sm text-primary-900 dark:text-white truncate">
                  {svc.service_name}
                </p>
                <p className="text-xs text-gray-400 truncate">{svc.description}</p>
                <p className="text-[10px] text-gray-400 font-mono mt-0.5">{svc.device_ip}:{svc.port}</p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
              <Chip
                size="sm"
                variant="flat"
                color={isOnline ? 'success' : 'default'}
                startContent={<span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />}
                className="text-[10px] h-5"
              >
                {isOnline ? t('online') : t('offline')}
              </Chip>
              <Chip size="sm" variant="flat" className="text-[10px] h-4 text-gray-400">
                {CATEGORY_LABELS[svc.category] || svc.category}
              </Chip>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-gray-100 dark:border-gray-800">
            <span className="text-[10px] text-gray-400 truncate max-w-[140px]">
              {svc.device_name || svc.hostname || svc.device_ip}
            </span>
            <div className="flex gap-1">
              <Tooltip content={t('services.check') || '检查状态'} delay={500}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  onPress={() => onCheck(svc.id)}
                  className="text-gray-400 hover:text-tertiary"
                >
                  <RefreshCw size={14} />
                </Button>
              </Tooltip>
              <Tooltip content={t('services.open') || '打开'} delay={500}>
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  color="primary"
                  onPress={() => onOpen(svc.url)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <ExternalLink size={14} />
                </Button>
              </Tooltip>
            </div>
          </div>
        </CardBody>
      </Card>
    </motion.div>
  );
}

function EmptyState({ onDiscover }: { onDiscover: () => void }) {
  const { t } = useT();
  return (
    <div className="text-center py-16 text-gray-400">
      <Search size={48} className="mx-auto mb-4 opacity-30" />
      <p className="text-lg mb-1">{t('services.empty') || '未发现自托管服务'}</p>
      <p className="text-sm mb-4">{t('services.emptyHint') || '扫描在线设备以自动发现内网服务'}</p>
      <Button
        color="primary"
        variant="flat"
        startContent={<Search size={16} />}
        onPress={onDiscover}
      >
        {t('services.discover') || '发现服务'}
      </Button>
    </div>
  );
}

interface Props {
  compact?: boolean;
}

export default function ServicesPanel({ compact = false }: Props) {
  const { t } = useT();
  const [services, setServices] = useState<DiscoveredService[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [checkingIds, setCheckingIds] = useState<Set<number>>(new Set());
  const [detailService, setDetailService] = useState<DiscoveredService | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');

  const load = useCallback(async () => {
    try {
      const svcs = await fetchServices();
      setServices(svcs);
    } catch {
      toast.error(t('services.loadFailed') || '加载服务失败');
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const result = await discoverAllServices();
      toast.success(t('services.discoverDone', { total: result.total }) || `发现 ${result.total} 个服务`);
      await load();
    } catch {
      toast.error(t('services.discoverFailed') || '服务发现失败');
    } finally {
      setDiscovering(false);
    }
  };

  const handleCheck = async (id: number) => {
    setCheckingIds(prev => new Set(prev).add(id));
    try {
      await checkServiceStatus(id);
      await load();
    } catch {
      toast.error(t('services.checkFailed') || '状态检查失败');
    } finally {
      setCheckingIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleOpen = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const onlineCount = services.filter(s => s.is_reachable === 1).length;

  const filtered = useMemo(() => {
    let result = [...services];
    if (search) {
      const s = search.toLowerCase();
      result = result.filter(svc =>
        svc.service_name.toLowerCase().includes(s) ||
        svc.device_ip.includes(s) ||
        String(svc.port).includes(s) ||
        (svc.device_name || svc.hostname || '').toLowerCase().includes(s)
      );
    }
    if (statusFilter === 'online') result = result.filter(svc => svc.is_reachable === 1);
    if (statusFilter === 'offline') result = result.filter(svc => svc.is_reachable === 0);
    result.sort((a, b) => {
      if (a.is_reachable !== b.is_reachable) return b.is_reachable - a.is_reachable;
      return a.service_name.localeCompare(b.service_name);
    });
    return result;
  }, [services, search, statusFilter]);

  const hasFilters = search || statusFilter !== 'all';

  if (loading) {
    return <div className="flex justify-center py-12"><Spinner size="lg" color="primary" /></div>;
  }

  return (
    <div className={compact ? '' : 'max-w-7xl mx-auto space-y-6'}>
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-primary-900 dark:text-white flex items-center gap-2">
            <Box className="text-tertiary" size={20} />
            {t('services.title') || '自托管服务'}
          </h2>
          <p className="text-xs text-gray-400 mt-0.5">
            {t('services.onlineCount', { online: onlineCount, total: services.length }) || `${onlineCount}/${services.length} 在线`}
          </p>
        </div>
        <Button
          size="sm"
          color="primary"
          variant="flat"
          startContent={discovering ? <Spinner size="sm" color="primary" /> : <Search size={14} />}
          onPress={handleDiscover}
          isDisabled={discovering}
        >
          {discovering ? t('services.scanning') || '扫描中...' : t('services.discover') || '发现服务'}
        </Button>
      </div>

      {services.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <Input
            size="sm"
            placeholder="搜索服务名称、IP、端口..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            startContent={<Search size={14} className="text-gray-400" />}
            className="max-w-xs"
          />
          {(['all', 'online', 'offline'] as const).map(s => (
            <Chip
              key={s}
              size="sm"
              variant={statusFilter === s ? 'solid' : 'flat'}
              color={statusFilter === s ? 'primary' : 'default'}
              className="cursor-pointer"
              onClick={() => setStatusFilter(s)}
            >
              {s === 'all' ? '全部' : s === 'online' ? '在线' : '离线'}
            </Chip>
          ))}
          {hasFilters && (
            <Chip
              size="sm" variant="flat" color="danger" className="cursor-pointer"
              onClick={() => { setSearch(''); setStatusFilter('all'); }}
              startContent={<X size={12} />}
            >
              清除
            </Chip>
          )}
        </div>
      )}

      {services.length > 0 && (
        <div className="flex gap-1.5 flex-wrap">
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => {
            const count = services.filter(s => s.category === key).length;
            if (count === 0) return null;
            return (
              <Chip key={key} size="sm" variant="flat" className="text-[10px]">
                {label} ({count})
              </Chip>
            );
          })}
        </div>
      )}

      {services.length === 0 ? (
        <EmptyState onDiscover={handleDiscover} />
      ) : filtered.length === 0 ? (
        <div className="text-center py-12 text-gray-400">
          <Search size={40} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm font-medium">没有匹配的服务</p>
          <p className="text-xs mt-1">试试清除筛选条件</p>
          <Button size="sm" variant="flat" color="danger" className="mt-3"
            startContent={<X size={12} />}
            onPress={() => { setSearch(''); setStatusFilter('all'); }}>
            清除筛选
          </Button>
        </div>
      ) : (
        <motion.div layout className={`grid ${compact ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'} gap-4`}>
          <AnimatePresence mode="popLayout">
            {filtered.map(svc => (
              <ServiceCard
                key={svc.id}
                svc={svc}
                onCheck={handleCheck}
                onOpen={handleOpen}
                onSelect={(svc) => { setDetailService(svc); setDetailOpen(true); }}
              />
            ))}
          </AnimatePresence>
        </motion.div>
      )}

      <ServiceDetailModal
        service={detailService}
        isOpen={detailOpen}
        onClose={() => { setDetailOpen(false); setDetailService(null); }}
      />
    </div>
  );
}
