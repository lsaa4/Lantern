import { useState, useEffect, useCallback } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Card, CardBody } from '@heroui/card';
import toast from 'react-hot-toast';
import {
  ExternalLink, RefreshCw, Info, Activity,
  Download, Upload, HardDrive, Play,
  FolderOpen, Server, Zap, Clock,
  TriangleAlert,
} from 'lucide-react';
import { api, type DiscoveredService, type ServiceDetail } from '../store/api';
import { useT } from '../store/i18n';

interface Props {
  service: DiscoveredService | null;
  isOpen: boolean;
  onClose: () => void;
}

function DetailRow({ label, value, icon }: { label: string; value?: string | number | null; icon?: React.ReactNode }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <div className="flex items-center justify-between py-2 border-b border-gray-100 dark:border-gray-800 last:border-0">
      <span className="text-xs text-gray-400 flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      <span className="text-sm font-medium text-primary-900 dark:text-white">{value}</span>
    </div>
  );
}

function QBitTorrentStats({ detail }: { detail: ServiceDetail }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-1.5">
        <Download className="text-[#6d28d9]" size={16} />
        qBittorrent 统计
      </h4>
      <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 space-y-0">
        <DetailRow label="版本" value={detail.version} icon={<Info size={12} />} />
        <DetailRow label="运行时间" value={detail.uptime} icon={<Clock size={12} />} />
        <DetailRow label="下载速度" value={detail.downloadSpeed} icon={<Download size={12} className="text-green-500" />} />
        <DetailRow label="上传速度" value={detail.uploadSpeed} icon={<Upload size={12} className="text-blue-500" />} />
        <DetailRow label="活跃下载" value={detail.activeDownloads} icon={<Activity size={12} className="text-primary-600" />} />
        <DetailRow label="已完成" value={detail.completedDownloads} icon={<Server size={12} />} />
        <DetailRow label="总大小" value={detail.totalSize} icon={<HardDrive size={12} />} />
        <DetailRow label="剩余空间" value={detail.freeSpace} icon={<HardDrive size={12} className="text-green-500" />} />
      </div>
    </div>
  );
}

function Aria2Stats({ detail }: { detail: ServiceDetail }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-1.5">
        <Zap className="text-[#10b981]" size={16} />
        Aria2 统计
      </h4>
      <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 space-y-0">
        <DetailRow label="版本" value={detail.version} icon={<Info size={12} />} />
        <DetailRow label="下载速度" value={detail.downloadSpeed} icon={<Download size={12} className="text-green-500" />} />
        <DetailRow label="上传速度" value={detail.uploadSpeed} icon={<Upload size={12} className="text-blue-500" />} />
        <DetailRow label="活跃任务" value={detail.numActive} icon={<Activity size={12} />} />
        <DetailRow label="等待中" value={detail.numWaiting} icon={<Clock size={12} />} />
        <DetailRow label="已停止" value={detail.numStopped} icon={<Server size={12} />} />
      </div>
    </div>
  );
}

function JellyfinStats({ detail }: { detail: ServiceDetail }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-1.5">
        <Play className="text-[#1e40af]" size={16} />
        Jellyfin 统计
      </h4>
      <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 space-y-0">
        <DetailRow label="版本" value={detail.version} icon={<Info size={12} />} />
        <DetailRow label="活跃串流" value={detail.activeStreams} icon={<Play size={12} className="text-green-500" />} />
        <DetailRow label="电影" value={detail.totalMovies} icon={<Server size={12} />} />
        <DetailRow label="剧集" value={detail.totalShows} icon={<Server size={12} />} />
        <DetailRow label="总集数" value={detail.totalEpisodes} icon={<Server size={12} />} />
      </div>
    </div>
  );
}

function AlistStats({ detail }: { detail: ServiceDetail }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-1.5">
        <FolderOpen className="text-[#3b82f6]" size={16} />
        AList 统计
      </h4>
      <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 space-y-0">
        <DetailRow label="版本" value={detail.version} icon={<Info size={12} />} />
        <DetailRow label="存储数量" value={detail.storages} icon={<HardDrive size={12} />} />
        <DetailRow label="文件总数" value={detail.totalFiles != null ? Number(detail.totalFiles).toLocaleString() : undefined} icon={<FolderOpen size={12} />} />
      </div>
    </div>
  );
}

function HomeAssistantStats({ detail }: { detail: ServiceDetail }) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold flex items-center gap-1.5">
        <Activity className="text-[#18bcf2]" size={16} />
        Home Assistant 统计
      </h4>
      <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 space-y-0">
        <DetailRow label="版本" value={detail.version} icon={<Info size={12} />} />
        <DetailRow label="实体数" value={detail.entities} icon={<Server size={12} />} />
        <DetailRow label="自动化" value={detail.automations} icon={<Zap size={12} />} />
        <DetailRow label="集成" value={detail.integrations} icon={<Server size={12} />} />
      </div>
    </div>
  );
}

