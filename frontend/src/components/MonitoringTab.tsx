
import { useState, useEffect, useRef } from 'react';
import { Button } from '@heroui/button';
import { Card, CardBody } from '@heroui/card';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Spinner } from '@heroui/spinner';
import { Switch } from '@heroui/switch';
import toast from 'react-hot-toast';
import {
  Cpu, MemoryStick, HardDrive, Clock,
  Server, Zap, Settings, Wifi, Monitor,
  Check, Info, Smartphone, Tablet, Timer, Gauge,
} from 'lucide-react';
import {
  fetchMonitoringConfig, saveMonitoringConfig,
  collectMonitoringData, fetchMonitoringData,
  type MonitoringConfig,
} from '../store/api';

interface Props {
  deviceId: number;
  deviceIp: string;
  deviceType?: string;
  isLocal?: boolean;
}

const fmtBytes = (b: number) => {
  if (!b || b <= 0) return '-';
  const gb = b / (1024 * 1024 * 1024);
  return `${gb.toFixed(1)} GB`;
};

const CONFIDENCE_COLORS: Record<string, string> = {
  high: '#4ade80',
  medium: '#fbbf24',
  low: '#94a3b8',
};

const CONFIDENCE_LABELS: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export default function MonitoringTab({ deviceId, deviceIp, deviceType, isLocal }: Props) {
  const [config, setConfig] = useState<MonitoringConfig | null>(null);
  const [data, setData] = useState<any>(null);
  const [passiveData, setPassiveData] = useState<any>(null);
  const [lastCollected, setLastCollected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState(false);
  const [showConfig, setShowConfig] = useState(false);

  const [method, setMethod] = useState('auto');
  const [sshPort, setSshPort] = useState('22');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [snmpCommunity, setSnmpCommunity] = useState('public');

  // ── 自动采集频率 ──────────────────────────────
  const isPassiveDevice = ['phone', 'tablet', 'watch', 'smart', 'gaming', 'iot'].includes(deviceType || '');
  const [autoCollect, setAutoCollect] = useState(true);       // 自动采集开关（默认开启，1s 一次）
  const [intervalSec, setIntervalSec] = useState(1);          // 采集间隔（秒），默认 1s
  const [intervalInput, setIntervalInput] = useState('1');
  const [isCustomInterval, setIsCustomInterval] = useState(false);
  const [showAutoPanel, setShowAutoPanel] = useState(false);
  const [lastAutoError, setLastAutoError] = useState<string | null>(null);
  const collectingRef = useRef(false);
  const configDirtyRef = useRef(false);
  const INTERVAL_PRESETS = [0.5, 1, 2, 5, 10, 30, 60];

  // 配置变化自动保存（仅在用户修改配置字段后防抖保存，避免查看页面就自动写入）
  useEffect(() => {
    if (loading || !configDirtyRef.current) return;
    const t = setTimeout(() => {
      const payload: Partial<MonitoringConfig> = {
        method: method as any,
        ssh_port: parseInt(sshPort, 10) || 22,
        username,
        snmp_community: snmpCommunity,
        enabled: 1,
      };
      if (password !== '••••••••') payload.password = password;
      saveMonitoringConfig(deviceId, payload).catch(() => { /* 静默，采集时会再报错 */ });
    }, 500);
    return () => clearTimeout(t);
  }, [method, sshPort, username, password, snmpCommunity, deviceId, loading]);

  // 自动采集定时器：动态跟随 autoCollect / intervalSec，页面隐藏或配置加载中暂停
  useEffect(() => {
    if (loading || !autoCollect || isPassiveDevice) return;
    let cancelled = false;
    const ms = Math.max(500, Math.round(intervalSec * 1000));
    const timer = setInterval(async () => {
      if (cancelled || document.hidden || collectingRef.current) return;
      collectingRef.current = true;
      try {
        const result = await collectMonitoringData(deviceId);
        if (cancelled) return;
        setLastAutoError(null);
        if (result.data?._passive) {
          setPassiveData(result.data);
          setData(null);
        } else {
          setData(result.data);
          setPassiveData(null);
          setLastCollected(result.timestamp);
        }
      } catch (e: any) {
        if (!cancelled) {
          setLastAutoError(e?.response?.data?.error || e?.message || '采集失败');
        }
      } finally {
        collectingRef.current = false;
      }
    }, ms);
    return () => { cancelled = true; clearInterval(timer); };
  }, [loading, autoCollect, intervalSec, deviceId, isPassiveDevice]);

  const applyInterval = (val: number) => {
    if (isNaN(val)) return;
    const clamped = Math.max(0.5, val); // 最快 0.5s，最慢无上限
    setIntervalSec(clamped);
    setIntervalInput(String(clamped));
    setIsCustomInterval(!INTERVAL_PRESETS.includes(clamped));
  };

  useEffect(() => {
    let cancelled = false;
    configDirtyRef.current = false;
    setData(null);
    setPassiveData(null);
    setLastCollected(null);
    setLastAutoError(null);
    (async () => {
      setLoading(true);
      try {
        const cfg = await fetchMonitoringConfig(deviceId);
        if (cancelled) return;
        setConfig(cfg);
        setMethod(cfg.method || 'auto');
        setSshPort(String(cfg.ssh_port || 22));
        setUsername(cfg.username || '');
        setPassword(cfg.password || '');
        setSnmpCommunity(cfg.snmp_community || 'public');

        if (cfg.collected_data && Object.keys(cfg.collected_data).length > 0) {
          const d = cfg.collected_data;
          if (d._passive) {
            setPassiveData(d);
          } else {
            setData(d);
            setLastCollected(cfg.last_collected);
          }
        }
      } catch {} finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [deviceId]);

  const handleCollect = async () => {
    setCollecting(true);
    collectingRef.current = true;
    try {
      const payload: Partial<MonitoringConfig> = {
        method: method as any,
        ssh_port: parseInt(sshPort, 10) || 22,
        username,
        snmp_community: snmpCommunity,
        enabled: 1,
      };
      if (password !== '••••••••') payload.password = password;
      await saveMonitoringConfig(deviceId, payload);
      configDirtyRef.current = false;

      const result = await collectMonitoringData(deviceId);
      if (result.data?._passive) {
        setPassiveData(result.data);
        setData(null);
      } else {
        setData(result.data);
        setPassiveData(null);
        setLastCollected(result.timestamp);
      }
      setShowConfig(false);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || '采集失败');
    } finally {
      setCollecting(false);
      collectingRef.current = false;
    }
  };

  const getColor = (pct: number) => {
    if (pct < 50) return 'from-green-400 to-green-600';
    if (pct < 80) return 'from-yellow-400 to-yellow-600';
    return 'from-red-400 to-red-600';
  };

  if (loading) {
    return <div className="flex justify-center py-8"><Spinner size="lg" color="primary" /></div>;
  }

  return (
    <div className="space-y-3">
      {passiveData && (
        <Card className="bg-gradient-to-br from-tertiary-50/70 to-tertiary-100/30 dark:from-tertiary-900/70 dark:to-tertiary-800/30 backdrop-blur-sm border border-tertiary-200/30 dark:border-tertiary-700/30" radius="lg">
          <CardBody className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold flex items-center gap-1.5 text-tertiary-700 dark:text-tertiary">
                <Wifi size={14} />
                被动识别
              </h4>
              <Chip size="sm" variant="flat" color="success" startContent={<Check size={12} />}>
                {isPassiveDevice ? '已识别' : '基础完成'}
              </Chip>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs bg-white/50 dark:bg-black/20 rounded-lg p-3">
              {passiveData.hostname && passiveData.hostname !== deviceIp && (
                <div><span className="text-gray-400">主机名</span><p className="font-medium text-primary-900 dark:text-white">{passiveData.hostname}</p></div>
              )}
              {passiveData.osName && (
                <div><span className="text-gray-400">操作系统</span><p className="font-medium text-primary-900 dark:text-white">{passiveData.osName}</p></div>
              )}
              {passiveData._source && (
                <div><span className="text-gray-400">识别来源</span><Chip size="sm" variant="flat" className="h-4 text-[10px]">{passiveData._source}</Chip></div>
              )}
              {passiveData._confidence && (
                <div>
                  <span className="text-gray-400">置信度</span>
                  <Chip size="sm" variant="flat" className="h-4 text-[10px]"
                    style={{ color: CONFIDENCE_COLORS[passiveData._confidence] || '#94a3b8' }}>
                    {CONFIDENCE_LABELS[passiveData._confidence] || passiveData._confidence}
                  </Chip>
                </div>
              )}
            </div>
            {passiveData._hint && (
              <p className="text-[10px] text-gray-400 flex items-center gap-1">
                <Info size={10} />
                {passiveData._hint}
              </p>
            )}
          </CardBody>
        </Card>
      )}

      {!isPassiveDevice && (
        <div className="space-y-3">
          {!passiveData && !data && (
            <div className="text-center py-4 text-gray-400 bg-gray-50/30 dark:bg-background/30 rounded-xl">
              <Server size={28} className="mx-auto mb-2 opacity-30" />
              <p className="text-sm">暂无采集数据</p>
              <p className="text-xs mt-1">{isLocal ? '本地设备可直接采集' : '点击下方按钮采集设备信息'}</p>
            </div>
          )}

          {showConfig ? (
            <Card className="bg-white/80 dark:bg-content1/80" radius="lg">
              <CardBody className="p-4 space-y-3">
                <h4 className="text-sm font-semibold text-primary-900 dark:text-white flex items-center gap-2">
                  <Settings size={14} /> 采集配置
                </h4>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-[10px] text-gray-400 mb-1">采集方式</p>
                    <select
                      className="w-full px-2 py-1.5 text-sm rounded-lg border border-primary-200/50 dark:border-content2 bg-white dark:bg-content1 text-primary-900 dark:text-white"
                      value={method}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { configDirtyRef.current = true; setMethod(e.target.value); }}
                    >
                      <option value="auto">自动检测</option>
                      <option value="ssh">SSH (Linux)</option>
                      <option value="wmi">远程 WMI (Windows)</option>
                      <option value="snmp">SNMP (路由器/NAS)</option>
                    </select>
                  </div>
                  {method === 'ssh' && (
                    <>
                      <Input size="sm" label="SSH 端口" value={sshPort} onChange={e => { configDirtyRef.current = true; setSshPort(e.target.value); }} />
                      {!isLocal && <Input size="sm" label="用户名" value={username} onChange={e => { configDirtyRef.current = true; setUsername(e.target.value); }} />}
                      {!isLocal && <Input size="sm" label="密码" type="password" value={password} onChange={e => { configDirtyRef.current = true; setPassword(e.target.value); }} />}
                    </>
                  )}
                  {method === 'snmp' && (
                    <Input size="sm" label="SNMP Community" value={snmpCommunity} onChange={e => { configDirtyRef.current = true; setSnmpCommunity(e.target.value); }} />
                  )}
                  {method === 'wmi' && !isLocal && (
                    <>
                      <Input size="sm" label="用户名" value={username} onChange={e => { configDirtyRef.current = true; setUsername(e.target.value); }} />
                      <Input size="sm" label="密码" type="password" value={password} onChange={e => { configDirtyRef.current = true; setPassword(e.target.value); }} />
                    </>
                  )}
                </div>
                <div className="flex gap-2 justify-end">
                  <Button size="sm" variant="flat" onPress={() => setShowConfig(false)}>取消</Button>
                  <Button
                    size="sm" color="primary"
                    isDisabled={collecting}
                    startContent={collecting ? <Spinner size="sm" color="white" /> : <Zap size={14} />}
                    onPress={handleCollect}
                    className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
                  >
                    {collecting ? '采集中...' : '保存并采集'}
                  </Button>
                </div>
              </CardBody>
            </Card>
          ) : (
            <div className="flex gap-2 flex-wrap items-center">
              <Button size="sm" variant="flat" startContent={<Settings size={14} />}
                onPress={() => setShowConfig(true)}>采集配置</Button>
              <Button size="sm" variant="flat"
                color={autoCollect ? 'success' : 'default'}
                startContent={autoCollect ? <Gauge size={14} /> : <Timer size={14} />}
                onPress={() => setShowAutoPanel(!showAutoPanel)}>
                自动采集{autoCollect ? ` (${intervalSec}s)` : ''}
              </Button>
              <Button size="sm" color="primary"
                startContent={collecting ? <Spinner size="sm" color="white" /> : <Zap size={14} />}
                isDisabled={collecting}
                onPress={handleCollect}
                className="bg-gradient-to-r from-primary-400 to-primary-600 text-white"
              >
                {collecting ? '采集中...' : '立即采集'}
              </Button>
            </div>
          )}

          {showAutoPanel && (
            <Card className="bg-white/80 dark:bg-content1/80" radius="lg">
              <CardBody className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-primary-900 dark:text-white flex items-center gap-2">
                    <Timer size={14} /> 自动采集
                  </h4>
                  <Switch size="sm" isSelected={autoCollect} onValueChange={setAutoCollect}
                    classNames={{ label: 'text-xs text-gray-500' }}>
                    {autoCollect ? '已开启' : '已关闭'}
                  </Switch>
                </div>
                {lastAutoError && (
                  <div className="text-[10px] text-red-500 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                    <span className="font-semibold">上次自动采集失败：</span>{lastAutoError}
                  </div>
                )}
                {autoCollect && (
                  <>
                    <p className="text-[10px] text-gray-400 flex items-center gap-1">
                      <Info size={10} />
                      每 <span className="font-mono text-primary-600 dark:text-primary font-semibold">{intervalSec}s</span> 自动采集一次（最快 0.5s，无上限）
                    </p>
                    <div className="flex gap-1 flex-wrap">
                      {INTERVAL_PRESETS.map(p => (
                        <Chip key={p} size="sm"
                          variant={!isCustomInterval && intervalSec === p ? 'solid' : 'flat'}
                          color={!isCustomInterval && intervalSec === p ? 'primary' : 'default'}
                          className="cursor-pointer"
                          onClick={() => applyInterval(p)}
                        >{p}s</Chip>
                      ))}
                      <Chip size="sm"
                        variant={isCustomInterval ? 'solid' : 'flat'}
                        color={isCustomInterval ? 'primary' : 'default'}
                        className="cursor-pointer"
                        onClick={() => setIsCustomInterval(true)}
                      >自定义</Chip>
                    </div>
                    {isCustomInterval && (
                      <div className="flex items-center gap-2">
                        <Input size="sm" type="number" min={0.5} step={0.1}
                          value={intervalInput}
                          onChange={e => setIntervalInput(e.target.value)}
                          onBlur={() => applyInterval(parseFloat(intervalInput))}
                          onKeyDown={e => { if (e.key === 'Enter') applyInterval(parseFloat(intervalInput)); }}
                          className="w-32"
                          endContent={<span className="text-xs text-gray-400">秒</span>}
                        />
                        <Button size="sm" variant="flat" onPress={() => applyInterval(parseFloat(intervalInput))}>应用</Button>
                        <p className="text-[10px] text-gray-400">最小 0.5，任意大数值均可</p>
                      </div>
                    )}
                  </>
                )}
              </CardBody>
            </Card>
          )}

          {data && (
            <div className="space-y-3">
              {lastCollected && (
                <p className="text-[10px] text-gray-400">上次采集: {new Date(lastCollected).toLocaleString('zh-CN')}</p>
              )}

              {data.cpu && (
                <div className="bg-white/80 dark:bg-content1/80 rounded-xl p-4 border border-primary-200/20 dark:border-content2">
                  <div className="flex items-center gap-2 mb-2"><Cpu size={16} className="text-cyan-500" /><span className="text-xs font-semibold text-primary-900 dark:text-white">CPU</span></div>
                  {data.cpu.model && <p className="text-xs text-gray-400 mb-2 truncate">{data.cpu.model}</p>}
                  {data.cpu.cores > 0 && <p className="text-[10px] text-gray-400 mb-2">{data.cpu.cores} 核心</p>}
                  {typeof data.cpu.usagePercent === 'number' && data.cpu.usagePercent >= 0 && (
                    <div>
                      <div className="flex justify-between text-xs mb-1"><span className="text-gray-400">使用率</span><span className="font-bold">{Math.round(data.cpu.usagePercent)}%</span></div>
                      <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><div className={`h-full rounded-full bg-gradient-to-r ${getColor(data.cpu.usagePercent)}`} style={{ width: `${data.cpu.usagePercent}%` }} /></div>
                    </div>
                  )}
                  {data.cpu.loadAvg && <p className="text-[10px] text-gray-400 mt-1">负载: {data.cpu.loadAvg}</p>}
                </div>
              )}

              {data.memory && data.memory.total > 0 && (
                <div className="bg-white/80 dark:bg-content1/80 rounded-xl p-4 border border-primary-200/20 dark:border-content2">
                  <div className="flex items-center gap-2 mb-2"><MemoryStick size={16} className="text-purple-500" /><span className="text-xs font-semibold text-primary-900 dark:text-white">内存</span></div>
                  <div className="flex justify-between text-xs mb-1"><span className="text-gray-400">已用</span><span className="font-bold">{data.memory.percent}%</span></div>
                  <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden mb-1"><div className={`h-full rounded-full bg-gradient-to-r ${getColor(data.memory.percent)}`} style={{ width: `${data.memory.percent}%` }} /></div>
                  <div className="flex justify-between text-[10px] text-gray-400"><span>已用: {fmtBytes(data.memory.used)}</span><span>可用: {fmtBytes(data.memory.free)}</span></div>
                  <p className="text-[10px] text-gray-400 mt-0.5">总计: {fmtBytes(data.memory.total)}</p>
                </div>
              )}

              {data.disks && data.disks.length > 0 && (
                <div className="bg-white/80 dark:bg-content1/80 rounded-xl p-4 border border-primary-200/20 dark:border-content2">
                  <div className="flex items-center gap-2 mb-2"><HardDrive size={16} className="text-amber-500" /><span className="text-xs font-semibold text-primary-900 dark:text-white">磁盘</span></div>
                  <div className="space-y-2">
                    {data.disks.map((disk: any, i: number) => (
                      <div key={i} className="bg-gray-50 dark:bg-gray-800/30 rounded-lg p-2.5">
                        <div className="flex justify-between items-center mb-1"><span className="text-xs font-medium">{disk.drive || disk.label || `分区 ${i + 1}`}</span><span className="text-[10px] text-gray-400">{disk.percent || 0}%</span></div>
                        <div className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><div className={`h-full rounded-full bg-gradient-to-r ${getColor(disk.percent || 0)}`} style={{ width: `${disk.percent || 0}%` }} /></div>
                        <div className="flex justify-between text-[10px] text-gray-400 mt-0.5"><span>已用 {fmtBytes(disk.used)}</span><span>可用 {fmtBytes(disk.free)}</span></div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {data.uptime && data.uptime.seconds > 0 && (
                <div className="bg-white/80 dark:bg-content1/80 rounded-xl p-4 border border-primary-200/20 dark:border-content2">
                  <div className="flex items-center gap-2 mb-1"><Clock size={16} className="text-blue-500" /><span className="text-xs font-semibold text-primary-900 dark:text-white">运行时长</span></div>
                  <p className="text-sm font-bold">{data.uptime.label || '-'}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
