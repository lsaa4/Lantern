
import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Button } from '@heroui/button';
import { Card, CardBody } from '@heroui/card';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import {
  ArrowLeft, ExternalLink,
  Copy, Check, Search, Box, Zap, TriangleAlert,
  Pencil, Trash2, FolderOpen, Download, Play,
  Monitor, Shield, Wifi, HardDrive, Server, ChevronUp, ChevronDown,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { SERVICE_DEFS, CATEGORY_LABELS } from '../shared/service-defs';
import { fetchServices, discoverAllServices, deleteService, updateService, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';
import ServiceIframeView from '../components/ServiceIframeView';
import AListPanel from '../components/AListPanel';
import QBitTorrentMonitor from '../components/QBitTorrentMonitor';
import Aria2Monitor from '../components/Aria2Monitor';

const SERVICE_ICONS: Record<string, React.ReactNode> = {
  folder: <FolderOpen size={20} />,
  download: <Download size={20} />,
  magnet: <Download size={20} />,
  play: <Play size={20} />,
  home: <Monitor size={20} />,
  zap: <Zap size={20} />,
  shield: <Shield size={20} />,
  wifi: <Wifi size={20} />,
  'hard-drive': <HardDrive size={20} />,
  container: <Box size={20} />,
  server: <Server size={20} />,
};

interface InstanceCardProps {
  inst: DiscoveredService;
  def: { name: string; color: string };
  ServiceIcon: React.ReactNode;
  copiedId: string | null;
  onCopy: (url: string) => void;
  onOpenIframe: (inst: DiscoveredService) => void;
  onOpenAlist: (inst: DiscoveredService) => void;
  onDelete: (id: number) => void;
  onUpdate: (id: number, data: Partial<DiscoveredService>) => void;
}

function InstanceCard({ inst, def, ServiceIcon, copiedId, onCopy, onOpenIframe, onOpenAlist, onDelete, onUpdate }: InstanceCardProps) {
  const { t } = useT();
  const isOnline = inst.is_reachable === 1;
  const isUnverified = inst.service_id === 'unknown';
  const isAlist = inst.service_id === 'alist';
  const hasNoWebUI = inst.service_id === 'aria2';

  const [editing, setEditing] = useState(false);
  const [editIp, setEditIp] = useState(inst.device_ip);
  const [editPort, setEditPort] = useState(String(inst.port));
  const [editName, setEditName] = useState(inst.service_name);
  const [editProtocol, setEditProtocol] = useState(inst.protocol);

  const handleSaveEdit = () => {
    const newPort = isNaN(parseInt(editPort)) ? inst.port : parseInt(editPort);
    const newProtocol = editProtocol || 'http';
    const newIp = editIp.trim();
    let newPath = '';
    try { newPath = new URL(inst.url).pathname + new URL(inst.url).search; } catch {}
    onUpdate(inst.id, {
      device_ip: newIp,
      port: newPort,
      protocol: newProtocol,
      service_name: editName.trim() || inst.service_name,
      url: `${newProtocol}://${newIp}:${newPort}${newPath}`,
    });
    setEditing(false);
  };

  const startEdit = () => {
    setEditIp(inst.device_ip);
    setEditPort(String(inst.port));
    setEditName(inst.service_name);
    setEditProtocol(inst.protocol);
    setEditing(true);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
        <CardBody className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center" style={{ color: isOnline ? def.color : '#94a3b8' }}>
                {ServiceIcon}
              </div>
              <div>
                {editing ? (
                  <div className="space-y-1.5">
                    <Input size="sm" value={editName} onChange={e => setEditName(e.target.value)}
                      className="text-xs" placeholder={t('custom.name')} />
                    <div className="flex gap-1">
                      <Input size="sm" value={editIp} onChange={e => setEditIp(e.target.value)}
                        className="text-xs flex-1" placeholder="IP" />
                      <Input size="sm" value={editPort} onChange={e => setEditPort(e.target.value)}
                        className="text-xs w-16" placeholder={t('custom.port')} type="number" />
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
                      <Button size="sm" color="success" variant="flat" onPress={handleSaveEdit} className="text-xs h-7">{t('save')}</Button>
                      <Button size="sm" variant="light" onPress={() => setEditing(false)} className="text-xs h-7">{t('custom.cancel')}</Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="font-semibold text-primary-900 dark:text-white">
                      {inst.hostname || inst.device_ip}
                      {isUnverified && (
                        <Chip size="sm" variant="flat" color="warning" className="ml-2 text-[10px]">未验证</Chip>
                      )}
                    </p>
                    <p className="text-xs text-gray-400">{inst.device_ip}:{inst.port} · {inst.protocol.toUpperCase()}</p>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1">
              {!editing && (
                <>
                  <Tooltip content={t('custom.edit')} delay={300}>
                    <Button isIconOnly size="sm" variant="light" onPress={startEdit}>
                      <Pencil size={13} className="text-gray-400 hover:text-primary-600" />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('delete')} delay={300}>
                    <Button isIconOnly size="sm" variant="light" color="danger" onPress={() => onDelete(inst.id)}>
                      <Trash2 size={13} />
                    </Button>
                  </Tooltip>
                </>
              )}
              <Chip
                size="sm"
                variant="flat"
                color={isOnline ? 'success' : 'default'}
              >
                {isOnline ? t('online') : t('offline')}
              </Chip>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {isAlist && (
              <Tooltip content={t('services.fileBrowser')}>
                <Button size="sm" color="secondary" variant="shadow" startContent={<FolderOpen size={14} />}
                  onPress={() => onOpenAlist(inst)}>
                  {t('services.fileBrowser')}
                </Button>
              </Tooltip>
            )}
            {!hasNoWebUI && (
              <Tooltip content={t('services.open')}>
                <Button size="sm" variant="flat" startContent={<ExternalLink size={14} />}
                  onPress={() => onOpenIframe(inst)}>
                  {t('services.open')}
                </Button>
              </Tooltip>
            )}
            <Tooltip content={t('services.openNewWindow')}>
              <Button size="sm" variant="flat" startContent={<ExternalLink size={14} />}
                onPress={() => window.open(inst.url, '_blank', 'noopener,noreferrer')}>
                {t('services.openNewWindow')}
              </Button>
            </Tooltip>
            <Tooltip content={t('services.copy')}>
              <Button size="sm" variant="flat" isIconOnly
                onPress={() => onCopy(inst.url)}>
                {copiedId === inst.url ? <Check size={14} /> : <Copy size={14} />}
              </Button>
            </Tooltip>
          </div>

          {isUnverified && (
            <p className="text-[10px] text-amber-500 flex items-center gap-1">
              <TriangleAlert size={12} /> 端口匹配但指纹未确认,可能不是 {def.name}
            </p>
          )}
        </CardBody>
      </Card>
    </motion.div>
  );
}

export default function ServiceDetailPage() {
  const { serviceId } = useParams<{ serviceId: string }>();
  const navigate = useNavigate();
  const { t } = useT();
  const def = SERVICE_DEFS.find(s => s.id === serviceId);

  const [instances, setInstances] = useState<DiscoveredService[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [iframeService, setIframeService] = useState<DiscoveredService | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [alistService, setAlistService] = useState<DiscoveredService | null>(null);
  const [instancesCollapsed, setInstancesCollapsed] = useState(false);

  const loadInstances = useCallback(async () => {
    if (!serviceId) return;
    setLoading(true);
    try {
      const services = await fetchServices();
      const ref = SERVICE_DEFS.find(s => s.id === serviceId);
      const defPort = ref?.port;
      setInstances(services.filter(s =>
        s.service_id === serviceId ||
        (s.service_id === 'unknown' && defPort && s.port === defPort)
      ));
    } catch {
      setInstances([]);
    } finally {
      setLoading(false);
    }
  }, [serviceId]);

  useEffect(() => { loadInstances(); }, [loadInstances]);

  const handleDiscover = async () => {
    setDiscovering(true);
    const loadingId = toast.loading(t('services.scanning'));
    try {
      const result = await discoverAllServices();
      toast.dismiss(loadingId);
      toast.success(t('services.discoverDone', { total: result.total }));
      await loadInstances();
    } catch {
      toast.dismiss(loadingId);
      toast.error(t('services.discoverFailed'));
    } finally {
      setDiscovering(false);
    }
  };

  const copyUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(url);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleDelete = async (id: number) => {
    if (!confirm(t('confirmDelete', { ip: t('services.title') }))) return;
    try {
      await deleteService(id);
      toast.success(t('deleted'));
      loadInstances();
    } catch { toast.error(t('custom.deleteFailed')); }
  };

  const handleUpdate = async (id: number, data: Partial<DiscoveredService>) => {
    try {
      await updateService(id, data);
      toast.success(t('saved'));
      loadInstances();
    } catch { toast.error(t('saveFailed')); }
  };

  if (!def) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] gap-4">
        <Box size={48} className="text-gray-300" />
        <div className="text-center">
          <h2 className="text-lg font-bold text-primary-900 dark:text-white">{t('services.loadFailed')}</h2>
          <p className="text-sm text-gray-400 mt-1">"{serviceId}"</p>
        </div>
        <Button variant="flat" onPress={() => navigate('/tools')}>{t('services.back')}</Button>
      </div>
    );
  }

  const ServiceIcon = SERVICE_ICONS[def.icon] || <Server size={20} />;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Button variant="light" isIconOnly onPress={() => navigate('/tools')}>
          <ArrowLeft size={20} />
        </Button>
        <div className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg"
          style={{ background: `${def.color}20`, color: def.color }}>
          {ServiceIcon}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-primary-900 dark:text-white">{def.name}</h1>
            <Chip size="sm" variant="flat" style={{ background: `${def.color}20`, color: def.color }}>
              {CATEGORY_LABELS[def.category] || def.category}
            </Chip>
          </div>
          <p className="text-sm text-gray-400 mt-0.5">
            {def.description} · 端口 {def.port}/{def.protocol.toUpperCase()}
          </p>
        </div>
        <Button
          size="sm"
          color="primary"
          variant="shadow"
          startContent={discovering ? <Spinner size="sm" color="white" /> : <Search size={14} />}
          isDisabled={discovering}
          onPress={handleDiscover}
          className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
        >
          {discovering ? t('services.scanning') : t('services.discover')}
        </Button>
        {instances.length > 0 && (
          <Button
            size="sm"
            variant="flat"
            onPress={() => setInstancesCollapsed(!instancesCollapsed)}
            startContent={instancesCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          >
            {instancesCollapsed ? '展开服务实例' : '收起服务实例'}
          </Button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Spinner size="lg" color="primary" />
        </div>
      ) : instances.length === 0 ? (
        <Card className="bg-white/50 dark:bg-content1/50 border border-dashed border-primary-200/30 dark:border-content2" radius="lg">
          <CardBody className="py-16 text-center">
            <div className="mb-4 opacity-30 flex justify-center">{ServiceIcon}</div>
            <h3 className="text-lg font-semibold text-primary-900 dark:text-white mb-2">未发现 {def.name} 服务</h3>
            <p className="text-sm text-gray-400 mb-4 max-w-md mx-auto">
              尚未在局域网中扫描到 {def.name} 实例。点击扫描按钮扫描局域网中的设备,系统会自动检测运行在端口 {def.port} 上的 {def.name} 服务。
            </p>
            <Button
              color="primary"
              startContent={<Search size={16} />}
              onPress={handleDiscover}
              isLoading={discovering}
              className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
            >
              {t('services.discover')}
            </Button>
          </CardBody>
        </Card>
      ) : instancesCollapsed ? (
        <div className="flex items-center gap-2 text-xs text-gray-400 py-1">
          <Server size={14} />
          <span>已收起 {instances.length} 个服务实例</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {instances.map(inst => (
            <InstanceCard
              key={inst.id}
              inst={inst}
              def={{ name: def.name, color: def.color }}
              ServiceIcon={ServiceIcon}
              copiedId={copiedId}
              onCopy={copyUrl}
              onOpenIframe={(s) => setIframeService(s)}
              onOpenAlist={(s) => setAlistService(s)}
              onDelete={handleDelete}
              onUpdate={handleUpdate}
            />
          ))}
        </div>
      )}

      {instances.filter(i => i.service_id === 'qbittorrent' || (i.service_id === 'unknown' && i.port === 8080)).map(i => (
        <QBitTorrentMonitor key={i.id} service={i} />
      ))}
      {instances.filter(i => i.service_id === 'aria2' || (i.service_id === 'unknown' && i.port === 6800)).map(i => (
        <Aria2Monitor key={i.id} service={i} />
      ))}

      <ServiceIframeView
        visible={!!iframeService}
        url={iframeService?.url || ''}
        title={iframeService?.service_name || ''}
        serviceId={iframeService?.service_id}
        onClose={() => setIframeService(null)}
      />

      {alistService && (
        <AListPanel
          isOpen={true}
          service={alistService}
          onClose={() => setAlistService(null)}
          onOpenWeb={() => setIframeService(alistService)}
        />
      )}
    </div>
  );
}
