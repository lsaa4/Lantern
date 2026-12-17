import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Tooltip } from '@heroui/tooltip';
import { Spinner } from '@heroui/spinner';
import { Input } from '@heroui/input';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import { Table, TableHeader, TableBody, TableColumn, TableRow, TableCell, getKeyValue } from '@heroui/table';
import { Card, CardBody } from '@heroui/card';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import type { Selection, SortDescriptor } from '@heroui/table';
import { Monitor, Wifi, Search, Trash2, Server, Laptop, HardDrive, Smartphone, WifiOff, Tablet, LayoutGrid, List, Columns4, Download, Copy, Check, Tag, ChevronDown, Printer, Camera, Router, Cpu, Filter, X, Square, Zap, Info, Eye, TriangleAlert, CircleCheck, Gamepad2, DoorOpen, Watch, Lightbulb, Tv, Speaker, CircleHelp } from 'lucide-react';
import { updateDevice, deleteDevice as apiDeleteDevice } from '../store/api';
import { TYPE_LABELS, OS_LABELS, OS_COLORS, detectOS, formatTime, parseTags, parsePorts, resolveDeviceIconType } from '../utils/device';
import VendorLogo from './shared/VendorLogo';
import SourceBadge from './shared/SourceBadge';
import { useT } from '../store/i18n';
import type { Device } from '../types/device';
import DeviceDetailPanel from './DeviceDetailPanel';

interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
}
const TYPE_ICONS: Record<string, React.ReactNode> = {
  desktop: <Monitor size={18} />,
  phone: <Smartphone size={18} />,
  tablet: <Tablet size={18} />,
  router: <Router size={18} />,
  server: <Server size={18} />,
  nas: <HardDrive size={18} />,
  virtual: <Cpu size={18} />,
  printer: <Printer size={18} />,
  camera: <Camera size={18} />,
  gaming: <Gamepad2 size={18} />,
  smart: <DoorOpen size={18} />,
  watch: <Watch size={18} />,
  iot: <Lightbulb size={18} />,
  tv: <Tv size={18} />,
  media: <Speaker size={18} />,
  unknown: <CircleHelp size={18} />,
};

interface Props {
  devices: Device[];
  loading: boolean;
  scanning: boolean;
  onScan: () => void;
  onRefresh: () => void;
  onDelete: (id: number, ip: string) => void;
  onUpdateNote: (id: number, note: string) => void;
  search?: string;
  onSearchChange?: (s: string) => void;
  typeFilter?: string | null;
  onTypeFilterChange?: (f: string | null) => void;
  osFilter?: string | null;
  onOsFilterChange?: (f: string | null) => void;
  statusFilter?: 'online' | 'offline' | null;
  onStatusFilterChange?: (f: 'online' | 'offline' | null) => void;
  onClearFilters?: () => void;
}

interface Filters {
  search: string;
  typeFilter: string | null;
  osFilter: string | null;
  vendorFilter: string | null;
  statusFilter: 'online' | 'offline' | null;
}

