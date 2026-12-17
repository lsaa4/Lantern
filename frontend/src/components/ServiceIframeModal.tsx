import { useState, useEffect, useRef } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Tooltip } from '@heroui/tooltip';
import { Spinner } from '@heroui/spinner';
import {
  ExternalLink, Copy, Check, TriangleAlert, RefreshCw,
} from 'lucide-react';
import { useT } from '../store/i18n';

interface Props {
  isOpen: boolean;
  url: string;
  title: string;
  serviceId?: string;
  onClose: () => void;
}

const BLOCKED_SERVICES = ['jellyfin', 'emby', 'plex', 'homeassistant', 'synology', 'synologyssl', 'proxmox', 'portainer'];

export default function ServiceIframeModal({ isOpen, url, title, serviceId, onClose }: Props) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showFallback, setShowFallback] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLikelyBlocked = BLOCKED_SERVICES.includes(serviceId ?? '');

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setShowFallback(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (isLikelyBlocked) {
      setLoading(false);
      setShowFallback(true);
      return;
    }
    timeoutRef.current = setTimeout(() => {
      setShowFallback(true);
    }, 6000);
    return () => { if (timeoutRef.current) clearTimeout(timeoutRef.current); };
  }, [isOpen, iframeKey, url, isLikelyBlocked]);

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

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="full"
      className="bg-white dark:bg-content1 h-[95vh]"
      classNames={{ base: 'max-w-[95vw]' }}
    >
      <ModalContent>
        <ModalHeader className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-lg font-bold text-primary-900 dark:text-white truncate">{title}</h2>
            <Chip size="sm" variant="flat" className="font-mono text-[10px]">{url}</Chip>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <Tooltip content={copied ? t('services.copied') || '已复制' : t('services.copy') || '复制'} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={copyUrl}>
                {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
              </Button>
            </Tooltip>
            <Tooltip content={t('services.refresh') || '刷新'} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={handleRefresh}>
                <RefreshCw size={14} />
              </Button>
            </Tooltip>
            <Button size="sm" color="primary" variant="shadow" onPress={openNewWindow} startContent={<ExternalLink size={14} />}>
              {t('services.openNewWindow') || '在新窗口打开'}
            </Button>
          </div>
        </ModalHeader>
        <ModalBody className="p-0 overflow-hidden relative">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/80 dark:bg-content1/80 z-10">
              <div className="text-center">
                <Spinner size="lg" color="primary" />
                <p className="text-sm text-gray-400 mt-3">正在加载页面...</p>
              </div>
            </div>
          )}
          {showFallback && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-xl px-4 py-2.5 shadow-lg flex items-center gap-3 max-w-[90%]">
              <TriangleAlert size={18} className="text-amber-500 flex-shrink-0" />
              <span className="text-xs text-amber-700 dark:text-amber-300">
                {isLikelyBlocked ? '该服务可能设置了 X-Frame-Options，禁止嵌入' : '页面加载较慢或无法嵌入'}
              </span>
              <Button size="sm" color="primary" variant="shadow" onPress={openNewWindow} startContent={<ExternalLink size={12} />}>
                新窗口打开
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
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
