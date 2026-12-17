import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import toast from 'react-hot-toast';
import {
  ArrowLeft, ExternalLink, Copy, Check, Plus,
  Pencil, Trash2, Server, Activity, Monitor,
  Shield, Wifi, HardDrive, Box,
  FolderOpen, Download, Play, Zap, Code,
} from 'lucide-react';
import { useT } from '../store/i18n';
import ServiceIframeView from '../components/ServiceIframeView';
import ApiDebugger from '../components/ApiDebugger';
import {
  fetchCustomServices, createCustomService, updateCustomService,
  deleteCustomService, probeCustomService, type CustomService, type CustomServicePayload,
} from '../store/api';

const ICON_OPTIONS = [
  { key: 'server', icon: <Server size={18} />, label: 'Server' },
  { key: 'home', icon: <Monitor size={18} />, label: 'Web UI' },
  { key: 'shield', icon: <Shield size={18} />, label: 'Security' },
  { key: 'wifi', icon: <Wifi size={18} />, label: 'Network' },
  { key: 'hard-drive', icon: <HardDrive size={18} />, label: 'Storage' },
  { key: 'folder', icon: <FolderOpen size={18} />, label: 'Files' },
  { key: 'download', icon: <Download size={18} />, label: 'Download' },
  { key: 'play', icon: <Play size={18} />, label: 'Media' },
  { key: 'zap', icon: <Zap size={18} />, label: 'Tools' },
  { key: 'container', icon: <Box size={18} />, label: 'Container' },
  { key: 'code', icon: <Code size={18} />, label: 'API' },
];

const COLOR_OPTIONS = [
  '#3b82f6', '#10b981', '#6d28d9', '#ef4444', '#f59e0b',
  '#ec4899', '#14b8a6', '#6366f1', '#84cc16', '#94a3b8',
];

function ServiceCard({ svc, onOpen, onProbe, onDebug, onEdit, onDelete }: {
  svc: CustomService;
  onOpen: (svc: CustomService) => void;
  onProbe: (id: number) => void;
  onDebug: (svc: CustomService) => void;
  onEdit: (svc: CustomService) => void;
  onDelete: (id: number) => void;
}) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const iconDef = ICON_OPTIONS.find(o => o.key === svc.icon) || ICON_OPTIONS[0];
  const url = `${svc.protocol}://${svc.host}:${svc.port}${svc.base_path}`;

  const copy = () => {
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} layout>
      <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2 shadow-sm hover:shadow-md transition-all" radius="lg">
        <CardBody className="p-4 space-y-3">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ background: `${svc.color}18`, color: svc.color }}>
                {iconDef.icon}
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-sm text-primary-900 dark:text-white truncate">{svc.name}</p>
                <p className="text-[10px] text-gray-400 font-mono">{svc.host}:{svc.port}</p>
              </div>
            </div>
            <div className="flex gap-1 flex-shrink-0">
              <Tooltip content={t('custom.probe')} delay={300}>
                <Button isIconOnly size="sm" variant="light" onPress={() => onProbe(svc.id)}>
                  <Activity size={14} />
                </Button>
              </Tooltip>
              <Tooltip content={t('custom.delete')} delay={300}>
                <Button isIconOnly size="sm" variant="light" color="danger" onPress={() => onDelete(svc.id)}>
                  <Trash2 size={14} />
                </Button>
              </Tooltip>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" color="primary" variant="flat" startContent={<ExternalLink size={13} />}
              onPress={() => onOpen(svc)}>
              {t('custom.open')}
            </Button>
            <Button size="sm" variant="flat" startContent={<Code size={13} />}
              onPress={() => onDebug(svc)}>
              {t('custom.apiDebug')}
            </Button>
            <Tooltip content={t('services.openNewWindow')} delay={300}>
              <Button isIconOnly size="sm" variant="light"
                onPress={() => window.open(url, '_blank', 'noopener,noreferrer')}>
                <ExternalLink size={13} />
              </Button>
            </Tooltip>
            <Tooltip content={copied ? t('services.copied') : t('services.copy')} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={copy}>
                {copied ? <Check size={13} className="text-green-500" /> : <Copy size={13} />}
              </Button>
            </Tooltip>
            <Tooltip content={t('custom.edit')} delay={300}>
              <Button isIconOnly size="sm" variant="light" onPress={() => onEdit(svc)}>
                <Pencil size={13} />
              </Button>
            </Tooltip>
          </div>

          {svc.notes && (
            <p className="text-[10px] text-gray-400 border-t border-gray-100 dark:border-gray-800 pt-2">{svc.notes}</p>
          )}
        </CardBody>
      </Card>
    </motion.div>
  );
}