export default function DeviceList({
  devices, loading, scanning, onScan, onRefresh, onDelete, onUpdateNote,
  search: extSearch, onSearchChange,
  typeFilter: extTypeFilter, onTypeFilterChange,
  osFilter: extOsFilter, onOsFilterChange,
  statusFilter: extStatusFilter, onStatusFilterChange,
  onClearFilters,
}: Props) {
  const { t } = useT();

  const ALL_COLUMNS: ColumnDef[] = [
    { key: 'status', label: t('col.status'), defaultVisible: true },
    { key: 'icon', label: t('col.icon'), defaultVisible: true },
    { key: 'ip', label: t('col.ip'), defaultVisible: true },
    { key: 'mac', label: t('col.mac'), defaultVisible: true },
    { key: 'hostname', label: t('col.hostname'), defaultVisible: true },
    { key: 'type', label: t('col.type'), defaultVisible: true },
    { key: 'os', label: t('col.os'), defaultVisible: true },
    { key: 'ports', label: t('col.ports'), defaultVisible: false },
    { key: 'firstSeen', label: t('col.firstSeen'), defaultVisible: false },
    { key: 'lastSeen', label: t('col.lastSeen'), defaultVisible: true },
    { key: 'tags', label: t('col.tags'), defaultVisible: true },
    { key: 'actions', label: t('col.actions'), defaultVisible: true },
  ];

  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');
  const [visibleCols, setVisibleCols] = useState<Set<string>>(
    new Set(ALL_COLUMNS.filter(c => c.defaultVisible).map(c => c.key))
  );
  const [localFilters, setLocalFilters] = useState<Filters>({ search: '', typeFilter: null, osFilter: null, vendorFilter: null, statusFilter: null });
  const filters: Filters = {
    search: extSearch !== undefined ? extSearch : localFilters.search,
    typeFilter: extTypeFilter !== undefined ? extTypeFilter : localFilters.typeFilter,
    osFilter: extOsFilter !== undefined ? extOsFilter : localFilters.osFilter,
    vendorFilter: localFilters.vendorFilter,
    statusFilter: extStatusFilter !== undefined ? extStatusFilter : localFilters.statusFilter,
  };
  const updateFilters = (patch: Partial<Filters>) => {
    if ('search' in patch && onSearchChange) onSearchChange(patch.search ?? '');
    if ('typeFilter' in patch && onTypeFilterChange) onTypeFilterChange(patch.typeFilter ?? null);
    if ('osFilter' in patch && onOsFilterChange) onOsFilterChange(patch.osFilter ?? null);
    if ('statusFilter' in patch && onStatusFilterChange) onStatusFilterChange(patch.statusFilter ?? null);
    setLocalFilters(prev => ({ ...prev, ...patch }));
  };
  const resetAllFilters = () => {
    if (onClearFilters) onClearFilters();
    setLocalFilters({ search: '', typeFilter: null, osFilter: null, vendorFilter: null, statusFilter: null });
  };
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({ column: 'lastSeen', direction: 'descending' });
  const [selectedKeys, setSelectedKeys] = useState<Selection>(new Set());
  const [copiedIp, setCopiedIp] = useState<string | null>(null);
  const [newDeviceIds, setNewDeviceIds] = useState<Set<number>>(new Set());
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteText, setNoteText] = useState('');
  const [detailDevice, setDetailDevice] = useState<Device | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const prevDeviceIds = useRef<Set<number>>(new Set());
  useEffect(() => {
    const currentIds = new Set(devices.map(d => d.id));
    const trulyNew = new Set([...currentIds].filter(id => !prevDeviceIds.current.has(id)));
    if (trulyNew.size > 0) {
      setNewDeviceIds(trulyNew);
      const timer = setTimeout(() => setNewDeviceIds(new Set()), 3000);
      prevDeviceIds.current = currentIds;
      return () => clearTimeout(timer);
    }
    prevDeviceIds.current = currentIds;
  }, [devices]);

  const processedDevices = useMemo(() => {
    let result = [...devices];

    if (filters.search) {
      const s = filters.search.toLowerCase();
      result = result.filter(d =>
        d.ip.includes(s) ||
        d.mac?.toLowerCase().includes(s) ||
        d.hostname?.toLowerCase().includes(s) ||
        d.vendor?.toLowerCase().includes(s) ||
        d.custom_name?.toLowerCase().includes(s) ||
        d.notes?.toLowerCase().includes(s) ||
        parseTags(d.tags).some(t => t.toLowerCase().includes(s))
      );
    }
    if (filters.typeFilter) result = result.filter(d => d.device_type === filters.typeFilter);
    if (filters.osFilter) {
      result = result.filter(d => (d.os || detectOS(d.custom_vendor || d.vendor || '', d.device_type)) === filters.osFilter);
    }
    if (filters.vendorFilter) {
      result = result.filter(d => (d.vendor || '').toLowerCase() === filters.vendorFilter!.toLowerCase());
    }
    if (filters.statusFilter === 'online') result = result.filter(d => d.is_online);
    if (filters.statusFilter === 'offline') result = result.filter(d => !d.is_online);

    const { column, direction } = sortDescriptor;
    if (column) {
      const colKey = column === 'lastSeen' ? 'last_seen' : column === 'firstSeen' ? 'first_seen' : String(column);
      result.sort((a: any, b: any) => {
        if (colKey === 'ip') {
          const toNum = (ip: string) => {
            const parts = String(ip || '').split('.').map(Number);
            if (parts.length === 4 && parts.every(n => Number.isFinite(n))) {
              return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
            }
            return 0;
          };
          const cmp = toNum(a.ip) - toNum(b.ip);
          return direction === 'descending' ? -cmp : cmp;
        }
        const va = a[colKey] ?? '';
        const vb = b[colKey] ?? '';
        const cmp = va < vb ? -1 : va > vb ? 1 : 0;
        return direction === 'descending' ? -cmp : cmp;
      });
    }

    return result;
  }, [devices, filters, sortDescriptor]);

  const uniqueVendors = useMemo(() => [...new Set(devices.map(d => d.vendor).filter(Boolean))].sort(), [devices]);
  const uniqueTypes = useMemo(() => [...new Set(devices.map(d => d.device_type).filter(Boolean))].sort(), [devices]);

  const hasFilters = !!(filters.search || filters.typeFilter || filters.osFilter || filters.vendorFilter || filters.statusFilter);

  const toggleColumn = (key: string) => {
    setVisibleCols(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const openDetail = (device: any) => {
    setDetailDevice(device);
    setDetailOpen(true);
  };

  const copyIp = async (ip: string) => {
    try { await navigator.clipboard.writeText(ip); } catch { }
    setCopiedIp(ip);
    setTimeout(() => setCopiedIp(null), 2000);
  };

  const getSelectedIds = () => {
    if (selectedKeys === 'all') return processedDevices.map(d => d.id);
    return [...(selectedKeys as Set<React.Key>)].map(k => Number(k)).filter(Number.isFinite);
  };

  const exportCSV = () => {
    const selectedIdSet = new Set(getSelectedIds());
    const selected = selectedIdSet.size > 0 ? processedDevices.filter(d => selectedIdSet.has(d.id)) : [];
    const exportDevices = selected.length > 0 ? selected : processedDevices;
    const headers = ['IP', 'MAC', 'Hostname', 'Vendor', 'Type', 'OS', 'First Seen', 'Last Seen', 'Online', 'Tags', 'Notes'];
    const rows = exportDevices.map(d => [
      d.ip, d.mac, d.hostname || '', d.vendor || '', d.device_type || '',
      d.os || detectOS(d.custom_vendor || d.vendor || '', d.device_type),
      d.first_seen || '', d.last_seen || '', d.is_online ? 'Yes' : 'No',
      parseTags(d.tags).join(';'), d.notes || '',
    ]);
    const csvSafe = (c: string) => {
      const s = String(c);
      if (s.startsWith('=') || s.startsWith('+') || s.startsWith('-') || s.startsWith('@')) {
        return `"'${s.replace(/"/g, '""')}"`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = [headers.join(','), ...rows.map(r => r.map(csvSafe).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `devices_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const batchDelete = () => {
    const ids = getSelectedIds();
    if (ids.length === 0) return;
    if (confirm(`确定删除 ${ids.length} 台设备？`)) {
      Promise.all(ids.map(id => apiDeleteDevice(id)))
        .then(() => {
          toast.success(`已删除 ${ids.length} 台设备`);
          setSelectedKeys(new Set());
          onRefresh();
        })
        .catch(() => toast.error('批量删除失败'));
    }
  };

  const batchTag = async () => {
    const tag = prompt('输入要添加的标签：');
    if (!tag?.trim()) return;
    const cleanTag = tag.trim();
    const ids = getSelectedIds();
    let updated = 0;
    for (const id of ids) {
      const device = devices.find(d => d.id === id);
      if (!device) continue;
      const tags = parseTags(device.tags);
      if (!tags.includes(cleanTag)) tags.push(cleanTag);
      try {
        await updateDevice(id, { tags: JSON.stringify(tags) } as any);
        updated++;
      } catch { }
    }
    setSelectedKeys(new Set());
    if (updated > 0) {
      toast.success(`已为 ${updated} 台设备添加标签「${cleanTag}」`);
      onRefresh();
    }
  };

  const selectedCount = selectedKeys === 'all' ? processedDevices.length : (selectedKeys as Set<any>).size;

  const getCellValue = (device: Device, columnKey: string) => device[columnKey as keyof Device] ?? '';

  return (
    <>
    <div className="space-y-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
          <div className="flex items-center gap-2 flex-1 max-w-xl">
            <Input
              placeholder="搜索 IP、MAC、主机名、备注、标签..."
              value={filters.search}
              onChange={e => updateFilters({ search: e.target.value })}
              startContent={<Search className="text-primary-400" size={16} />}
              endContent={hasFilters ? <X className="text-gray-400 cursor-pointer" size={14} onClick={resetAllFilters} /> : null}
              className="w-full" variant="bordered" radius="lg" size="sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="flex bg-gray-100 dark:bg-content2 rounded-lg p-0.5">
              <button onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md transition-colors ${viewMode === 'table' ? 'bg-white dark:bg-primary-800 text-primary-600 shadow-sm' : 'text-gray-400'}`}
              ><List size={16} /></button>
              <button onClick={() => setViewMode('card')}
                className={`p-1.5 rounded-md transition-colors ${viewMode === 'card' ? 'bg-white dark:bg-primary-800 text-primary-600 shadow-sm' : 'text-gray-400'}`}
              ><LayoutGrid size={16} /></button>
            </div>
            {viewMode === 'table' && (
              <Dropdown>
                <DropdownTrigger>
                  <Button size="sm" variant="light" isIconOnly><Columns4 size={16} /></Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="列配置" selectionMode="multiple"
                  selectedKeys={visibleCols}
                  onSelectionChange={keys => setVisibleCols(keys as Set<string>)}
                >
                  {ALL_COLUMNS.map(col => (
                    <DropdownItem key={col.key}>{col.label}</DropdownItem>
                  ))}
                </DropdownMenu>
              </Dropdown>
            )}
            <Tooltip content="导出 CSV">
              <Button size="sm" variant="light" isIconOnly onPress={exportCSV}><Download size={16} /></Button>
            </Tooltip>
            <Button color="primary" variant="shadow" size="sm"
              startContent={scanning ? <Spinner size="sm" color="white" /> : <Zap size={14} />}
              onPress={onScan} isDisabled={scanning}
              className="bg-gradient-to-r from-primary-400 to-primary-600 shadow-lg shadow-primary-400/30 text-white"
            >
              {scanning ? t('dashboard.scanning') : t('dashboard.scan')}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <Filter size={14} className="text-gray-400" />
          {(['online', 'offline'] as const).map(s => (
            <Chip key={s} size="sm" variant={filters.statusFilter === s ? 'solid' : 'flat'}
              color={filters.statusFilter === s ? (s === 'online' ? 'success' : 'default') : 'default'}
              className="cursor-pointer" onClick={() => updateFilters({ statusFilter: filters.statusFilter === s ? null : s })}
            >
              {s === 'online' ? t('online') : t('offline')}
            </Chip>
          ))}
          <span className="text-gray-300 dark:text-gray-600">|</span>
          {Object.entries(OS_LABELS).map(([key, label]) => (
            <Chip key={key} size="sm" variant={filters.osFilter === key ? 'solid' : 'flat'}
              className="cursor-pointer" style={filters.osFilter === key ? { backgroundColor: OS_COLORS[key], color: '#fff' } : {}}
              onClick={() => updateFilters({ osFilter: filters.osFilter === key ? null : key })}
            >
              {label}
            </Chip>
          ))}
          <span className="text-gray-300 dark:text-gray-600">|</span>
          {['desktop', 'phone', 'router', 'server', 'nas', 'virtual', 'unknown'].map(t => (
            <Chip key={t} size="sm" variant={filters.typeFilter === t ? 'solid' : 'flat'}
              color={filters.typeFilter === t ? 'primary' : 'default'}
              className="cursor-pointer" onClick={() => updateFilters({ typeFilter: filters.typeFilter === t ? null : t })}
            >
              {TYPE_LABELS[t] || t}
            </Chip>
          ))}
          {hasFilters && (
            <Chip size="sm" variant="flat" color="danger" className="cursor-pointer"
              onClick={resetAllFilters}
            >{t('dashboard.filtered')?.split('·')[1]?.trim() || 'Clear'}</Chip>
          )}
        </div>

        <AnimatePresence>
          {selectedCount > 0 && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
              className="bg-primary-50 dark:bg-primary-900 rounded-xl px-4 py-2 flex items-center gap-3 overflow-hidden"
            >
              <Square className="text-primary-600" size={16} />
              <span className="text-sm text-primary-900 dark:text-white font-medium">已选 {selectedCount} 台</span>
              <div className="flex-1" />
              <Button size="sm" variant="flat" color="secondary" onPress={batchTag}>打标签</Button>
              <Button size="sm" variant="flat" color="danger" onPress={batchDelete} startContent={<Trash2 size={14} />}>{t('delete')}</Button>
              <Button size="sm" variant="light" onPress={() => setSelectedKeys(new Set())}><X size={14} /></Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {loading ? (
        <div className="flex justify-center py-20"><Spinner size="lg" color="primary" /></div>
      ) : processedDevices.length === 0 ? (
        <div className="text-center py-20 text-gray-400">
          <Search size={48} className="mx-auto mb-4 opacity-30" />
          <p className="text-lg">{hasFilters ? t('dashboard.noMatch') : t('dashboard.noDevices')}</p>
        </div>
      ) : (
        <>
          {viewMode === 'table' && (() => {
            const visibleColKeys = ALL_COLUMNS.filter(c => visibleCols.has(c.key)).map(c => c.key);
            return (
            <Table
              aria-label="设备列表"
              selectionMode="multiple"
              selectedKeys={selectedKeys}
              onSelectionChange={setSelectedKeys}
              sortDescriptor={sortDescriptor}
              onSortChange={setSortDescriptor}
              removeWrapper
              className="overflow-auto"
              classNames={{
                th: 'bg-gray-50/50 dark:bg-background/50 text-xs font-semibold text-gray-500 uppercase tracking-wider',
                td: 'text-sm',
              }}
            >
              <TableHeader>
                {ALL_COLUMNS.filter(c => visibleCols.has(c.key)).map(col => (
                  <TableColumn key={col.key} allowsSorting={['ip', 'hostname', 'lastSeen', 'firstSeen'].includes(col.key)}>
                    {col.label}
                  </TableColumn>
                ))}
              </TableHeader>
              <TableBody emptyContent={t('dashboard.noMatch')}>
                {processedDevices.map((device: any) => {
                  const isNew = newDeviceIds.has(device.id);
                  const isUnknown = !device.vendor || device.vendor === 'Unknown';
                  const deviceOs = detectOS(device.custom_vendor || device.vendor || '', device.device_type);
                  
                  const cells: Record<string, React.ReactNode> = {
                    status: <Tooltip content={device.is_online ? t('online') : t('offline')}><span className={`status-dot ${device.is_online ? 'online' : 'offline'} inline-block`} /></Tooltip>,
                    icon: <div className="flex items-center gap-1.5"><VendorLogo vendor={device.custom_vendor || device.vendor || ''} size={18} /><div className={`w-7 h-7 rounded-lg flex items-center justify-center ${isUnknown ? 'bg-gray-100 dark:bg-gray-800' : 'bg-primary-100 dark:bg-primary-800'}`}>{(() => { const it = resolveDeviceIconType(device); return it === 'unknown' ? <span className="text-gray-400 text-sm font-bold">?</span> : (TYPE_ICONS[it] || <CircleHelp size={14} className="text-primary-600" />); })()}</div></div>,
                    ip: <button onClick={(e) => { e.stopPropagation(); copyIp(device.ip); }} className="font-mono text-xs hover:text-primary-600 flex items-center gap-1 group cursor-pointer">{device.ip}{copiedIp === device.ip ? <Check size={12} className="text-green-500" /> : <Copy size={12} className="opacity-0 group-hover:opacity-100 text-gray-400" />}</button>,
                    mac: <Tooltip content={device.vendor && device.vendor !== 'Unknown' ? `${device.vendor} (${device.mac})` : (device.mac || '无')} delay={300}><span className="font-mono text-xs text-gray-500 cursor-help">{device.mac || '-'}{device.hw_info?.mac_randomized ? <Chip size="sm" variant="flat" color="warning" className="h-4 text-[9px] ml-1 px-1">随机</Chip> : null}</span></Tooltip>,
                    hostname: <span><span className="font-medium text-xs">{device.display_name || device.hostname || '-'}</span>{device.is_local && <Chip size="sm" variant="flat" color="primary" className="ml-1 text-[10px] h-4">本机</Chip>}{isUnknown && <Chip size="sm" variant="solid" color="warning" className="ml-1 text-[10px] h-4">待识别</Chip>}</span>,
                    type: <span className="flex items-center gap-1"><Chip size="sm" variant="flat" className="text-[11px] h-5">{TYPE_LABELS[device.device_type] || device.device_type}</Chip><SourceBadge source={device.source || 'ARP'} /></span>,
                    os: <Chip size="sm" variant="flat" className="text-[11px] h-5" style={{ backgroundColor: (OS_COLORS[deviceOs] || '#94a3b8') + '20', color: OS_COLORS[deviceOs] || '#94a3b8' }}>{OS_LABELS[deviceOs] || deviceOs}</Chip>,
                    ports: <span className="text-xs text-gray-400 font-mono">{parsePorts(device.open_ports)}</span>,
                    firstSeen: <span className="text-xs text-gray-400">{formatTime(device.first_seen)}</span>,
                    lastSeen: <span className="text-xs text-gray-400">{formatTime(device.last_seen)}</span>,
                    tags: <div className="flex gap-1 flex-wrap">{parseTags(device.tags).map((tag: string, i: number) => (<Chip key={i} size="sm" variant="flat" color="secondary" className="text-[10px] h-5">{tag}</Chip>))}{parseTags(device.tags).length === 0 && !device.notes && <span className="text-xs text-gray-400">-</span>}</div>,
                    actions: <div className="flex gap-1"><Tooltip content={t('delete')}><Button isIconOnly size="sm" variant="light" color="danger" onPress={() => onDelete(device.id, device.ip)}><Trash2 size={14} /></Button></Tooltip></div>,
                  };
                  
                  return (
                    <TableRow key={device.id} onClick={() => openDetail(device)} style={{cursor:'pointer'}}
                      className={`transition-colors ${isNew ? 'animate-[flash_3s_ease-in-out] bg-green-50 dark:bg-green-900/20' : ''} ${isUnknown ? 'bg-amber-50/50 dark:bg-amber-900/10' : ''} ${!device.is_online ? 'opacity-60' : ''}`}
                    >
                      {visibleColKeys.map(key => (
                        <TableCell key={key}>{cells[key]}</TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            );
          })()}
          {viewMode === 'card' && (
            <motion.div layout className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {processedDevices.map((device: any, i: number) => {
                const isNew = newDeviceIds.has(device.id);
                const isUnknown = !device.vendor || device.vendor === 'Unknown';
                const deviceOs = detectOS(device.custom_vendor || device.vendor || '', device.device_type);
                return (
                  <motion.div key={device.id} layout onClick={() => openDetail(device)}
                    initial={isNew ? { opacity: 0, scale: 0.8 } : { opacity: 0, scale: 0.95 }}
                    animate={isNew ? { opacity: [0, 1, 1, 1], scale: [0.8, 1.02, 1, 1], backgroundColor: ['#bbf7d0', '#bbf7d0', '#ffffff', '#ffffff'] } : { opacity: 1, scale: 1 }}
                    transition={{ delay: isNew ? 0 : (i % 12) * 0.04 }}
                    className={!device.is_online ? 'opacity-60' : ''}
                  >
                    <Card className={`bg-white/70 dark:bg-content1/70 backdrop-blur-lg border shadow-sm hover:shadow-md transition-all cursor-pointer ${isUnknown ? 'border-amber-300 dark:border-amber-700 bg-amber-50/30 dark:bg-amber-900/5' : 'border-primary-200/20 dark:border-content2'}`} radius="lg">
                      <CardBody className="p-4">
                        <div className="flex items-start justify-between mb-3">
                          <div className="flex items-center gap-3">
                            <div className="flex items-center gap-2">
                            <VendorLogo vendor={device.custom_vendor || device.vendor || ''} size={22} />
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isUnknown ? 'bg-gray-100 dark:bg-gray-800' : 'bg-gradient-to-br from-primary-100 to-primary-200 dark:from-primary-800 dark:to-primary-800'}`}>
                              {(() => { const it = resolveDeviceIconType(device); return it === 'unknown' ? <span className="text-gray-400 text-xl font-bold">?</span> : (TYPE_ICONS[it] || <CircleHelp className="text-primary-600" size={22} />); })()}
                            </div>
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-primary-900 dark:text-white truncate max-w-[140px]">
                                {device.display_name || device.hostname || device.ip}
                                {device.is_local && <Chip size="sm" variant="flat" color="primary" className="ml-1 text-[10px] h-4">本机</Chip>}
                                {isUnknown && <Chip size="sm" variant="solid" color="warning" className="ml-1 text-[10px] h-4">待识别</Chip>}
                              </p>
                              <button onClick={(e) => { e.stopPropagation(); copyIp(device.ip); }} className="text-xs text-gray-400 font-mono hover:text-primary-600 flex items-center gap-1 cursor-pointer">
                                {device.ip}
                                {copiedIp === device.ip && <Check size={10} className="text-green-500" />}
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            <Chip variant="flat" size="sm" color={device.is_online ? 'success' : 'default'}
                              startContent={<span className={`status-dot ${device.is_online ? 'online' : 'offline'}`} />}
                            >{device.is_online ? t('online') : t('offline')}</Chip>
                            {isNew && <Chip size="sm" variant="flat" color="success" className="text-[10px] h-4">新发现</Chip>}
                          </div>
                        </div>
                        <div className="space-y-1 text-xs text-gray-500 mb-3 bg-gray-50/50 dark:bg-background/50 rounded-xl p-3">
                          {device.mac && <div className="flex justify-between"><span>MAC</span><Tooltip content={device.vendor && device.vendor !== 'Unknown' ? device.vendor : ''}><span className="font-mono text-gray-400 cursor-help">{device.mac}</span></Tooltip></div>}
                          <div className="flex justify-between"><span>厂商</span><span className="text-primary-600 font-medium">{device.vendor || '未知'}</span></div>
                          <div className="flex justify-between"><span>类型</span><span>{TYPE_LABELS[device.device_type] || device.device_type}</span></div>
                          <div className="flex justify-between"><span>系统</span>
                            <Chip size="sm" variant="flat" className="h-4 text-[10px]"
                              style={{ backgroundColor: (OS_COLORS[deviceOs] || '#94a3b8') + '20', color: OS_COLORS[deviceOs] || '#94a3b8' }}
                            >{OS_LABELS[deviceOs] || deviceOs}</Chip>
                          </div>
                          <div className="flex justify-between"><span>来源</span><SourceBadge source={device.source || 'ARP'} /></div>
                          <div className="flex justify-between"><span>首次发现</span><span>{formatTime(device.first_seen)}</span></div>
                          <div className="flex justify-between"><span>最后在线</span><span>{formatTime(device.last_seen)}</span></div>
                        </div>
                        {parseTags(device.tags).length > 0 && (
                          <div className="flex gap-1 flex-wrap mb-2">
                            {parseTags(device.tags).map((tag: string, i: number) => (
                              <Chip key={i} size="sm" variant="flat" color="secondary">{tag}</Chip>
                            ))}
                          </div>
                        )}
                        <div className="flex gap-1 pt-2 border-t border-primary-200/10">
                          <Tooltip content="删除">
                            <Button isIconOnly size="sm" variant="light" color="danger" onPress={() => onDelete(device.id, device.ip)}>
                              <Trash2 size={14} />
                            </Button>
                          </Tooltip>
                        </div>
                      </CardBody>
                    </Card>
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </>
      )}
    </div>


      <DeviceDetailPanel
        deviceId={detailDevice?.id || null}
        isOpen={detailOpen}
        onClose={() => { setDetailOpen(false); setDetailDevice(null); }}
        onChanged={onRefresh}
      />
    </>
  );
}
