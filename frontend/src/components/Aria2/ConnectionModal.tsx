import { useState, useEffect, useRef } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import { Spinner } from '@heroui/spinner';
import toast from 'react-hot-toast';
import { ChevronDown, TestTube as Test, AlertTriangle } from 'lucide-react';
import { createConnection, updateConnection, testConnection, type Aria2Connection } from '../../store/aria2-api';

interface Props {
  isOpen: boolean;
  editing?: Aria2Connection | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function ConnectionModal({ isOpen, editing, onClose, onSaved }: Props) {
  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState('http');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('6800');
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [secretError, setSecretError] = useState('');
  const secretRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setName(editing.name);
      setProtocol(editing.protocol);
      setHost(editing.host);
      setPort(String(editing.port));
      setSecret('');
    } else {
      setName('');
      setProtocol('http');
      setHost('');
      setPort('6800');
      setSecret('');
    }
  }, [editing, isOpen]);

  const handleSave = async () => {
    if (!name.trim() || !host.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await updateConnection(editing.id, { name: name.trim(), protocol, host: host.trim(), port: parseInt(port), secret: secret || undefined });
      } else {
        await createConnection({ name: name.trim(), protocol, host: host.trim(), port: parseInt(port), secret });
      }
      onSaved();
      onClose();
    } catch { toast.error('保存失败'); }
    finally { setSaving(false); }
  };

  const handleTest = async () => {
    if (!host.trim()) return;
    setSecretError('');
    let connId = editing?.id;
    if (!connId) {
      const created = await createConnection({ name: name.trim() || 'temp', protocol, host: host.trim(), port: parseInt(port), secret });
      connId = created.id;
    } else if (secret || (editing?.secret && editing.secret !== '••••••••')) {
      await updateConnection(connId, { name: name.trim(), protocol, host: host.trim(), port: parseInt(port), secret: secret || undefined });
    }
    setTesting(true);
    try {
      const result = await testConnection(connId);
      if (result.reachable) {
        setSecretError('');
        toast.success(`连接成功！Aria2 ${result.version}`);
      } else {
        if (result.needSecret || (result.error || '').toLowerCase().includes('secret')) {
          setSecretError(result.error || '请填写 aria2 的 --rpc-secret 值');
          setTimeout(() => secretRef.current?.focus(), 100);
          toast.error('需要 RPC Secret，请在下方填写');
        } else {
          setSecretError('');
          toast.error(result.error || '连接失败');
        }
      }
    } catch { toast.error('测试失败'); }
    finally { setTesting(false); }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="md">
      <ModalContent>
        <ModalHeader>
          <h3 className="text-lg font-bold">{editing ? '编辑 Aria2 连接' : '添加 Aria2 RPC 连接'}</h3>
        </ModalHeader>
        <ModalBody className="space-y-3">
          <Input size="sm" label="连接名称" placeholder="我的 NAS Aria2" value={name} onChange={e => setName(e.target.value)} />
          <div className="flex gap-2">
            <Dropdown>
              <DropdownTrigger>
                <Button size="sm" variant="flat" className="w-24">{protocol.toUpperCase()} <ChevronDown size={12} /></Button>
              </DropdownTrigger>
              <DropdownMenu selectionMode="single" selectedKeys={new Set([protocol])}
                onSelectionChange={keys => setProtocol([...(keys as Set<string>)][0] || 'http')}>
                <DropdownItem key="http">HTTP</DropdownItem>
                <DropdownItem key="https">HTTPS</DropdownItem>
              </DropdownMenu>
            </Dropdown>
            <Input size="sm" label="主机" placeholder="192.168.1.100" value={host} onChange={e => setHost(e.target.value)} className="flex-1" />
            <Input size="sm" label="端口" value={port} onChange={e => setPort(e.target.value)} className="w-20" />
          </div>
          <Input size="sm" ref={secretRef} label="RPC Secret（配了 --rpc-secret 时必填）" placeholder="aria2 --rpc-secret 设置的值" value={secret}
            onChange={e => { setSecret(e.target.value); setSecretError(''); }}
            isInvalid={!!secretError}
            errorMessage={secretError || undefined} />
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="flat" startContent={testing ? <Spinner size="sm" /> : <Test size={14} />}
            onPress={handleTest} isDisabled={testing || !host.trim()}>{testing ? '测试中' : '测试连接'}</Button>
          <Button color="primary" onPress={handleSave} isDisabled={saving || !name.trim() || !host.trim()}
            startContent={saving ? <Spinner size="sm" color="white" /> : null}>{saving ? '保存中' : editing ? '更新' : '添加'}</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
