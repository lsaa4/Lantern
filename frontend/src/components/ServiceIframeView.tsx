import { useState, useEffect, useRef } from 'react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Tooltip } from '@heroui/tooltip';
import { Spinner } from '@heroui/spinner';
import {
  ExternalLink, Copy, Check, RefreshCw, ArrowLeft,
  TriangleAlert,
} from 'lucide-react';
import { useSidebar } from '../store/../shared/sidebar-context';
import { useT } from '../store/i18n';

interface Props {
  visible: boolean;
  url: string;
  title: string;
  serviceId?: string;
  onClose: () => void;
}

const BLOCKED_SERVICES = ['jellyfin', 'emby', 'plex', 'homeassistant', 'synology', 'synologyssl', 'proxmox', 'portainer', 'qbittorrent'];

export default function ServiceIframeView({ visible, url, title, serviceId, onClose }: Props) {
  const { t } = useT();
  const { sidebarWidth } = useSidebar();
  const [copied, setCopied] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showFallback, setShowFallback] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLikelyBlocked = BLOCKED_SERVICES.includes(serviceId ?? '')
    || (serviceId === 'unknown' && /:8080[/?#]?/.test(url));

  useEffect(() => {
    if (!visible) return;
    if (isLikelyBlocked) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setShowFallback(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      setShowFallback(true);
    }, 6000);
    return () => { if (timeoutRef.current) clearTimeout(timeoutRef.current); };
  }, [visible, iframeKey, url, isLikelyBlocked]);

  const copyUrl = async () => {
    try { await navigator.clipboard.writeText(url); } catch {}
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const openNewWindow = () => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleRefresh = () => {
    setLoading(true);
    setShowFallback(false);
    setIframeKey(prev => prev + 1);
  };

  const handleLoad = () => {
    setLoading(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
  };

  if (!visible) return null;

  return (
    <div
      className="fixed top-0 bottom-0 right-0 z-40 flex flex-col bg-white dark:bg-content1"
      style={{ left: `${sidebarWidth}px` }}
    >
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Tooltip content={t('services.back') || '返回'} delay={300}>
            <Button isIconOnly size="sm" variant="light" onPress={onClose}>
              <ArrowLeft size={18} />
            </Button>
          </Tooltip>
          <h2 className="text-sm font-bold text-primary-900 dark:text-white truncate">{title}</h2>
          <Chip size="sm" variant="flat" className="font-mono text-[10px] hidden sm:flex">{url}</Chip>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <Tooltip content={copied ? t('services.copied') || 'Copied' : t('services.copy') || 'Copy'} delay={300}>
            <Button isIconOnly size="sm" variant="light" onPress={copyUrl}>
              {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
            </Button>
          </Tooltip>
          {!isLikelyBlocked && (
            <Tooltip content={t('services.refresh') || 'Refresh'} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={handleRefresh}>
                <RefreshCw size={14} />
              </Button>
            </Tooltip>
          )}
          <Button size="sm" color="primary" variant="shadow" onPress={openNewWindow} startContent={<ExternalLink size={14} />}>
            {t('services.openNewWindow') || 'New window'}
          </Button>
        </div>
      </div>

      <div className="flex-1 relative overflow-hidden">
        {isLikelyBlocked ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-sm px-4">
              <TriangleAlert size={56} className="mx-auto mb-5 text-amber-400" />
              <p className="text-lg font-bold text-primary-900 dark:text-white mb-2">
                {t('services.iframeBlocked') || '该服务不允许 iframe 嵌入'}
              </p>
              <p className="text-sm text-gray-400 mb-2 font-mono break-all">{url}</p>
              <p className="text-xs text-gray-400 mb-6">qBittorrent / Jellyfin 等服务出于安全策略禁止在 iframe 中加载，请在新窗口打开</p>
              <div className="flex gap-3 justify-center">
                <Button size="lg" color="primary" variant="shadow" onPress={openNewWindow} startContent={<ExternalLink size={18} />} className="text-white">
                  {t('services.openNewWindow') || '在新窗口打开'}
                </Button>
                <Button size="lg" variant="flat" onPress={copyUrl} startContent={copied ? <Check size={18} className="text-green-500" /> : <Copy size={18} />}>
                  {copied ? '已复制' : '复制链接'}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/80 dark:bg-content1/80 z-10">
                <div className="text-center">
                  <Spinner size="lg" color="primary" />
                  <p className="text-sm text-gray-400 mt-3">{t('services.loading') || '正在加载页面...'}</p>
                </div>
              </div>
            )}
            {showFallback && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-xl px-4 py-2.5 shadow-lg flex items-center gap-3 max-w-[90%]">
                <TriangleAlert size={18} className="text-amber-500 flex-shrink-0" />
                <span className="text-xs text-amber-700 dark:text-amber-300">
                  {t('services.iframeSlow') || '页面加载较慢或无法嵌入'}
                </span>
                <Button size="sm" color="primary" variant="shadow" onPress={openNewWindow} startContent={<ExternalLink size={12} />}>
                  {t('services.openNewWindow')}
                </Button>
              </div>
            )}
            <iframe
              ref={iframeRef}
              key={iframeKey}
              src={url}
              className="w-full h-full border-0"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-downloads"
              onLoad={handleLoad}
              title={title}
            />
          </>
        )}
      </div>
    </div>
  );
}
