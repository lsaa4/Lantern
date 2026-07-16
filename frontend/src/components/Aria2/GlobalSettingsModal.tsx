import { useState, useEffect } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Spinner } from '@heroui/spinner';
import { Tabs, Tab } from '@heroui/tabs';
import { Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { getGlobalOption, changeGlobalOption } from '../../store/aria2-api';

interface Props {
  isOpen: boolean;
  connId: number;
  onClose: () => void;
}

function classifyOptions(opts: Record<string, any>): Record<string, Record<string, any>> {
  const groups: Record<string, Record<string, any>> = {
    '基本': {}, 'HTTP': {}, 'FTP': {}, 'BitTorrent': {},
    'Metalink': {}, 'RPC': {}, 'Hook': {}, '校验': {}, '实验性': {}, '其他': {},
  };
  const G = groups;
  for (const [k, v] of Object.entries(opts)) {
    const l = k.toLowerCase();
    if (l.startsWith('http-') || ['user-agent', 'header', 'referer', 'no-cookies', 'save-cookies', 'load-cookies', 'enable-http-pipelining', 'lowest-speed-limit'].includes(k)) G['HTTP'][k] = v;
    else if (l.startsWith('ftp-')) G['FTP'][k] = v;
    else if (l.startsWith('bt-') || l.startsWith('seed-') || l.startsWith('dht-') || l.startsWith('bittorrent') || ['enable-dht', 'enable-dht6', 'listen-port', 'follow-torrent', 'select-file', 'bt-tracker', 'bt-tracker-interval', 'max-overall-download-limit', 'max-download-limit', 'max-overall-upload-limit', 'max-upload-limit'].includes(k)) G['BitTorrent'][k] = v;
    else if (l.startsWith('metalink-')) G['Metalink'][k] = v;
    else if (l.startsWith('rpc-') || ['pause', 'pause-metadata'].includes(k)) G['RPC'][k] = v;
    else if (l.startsWith('on-')) G['Hook'][k] = v;
    else if (l.startsWith('checksum') || l.startsWith('hash') || ['check-integrity', 'realtime-chunk-checksum'].includes(k)) G['校验'][k] = v;
    else if (l.startsWith('enable-mmap') || l.startsWith('experimental')) G['实验性'][k] = v;
    else G['基本'][k] = v;
  }
  return Object.fromEntries(Object.entries(G).filter(([, o]) => Object.keys(o).length > 0));
}

export default function GlobalSettingsModal({ isOpen, connId, onClose }: Props) {
  const [options, setOptions] = useState<Record<string, any> | null>(null);
  const [groups, setGroups] = useState<Record<string, Record<string, any>>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setSearch('');
    getGlobalOption(connId).then(opts => {
      setOptions(opts || {});
      setGroups(classifyOptions(opts || {}));
      setEdits({});
    }).catch(() => toast.error('无法获取全局设置'))
      .finally(() => setLoading(false));
  }, [isOpen, connId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const changes: Record<string, any> = {};
      for (const [k, v] of Object.entries(edits)) {
        changes[k] = v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v);
      }
      if (Object.keys(changes).length === 0) { onClose(); return; }
      await changeGlobalOption(connId, changes);
      toast.success('全局设置已保存');
      setEdits({});
      onClose();
    } catch { toast.error('保存全局设置失败'); }
    finally { setSaving(false); }
  };

  const groupKeys = Object.keys(groups);
  const searchLower = search.toLowerCase();

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="4xl" className="max-h-[85vh]">
      <ModalContent>
        <ModalHeader><h3 className="text-lg font-bold">Aria2 全局设置</h3></ModalHeader>
        <ModalBody className="overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-10"><Spinner size="lg" /></div>
          ) : groupKeys.length > 0 ? (
            <div className="space-y-3">
              <Input size="sm" placeholder="搜索选项..." startContent={<Search size={14} className="text-gray-400" />}
                value={search} onChange={e => setSearch(e.target.value)} />
              {search ? (
                <div className="space-y-1.5">
                  {groupKeys.map(g => {
                    const filtered = Object.entries(groups[g]).filter(([k]) => k.toLowerCase().includes(searchLower));
                    if (!filtered.length) return null;
                    return (
                      <div key={g}>
                        <p className="text-xs font-semibold text-gray-500 mb-1">{g}</p>
                        {filtered.map(([k, v]) => (
                          <div key={k} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-background/50 rounded px-3 py-1.5">
                            <span className="font-mono text-gray-500 truncate max-w-[180px]" title={k}>{k}</span>
                            <Input size="sm" className="w-32 h-6 text-xs"
                              value={edits[k] !== undefined ? edits[k] : String(v ?? '')}
                              onChange={e => setEdits(prev => ({ ...prev, [k]: e.target.value }))} />
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <Tabs variant="underlined" color="primary" size="sm">
                  {groupKeys.map(g => (
                    <Tab key={g} title={`${g} (${Object.keys(groups[g]).length})`}>
                      <div className="space-y-1 mt-2">
                        {Object.entries(groups[g]).map(([k, v]) => (
                          <div key={k} className="flex items-center justify-between text-xs bg-gray-50 dark:bg-background/50 rounded px-3 py-1.5">
                            <span className="font-mono text-gray-500 truncate max-w-[200px]" title={k}>{k}</span>
                            <Input size="sm" className="w-36 h-6 text-xs"
                              value={edits[k] !== undefined ? edits[k] : String(v ?? '')}
                              onChange={e => setEdits(prev => ({ ...prev, [k]: e.target.value }))} />
                          </div>
                        ))}
                      </div>
                    </Tab>
                  ))}
                </Tabs>
              )}
            </div>
          ) : (
            <p className="text-center py-10 text-gray-400">无法获取设置</p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="flat" onPress={onClose}>取消</Button>
          <Button color="primary" onPress={handleSave} isDisabled={saving || Object.keys(edits).length === 0}
            startContent={saving ? <Spinner size="sm" color="white" /> : null}>{saving ? '保存中' : '保存设置'}</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
