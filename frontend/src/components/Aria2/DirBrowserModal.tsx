import { useState, useEffect, useCallback } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import toast from 'react-hot-toast';
import { Folder, ChevronRight, HardDrive, ArrowUp, Check, RefreshCw } from 'lucide-react';
import { storageApi } from '../../store/api';

interface DirEntry {
  name: string;
  path: string;
  isDrive?: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onPick: (path: string) => void;
}

export default function DirBrowserModal({ isOpen, onClose, onPick }: Props) {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>([]);

  const load = useCallback(async (p: string) => {
    setLoading(true);
    try {
      const { data } = await storageApi.get('/aria2/browse-dir', { params: { path: p } });
      setCurrentPath(data.path || '');
      setEntries(data.entries || []);
    } catch (e: any) {
      const status = e?.response?.status;
      if (status === 401 || status === 403) {
        toast.error('请先在「本地设备」中验证存储密钥后再浏览本机目录');
      } else {
        toast.error(e?.response?.data?.error || '无法读取目录');
      }
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setHistory([]);
      load('');
    }
  }, [isOpen, load]);

  const enterDir = (entry: DirEntry) => {
    setHistory(prev => [...prev, currentPath]);
    load(entry.path);
  };

  const goUp = () => {
    if (history.length > 0) {
      const prev = history[history.length - 1];
      setHistory(h => h.slice(0, -1));
      load(prev);
    } else if (currentPath && currentPath !== '') {
      const parts = currentPath.split(/[\\/]/).filter(Boolean);
      if (parts.length > 1) {
        const sep = currentPath.includes('\\') ? '\\' : '/';
        const parent = parts.slice(0, -1).join(sep) + (parts.length > 2 ? sep : '');
        load(parent || '');
      } else {
        load('');
      }
    }
  };

  const refresh = () => load(currentPath);

  const handlePick = () => {
    if (currentPath) onPick(currentPath);
    else toast.error('请先进入一个目录');
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg">
      <ModalContent>
        <ModalHeader>
          <div className="flex items-center gap-2 w-full">
            <Folder size={18} className="text-primary-600" />
            <h3 className="text-base font-bold">选择下载目录</h3>
            <span className="text-xs text-gray-400 ml-2 truncate">（后端主机文件系统）</span>
          </div>
        </ModalHeader>
        <ModalBody className="space-y-3">
          {/* Current path bar */}
          <div className="flex items-center gap-2 bg-gray-50 dark:bg-background/50 rounded-lg px-3 py-2">
            <Tooltip content="上一级" delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={goUp} isDisabled={history.length === 0 && !currentPath}>
                <ArrowUp size={14} />
              </Button>
            </Tooltip>
            <Tooltip content="刷新" delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={refresh}>
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </Button>
            </Tooltip>
            <span className="text-xs font-mono text-gray-700 dark:text-gray-300 truncate flex-1" title={currentPath}>
              {currentPath || '（根目录 / 选择盘符）'}
            </span>
          </div>

          {/* Entries list */}
          <div className="max-h-72 overflow-y-auto border border-gray-100 dark:border-gray-800 rounded-lg">
            {loading ? (
              <div className="flex justify-center py-12"><Spinner size="lg" /></div>
            ) : entries.length === 0 ? (
              <p className="text-center py-8 text-xs text-gray-400">无子目录</p>
            ) : (
              <div className="divide-y divide-gray-50 dark:divide-gray-800/50">
                {entries.map((entry, i) => (
                  <button
                    key={i}
                    onClick={() => enterDir(entry)}
                    className="flex items-center gap-2 w-full px-3 py-2 text-left text-sm hover:bg-primary-50/50 dark:hover:bg-content2/30 transition-colors"
                  >
                    {entry.isDrive ? (
                      <HardDrive size={14} className="text-primary-500 flex-shrink-0" />
                    ) : (
                      <Folder size={14} className="text-amber-500 flex-shrink-0" />
                    )}
                    <span className="truncate flex-1">{entry.name}</span>
                    <ChevronRight size={12} className="text-gray-300 flex-shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="flat" onPress={onClose}>取消</Button>
          <Button color="primary" startContent={<Check size={14} />} onPress={handlePick}
            isDisabled={!currentPath}>
            选定此目录
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
