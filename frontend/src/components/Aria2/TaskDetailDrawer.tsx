import { useState, useEffect } from 'react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Tabs, Tab } from '@heroui/tabs';
import { Input } from '@heroui/input';
import { Tooltip } from '@heroui/tooltip';
import { motion, AnimatePresence } from 'motion/react';
import { X, File, Users, Server, Settings, Save, Link, Plus, Trash2, ShieldCheck, Gauge } from 'lucide-react';
import toast from 'react-hot-toast';
import { tellStatus, getFiles, getPeers, getServers, getOption, changeOption, getUris, changeUri, saveSession, removeDownloadResult, unpauseTask, formatBytes, formatEta, formatRatio } from '../../store/aria2-api';

interface Props {
  visible: boolean;
  connId: number;
  gid: string;
  onClose: () => void;
  onRemoved?: () => void;
}

export default function TaskDetailDrawer({ visible, connId, gid, onClose, onRemoved }: Props) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [peers, setPeers] = useState<any[]>([]);
  const [servers, setServers] = useState<any[]>([]);
  const [uris, setUris] = useState<any[]>([]);
  const [options, setOptions] = useState<Record<string, any> | null>(null);
  const [editOptions, setEditOptions] = useState<Record<string, string>>({});
  const [savingOpts, setSavingOpts] = useState(false);
  const [togglingFile, setTogglingFile] = useState(false);
  const [newUri, setNewUri] = useState('');
  const [addingUri, setAddingUri] = useState(false);
  const [removingUriIdx, setRemovingUriIdx] = useState<number | null>(null);
  const [quickDlLimit, setQuickDlLimit] = useState('');
  const [quickUlLimit, setQuickUlLimit] = useState('');
  const [savingQuickLimit, setSavingQuickLimit] = useState(false);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);

  const isBT = !!(status?.bittorrent && Object.keys(status.bittorrent).length > 0);

  const toggleFileSelect = async (fileIndex: number, currentSelected: boolean) => {
    if (!status?.gid) return;
    setTogglingFile(true);
    try {
      const selectedIdx: number[] = [];
      files.forEach((f: any, i: number) => {
        const idx = i + 1;
        if (i === fileIndex) {
          if (!currentSelected) selectedIdx.push(idx);
        } else if (f.selected === 'true') {
          selectedIdx.push(idx);
        }
      });
      const newVal = selectedIdx.join(',');
      await changeOption(connId, status.gid, { 'select-file': newVal });
      setFiles(prev => prev.map((f, i) => i === fileIndex ? { ...f, selected: !currentSelected ? 'true' : 'false' } : f));
      toast.success(currentSelected ? '已取消勾选' : '已勾选');
    } catch { toast.error('勾选失败（仅 BT 任务支持文件级勾选）'); }
    finally { setTogglingFile(false); }
  };

  useEffect(() => {
    if (!visible || !gid) return;
    setLoading(true);
    Promise.all([
      tellStatus(connId, gid),
      getFiles(connId, gid),
      getPeers(connId, gid),
      getServers(connId, gid),
      getOption(connId, gid),
      getUris(connId, gid).catch(() => []),
    ]).then(([s, f, p, sv, o, u]) => {
      setStatus(s);
      setFiles(Array.isArray(f) ? f : []);
      setPeers(Array.isArray(p) ? p : []);
      setServers(Array.isArray(sv) ? sv : []);
      setOptions(o || {});
      setUris(Array.isArray(u) ? u : []);
      setEditOptions({});
      setQuickDlLimit(String(o?.['max-download-limit'] || '0'));
      setQuickUlLimit(String(o?.['max-upload-limit'] || '0'));
    }).catch(() => { toast.error('加载任务详情失败'); })
      .finally(() => setLoading(false));
  }, [visible, gid, connId]);

  const handleChangeOption = async (key: string, value: string) => {
    if (!status?.gid) return;
    setSavingOpts(true);
    try {
      const val = value === 'true' ? true : value === 'false' ? false : isNaN(Number(value)) ? value : Number(value);
      await changeOption(connId, status.gid, { [key]: val });
      toast.success(`${key} 已更新`);
      setOptions(prev => ({ ...prev, [key]: val }));
      setEditOptions(prev => { const n = { ...prev }; delete n[key]; return n; });
    } catch { toast.error('更新选项失败'); }
    finally { setSavingOpts(false); }
  };

  const handleRemoveResult = async () => {
    try {
      await removeDownloadResult(connId, gid);
      toast.success('已删除结果记录');
      onClose();
      onRemoved?.();
    } catch { toast.error('删除失败'); }
  };

  const handleSaveSession = async () => {
    try {
      await saveSession(connId);
      toast.success('会话已保存');
    } catch { toast.error('保存会话失败'); }
  };

  const handleAddUri = async () => {
    if (!status?.gid || !newUri.trim()) return;
    setAddingUri(true);
    try {
      const result = await changeUri(connId, status.gid, 1, [], [newUri.trim()]);
      const added = Array.isArray(result) ? result[0]?.[0] : result;
      if (added >= 0 || added === undefined) {
        setUris(prev => [...prev, { uri: newUri.trim(), status: 'waiting' }]);
        setNewUri('');
        toast.success('URI 已添加');
      } else {
        toast.error('添加 URI 失败');
      }
    } catch { toast.error('添加 URI 失败'); }
    finally { setAddingUri(false); }
  };

  const handleRemoveUri = async (idx: number, uri: string) => {
    if (!status?.gid) return;
    setRemovingUriIdx(idx);
    try {
      const result = await changeUri(connId, status.gid, 1, [uri], []);
      const removed = Array.isArray(result) ? result[0]?.[1] : result;
      if (removed >= 0 || removed === undefined) {
        setUris(prev => prev.filter((_, i) => i !== idx));
        toast.success('URI 已删除');
      } else {
        toast.error('删除 URI 失败');
      }
    } catch { toast.error('删除 URI 失败'); }
    finally { setRemovingUriIdx(null); }
  };

  const handleSaveQuickLimit = async () => {
    if (!status?.gid) return;
    setSavingQuickLimit(true);
    try {
      const changes: Record<string, string> = {};
      if (quickDlLimit !== String(options?.['max-download-limit'] || '0')) changes['max-download-limit'] = quickDlLimit || '0';
      if (quickUlLimit !== String(options?.['max-upload-limit'] || '0')) changes['max-upload-limit'] = quickUlLimit || '0';
      if (Object.keys(changes).length === 0) { setSavingQuickLimit(false); return; }
      await changeOption(connId, status.gid, changes);
      setOptions(prev => ({ ...prev, ...changes }));
      toast.success('任务限速已更新');
    } catch { toast.error('更新限速失败'); }
    finally { setSavingQuickLimit(false); }
  };

  const handleCheckIntegrity = async () => {
    if (!status?.gid) return;
    setCheckingIntegrity(true);
    try {
      await changeOption(connId, status.gid, { 'check-integrity': 'true' });
      await unpauseTask(connId, status.gid);
      toast.success('已触发完整性校验');
    } catch { toast.error('校验失败'); }
    finally { setCheckingIntegrity(false); }
  };

  if (!visible) return null;

  const bt = status?.bittorrent || {};
  const statLabel = status?.status === 'active' ? '下载中' : status?.status === 'paused' ? '已暂停' : status?.status === 'waiting' ? '等待中' : status?.status === 'complete' ? '已完成' : status?.status === 'error' ? '错误' : status?.status || '未知';
  const progress = status ? (parseInt(status.completedLength || 0) / Math.max(1, parseInt(status.totalLength || 1)) * 100) : 0;

  return (
    <AnimatePresence>
      <motion.div initial={{ x: 400 }} animate={{ x: 0 }} exit={{ x: 400 }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        className="fixed right-0 top-0 h-full w-[440px] bg-white dark:bg-content1 shadow-2xl border-l border-primary-200/30 dark:border-content2 z-50 flex flex-col"
      >
        <div className="flex items-center justify-between p-4 border-b border-primary-200/20">
          <div className="flex items-center gap-2 min-w-0">
            <File size={18} className="text-primary-600 flex-shrink-0" />
            <h3 className="text-sm font-bold truncate">{status?.files?.[0]?.path?.split('/')?.pop() || gid}</h3>
          </div>
          <Button isIconOnly size="sm" variant="light" onPress={onClose}><X size={18} /></Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-16"><Spinner size="lg" /></div>
          ) : status ? (
            <div className="p-4 space-y-4">
              {/* 大进度条 + 状态总览 */}
              <div className="bg-gradient-to-br from-primary-50 to-primary-100/40 dark:from-primary-900/20 dark:to-background rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <Chip size="sm" variant="flat" color={status.status === 'active' ? 'success' : status.status === 'error' ? 'danger' : status.status === 'complete' ? 'primary' : 'default'}>
                    {statLabel}
                  </Chip>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-mono font-bold text-primary-600">{progress.toFixed(2)}%</span>
                    {status.status === 'active' && parseInt(status.downloadSpeed || 0) > 0 && (
                      <span className="text-gray-400">ETA {formatEta((parseInt(status.totalLength || 0) - parseInt(status.completedLength || 0)) / parseInt(status.downloadSpeed || 1))}</span>
                    )}
                  </div>
                </div>
                <div className="w-full bg-white/60 dark:bg-background/60 rounded-full h-3 overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }} animate={{ width: `${Math.min(100, progress)}%` }}
                    transition={{ duration: 0.5 }}
                    className="h-3 rounded-full"
                    style={{
                      background: status.status === 'error' ? '#ef4444'
                        : status.status === 'complete' ? 'linear-gradient(90deg, #3b82f6, #6366f1)'
                        : 'linear-gradient(90deg, #16a34a, #22c55e, #4ade80)',
                    }}
                  />
                </div>
                <div className="grid grid-cols-4 gap-2 text-xs">
                  <div><p className="text-gray-400">已下载</p><p className="font-mono font-semibold">{formatBytes(parseInt(status.completedLength || 0))}</p></div>
                  <div><p className="text-gray-400">总大小</p><p className="font-mono font-semibold">{formatBytes(parseInt(status.totalLength || 0))}</p></div>
                  <div><p className="text-gray-400">↑速度</p><p className="font-mono font-semibold text-blue-600">{formatBytes(parseInt(status.uploadSpeed || 0))}/s</p></div>
                  <div><p className="text-gray-400">↓速度</p><p className="font-mono font-semibold text-green-600">{formatBytes(parseInt(status.downloadSpeed || 0))}/s</p></div>
                </div>
                <div className="grid grid-cols-4 gap-2 text-xs pt-2 border-t border-primary-200/20">
                  <div><p className="text-gray-400">已上传</p><p className="font-mono">{formatBytes(parseInt(status.uploadLength || 0))}</p></div>
                  <div><p className="text-gray-400">比率</p><p className="font-mono">{formatRatio(parseInt(status.uploadLength || 0), parseInt(status.completedLength || 0))}</p></div>
                  <div><p className="text-gray-400">连接数</p><p className="font-mono">{status.connections || 0}</p></div>
                  <div><p className="text-gray-400">分块</p><p className="font-mono">{status.numPieces || 0}</p></div>
                </div>
              </div>

              {status.status === 'error' && (
                <div className="bg-red-50 dark:bg-red-900/10 border border-red-200/20 rounded-lg p-3 space-y-1">
                  <p className="text-xs font-semibold text-red-600">任务错误 (code: {status.errorCode})</p>
                  <p className="text-xs text-red-600 break-all">{status.errorMessage || '未知错误'}</p>
                </div>
              )}

              {status.verifyIntegrityPending === 'true' && (
                <Chip size="sm" variant="flat" color="warning" className="text-xs">校验中...</Chip>
              )}

              {/* 快捷操作行 */}
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" variant="flat" startContent={<Save size={12} />} onPress={handleSaveSession}>保存会话</Button>
                <Tooltip content="触发完整性校验" delay={300}>
                  <Button size="sm" variant="flat" color="secondary" startContent={<ShieldCheck size={12} />}
                    isDisabled={checkingIntegrity} onPress={handleCheckIntegrity}>
                    {checkingIntegrity ? '校验中...' : '校验完整性'}
                  </Button>
                </Tooltip>
                {status.status !== 'active' && (
                  <Button size="sm" variant="flat" color="danger" startContent={<X size={12} />} onPress={handleRemoveResult}>删除结果记录</Button>
                )}
              </div>

              {/* 单任务限速快捷调整 */}
              <div className="bg-gray-50/70 dark:bg-background/50 rounded-lg p-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5"><Gauge size={12} className="text-primary-600" />单任务限速</p>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-gray-400 w-12">↓下载</span>
                  <Input size="sm" className="w-32 h-7 text-xs font-mono" value={quickDlLimit}
                    onChange={e => setQuickDlLimit(e.target.value)}
                    placeholder="0 (如 1M, 500K)" />
                  <span className="text-gray-400 w-12">↑上传</span>
                  <Input size="sm" className="w-32 h-7 text-xs font-mono" value={quickUlLimit}
                    onChange={e => setQuickUlLimit(e.target.value)}
                    placeholder="0 (如 1M, 500K)" />
                  <Button size="sm" variant="flat" color="primary" isDisabled={savingQuickLimit} onPress={handleSaveQuickLimit}>
                    {savingQuickLimit ? <Spinner size="sm" /> : '应用'}
                  </Button>
                </div>
              </div>

              {bt.infoHash && (
                <div className="bg-blue-50/50 dark:bg-blue-900/10 rounded-lg p-3 space-y-1 text-xs">
                  <div className="flex justify-between"><span className="text-gray-400">InfoHash</span><span className="font-mono text-blue-600 truncate max-w-[220px]">{bt.infoHash}</span></div>
                  <div className="flex justify-between"><span className="text-gray-400">PieceLength</span><span className="font-mono">{formatBytes(parseInt(status.pieceLength || 0))}</span></div>
                  <div className="flex justify-between"><span className="text-gray-400">Pieces</span><span className="font-mono">{status.numPieces}</span></div>
                  <div className="flex justify-between"><span className="text-gray-400">Mode</span><span className="font-mono">{bt.mode || 'single'}</span></div>
                  {bt.comment && <div className="flex justify-between"><span className="text-gray-400">Comment</span><span className="truncate max-w-[220px]">{bt.comment}</span></div>}
                  {bt.creationDate && <div className="flex justify-between"><span className="text-gray-400">Created</span><span>{new Date(parseInt(bt.creationDate) * 1000).toLocaleString()}</span></div>}
                </div>
              )}

              <Tabs size="sm" variant="underlined" color="primary">
                <Tab key="files" title={`文件 (${files.length})`}>
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {files.map((f: any, i: number) => (
                      <div key={i} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-background/50 rounded px-2 py-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          {isBT && (
                            <input type="checkbox" disabled={togglingFile}
                              checked={f.selected === 'true'}
                              onChange={() => toggleFileSelect(i, f.selected === 'true')}
                              className="w-3.5 h-3.5 rounded cursor-pointer flex-shrink-0" />
                          )}
                          <span className="truncate max-w-[240px]">{f.path.split('/').pop()}</span>
                        </div>
                        <span className="text-gray-400 font-mono ml-2 flex-shrink-0">{formatBytes(parseInt(f.length || 0))} {f.selected === 'true' ? '✅' : isBT ? '⬜' : ''}</span>
                      </div>
                    ))}
                  </div>
                </Tab>
                <Tab key="uris" title={`URIs (${uris.length})`}>
                  <div className="space-y-1 max-h-56 overflow-y-auto">
                    {uris.length === 0 ? (
                      <p className="text-center py-4 text-xs text-gray-400">无 URI（可能是 BT 或 Metalink 任务）</p>
                    ) : uris.map((u: any, i: number) => (
                      <div key={i} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-background/50 rounded px-2 py-1.5 gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <Chip size="sm" variant="flat" color={u.status === 'used' ? 'success' : 'default'} className="text-[9px] h-4 flex-shrink-0">{u.status}</Chip>
                          <span className="font-mono text-gray-500 truncate">{u.uri}</span>
                        </div>
                        <Button isIconOnly size="sm" variant="light" color="danger"
                          isDisabled={removingUriIdx === i}
                          onPress={() => handleRemoveUri(i, u.uri)}
                          className="flex-shrink-0 h-5 w-5 min-w-0">
                          {removingUriIdx === i ? <Spinner size="sm" /> : <Trash2 size={10} />}
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-1 mt-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <Input size="sm" placeholder="添加新 URI (http/https/ftp)" value={newUri}
                      onChange={e => setNewUri(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleAddUri(); }}
                      className="flex-1" />
                    <Button size="sm" color="primary" isDisabled={addingUri || !newUri.trim()} onPress={handleAddUri}
                      startContent={addingUri ? <Spinner size="sm" color="white" /> : <Plus size={12} />}>
                      添加
                    </Button>
                  </div>
                </Tab>
                <Tab key="peers" title={`Peers (${peers.length})`}>
                  <div className="space-y-1 max-h-56 overflow-y-auto">
                    {peers.length === 0 ? (
                      <p className="text-center py-4 text-xs text-gray-400">无 Peer（非 BT 任务或未连接）</p>
                    ) : peers.map((p: any, i: number) => (
                      <div key={i} className="text-xs bg-gray-50 dark:bg-background/50 rounded px-2 py-1.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-gray-500">{p.ip}:{p.port}</span>
                          <div className="flex gap-2 text-gray-400">
                            <span className="text-blue-600">{formatBytes(parseInt(p.uploadSpeed || 0))}/s ↑</span>
                            <span className="text-green-600">{formatBytes(parseInt(p.downloadSpeed || 0))}/s ↓</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap text-[9px] text-gray-400">
                          {p.seeder === 'true' && <Chip size="sm" variant="flat" color="primary" className="h-3.5">seeder</Chip>}
                          {p.snubbed === 'true' && <Chip size="sm" variant="flat" color="warning" className="h-3.5">snubbed</Chip>}
                          {p.amChoking === 'true' && <span title="本端对其阻塞">🔇本阻塞</span>}
                          {p.peerChoking === 'true' && <span title="对端阻塞本端">🔇对阻塞</span>}
                          {p.bitfield && <span className="font-mono text-[8px]" title="分块位图">BitFields: {p.bitfield.slice(0, 32)}{p.bitfield.length > 32 ? '...' : ''}</span>}
                          {p.peerId && <span className="font-mono text-[8px]" title="Peer ID">{String(p.peerId).slice(0, 8)}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </Tab>
                <Tab key="servers" title={`服务器 (${servers.length})`}>
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {servers.map((s: any, i: number) => (
                      <div key={i} className="text-xs bg-gray-50 dark:bg-background/50 rounded px-2 py-1.5 font-mono text-gray-500 truncate">
                        {s.uri?.slice(0, 100)}
                      </div>
                    ))}
                  </div>
                </Tab>
                <Tab key="options" title="选项">
                  {options && (
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {Object.entries(options).filter(([k]) => !['gid','followedBy','belongsTo','files','bittorrent','infoHash'].includes(k) || ['max-download-limit','max-upload-limit','split','dir','out','select-file','seed-time','seed-ratio'].includes(k)).map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-background/50 rounded px-2 py-1.5">
                          <span className="font-mono text-gray-500 truncate max-w-[160px]">{k}</span>
                          <div className="flex items-center gap-1">
                            {editOptions[k] !== undefined ? (
                              <>
                                <Input size="sm" className="w-24 h-6 text-xs" value={editOptions[k]}
                                  onChange={e => setEditOptions(prev => ({ ...prev, [k]: e.target.value }))} />
                                <Button size="sm" variant="flat" isIconOnly className="w-6 h-6 min-w-0"
                                  isDisabled={savingOpts} onPress={() => handleChangeOption(k, editOptions[k])}>
                                  <Save size={10} />
                                </Button>
                              </>
                            ) : (
                              <>
                                <span className="text-gray-600">{String(v)}</span>
                                <Button size="sm" variant="light" className="text-[9px] h-4 min-w-0 px-0.5"
                                  onPress={() => setEditOptions(prev => ({ ...prev, [k]: String(v) }))}>编辑</Button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Tab>
              </Tabs>
            </div>
          ) : (
            <p className="text-center py-16 text-gray-400 text-sm">无法加载任务详情</p>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