export default function ServiceDetailModal({ service, isOpen, onClose }: Props) {
  const { t } = useT();
  const [detail, setDetail] = useState<ServiceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [fetchError, setFetchError] = useState(false);

  const loadDetail = useCallback(() => {
    if (!service) return;
    setLoading(true);
    setFetchError(false);
    api.get(`/services/${service.id}/detail`)
      .then(({ data }) => setDetail(data.detail))
      .catch(() => setFetchError(true))
      .finally(() => setLoading(false));
  }, [service?.id, service?.service_id]);

  useEffect(() => {
    if (service && isOpen) {
      loadDetail();
    }
  }, [service?.id, service?.service_id, isOpen, loadDetail]);

  const handleCheck = async () => {
    if (!service) return;
    setChecking(true);
    try {
      await api.post(`/services/${service.id}/check`);
      toast.success(t('services.checkDone') || '状态已更新');
      loadDetail();
    } catch {
      toast.error(t('services.checkFailed') || '检查失败');
    } finally {
      setChecking(false);
    }
  };

  const handleOpen = () => {
    if (service) window.open(service.url, '_blank', 'noopener,noreferrer');
  };

  if (!service) return null;

  const isOnline = service.is_reachable === 1;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg" className="bg-white dark:bg-content1 max-h-[85vh]">
      <ModalContent>
        <ModalHeader>
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
              style={{ background: isOnline ? `${service.color}18` : '#f1f5f9', color: isOnline ? service.color : '#94a3b8' }}
            >
              <Server size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-primary-900 dark:text-white truncate">
                {service.service_name}
              </h2>
              <p className="text-xs text-gray-400 font-mono">
                {service.device_ip}:{service.port} · {service.protocol.toUpperCase()}
              </p>
            </div>
            <Chip
              size="sm"
              variant="flat"
              color={isOnline ? 'success' : 'default'}
              startContent={<span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />}
            >
              {isOnline ? t('online') : t('offline')}
            </Chip>
          </div>
        </ModalHeader>
        <ModalBody className="overflow-y-auto pb-6">
          {loading ? (
            <div className="flex justify-center py-12"><Spinner size="lg" color="primary" /></div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 text-sm">
                <div>
                  <span className="text-gray-400 text-xs">{t('services.host') || '主机'}</span>
                  <p className="font-medium">{service.device_name || service.hostname || service.device_ip}</p>
                </div>
                <div>
                  <span className="text-gray-400 text-xs">{t('services.category') || '类别'}</span>
                  <p className="font-medium capitalize">{service.category}</p>
                </div>
                <div>
                  <span className="text-gray-400 text-xs">URL</span>
                  <p className="font-mono text-xs truncate">{service.url}</p>
                </div>
                <div>
                  <span className="text-gray-400 text-xs">{t('services.lastCheck') || '最后检查'}</span>
                  <p className="text-xs">{service.last_checked ? new Date(service.last_checked).toLocaleString('zh-CN') : '-'}</p>
                </div>
              </div>

              <p className="text-sm text-gray-500">{service.description}</p>

              {detail && service.service_id === 'qbittorrent' && <QBitTorrentStats detail={detail} />}
              {detail && service.service_id === 'aria2' && <Aria2Stats detail={detail} />}
              {detail && service.service_id === 'jellyfin' && <JellyfinStats detail={detail} />}
              {detail && service.service_id === 'alist' && <AlistStats detail={detail} />}
              {detail && service.service_id === 'homeassistant' && <HomeAssistantStats detail={detail} />}

              {fetchError && !loading && (
                <div className="text-center py-4 text-gray-400 text-xs">
                  <TriangleAlert size={24} className="mx-auto mb-2 opacity-40" />
                  <p>{t('services.detailFailed')}</p>
                  <p className="mt-1 mb-2">服务 API 不可达或返回异常</p>
                  <Button size="sm" variant="flat" startContent={<RefreshCw size={12} />} onPress={loadDetail}>
                    重试
                  </Button>
                </div>
              )}

              {!detail && !loading && !fetchError && (
                <div className="text-center py-4 text-gray-400 text-xs">
                  <TriangleAlert size={24} className="mx-auto mb-2 opacity-40" />
                  <p>{t('services.noDetail') || '暂无法获取服务详情'}</p>
                  <p className="mt-1">{t('services.noDetailHint') || '该服务类型暂不支持详细统计，或服务 API 不可达'}</p>
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                <Button
                  size="sm"
                  color="primary"
                  variant="shadow"
                  startContent={<ExternalLink size={14} />}
                  onPress={handleOpen}
                  isDisabled={!isOnline}
                  className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
                >
                  {t('services.open') || '打开服务'}
                </Button>
                <Button
                  size="sm"
                  variant="flat"
                  startContent={checking ? <Spinner size="sm" color="current" /> : <RefreshCw size={14} />}
                  onPress={handleCheck}
                  isDisabled={checking}
                >
                  {checking ? t('services.checking') || '检查中...' : t('services.check') || '刷新状态'}
                </Button>
              </div>
            </div>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
