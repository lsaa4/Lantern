import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Switch } from '@heroui/switch';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { Tabs, Tab } from '@heroui/tabs';
import { Spinner } from '@heroui/spinner';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';

import toast from 'react-hot-toast';
import { api } from '../store/api';
import { useSettings } from '../store/settings-store';
import type { LogEntry } from '../types/device';
import { useTheme } from '../store/theme';
import { useT } from '../store/i18n';
import ThemeEditorDrawer from '../components/ThemeEditorDrawer';
import PersonalizationDrawer from '../components/PersonalizationDrawer';
import {
  Settings as SettingsIcon, Wifi, Shield, Bell, Monitor,
  Database, Save, RefreshCw, Download,
  Trash2, Zap, Search, Eye,
  Clock, Server, HardDrive,
  TriangleAlert, CircleCheck, Plus, X,
  ChevronDown, FileText, Activity, Box,
  Palette, Image as ImageIcon,
} from 'lucide-react';

export default function Settings() {
  const { settings, loading, saving, ensureLoaded, refresh, updateSetting, save } = useSettings();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') || 'scan');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const { setTheme } = useTheme();
  const { setLang, t, lang } = useT();
  const [showThemeEditor, setShowThemeEditor] = useState(false);
  const [showPersonalization, setShowPersonalization] = useState(false);

  const [excludeIpInput, setExcludeIpInput] = useState('');
  const [excludeMacInput, setExcludeMacInput] = useState('');
  const [subnetInput, setSubnetInput] = useState('');
  const [customPortInput, setCustomPortInput] = useState('');
  const [customPortSvcInput, setCustomPortSvcInput] = useState('');

  useEffect(() => { ensureLoaded(); }, [ensureLoaded]);

  const loadLogs = async () => {
    setLogsLoading(true);
    try { const { data } = await api.get('/settings/logs?limit=50'); setLogs(data.logs); }
    catch { toast.error('无法加载日志'); }
    finally { setLogsLoading(false); }
  };

  const handleBackup = async () => {
    try {
      const { data } = await api.post('/settings/backup');
      toast.success(`备份完成: ${data.filename}`);
    } catch { toast.error('备份失败'); }
  };

  const handleExport = async () => {
    try {
      const { data } = await api.get('/settings/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `lan-export-${new Date().toISOString().slice(0,10)}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('导出成功');
    } catch { toast.error('导出失败'); }
  };

  const handleCleanup = async () => {
    const parsedDays = parseInt(String(settings['data.keep_log_days'] ?? '90'), 10);
    const keepDays = Number.isFinite(parsedDays) && parsedDays >= 0 ? parsedDays : 90;
    if (!confirm(`确定清除 ${keepDays} 天前的活动日志？`)) return;
    try {
      const { data } = await api.post('/settings/cleanup-logs', { keepDays });
      toast.success(`已清理，剩余 ${data.remaining} 条记录`);
    } catch { toast.error('清理失败'); }
  };

  const pickSettings = (keys: string[]) => {
    const out: Record<string, any> = {};
    for (const k of keys) {
      if (k in settings) out[k] = settings[k];
    }
    return out;
  };

  const SCAN_KEYS = [
    'scan.subnets', 'scan.method', 'scan.interval', 'scan.engine',
    'scan.exclude_ips', 'scan.exclude_macs', 'scan.concurrency',
    'scan.timeout', 'scan.retries', 'scan.ipv6', 'scan.custom_ports',
  ];
  const IDENTIFY_KEYS = [
    'identify.mac_oui', 'identify.snmp', 'identify.ssdp', 'identify.mdns',
    'identify.netbios', 'identify.http_grab', 'identify.nmap',
    'identify.confidence', 'identify.snmp_timeout',
  ];
  const NOTIFY_KEYS = [
    'notify.new_device', 'notify.offline_device', 'notify.ip_change',
    'notify.new_port', 'notify.offline_minutes', 'notify.webhook_url',
  ];
  const UI_KEYS = [
    'ui.theme', 'ui.language', 'ui.refresh_interval', 'ui.default_columns',
  ];
  const SERVICE_KEYS = [
    'services.poll_interval', 'monitor.snmp_community', 'services.alert_offline',
  ];

  if (loading) return <div className="flex justify-center py-20"><Spinner size="lg" color="primary" /></div>;

  const tabs = [
    { key: 'scan', icon: <Wifi size={14} />, label: t('settings.scan') },
    { key: 'identify', icon: <Search size={14} />, label: t('settings.identify') },
    { key: 'notify', icon: <Bell size={14} />, label: t('settings.notify') },
    { key: 'ui', icon: <Monitor size={14} />, label: t('settings.ui') },
    { key: 'data', icon: <Database size={14} />, label: t('settings.data') },
    { key: 'services', icon: <Box size={14} />, label: t('settings.serviceMonitor') || '服务监控' },
  ];

  const excludeIps: string[] = Array.isArray(settings['scan.exclude_ips']) ? settings['scan.exclude_ips'] : [];
  const excludeMacs: string[] = Array.isArray(settings['scan.exclude_macs']) ? settings['scan.exclude_macs'] : [];
  const subnets: string[] = Array.isArray(settings['scan.subnets']) ? settings['scan.subnets'] : [];
  const defaultCols: string[] = Array.isArray(settings['ui.default_columns']) ? settings['ui.default_columns'] : [];

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="text-2xl font-bold text-primary-900 dark:text-white flex items-center gap-2">
          <SettingsIcon className="text-primary-600" /> {t('settings.title')}
        </h1>
        <p className="text-sm text-gray-500 mt-1">{t('settings.subtitle')}</p>
      </motion.div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map(t => (
          <Chip key={t.key} size="sm" variant={tab === t.key ? 'solid' : 'flat'}
            color={tab === t.key ? 'primary' : 'default'}
            className="cursor-pointer flex-shrink-0"
            onClick={() => setTab(t.key)}
            startContent={t.icon}
          >{t.label}</Chip>
        ))}
      </div>

      <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2">
        <CardBody className="p-5 space-y-4">

          {tab === 'scan' && (
            <div className="space-y-5">
              <div>
                <h4 className="text-sm font-semibold mb-2">目标网段 (CIDR)</h4>
                <div className="flex gap-2 mb-2">
                  <Input size="sm" placeholder="192.168.1.0/24" value={subnetInput}
                    onChange={e => setSubnetInput(e.target.value)} className="max-w-xs" />
                  <Button size="sm" color="primary" variant="flat" onPress={() => {
                    if (subnetInput && !subnets.includes(subnetInput)) {
                      updateSetting('scan.subnets', [...subnets, subnetInput]);
                      setSubnetInput('');
                    }
                  }}><Plus size={14} /></Button>
                </div>
                <div className="flex gap-1 flex-wrap">
                  {subnets.map((s: string, i: number) => (
                    <Chip key={i} size="sm" variant="flat" color="primary"
                      endContent={<X size={12} className="cursor-pointer ml-0.5" onClick={() => {
                        updateSetting('scan.subnets', subnets.filter((_:string,j:number) => j!==i));
                      }} />}>{s}</Chip>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">扫描方式</label>
                  <Dropdown>
                    <DropdownTrigger>
                      <Button size="sm" variant="flat" className="w-full justify-between">
                        {settings['scan.method'] || 'ARP'} <ChevronDown size={14} />
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu aria-label="扫描方式" selectionMode="single"
                      selectedKeys={new Set([settings['scan.method'] || 'ARP'])}
                      onSelectionChange={keys => {
                        const val = [...(keys as Set<string>)][0];
                        if (val) updateSetting('scan.method', val);
                      }}>
                      <DropdownItem key="ARP">ARP (地址解析)</DropdownItem>
                      <DropdownItem key="ICMP">ICMP (Ping)</DropdownItem>
                    </DropdownMenu>
                  </Dropdown>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">定时扫描间隔（秒，0=手动）</label>
                  <Input size="sm" type="number" value={String(settings['scan.interval'] || '0')}
                    onChange={e => updateSetting('scan.interval', e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">扫描引擎</label>
                  <Dropdown>
                    <DropdownTrigger>
                      <Button size="sm" variant="flat" className="w-full justify-between">
                        {settings['scan.engine'] === 'python' ? 'Python' : settings['scan.engine'] === 'go' ? 'Go (推荐)' : '原生'} <ChevronDown size={14} />
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu aria-label="扫描引擎" selectionMode="single"
                      selectedKeys={new Set([settings['scan.engine'] || 'go'])}
                      onSelectionChange={keys => {
                        const val = [...(keys as Set<string>)][0];
                        if (val) updateSetting('scan.engine', val);
                      }}>
                      <DropdownItem key="go">Go 扫描器 (推荐，高速)</DropdownItem>
                      <DropdownItem key="python">Python 扫描器 (深度检测)</DropdownItem>
                      <DropdownItem key="native">原生扫描 (无额外依赖)</DropdownItem>
                    </DropdownMenu>
                  </Dropdown>
                </div>
                <div></div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">排除 IP</label>
                  <div className="flex gap-2 mb-1">
                    <Input size="sm" placeholder="192.168.1.100" value={excludeIpInput}
                      onChange={e => setExcludeIpInput(e.target.value)} />
                    <Button size="sm" variant="flat" onPress={() => {
                      if (excludeIpInput) { updateSetting('scan.exclude_ips', [...excludeIps, excludeIpInput]); setExcludeIpInput(''); }
                    }}><Plus size={14} /></Button>
                  </div>
                  <div className="flex gap-1 flex-wrap">
                    {excludeIps.map((ip: string, i: number) => (
                      <Chip key={i} size="sm" variant="flat" color="danger"
                        endContent={<X size={12} className="cursor-pointer" onClick={() => {
                          updateSetting('scan.exclude_ips', excludeIps.filter((_:string,j:number) => j!==i));
                        }} />}>{ip}</Chip>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">排除 MAC</label>
                  <div className="flex gap-2 mb-1">
                    <Input size="sm" placeholder="00:11:22:33:44:55" value={excludeMacInput}
                      onChange={e => setExcludeMacInput(e.target.value)} />
                    <Button size="sm" variant="flat" onPress={() => {
                      if (excludeMacInput) { updateSetting('scan.exclude_macs', [...excludeMacs, excludeMacInput]); setExcludeMacInput(''); }
                    }}><Plus size={14} /></Button>
                  </div>
                  <div className="flex gap-1 flex-wrap">
                    {excludeMacs.map((m: string, i: number) => (
                      <Chip key={i} size="sm" variant="flat" color="danger"
                        endContent={<X size={12} className="cursor-pointer" onClick={() => {
                          updateSetting('scan.exclude_macs', excludeMacs.filter((_:string,j:number) => j!==i));
                        }} />}>{m}</Chip>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">并发数</label>
                  <Input size="sm" type="number" value={String(settings['scan.concurrency'] || '10')}
                    onChange={e => updateSetting('scan.concurrency', e.target.value)} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">超时(ms)</label>
                  <Input size="sm" type="number" value={String(settings['scan.timeout'] || '3000')}
                    onChange={e => updateSetting('scan.timeout', e.target.value)} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">重试次数</label>
                  <Input size="sm" type="number" value={String(settings['scan.retries'] || '1')}
                    onChange={e => updateSetting('scan.retries', e.target.value)} />
                </div>
              </div>

              <div className="flex items-center gap-6">
                <Switch isSelected={settings['scan.ipv6'] === 'true' || settings['scan.ipv6'] === true}
                  onValueChange={v => updateSetting('scan.ipv6', String(v))} size="sm">
                  <span className="text-sm">启用 IPv6 邻居发现</span>
                </Switch>
                <p className="text-xs text-gray-400">通过 netsh/IP 命令读取 IPv6 邻居表</p>
              </div>

              <div>
                <h4 className="text-sm font-semibold mb-2">自定义扫描端口</h4>
                <div className="flex gap-2 mb-2">
                  <Input size="sm" placeholder="端口号" value={customPortInput}
                    type="number" className="w-24"
                    onChange={e => setCustomPortInput(e.target.value)} />
                  <Input size="sm" placeholder="服务名" value={customPortSvcInput}
                    className="w-36"
                    onChange={e => setCustomPortSvcInput(e.target.value)} />
                  <Button size="sm" color="primary" variant="flat" onPress={() => {
                    const p = parseInt(customPortInput);
                    if (p && p > 0 && p <= 65535 && customPortSvcInput) {
                      const existing: any[] = Array.isArray(settings['scan.custom_ports']) ? settings['scan.custom_ports'] : [];
                      if (!existing.some((cp: any) => cp.port === p)) {
                        updateSetting('scan.custom_ports', [...existing, { port: p, service: customPortSvcInput.trim() }]);
                        setCustomPortInput(''); setCustomPortSvcInput('');
                      }
                    }
                  }}><Plus size={14} /></Button>
                </div>
                {(() => {
                  const cps: any[] = Array.isArray(settings['scan.custom_ports']) ? settings['scan.custom_ports'] : [];
                  if (cps.length === 0) return <p className="text-xs text-gray-400">未添加自定义端口（扫描时将与默认端口表合并）</p>;
                  return (
                    <table className="w-full text-xs">
                      <thead><tr className="text-gray-400 border-b border-gray-100 dark:border-gray-700"><th className="text-left py-1">端口</th><th className="text-left py-1">服务名</th><th className="w-10"></th></tr></thead>
                      <tbody>
                        {cps.map((cp: any, idx: number) => (
                          <tr key={idx} className="border-b border-gray-50 dark:border-gray-800">
                            <td className="py-1.5 font-mono">{cp.port}</td>
                            <td className="py-1.5">{cp.service}</td>
                            <td><Button size="sm" variant="light" isIconOnly className="min-w-0 w-6 h-6" onPress={() => {
                              updateSetting('scan.custom_ports', cps.filter((_: any, j: number) => j !== idx));
                            }}><X size={12} /></Button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>

              <Button size="sm" color="primary" startContent={<Save size={14} />} isDisabled={saving}
                onPress={() => save(pickSettings(SCAN_KEYS))}>{saving ? t('saving') : t('scan.settings')}</Button>
            </div>
          )}

          {tab === 'identify' && (
            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-1"><Search size={14} className="text-primary-600" />识别源开关</h4>
              <div className="space-y-3 bg-gray-50/50 dark:bg-background/50 rounded-xl p-4">
                {[
                  { key: 'identify.mac_oui', label: 'MAC OUI 厂商匹配', desc: '通过 MAC 地址前缀识别设备厂商' },
                  { key: 'identify.snmp', label: 'SNMP 自动探测', desc: '通过 SNMP public 社区获取路由器/NAS 型号和硬件信息' },
                  { key: 'identify.ssdp', label: 'SSDP/UPnP 发现', desc: '通过组播发现智能电视、打印机等设备型号（增加3秒扫描耗时）' },
                  { key: 'identify.mdns', label: 'mDNS 探测', desc: '通过组播 DNS 发现服务与主机名' },
                  { key: 'identify.netbios', label: 'NetBIOS 查询', desc: '查询 Windows 主机名与服务' },
                  { key: 'identify.http_grab', label: 'HTTP 指纹抓取', desc: '从设备 Web 页面和管理接口提取信息' },
                  { key: 'identify.nmap', label: 'Nmap 指纹', desc: '使用 Nmap OS 指纹识别操作系统（需安装nmap）' },
                ].map(({ key, label, desc }) => (
                  <div key={key} className="flex items-center justify-between">
                    <div><p className="text-sm font-medium">{label}</p><p className="text-xs text-gray-400">{desc}</p></div>
                    <Switch isSelected={settings[key] === 'true' || settings[key] === true}
                      onValueChange={v => updateSetting(key, String(v))} size="sm" />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">识别置信度阈值</label>
                  <Input size="sm" type="number" step="0.1" min="0" max="1"
                    value={String(settings['identify.confidence'] || '0.7')}
                    onChange={e => updateSetting('identify.confidence', e.target.value)}
                    className="max-w-[200px]" />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">SNMP 探测超时 (ms)</label>
                  <Input size="sm" type="number" value={String(settings['identify.snmp_timeout'] || '2000')}
                    onChange={e => updateSetting('identify.snmp_timeout', e.target.value)}
                    className="max-w-[200px]" />
                </div>
              </div>

              <Button size="sm" color="primary" startContent={<Save size={14} />} isDisabled={saving}
                onPress={() => save(pickSettings(IDENTIFY_KEYS))}>{saving ? t('saving') : t('identify.settings')}</Button>
            </div>
          )}

          {tab === 'notify' && (
            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-1"><Bell size={14} className="text-primary-600" />通知开关</h4>
              <div className="space-y-3 bg-gray-50/50 dark:bg-background/50 rounded-xl p-4">
                {[
                  { key: 'notify.new_device', label: '新设备上线通知' },
                  { key: 'notify.offline_device', label: '设备离线通知' },
                  { key: 'notify.ip_change', label: 'IP 变更告警' },
                  { key: 'notify.new_port', label: '新开放端口告警' },
                ].map(({ key, label }) => (
                  <div key={key} className="flex items-center justify-between">
                    <span className="text-sm">{label}</span>
                    <Switch isSelected={settings[key] === 'true' || settings[key] === true}
                      onValueChange={v => updateSetting(key, String(v))} size="sm" />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">离线判定时长（分钟）</label>
                  <Input size="sm" type="number" value={String(settings['notify.offline_minutes'] || '10')}
                    onChange={e => updateSetting('notify.offline_minutes', e.target.value)} />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Webhook 地址</label>
                  <Input size="sm" placeholder="https://hooks.example.com/..."
                    value={String(settings['notify.webhook_url'] || '')}
                    onChange={e => updateSetting('notify.webhook_url', e.target.value)} />
                </div>
              </div>

              <Button size="sm" color="primary" startContent={<Save size={14} />} isDisabled={saving}
                onPress={() => save(pickSettings(NOTIFY_KEYS))}>{saving ? t('saving') : t('notify.settings')}</Button>
            </div>
          )}

          {tab === 'ui' && (
            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-1"><Monitor size={14} className="text-primary-600" />{t('settings.ui')}</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">{t('ui.theme')}</label>
                  <Dropdown>
                    <DropdownTrigger>
                      <Button size="sm" variant="flat" className="w-full justify-between">
                        {settings['ui.theme'] === 'dark' ? t('ui.theme.dark') : t('ui.theme.light')} <ChevronDown size={14} />
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu aria-label={t('ui.theme')} selectionMode="single"
                      selectedKeys={new Set([settings['ui.theme'] || 'light'])}
                      onSelectionChange={keys => {
                        const val = [...(keys as Set<string>)][0] as 'light' | 'dark';
                        if (val) {
                          updateSetting('ui.theme', val);
                          setTheme(val);
                        }
                      }}>
                      <DropdownItem key="light">{t('ui.theme.light')}</DropdownItem>
                      <DropdownItem key="dark">{t('ui.theme.dark')}</DropdownItem>
                    </DropdownMenu>
                  </Dropdown>
                </div>
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="flat"
                    onPress={() => setShowThemeEditor(true)}
                    startContent={<Palette size={14} />}
                    className="w-full bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary"
                  >
                    {lang === 'zh' ? '颜色' : 'Colors'}
                  </Button>
                </div>
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="flat"
                    onPress={() => setShowPersonalization(true)}
                    startContent={<ImageIcon size={14} />}
                    className="w-full bg-tertiary-50 dark:bg-tertiary-900/30 text-tertiary-600 dark:text-tertiary"
                  >
                    {lang === 'zh' ? '个性化' : 'Personalize'}
                  </Button>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">{t('ui.language')}</label>
                  <Dropdown>
                    <DropdownTrigger>
                      <Button size="sm" variant="flat" className="w-full justify-between">
                        {settings['ui.language'] === 'en' ? t('ui.lang.en') : t('ui.lang.zh')} <ChevronDown size={14} />
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu aria-label={t('ui.language')} selectionMode="single"
                      selectedKeys={new Set([settings['ui.language'] || 'zh'])}
                      onSelectionChange={keys => {
                        const val = [...(keys as Set<string>)][0] as 'zh' | 'en';
                        if (val) {
                          updateSetting('ui.language', val);
                          setLang(val);
                        }
                      }}>
                      <DropdownItem key="zh">{t('ui.lang.zh')}</DropdownItem>
                      <DropdownItem key="en">{t('ui.lang.en')}</DropdownItem>
                    </DropdownMenu>
                  </Dropdown>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">{t('ui.refreshInterval')}</label>
                  <Input size="sm" type="number" value={String(settings['ui.refresh_interval'] || '30')}
                    onChange={e => updateSetting('ui.refresh_interval', e.target.value)} />
                </div>
              </div>

              <div>
                <label className="text-xs text-gray-500 mb-2 block">{t('ui.defaultColumns')}</label>
                <div className="flex flex-wrap gap-1">
                  {[
                    { key: 'status', label: t('col.status') }, { key: 'icon', label: t('col.icon') },
                    { key: 'ip', label: t('col.ip') }, { key: 'mac', label: t('col.mac') },
                    { key: 'hostname', label: t('col.hostname') }, { key: 'type', label: t('col.type') },
                    { key: 'os', label: t('col.os') }, { key: 'ports', label: t('col.ports') },
                    { key: 'firstSeen', label: t('col.firstSeen') }, { key: 'lastSeen', label: t('col.lastSeen') },
                    { key: 'tags', label: t('col.tags') }, { key: 'actions', label: t('col.actions') },
                  ].map(({ key, label }) => (
                    <Chip key={key} size="sm" variant={defaultCols.includes(key) ? 'solid' : 'flat'}
                      color={defaultCols.includes(key) ? 'primary' : 'default'}
                      className="cursor-pointer"
                      onClick={() => {
                        if (defaultCols.includes(key))
                          updateSetting('ui.default_columns', defaultCols.filter(c => c !== key));
                        else
                          updateSetting('ui.default_columns', [...defaultCols, key]);
                      }}>{label}</Chip>
                  ))}
                </div>
              </div>

              <Button size="sm" color="primary" startContent={<Save size={14} />} isDisabled={saving}
                onPress={() => save(pickSettings(UI_KEYS))}>{saving ? t('saving') : t('ui.settings')}</Button>
            </div>
          )}

          {tab === 'data' && (
            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-1"><Database size={14} className="text-primary-600" />数据维护</h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Card className="bg-gray-50/50 dark:bg-background/50 border border-gray-200/20" radius="lg">
                  <CardBody className="p-4">
                    <Download size={20} className="text-tertiary mb-2" />
                    <p className="text-sm font-semibold">数据库备份</p>
                    <p className="text-xs text-gray-400 mb-3">下载 SQLite 数据库文件</p>
                    <Button size="sm" variant="flat" color="primary" startContent={<Download size={14} />}
                      onPress={handleBackup}>备份</Button>
                  </CardBody>
                </Card>
                <Card className="bg-gray-50/50 dark:bg-background/50 border border-gray-200/20" radius="lg">
                  <CardBody className="p-4">
                    <FileText size={20} className="text-primary-600 mb-2" />
                    <p className="text-sm font-semibold">导出全部数据</p>
                    <p className="text-xs text-gray-400 mb-3">导出设备+设置+历史 JSON</p>
                    <Button size="sm" variant="flat" color="secondary" startContent={<Download size={14} />}
                      onPress={handleExport}>导出</Button>
                  </CardBody>
                </Card>
              </div>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-sm font-semibold flex items-center gap-1"><Trash2 size={14} className="text-red-500" />清理与日志</h4>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-gray-500">保留活动日志天数</span>
                  <Input size="sm" type="number" className="w-20"
                    value={String(settings['data.keep_log_days'] || '90')}
                    onChange={e => updateSetting('data.keep_log_days', e.target.value)} />
                  <Button size="sm" variant="flat" color="danger" startContent={<Trash2 size={12} />}
                    onPress={handleCleanup}>清理旧日志</Button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-sm font-semibold flex items-center gap-1"><Activity size={14} className="text-tertiary" />系统日志</h4>
                  <Button size="sm" variant="light" startContent={<RefreshCw size={12} />}
                    onPress={loadLogs} isDisabled={logsLoading}>刷新</Button>
                </div>
                {logs.length > 0 ? (
                  <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 max-h-[300px] overflow-y-auto space-y-1">
                    {logs.map((log) => (
                      <div key={log.id} className="flex items-center justify-between text-xs py-1 border-b border-gray-100 dark:border-gray-800 last:border-0">
                        <div className="flex items-center gap-2">
                          <Chip size="sm" variant="flat" className="text-[10px] h-4">{log.event_type}</Chip>
                          <span className="font-mono text-gray-400">{log.device_ip}</span>
                          {log.hostname && <span className="text-gray-500">{log.hostname}</span>}
                        </div>
                        <span className="text-gray-400 flex-shrink-0">{log.created_at}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 text-center py-4">点击"刷新"加载系统日志</p>
                )}
              </div>
            </div>
          )}

          {tab === 'services' && (
            <div className="space-y-4">
              <h4 className="text-sm font-semibold flex items-center gap-1"><Box size={14} className="text-primary-600" />{t('settings.serviceMonitor') || '服务监控'}</h4>
              <p className="text-xs text-gray-400">{t('settings.serviceMonitorDesc') || '配置服务发现规则、API 密钥和监控行为'}</p>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold">{t('settings.serviceRules') || '发现规则'}</h4>
                <p className="text-xs text-gray-400">{t('settings.serviceRulesDesc') || '系统预置了 14 种常见自托管服务的识别规则（端口 + HTTP 指纹）。在「工具 → 服务集成中心」点击"发现服务"执行扫描。'}</p>
              </div>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold">{t('settings.apiKeys') || 'API 密钥'}</h4>
                <p className="text-xs text-gray-400">{t('settings.apiKeysDesc') || '在「工具 → 服务集成中心」中，可直接编辑服务实例的 IP 和端口信息。'}</p>
              </div>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold">{t('settings.pollInterval') || '检测间隔'}</h4>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-gray-500">{t('settings.pollIntervalLabel') || '服务状态轮询间隔（秒）'}</span>
                  <Input size="sm" type="number" className="w-24"
                    value={String(settings['services.poll_interval'] || '60')}
                    onChange={e => updateSetting('services.poll_interval', e.target.value)} />
                </div>
              </div>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold flex items-center gap-1"><SettingsIcon size={14} className="text-tertiary" />SNMP 配置</h4>
                <p className="text-xs text-gray-400">全局默认 SNMP Community，用于采集路由器/NAS 等设备的系统数据。可在具体设备的采集配置中覆盖。</p>
                <Input size="sm"
                  label="SNMP Community"
                  placeholder="public"
                  value={String(settings['monitor.snmp_community'] || '')}
                  onChange={e => updateSetting('monitor.snmp_community', e.target.value)}
                  className="max-w-[300px]"
                  description="默认 public，建议修改为自定义字符串" />
              </div>

              <div className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-semibold">{t('settings.serviceAlerts') || '告警规则'}</h4>
                <div className="space-y-2">
                  {[
                    { key: 'services.alert_offline', label: t('settings.alertOffline') || '服务离线通知' },
                  ].map(({ key, label }) => (
                    <div key={key} className="flex items-center justify-between">
                      <span className="text-sm">{label}</span>
                      <Switch isSelected={settings[key] === 'true' || settings[key] === true}
                        onValueChange={v => updateSetting(key, String(v))} size="sm" />
                    </div>
                  ))}
                </div>
              </div>

              <Button size="sm" color="primary" startContent={<Save size={14} />} isDisabled={saving}
                onPress={() => save(pickSettings(SERVICE_KEYS))}>{saving ? t('saving') : t('save') || '保存'}</Button>
            </div>
          )}

        </CardBody>
      </Card>
      <AnimatePresence>
        {showThemeEditor && (
          <ThemeEditorDrawer
            open={showThemeEditor}
            onClose={() => { setShowThemeEditor(false); refresh(); }}
            lang={lang}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showPersonalization && (
          <PersonalizationDrawer
            open={showPersonalization}
            onClose={() => { setShowPersonalization(false); refresh(); }}
            lang={lang}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