function CreateEditForm({ service, onSave, onCancel }: {
  service: CustomService | null;
  onSave: (data: CustomServicePayload) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const isEdit = !!service;
  const [name, setName] = useState(service?.name || '');
  const [protocol, setProtocol] = useState(service?.protocol || 'http');
  const [host, setHost] = useState(service?.host || '');
  const [port, setPort] = useState(String(service?.port || ''));
  const [basePath, setBasePath] = useState(service?.base_path || '/');
  const [icon, setIcon] = useState(service?.icon || 'server');
  const [color, setColor] = useState(service?.color || '#3b82f6');
  const [apiPaths, setApiPaths] = useState(() => {
    try { return (JSON.parse(service?.api_paths || '[]') as string[]).join(', '); } catch { return ''; }
  });
  const [apiMethods, setApiMethods] = useState(service?.api_methods || 'GET,POST');
  const [notes, setNotes] = useState(service?.notes || '');

  const handleSave = () => {
    if (!name.trim() || !host.trim() || !port) return;
    onSave({
      name: name.trim(),
      protocol,
      host: host.trim(),
      port: parseInt(port),
      base_path: basePath || '/',
      icon,
      color,
      api_paths: apiPaths.split(',').map(s => s.trim()).filter(Boolean),
      api_methods: apiMethods,
      notes,
    });
  };

  return (
    <Card className="bg-white/80 dark:bg-content1/80 border border-primary-200/30 dark:border-content2" radius="lg">
      <CardBody className="p-5 space-y-3">
        <h3 className="font-semibold text-sm">{isEdit ? t('custom.edit') : t('custom.new')} {t('custom.title')}</h3>

        <Input size="sm" label={t('custom.name')} value={name} onChange={e => setName(e.target.value)}
          placeholder="e.g. My Dashboard" isRequired />

        <div className="grid grid-cols-3 gap-2">
          <Dropdown>
            <DropdownTrigger>
              <Button size="sm" variant="flat" className="justify-between">
                {protocol.toUpperCase()}
              </Button>
            </DropdownTrigger>
            <DropdownMenu aria-label="Protocol" selectionMode="single"
              selectedKeys={new Set([protocol])}
              onSelectionChange={keys => setProtocol([...(keys as Set<string>)][0] || 'http')}>
              <DropdownItem key="http">HTTP</DropdownItem>
              <DropdownItem key="https">HTTPS</DropdownItem>
            </DropdownMenu>
          </Dropdown>
          <Input size="sm" label={t('custom.host')} value={host} onChange={e => setHost(e.target.value)}
            placeholder="192.168.1.100" isRequired />
          <Input size="sm" label={t('custom.port')} type="number" value={port}
            onChange={e => setPort(e.target.value)}
            placeholder="80" isRequired />
        </div>

        <Input size="sm" label={t('custom.basePath')} value={basePath} onChange={e => setBasePath(e.target.value)}
          placeholder="/" />

        <div>
          <label className="text-[10px] text-gray-400 mb-1 block">{t('custom.icon') || '图标'}</label>
          <div className="flex flex-wrap gap-1">
            {ICON_OPTIONS.map(opt => (
              <button key={opt.key}
                onClick={() => setIcon(opt.key)}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${icon === opt.key ? 'ring-2 ring-primary-600' : 'hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                style={{ color: icon === opt.key ? color : undefined }}
              >
                {opt.icon}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[10px] text-gray-400 mb-1 block">{t('custom.color') || '颜色'}</label>
          <div className="flex flex-wrap gap-1.5">
            {COLOR_OPTIONS.map(c => (
              <button key={c}
                onClick={() => setColor(c)}
                className={`w-6 h-6 rounded-full transition-transform ${color === c ? 'scale-125 ring-2 ring-offset-2 ring-primary-600' : 'hover:scale-110'}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>

        <Input size="sm" label={t('custom.apiPaths')} value={apiPaths}
          onChange={e => setApiPaths(e.target.value)}
          placeholder="/api/, /admin/" />

        <Input size="sm" label={t('custom.apiMethods')} value={apiMethods}
          onChange={e => setApiMethods(e.target.value)}
          placeholder="GET,POST" />

        <Input size="sm" label={t('custom.notes')} value={notes}
          onChange={e => setNotes(e.target.value)}
          placeholder={t('custom.notesPlaceholder') || '备注...'} />

        <div className="flex gap-2">
          <Button size="sm" color="primary" onPress={handleSave}
            isDisabled={!name.trim() || !host.trim() || !port}>
            {isEdit ? t('custom.save') : t('custom.create')}
          </Button>
          <Button size="sm" variant="flat" onPress={onCancel}>{t('custom.cancel')}</Button>
        </div>
      </CardBody>
    </Card>
  );
}

export default function CustomServicesPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const [services, setServices] = useState<CustomService[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingService, setEditingService] = useState<CustomService | null>(null);
  const [probingIds, setProbingIds] = useState<Set<number>>(new Set());
  const [iframeSvc, setIframeSvc] = useState<CustomService | null>(null);
  const [debugSvc, setDebugSvc] = useState<CustomService | null>(null);

  const load = useCallback(async () => {
    try {
      setServices(await fetchCustomServices());
    } catch {
      setServices([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async (data: CustomServicePayload) => {
    try {
      await createCustomService(data);
      toast.success(t('custom.created'));
      setShowForm(false);
      load();
    } catch { toast.error(t('saveFailed')); }
  };

  const handleUpdate = async (data: CustomServicePayload) => {
    if (!editingService) return;
    try {
      await updateCustomService(editingService.id, data);
      toast.success(t('custom.updated'));
      setEditingService(null);
      load();
    } catch { toast.error(t('saveFailed')); }
  };

  const handleDelete = async (id: number) => {
    if (!confirm(`${t('confirmDelete', { ip: t('custom.title') })}？`)) return;
    try {
      await deleteCustomService(id);
      toast.success(t('custom.deleted'));
      load();
    } catch { toast.error(t('custom.deleteFailed') || '删除失败'); }
  };

  const handleProbe = async (id: number) => {
    setProbingIds(prev => new Set(prev).add(id));
    try {
      const result = await probeCustomService(id);
      if (result.reachable) {
        toast.success(`${t('custom.reachable')} - HTTP ${result.statusCode}${result.server ? ` (${result.server})` : ''}`);
      } else if (result.tcp) {
        toast.success('TCP 可达, HTTP 无响应');
      } else {
        toast.error(t('custom.notReachable'));
      }
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setProbingIds(prev => { const n = new Set(prev); n.delete(id); return n; });
    }
  };

  const getUrl = (svc: CustomService) =>
    `${svc.protocol}://${svc.host}:${svc.port}${svc.base_path}`;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Button variant="light" isIconOnly onPress={() => navigate('/tools')}>
          <ArrowLeft size={20} />
        </Button>
        <div className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg bg-tertiary/10 text-tertiary">
          <Plus size={24} />
        </div>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-primary-900 dark:text-white">{t('custom.title')}</h1>
          <p className="text-sm text-gray-400 mt-0.5">{t('custom.subtitle')}</p>
        </div>
        <Button
          size="sm"
          color="primary"
          variant="shadow"
          startContent={<Plus size={14} />}
          onPress={() => { setEditingService(null); setShowForm(!showForm); }}
          className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
        >
          {showForm ? t('custom.cancel') : t('custom.new')}
        </Button>
      </div>

      {showForm && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <CreateEditForm
            service={null}
            onSave={handleCreate}
            onCancel={() => setShowForm(false)}
          />
        </motion.div>
      )}

      {editingService && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <CreateEditForm
            key={editingService.id}
            service={editingService}
            onSave={handleUpdate}
            onCancel={() => setEditingService(null)}
          />
        </motion.div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Spinner size="lg" color="primary" />
        </div>
      ) : services.length === 0 ? (
        <Card className="bg-white/50 dark:bg-content1/50 border border-dashed border-primary-200/30 dark:border-content2" radius="lg">
          <CardBody className="py-16 text-center">
            <Server size={48} className="mx-auto mb-4 opacity-30 text-gray-400" />
            <h3 className="text-lg font-semibold text-primary-900 dark:text-white mb-2">{t('custom.noServices')}</h3>
            <p className="text-sm text-gray-400 mb-4">{t('custom.noServicesHint')}</p>
            <Button color="primary" startContent={<Plus size={16} />}
              onPress={() => setShowForm(true)}
              className="bg-gradient-to-r from-primary-400 to-primary-600 text-white">
              {t('custom.new')}
            </Button>
          </CardBody>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {services.map(svc => (
            <ServiceCard
              key={svc.id}
              svc={svc}
              onOpen={(s) => setIframeSvc(s)}
              onProbe={handleProbe}
              onDebug={(s) => setDebugSvc(s)}
              onEdit={(s) => { setShowForm(false); setEditingService(s); }}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      {iframeSvc && (
        <ServiceIframeView
          visible={true}
          url={getUrl(iframeSvc)}
          title={iframeSvc.name}
          onClose={() => setIframeSvc(null)}
        />
      )}

      {debugSvc && (
        <ApiDebugger
          serviceId={debugSvc.id}
          serviceName={debugSvc.name}
          apiPaths={(tryParse(debugSvc.api_paths) as string[]) || []}
          apiMethods={(debugSvc.api_methods || 'GET,POST').split(',').map(s => s.trim().toUpperCase())}
          onClose={() => setDebugSvc(null)}
        />
      )}
    </div>
  );
}

function tryParse(s: string): any {
  try { return JSON.parse(s); } catch { return []; }
}
