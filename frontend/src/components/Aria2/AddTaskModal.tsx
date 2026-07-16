import { useState, useRef } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Textarea } from '@heroui/input';
import { Tabs, Tab } from '@heroui/tabs';
import { Spinner } from '@heroui/spinner';
import { Upload, Link as LinkIcon, FileText, FolderOpen } from 'lucide-react';
import toast from 'react-hot-toast';
import { addUri, addTorrent, addMetalink } from '../../store/aria2-api';
import DirBrowserModal from './DirBrowserModal';

function bufToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(binary);
}

interface Props {
  isOpen: boolean;
  connId: number;
  onClose: () => void;
  onAdded: () => void;
}

export default function AddTaskModal({ isOpen, connId, onClose, onAdded }: Props) {
  const [tab, setTab] = useState('url');
  const [urlInput, setUrlInput] = useState('');
  const [dirInput, setDirInput] = useState('');
  const [outInput, setOutInput] = useState('');
  const [splitInput, setSplitInput] = useState('');
  const [metaInput, setMetaInput] = useState('');
  const [torrentFile, setTorrentFile] = useState<File | null>(null);
  const [adding, setAdding] = useState(false);
  const [showDirBrowser, setShowDirBrowser] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleAddUri = async () => {
    if (!urlInput.trim()) return;
    setAdding(true);
    try {
      const uris = urlInput.split('\n').map(s => s.trim()).filter(Boolean);
      const opts: Record<string, any> = {};
      if (dirInput) opts.dir = dirInput;
      if (outInput) opts.out = outInput;
      if (splitInput) opts.split = parseInt(splitInput);
      const gid = await addUri(connId, uris, opts);
      if (gid) {
        toast.success('任务已添加');
        setUrlInput(''); setDirInput(''); setOutInput(''); setSplitInput('');
        onAdded();
        onClose();
      } else { toast.error('添加失败'); }
    } catch { toast.error('添加失败'); }
    finally { setAdding(false); }
  };

  const handleAddTorrent = async () => {
    if (!torrentFile) return;
    setAdding(true);
    try {
      const buf = await torrentFile.arrayBuffer();
      const b64 = bufToBase64(buf);
      const opts: Record<string, any> = {};
      if (dirInput) opts.dir = dirInput;
      if (outInput) opts.out = outInput;
      if (splitInput) opts.split = parseInt(splitInput);
      const gid = await addTorrent(connId, b64, [], opts);
      if (gid) {
        toast.success('Torrent 任务已添加');
        setTorrentFile(null); setDirInput(''); setOutInput(''); setSplitInput('');
        onAdded();
        onClose();
      } else { toast.error('添加失败'); }
    } catch { toast.error('Torrent 文件解析失败'); }
    finally { setAdding(false); }
  };

  const handleAddMeta = async () => {
    if (!metaInput.trim()) return;
    setAdding(true);
    try {
      const b64 = bufToBase64(new TextEncoder().encode(metaInput).buffer as ArrayBuffer);
      const opts: Record<string, any> = {};
      if (dirInput) opts.dir = dirInput;
      const gid = await addMetalink(connId, b64, opts);
      if (gid) {
        toast.success('Metalink 任务已添加');
        setMetaInput(''); setDirInput('');
        onAdded();
        onClose();
      } else { toast.error('添加失败'); }
    } catch { toast.error('Metalink 解析失败'); }
    finally { setAdding(false); }
  };

  return (
    <>
    <Modal isOpen={isOpen} onClose={onClose} size="2xl">
      <ModalContent>
        <ModalHeader>
          <h3 className="text-lg font-bold">添加下载任务</h3>
        </ModalHeader>
        <ModalBody className="space-y-3">
          <Tabs selectedKey={tab} onSelectionChange={k => setTab(String(k))} variant="underlined" color="primary">
            <Tab key="url" title={<span className="flex items-center gap-1"><LinkIcon size={14} />URL/磁力</span>} />
            <Tab key="torrent" title={<span className="flex items-center gap-1"><Upload size={14} />Torrent</span>} />
            <Tab key="meta" title={<span className="flex items-center gap-1"><FileText size={14} />Metalink</span>} />
          </Tabs>

          {tab === 'url' && (
            <Textarea label="URL 或磁力链接（每行一个）" placeholder={`https://example.com/file.iso\nmagnet:?xt=urn:btih:...`}
              value={urlInput} onChange={e => setUrlInput(e.target.value)} minRows={3} size="sm" />
          )}
          {tab === 'torrent' && (
            <div className="space-y-2">
              {torrentFile ? (
                <div className="flex items-center justify-between bg-gray-50 dark:bg-background/50 rounded-lg px-3 py-2">
                  <span className="text-sm truncate">{torrentFile.name}</span>
                  <Button size="sm" variant="light" color="danger" onPress={() => setTorrentFile(null)}>移除</Button>
                </div>
              ) : (
                <Button fullWidth variant="flat" onPress={() => fileRef.current?.click()}
                  startContent={<Upload size={14} />}>选择 .torrent 文件</Button>
              )}
              <input type="file" ref={fileRef} className="hidden" accept=".torrent"
                onChange={e => { const f = e.target.files?.[0]; if (f) setTorrentFile(f); }} />
            </div>
          )}
          {tab === 'meta' && (
            <Textarea label="Metalink XML 内容" placeholder="<metalink>...</metalink>" value={metaInput}
              onChange={e => setMetaInput(e.target.value)} minRows={4} size="sm" />
          )}

          <div className="space-y-2">
            <div className="flex gap-2 items-end">
              <Input size="sm" label="下载目录 (可选)" placeholder="/downloads" value={dirInput}
                onChange={e => setDirInput(e.target.value)} className="flex-1" />
              <Button size="sm" variant="flat" color="primary" startContent={<FolderOpen size={14} />}
                onPress={() => setShowDirBrowser(true)}>
                浏览
              </Button>
            </div>
            <div className="flex gap-2">
              <Input size="sm" label="输出文件名 (可选)" placeholder="file.iso" value={outInput}
                onChange={e => setOutInput(e.target.value)} className="flex-1" />
              <Input size="sm" label="Split" type="number" placeholder="5" className="w-28 flex-shrink-0"
                value={splitInput} onChange={e => setSplitInput(e.target.value)} />
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="flat" onPress={onClose}>取消</Button>
          <Button color="primary" onPress={tab === 'url' ? handleAddUri : tab === 'torrent' ? handleAddTorrent : handleAddMeta}
            isDisabled={adding || (tab === 'url' && !urlInput.trim()) || (tab === 'torrent' && !torrentFile) || (tab === 'meta' && !metaInput.trim())}
            startContent={adding ? <Spinner size="sm" color="white" /> : null}>
            {adding ? '添加中' : '添加'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>

    <DirBrowserModal
      isOpen={showDirBrowser}
      onClose={() => setShowDirBrowser(false)}
      onPick={(p) => { setDirInput(p); setShowDirBrowser(false); }}
    />
    </>
  );
}
