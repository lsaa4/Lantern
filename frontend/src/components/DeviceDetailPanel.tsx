import { useState, useEffect } from 'react';
import { Modal, ModalContent, ModalHeader, ModalBody } from '@heroui/modal';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Tooltip } from '@heroui/tooltip';
import { Spinner } from '@heroui/spinner';
import { Input } from '@heroui/input';
import { Table, TableHeader, TableBody, TableColumn, TableRow, TableCell } from '@heroui/table';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import toast from 'react-hot-toast';
import { api } from '../store/api';
import {
  Info, Wifi, Monitor, Tag,
  Clock, Trash2, Zap, Network, Shield,
  Router, HardDrive, Smartphone, Tablet,
  Server, Cpu, Printer, Camera, WifiOff,
  TriangleAlert, CircleCheck,
  Activity, Scan, Search, ChevronDown, Box,
  Pencil, Save, Gamepad2, DoorOpen, Watch, Lightbulb,
  Tv, Speaker, CircleHelp, Videotape,
} from 'lucide-react';
import { TYPE_LABELS, OS_LABELS, OS_COLORS, formatTime, resolveDeviceIconType } from '../utils/device';
import VendorLogo from './shared/VendorLogo';
import DeviceServicesTab from './DeviceServicesTab';
import MonitoringTab from './MonitoringTab';
import CameraStreamModal from './CameraStreamModal';
import { updateDevice } from '../store/api';

interface PortInfo { port: number; service: string; protocol: string; version?: string; }
interface ActivityEvent { id: number; device_ip: string; event_type: string; old_value: string; new_value: string; created_at: string; }
interface NetworkInfo { subnet: string; gateway: string; local_ip: string; netmask: string; interface_name: string; }
interface IdentificationInfo { source: string; identified_by: string; identified_at: string; method: string; auto_detected: boolean; }
interface DeviceDetail {
  id: number; ip: string; mac: string; hostname: string; vendor: string;
  custom_name: string; custom_vendor: string; device_type: string; os: string;
  display_name: string; is_local: boolean; is_online: number;
  first_seen: string; last_seen: string; tags: string[]; notes: string;
  open_ports: PortInfo[]; mac_vendor: string; mac_vendor_type: string;
  recent_scans: Record<string, unknown>[]; activity_log: ActivityEvent[];
  network: NetworkInfo; identification: IdentificationInfo;
  hw_info?: { model?: string; cpu?: string; memory?: string; firmware?: string; serial?: string; os?: string; source?: string; discovered_at?: string };
}

const TYPE_ICONS: Record<string, React.ReactNode> = {
  desktop: <Monitor size={18} />, phone: <Smartphone size={18} />,
  tablet: <Tablet size={18} />, router: <Router size={18} />,
  server: <Server size={18} />, nas: <HardDrive size={18} />,
  virtual: <Cpu size={18} />, printer: <Printer size={18} />, camera: <Camera size={18} />,
  gaming: <Gamepad2 size={18} />, smart: <DoorOpen size={18} />,
  watch: <Watch size={18} />, iot: <Lightbulb size={18} />,
  tv: <Tv size={18} />, media: <Speaker size={18} />,
  unknown: <CircleHelp size={18} />,
};

function ActivityItem({ event }: { event: ActivityEvent }) {
  let icon = <Activity size={14} />;
  let label = event.event_type;
  let color = '#88C0D0';
  if (event.event_type === 'online' || event.event_type === 'discovered') {
    icon = <Wifi size={14} />; color = '#4ade80'; label = '上线';
  } else if (event.event_type === 'offline') {
    icon = <WifiOff size={14} />; color = '#9ca3af'; label = '离线';
  } else if (event.event_type === 'port_scan') {
    icon = <Scan size={14} />; color = '#a78bfa'; label = '端口扫描';
  } else if (event.event_type === 'wol') {
    icon = <Zap size={14} />; color = '#fbbf24'; label = '网络唤醒';
  }
  return (
    <div className="flex items-start gap-3 py-2 border-b border-gray-100 dark:border-gray-800 last:border-0">
      <div className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5" style={{backgroundColor: color+'20', color}}>{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium">{label}</span>
          <span className="text-[10px] text-gray-400 flex-shrink-0">{formatTime(event.created_at)}</span>
        </div>
        {event.old_value && event.new_value && (
          <p className="text-[10px] text-gray-400 mt-0.5">{event.old_value} → {event.new_value}</p>
        )}
      </div>
    </div>
  );
}

