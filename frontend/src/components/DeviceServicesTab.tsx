import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Card, CardBody } from '@heroui/card';
import toast from 'react-hot-toast';
import {
  ExternalLink, Search, Server,
  FolderOpen, Download, Play, Zap, Shield,
  HardDrive, Wifi, Box, Copy, Check,
} from 'lucide-react';
import { api, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';
import ServiceIframeModal from './ServiceIframeModal';
import QBitTorrentPanel from './QBitTorrentPanel';

const SERVICE_ICONS: Record<string, React.ReactNode> = {
  folder: <FolderOpen size={16} />,
  download: <Download size={16} />,
  magnet: <Download size={16} />,
  play: <Play size={16} />,
  home: <Wifi size={16} />,
  zap: <Zap size={16} />,
  shield: <Shield size={16} />,
  wifi: <Wifi size={16} />,
  'hard-drive': <HardDrive size={16} />,
  container: <Box size={16} />,
  server: <Server size={16} />,
};

interface Props {
  deviceId: number;
  deviceIp: string;
}

export default function DeviceServicesTab({ deviceId, deviceIp }: Props) {
  const { t } = useT();
  const navigate = useNavigate();
  const [services, setServices] = useState<DiscoveredService[]>([]);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [iframeOpen, setIframeOpen] = useState(false);
  const [iframeUrl, setIframeUrl] = useState('');
  const [iframeTitle, setIframeTitle] = useState('');
  const [iframeServiceId, setIframeServiceId] = useState<string | undefined>(undefined);
  const [qbPanelOpen, setQbPanelOpen] = useState(false);
  const [qbService, setQbService] = useState<DiscoveredService | null>(null);

  useEffect(() => {
    loadServices();
  }, [deviceId]);

  const loadServices = async () => {
    try {
      const { data } = await api.get(`/services?deviceId=${deviceId}`);
      setServices(data.services || []);
    } catch {
      setServices([]);
    } finally {
      setLoading(false);
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const { data } = await api.post(`/services/discover/${deviceId}`);
      toast.success(t('services.discoverDone', { total: data.services?.length || 0 }));
      await loadServices();
    } catch {
      toast.error(t('services.discoverFailed'));
    } finally {
      setDiscovering(false);
    }
  };

  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => { if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current); };
  }, []);

  const copyUrl = async (url: string) => {
    try { await navigator.clipboard.writeText(url); } catch {}
    setCopiedUrl(url);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopiedUrl(null), 2000);
  };

  const openIframe = (svc: DiscoveredService) => {
    setIframeUrl(svc.url);
    setIframeTitle(svc.service_name);
    setIframeServiceId(svc.service_id);
    setIframeOpen(true);
  };

  const openControlPanel = (svc: DiscoveredService) => {
    if (svc.service_id === 'qbittorrent' || (svc.service_id === 'unknown' && svc.port === 8080)) {
      setQbService(svc);
      setQbPanelOpen(true);
    } else if (svc.service_id === 'aria2' || (svc.service_id === 'unknown' && svc.port === 6800)) {
      navigate('/tools/aria2');
    }
  };

  if (loading) return <div className="flex justify-center py-8"><Spinner size="sm" color="primary" /></div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold flex items-center gap-1">
          <Box size={14} className="text-tertiary" />
          {t('services.title') || '自托管服务'}
        </h4>
        <Button
          size="sm"
          variant="flat"
          color="primary"
          startContent={discovering ? <Spinner size="sm" color="current" /> : <Search size={12} />}
          onPress={handleDiscover}
          isDisabled={discovering}
        >
          {discovering ? t('services.scanning') : t('services.discover')}
        </Button>
      </div>

      {services.length === 0 ? (
        <div className="text-center py-6 text-gray-400 text-xs">
          <Search size={28} className="mx-auto mb-2 opacity-30" />
          <p>{t('services.empty') || '未发现服务'}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {services.map(svc => {
            const icon = SERVICE_ICONS[svc.icon] || <Server size={16} />;
            const isOnline = svc.is_reachable === 1;
            const canControl = svc.service_id === 'qbittorrent' || svc.service_id === 'aria2' ||
              (svc.service_id === 'unknown' && (svc.port === 8080 || svc.port === 6800));

            return (
              <Card key={svc.id} className="bg-gray-50/50 dark:bg-background/50 border border-gray-200/20" radius="md">
                <CardBody className="p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                        style={{ background: isOnline ? `${svc.color}18` : '#f1f5f9', color: isOnline ? svc.color : '#94a3b8' }}
                      >
                        {icon}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-primary-900 dark:text-white truncate flex items-center gap-1.5">
                          {svc.service_name}
                          <span className={`status-dot ${isOnline ? 'online' : 'offline'} flex-shrink-0`} />
                        </p>
                        <p className="text-[10px] text-gray-400 font-mono">
                          {svc.device_ip}:{svc.port} · {svc.protocol.toUpperCase()}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {canControl && (
                        <Tooltip content={t('services.control') || '控制面板'} delay={300}>
                          <Button
                            isIconOnly size="sm" variant="light" color="secondary"
                            onPress={() => openControlPanel(svc)}
                          >
                            <Zap size={14} />
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip content={t('services.copy') || '复制地址'} delay={300}>
                        <Button
                          isIconOnly size="sm" variant="light"
                          onPress={() => copyUrl(svc.url)}
                        >
                          {copiedUrl === svc.url ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
                        </Button>
                      </Tooltip>
                      <Tooltip content={t('services.open') || '打开'} delay={300}>
                        <Button
                          isIconOnly size="sm" variant="light" color="primary"
                          onPress={() => openIframe(svc)}
                        >
                          <ExternalLink size={14} />
                        </Button>
                      </Tooltip>
                    </div>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      <ServiceIframeModal
        isOpen={iframeOpen}
        url={iframeUrl}
        title={iframeTitle}
        serviceId={iframeServiceId}
        onClose={() => setIframeOpen(false)}
      />

      {qbService && (
        <QBitTorrentPanel
          isOpen={qbPanelOpen}
          service={qbService}
          onClose={() => { setQbPanelOpen(false); setQbService(null); }}
        />
      )}
    </div>
  );
}
