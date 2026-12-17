import { useEffect, useRef, useCallback, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Card, CardBody } from '@heroui/card';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Modal, ModalBody, ModalContent, ModalHeader, ModalFooter } from '@heroui/modal';
import { Terminal as TerminalIcon, Plus, X, RefreshCw, WifiOff, Lock, KeyRound } from 'lucide-react';
import toast from 'react-hot-toast';
import '@xterm/xterm/css/xterm.css';
import { useTerminal } from '../store/terminal-store';
import { loginStorage, isStorageAuthenticated } from '../store/api';

export default function TerminalPage() {
  const {
    tabs, activeId, setActiveId, pendingClose, setPendingClose,
    newTab, requestClose, confirmClose, reconnect,
    registerContainer, unregisterContainer, ensureStarted, fitActive,
    focusActive, wsConnected, authRequired,
  } = useTerminal();

  const [storageKey, setStorageKey] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  const needsStorageUnlock = authRequired || !isStorageAuthenticated();

  useEffect(() => {
    if (!needsStorageUnlock) {
      ensureStarted();
    }
    const onResize = () => requestAnimationFrame(() => { try { fitActive(); } catch {} });
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); };
  }, [needsStorageUnlock, ensureStarted, fitActive]);

  useEffect(() => {
    if (!activeId) return;
    requestAnimationFrame(() => { try { fitActive(); focusActive(); } catch {} });
  }, [activeId, fitActive, focusActive]);

  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!storageKey.trim()) return;
    setUnlocking(true);
    setUnlockError('');
    try {
      await loginStorage(storageKey.trim());
      setStorageKey('');
      toast.success('终端权限已解锁');
      ensureStarted();
    } catch (err: any) {
      setUnlockError(err?.response?.data?.error || '存储密钥错误');
    } finally {
      setUnlocking(false);
    }
  };

  const activeTab = tabs.find(t => t.sessionId === activeId) || null;
  const anyConnected = tabs.some(t => t.status === 'attached');

  // 稳定的 ref 回调（空依赖）：避免每次渲染销毁重建 xterm 实例。
  const registerRef = useRef(registerContainer);
  registerRef.current = registerContainer;
  const unregisterRef = useRef(unregisterContainer);
  unregisterRef.current = unregisterContainer;
  const containerRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const sid = el.dataset.sessionId;
    if (!sid) return;
    registerRef.current(sid, el);
    return () => unregisterRef.current(sid);
  }, []);

  if (needsStorageUnlock) {
    return (
      <div className="max-w-7xl mx-auto space-y-4">
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-primary-900 dark:text-white flex items-center gap-2">
            <TerminalIcon size={22} /> 本机终端
          </h1>
        </motion.div>
        <Card className="max-w-md mx-auto mt-10">
          <CardBody className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/15 text-primary">
                <Lock size={22} />
              </div>
              <div>
                <h2 className="text-base font-semibold">需要存储密钥验证</h2>
                <p className="text-xs text-default-500">本机终端具有主机 Shell 权限，请输入本机存储密钥（STORAGE_KEY）解锁</p>
              </div>
            </div>
            <form onSubmit={handleUnlock} className="space-y-3">
              <Input
                type="password"
                label="存储密钥"
                placeholder="输入 STORAGE_KEY..."
                value={storageKey}
                onValueChange={(v) => { setStorageKey(v); setUnlockError(''); }}
                startContent={<KeyRound size={16} className="text-default-400" />}
                isInvalid={!!unlockError}
                errorMessage={unlockError}
                autoFocus
              />
              <Button type="submit" color="primary" fullWidth isLoading={unlocking} isDisabled={!storageKey.trim()}>
                解锁终端
              </Button>
            </form>
            <p className="text-[11px] text-default-400">
              提示：存储密钥位于启动控制台日志或 <code>backend/data/.storage_key</code>，在「本地设备 → 存储浏览」中解锁后也会自动同步。
            </p>
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-3">
      <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-primary-900 dark:text-white flex items-center gap-2">
          <TerminalIcon size={22} /> 本机终端
        </h1>
        <div className="flex items-center gap-2">
          {anyConnected ? (
            <><span className="w-2 h-2 rounded-full bg-green-400" /><span className="text-xs text-gray-400">{tabs.length} 个会话</span></>
          ) : (
            <Button size="sm" variant="flat" color="primary" onPress={reconnect} startContent={<RefreshCw size={14} />}>重连</Button>
          )}
        </div>
      </motion.div>

      <Card className="bg-[#0d1117] border border-white/5 overflow-hidden">
        <CardBody className="p-0">
          <div className="flex items-stretch border-b border-white/10 bg-[#161b22] overflow-x-auto">
            <AnimatePresence>
              {tabs.map(tab => (
                <motion.div
                  key={tab.sessionId}
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: 'auto' }}
                  exit={{ opacity: 0, width: 0 }}
                  onClick={() => setActiveId(tab.sessionId)}
                  className={`group flex items-center gap-2 px-3 h-9 cursor-pointer whitespace-nowrap border-r border-white/10 text-sm select-none ${
                    activeId === tab.sessionId ? 'bg-[#0d1117] text-white' : 'text-gray-400 hover:text-gray-200 hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${tab.status === 'attached' ? 'bg-green-400' : tab.status === 'connecting' ? 'bg-yellow-400' : 'bg-red-400'}`} />
                    {tab.name}
                  </span>
                  <button
                    onClick={(e) => { e.stopPropagation(); requestClose(tab.sessionId); }}
                    className="opacity-50 hover:opacity-100 hover:text-red-400 transition"
                  >
                    <X size={13} />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
            <button onClick={newTab} className="px-3 h-9 text-gray-400 hover:text-white hover:bg-white/5 flex items-center" title="新建终端">
              <Plus size={16} />
            </button>
          </div>

          <div className="relative" style={{ height: 'calc(100vh - 200px)', minHeight: 360 }}>
            {tabs.length > 0 && !wsConnected && (
              <div className="absolute top-0 left-0 right-0 z-20 bg-red-900/80 text-red-200 text-xs px-4 py-2 flex items-center justify-between">
                <span className="flex items-center gap-2"><WifiOff size={12} />终端连接已断开</span>
                <Button size="sm" color="danger" variant="flat" onPress={reconnect} className="h-6 text-xs">重连</Button>
              </div>
            )}
            {tabs.length === 0 && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-600 text-sm gap-3 select-none">
                <WifiOff size={28} />
                <span>未连接，点击右上角「重连」</span>
              </div>
            )}
            {tabs.map(tab => (
              <div
                key={tab.sessionId}
                data-session-id={tab.sessionId}
                ref={containerRef}
                onClick={() => focusActive()}
                style={{ position: 'absolute', inset: 0, display: activeId === tab.sessionId ? 'block' : 'none', cursor: 'text' }}
              />
            ))}
            {activeTab && activeTab.status === 'error' && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-red-400 pointer-events-none">
                {activeTab.statusMsg}
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      <Modal isOpen={pendingClose !== null} onClose={() => setPendingClose(null)} size="sm">
        <ModalContent>
          <ModalHeader>关闭终端</ModalHeader>
          <ModalBody>
            <p className="text-sm text-gray-300">关闭此终端标签？</p>
            <ul className="text-xs text-gray-500 space-y-1 mt-1">
              <li>• <b className="text-red-400">彻底关闭</b>：终止后台进程，不可恢复</li>
              <li>• <b className="text-yellow-400">后台保留</b>：仅移除标签，进程继续运行，可重新连入</li>
            </ul>
          </ModalBody>
          <ModalFooter>
            <Button size="sm" variant="light" onPress={() => confirmClose('cancel')}>取消</Button>
            <Button size="sm" color="warning" variant="flat" onPress={() => confirmClose('detach')}>后台保留</Button>
            <Button size="sm" color="danger" variant="flat" onPress={() => confirmClose('kill')}>彻底关闭</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