interface Props {
  deviceId: number | null;
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export default function DeviceDetailPanel({ deviceId, isOpen, onClose, onChanged }: Props) {
  const [detail, setDetail] = useState<DeviceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanningPorts, setScanningPorts] = useState(false);
  const [waking, setWaking] = useState(false);
  const [tab, setTab] = useState<'basic'|'network'|'ports'|'services'|'activity'|'identify'|'monitor'>('basic');
  const [identifyVendor, setIdentifyVendor] = useState('');
  const [identifyName, setIdentifyName] = useState('');
  const [showCustomVendor, setShowCustomVendor] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [showCamera, setShowCamera] = useState(false);

  useEffect(() => {
    setTab('basic');
    setIdentifyVendor('');
    setIdentifyName('');
    setShowCustomVendor(false);
    setEditingNote(false);
    setNoteText('');
    setShowCamera(false);
    if (!deviceId || !isOpen) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setLoading(true);
    api.get(`/devices/${deviceId}/detail`)
      .then(({ data }) => { if (!cancelled) setDetail(data.device); })
      .catch(() => { if (!cancelled) toast.error('加载设备详情失败'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [deviceId, isOpen]);

  const handleScanPorts = async () => {
    if (!deviceId) return;
    setScanningPorts(true);
    try {
      const { data } = await api.post(`/devices/${deviceId}/scan-ports`);
      toast.success(`发现 ${data.ports?.length || 0} 个开放端口`);
      const { data: d } = await api.get(`/devices/${deviceId}/detail`);
      setDetail(d.device);
    } catch { toast.error('端口扫描失败'); }
    finally { setScanningPorts(false); }
  };

  const handleWake = async () => {
    if (!deviceId) return;
    setWaking(true);
    try {
      const { data } = await api.post(`/devices/${deviceId}/wake`);
      toast.success(data.success ? '已发送唤醒包' : (data.error || '唤醒失败'));
    } catch { toast.error('唤醒失败'); }
    finally { setWaking(false); }
  };

  const handleIdentify = async () => {
    if (!deviceId) return;
    try {
      await api.post(`/devices/${deviceId}/identify`, { vendor: identifyVendor, customName: identifyName });
      toast.success('已识别');
      const { data } = await api.get(`/devices/${deviceId}/detail`);
      setDetail(data.device);
      onChanged?.();
    } catch { toast.error('识别失败'); }
  };

  const handleDelete = async () => {
    if (!deviceId || !detail) return;
    if (!confirm(`确定要删除 ${detail.display_name} (${detail.ip})？`)) return;
    try {
      await api.delete(`/devices/${deviceId}`);
      toast.success('已删除');
      onChanged?.();
      onClose();
    } catch { toast.error('删除失败'); }
  };

  if (!isOpen) return null;

  const tabs = [
    { key: 'basic', icon: <Info size={14} />, label: '基本信息' },
    { key: 'network', icon: <Network size={14} />, label: '网络' },
    { key: 'ports', icon: <Shield size={14} />, label: '端口服务' },
    { key: 'services', icon: <Box size={14} />, label: '自托管服务' },
    { key: 'activity', icon: <Clock size={14} />, label: '活动历史' },
    { key: 'identify', icon: <Search size={14} />, label: '识别' },
    { key: 'monitor', icon: <Activity size={14} />, label: '设备监控' },
  ] as const;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="2xl" className="bg-white dark:bg-content1 max-h-[80vh]">
      <ModalContent className="max-h-[80vh]">
        <ModalHeader>
          <div className="flex items-center gap-3">
            {detail && <VendorLogo vendor={detail.custom_vendor || detail.vendor} size={22} />}
            <div>
              <h2 className="text-lg font-bold text-primary-900 dark:text-white">
                {detail?.display_name || '加载中...'}
              </h2>
              {detail && <p className="text-xs text-gray-400 font-mono">{detail.ip} · {detail.mac}</p>}
            </div>
            {detail && (!detail.vendor || detail.vendor === 'Unknown') && (
              <Chip size="sm" variant="solid" color="warning" startContent={<TriangleAlert size={12} />}>待识别</Chip>
            )}
            {detail && <Chip size="sm" variant="flat" color={detail.is_online ? 'success' : 'default'}
              startContent={<span className={`status-dot ${detail.is_online ? 'online' : 'offline'}`} />}>
              {detail.is_online ? '在线' : '离线'}
            </Chip>}
          </div>
        </ModalHeader>
        <ModalBody className="overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-12"><Spinner size="lg" color="primary" /></div>
          ) : detail ? (
            <>
              <div className="flex gap-1 mb-4 overflow-x-auto pb-1 sticky top-0 z-10 -mx-4 px-4 pt-1 pb-2 bg-white dark:bg-content1">
                {tabs.map(t => (
                  <Chip key={t.key} size="sm" variant={tab === t.key ? 'solid' : 'flat'}
                    color={tab === t.key ? 'primary' : 'default'}
                    className="cursor-pointer flex-shrink-0"
                    onClick={() => setTab(t.key)}
                    startContent={t.icon}
                  >{t.label}</Chip>
                ))}
              </div>

              {tab === 'basic' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 text-sm">
                    <div><span className="text-gray-400 text-xs">IP 地址</span><p className="font-mono font-medium">{detail.ip}</p></div>
                    <div><span className="text-gray-400 text-xs">MAC 地址</span><p className="font-mono text-xs">{detail.mac || '-'}</p></div>
                    <div><span className="text-gray-400 text-xs">MAC 厂商</span><p className="text-primary-600 font-medium">{detail.mac_vendor || detail.vendor || '未知'}</p></div>
                    <div><span className="text-gray-400 text-xs">主机名</span><p>{detail.hostname || '-'}</p></div>
                    <div><span className="text-gray-400 text-xs">设备类型</span><p className="flex items-center gap-1">{(() => { const it = resolveDeviceIconType(detail); return TYPE_ICONS[it] || <CircleHelp size={14} />; })()}{TYPE_LABELS[resolveDeviceIconType(detail)] || detail.device_type}</p></div>
                    <div><span className="text-gray-400 text-xs">操作系统</span><Chip size="sm" variant="flat" className="h-5 text-[11px]" style={{backgroundColor:(OS_COLORS[detail.os]||'#94a3b8')+'20',color:OS_COLORS[detail.os]||'#94a3b8'}}>{OS_LABELS[detail.os]||detail.os}</Chip></div>
                    <div><span className="text-gray-400 text-xs">识别来源</span><Chip size="sm" variant="flat" color="secondary">{detail.identification?.source || 'ARP'}</Chip></div>
                    <div><span className="text-gray-400 text-xs">本机？</span><Chip size="sm" variant="flat" color={detail.is_local?'primary':'default'}>{detail.is_local?'是':'否'}</Chip></div>
                    <div><span className="text-gray-400 text-xs">首次发现</span><p className="text-xs">{formatTime(detail.first_seen)}</p></div>
                    <div><span className="text-gray-400 text-xs">最后活跃</span><p className="text-xs">{formatTime(detail.last_seen)}</p></div>
                  </div>

                  {detail.hw_info && (detail.hw_info.model || detail.hw_info.cpu || detail.hw_info.memory) && (
                    <div className="bg-tertiary-50/50 dark:bg-tertiary-900/50 rounded-xl p-4 border border-tertiary-200/20">
                      <h4 className="text-xs font-semibold mb-2 flex items-center gap-1">
                        <Cpu size={14} className="text-tertiary-600" /> 硬件信息
                        {detail.hw_info.source && <Chip size="sm" variant="flat" className="ml-1 text-[10px] h-4">{detail.hw_info.source.toUpperCase()}</Chip>}
                      </h4>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                        {detail.hw_info.model && <div><span className="text-gray-400">型号</span><p className="font-medium">{detail.hw_info.model}</p></div>}
                        {detail.hw_info.cpu && <div><span className="text-gray-400">CPU</span><p className="font-medium">{detail.hw_info.cpu}</p></div>}
                        {detail.hw_info.memory && <div><span className="text-gray-400">内存</span><p className="font-medium">{detail.hw_info.memory}</p></div>}
                        {detail.hw_info.os && <div><span className="text-gray-400">OS</span><p className="font-medium">{detail.hw_info.os}</p></div>}
                        {detail.hw_info.firmware && <div><span className="text-gray-400">固件</span><p className="font-medium">{detail.hw_info.firmware}</p></div>}
                        {detail.hw_info.serial && <div><span className="text-gray-400">序列号</span><p className="font-mono text-[11px]">{detail.hw_info.serial}</p></div>}
                      </div>
                    </div>
                  )}

                  <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4">
                    <h4 className="text-xs font-semibold mb-2 flex items-center gap-1"><Tag size={14} className="text-primary-600" />标签 & 备注</h4>
                    <div className="flex gap-1 flex-wrap mb-2">
                      {detail.tags && detail.tags.length > 0
                        ? detail.tags.filter(Boolean).map((tag: string, i: number) => (<Chip key={i} size="sm" variant="flat" color="secondary">{tag}</Chip>))
                        : <span className="text-xs text-gray-400">无标签</span>}
                    </div>
                    <div className="text-xs text-gray-500">
                      {editingNote ? (
                        <div className="flex gap-2 items-center">
                          <Input size="sm" value={noteText} onChange={e => setNoteText(e.target.value)} className="flex-1" />
                          <Button size="sm" isIconOnly color="success" variant="flat" onPress={async () => {
                            try { await updateDevice(detail.id, { notes: noteText }); setDetail({ ...detail, notes: noteText }); setEditingNote(false); toast.success('已保存'); onChanged?.(); }
                            catch { toast.error('保存失败'); }
                          }}><Save size={14} /></Button>
                          <Button size="sm" isIconOnly variant="light" onPress={() => setEditingNote(false)}><Trash2 size={14} /></Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span>{detail.notes || '无备注'}</span>
                          <Button size="sm" isIconOnly variant="light" onPress={() => { setNoteText(detail.notes || ''); setEditingNote(true); }}><Pencil size={12} /></Button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex gap-2 flex-wrap">
                    {detail && isCameraDevice(detail) && (
                      <Button size="sm" variant="flat" color="success" startContent={<Videotape size={14} />}
                        onPress={() => setShowCamera(true)}>
                        实时预览
                      </Button>
                    )}
                    <Button size="sm" variant="flat" color="secondary" startContent={<Scan size={14} />}
                      onPress={handleScanPorts} isDisabled={scanningPorts}>
                      {scanningPorts ? '扫描中...' : '端口扫描'}
                    </Button>
                    <Button size="sm" variant="flat" color="warning" startContent={<Zap size={14} />}
                      onPress={handleWake} isDisabled={waking || !detail.mac}>
                      {waking ? '发送中...' : 'Wake-on-LAN'}
                    </Button>
                    <Button size="sm" variant="flat" color="danger" startContent={<Trash2 size={14} />}
                      onPress={handleDelete}>
                      删除设备
                    </Button>
                  </div>
                </div>
              )}

              {tab === 'network' && (
                <div className="space-y-3">
                  <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 text-sm">
                    <h4 className="text-xs font-semibold mb-3 flex items-center gap-1"><Router size={14} className="text-tertiary" />网络信息</h4>
                    <div className="grid grid-cols-2 gap-2">
                      <div><span className="text-gray-400 text-xs">接口</span><p className="font-medium">{detail.network?.interface_name || '-'}</p></div>
                      <div><span className="text-gray-400 text-xs">本机 IP</span><p className="font-mono">{detail.network?.local_ip || '-'}</p></div>
                      <div><span className="text-gray-400 text-xs">子网</span><p className="font-mono text-xs">{detail.network?.subnet || '-'}</p></div>
                      <div><span className="text-gray-400 text-xs">网关</span><p className="font-mono">{detail.network?.gateway || '-'}</p></div>
                      <div><span className="text-gray-400 text-xs">子网掩码</span><p className="font-mono text-xs">{detail.network?.netmask || '-'}</p></div>
                      <div><span className="text-gray-400 text-xs">设备 IP</span><p className="font-mono">{detail.ip}</p></div>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'ports' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold flex items-center gap-1"><Shield size={14} className="text-primary-600" />开放端口与服务</h4>
                    <Button size="sm" variant="flat" color="secondary" startContent={<Scan size={12} />}
                      onPress={handleScanPorts} isDisabled={scanningPorts}>
                      {scanningPorts ? '扫描中...' : '扫描端口'}
                    </Button>
                  </div>
                  {detail.open_ports && detail.open_ports.length > 0 ? (
                    <Table aria-label="开放端口" removeWrapper className="text-xs">
                      <TableHeader>
                        <TableColumn>端口</TableColumn>
                        <TableColumn>协议</TableColumn>
                        <TableColumn>服务</TableColumn>
                        <TableColumn>版本</TableColumn>
                      </TableHeader>
                      <TableBody>
                        {detail.open_ports.map((p, i) => (
                          <TableRow key={i}>
                            <TableCell><span className="font-mono">{p.port}</span></TableCell>
                            <TableCell><Chip size="sm" variant="flat" className="text-[10px] h-4">{p.protocol.toUpperCase()}</Chip></TableCell>
                            <TableCell><span className="font-medium">{p.service}</span></TableCell>
                            <TableCell><span className="text-gray-400">{p.version || '-'}</span></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <div className="text-center py-6 text-gray-400 text-xs">
                      <Shield size={32} className="mx-auto mb-2 opacity-30" />
                      <p>暂无端口数据</p>
                      <p className="mt-1">点击"扫描端口"按钮进行探测</p>
                    </div>
                  )}
                </div>
              )}

              {tab === 'activity' && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold flex items-center gap-1"><Clock size={14} className="text-tertiary" />活动历史</h4>
                  {detail.activity_log && detail.activity_log.length > 0 ? (
                    <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 max-h-[300px] overflow-y-auto">
                      {detail.activity_log.map(event => (
                        <ActivityItem key={event.id} event={event} />
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-6 text-gray-400 text-xs">
                      <Activity size={32} className="mx-auto mb-2 opacity-30" />
                      <p>暂无活动记录</p>
                      <p className="mt-1">执行扫描后会记录设备上下线活动</p>
                    </div>
                  )}
                </div>
              )}

              {tab === 'identify' && (
                <div className="space-y-4">
                  <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 text-sm">
                    <h4 className="text-xs font-semibold mb-2 flex items-center gap-1"><Search size={14} className="text-primary-600" />识别详情</h4>
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between"><span className="text-gray-400">识别来源</span><span className="font-medium">{detail.identification?.method ?? '未知'}</span></div>
                      <div className="flex justify-between"><span className="text-gray-400">自动识别</span>
                        <Chip size="sm" variant="flat" color={detail.identification?.auto_detected ? 'success' : 'warning'}>
                          {detail.identification?.auto_detected ? '是' : '已手动修正'}
                        </Chip>
                      </div>
                      {detail.identification?.identified_by === 'manual' && (
                        <div className="flex justify-between"><span className="text-gray-400">手动识别时间</span><span>{formatTime(detail.identification?.identified_at ?? '')}</span></div>
                      )}
                    </div>
                  </div>

                  <div className="bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-700 rounded-xl p-4">
                    <h4 className="text-xs font-semibold mb-3 flex items-center gap-1 text-amber-700 dark:text-amber-400">
                      <TriangleAlert size={14} /> 手动修正识别
                    </h4>
                    <div className="space-y-3">
                      <Dropdown>
                        <DropdownTrigger>
                          <Button size="sm" variant="flat" className="w-full justify-between">
                            {showCustomVendor && !identifyVendor ? '自定义...' : (identifyVendor || detail.custom_vendor || detail.vendor || '选择厂商...')}
                            <ChevronDown size={14} />
                          </Button>
                        </DropdownTrigger>
                        <DropdownMenu aria-label="选择厂商" onAction={key => {
                          if (key === '__custom__') {
                            setShowCustomVendor(true);
                            setIdentifyVendor('');
                          } else {
                            setShowCustomVendor(false);
                            setIdentifyVendor(key as string);
                          }
                        }}>
                          <>
                            {['Apple','Microsoft','Intel','Dell','HP','Lenovo','ASUS','Cisco','TP-Link','Ubiquiti','D-Link','Netgear','Synology','Raspberry Pi','VMware','Xiaomi','Samsung','Huawei','Sony','Nintendo'].map(v => (
                              <DropdownItem key={v}>{v}</DropdownItem>
                            ))}
                            <DropdownItem key="__custom__" startContent={<Pencil size={12} />}>自定义...</DropdownItem>
                          </>
                        </DropdownMenu>
                      </Dropdown>
                      {showCustomVendor && (
                        <Input size="sm" placeholder="输入自定义厂商名"
                          value={identifyVendor} onChange={e => setIdentifyVendor(e.target.value)}
                          startContent={<Pencil size={14} className="text-gray-400" />} />
                      )}
                      <Input size="sm" placeholder="自定义设备名称"
                        value={identifyName} onChange={e => setIdentifyName(e.target.value)} />
                      <Button size="sm" color="primary" startContent={<CircleCheck size={14} />}
                        onPress={handleIdentify}>
                        确认识别
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'services' && (
                <DeviceServicesTab deviceId={detail.id} deviceIp={detail.ip} />
              )}

              {tab === 'monitor' && (
                <MonitoringTab deviceId={detail.id} deviceIp={detail.ip} isLocal={detail.is_local} deviceType={detail.device_type} />
              )}
            </>
          ) : (
            <div className="text-center py-8 text-gray-400">设备数据不可用</div>
          )}
        </ModalBody>
      </ModalContent>
      <CameraStreamModal isOpen={showCamera} onClose={() => setShowCamera(false)}
        deviceIp={detail?.ip || ''} deviceName={detail?.display_name || detail?.ip || ''} />
    </Modal>
  );
}

function isCameraDevice(detail: any): boolean {
  if (detail.device_type === 'camera') return true;
  if (detail.open_ports && Array.isArray(detail.open_ports)) {
    return detail.open_ports.some((p: any) => p.port === 554);
  }
  return false;
}
