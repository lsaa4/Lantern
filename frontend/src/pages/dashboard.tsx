import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Tabs, Tab } from '@heroui/tabs';
import { Card, CardBody, CardHeader } from '@heroui/card';
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip as ReTooltip, ResponsiveContainer, Legend } from 'recharts';
import {
  Monitor, Wifi, RefreshCw, Clock,
  WifiOff, ChartBar, ChartPie,
  Plus, Info, Network,
  Activity, Server, Box,
} from 'lucide-react';
import { Device, DashboardStats, NetworkInterface, ScanHistoryEntry } from '../types/device';
import { TYPE_LABELS, OS_LABELS, OS_COLORS, formatTime } from '../utils/device';
import { PIE_COLORS } from '../utils/constants';
import { useT } from '../store/i18n';
import { useDashboard } from '../store/dashboard-store';
import DeviceList from '../components/DeviceList';
import ServicesPanel from '../components/ServicesPanel';

function StatCard({ label, value, icon, bg, text, border, active, onClick }: {
  label: string; value: number; icon: React.ReactNode;
  bg: string; text: string; border: string;
  active?: boolean; onClick?: () => void;
}) {
  return (
    <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
      onClick={onClick}
      className={`cursor-pointer select-none ${active ? 'ring-2 ring-primary-600 ring-offset-2 dark:ring-offset-background rounded-2xl' : ''}`}
    >
      <Card className={`bg-gradient-to-br ${bg} border ${border} shadow-sm hover:shadow-md transition-all`} radius="lg">
        <CardBody className="p-4">
          <div className="flex items-center justify-between">
            <div className={`${text} text-2xl leading-none`}>{icon}</div>
            <span className={`text-3xl font-bold ${text}`}>{value}</span>
          </div>
          <p className={`text-xs mt-2 ${text} opacity-80`}>{label}</p>
        </CardBody>
      </Card>
    </motion.div>
  );
}

export default function Dashboard() {
  const { t } = useT();
  const [searchParams] = useSearchParams();
  const {
    devices, stats, loading, scanning, search, setSearch, networkInfo,
    selectedTab, setSelectedTab, history,
    typeFilter, setTypeFilter, osFilter, setOsFilter, statusFilter, setStatusFilter,
    load, ensureStarted, handleScan, handleSaveNote, handleDelete, clearFilters,
  } = useDashboard();

  useEffect(() => { ensureStarted(); }, [ensureStarted]);

  // 记录已处理过的 deviceId，避免轮询/重复渲染反复重置搜索
  const handledDeviceIdRef = useRef<string | null>(null);

  useEffect(() => {
    const deviceId = searchParams.get('deviceId');
    if (!deviceId || handledDeviceIdRef.current === deviceId) return;
    if (devices.length > 0) {
      const dev = devices.find(d => d.id === parseInt(deviceId));
      if (dev) {
        handledDeviceIdRef.current = deviceId;
        setSearch(dev.ip || dev.hostname || '');
        setSelectedTab('devices');
      }
    }
  }, [searchParams, devices, setSearch, setSelectedTab]);

  const hasFilters = !!(typeFilter || osFilter || statusFilter || search);

  const typeChartData = Object.entries(stats?.typeDistribution || {}).map(([name, value]) => ({
    name: TYPE_LABELS[name] || name, value,
  }));

  const osChartData = Object.entries(stats?.osDistribution || {}).map(([name, value]) => ({
    name: OS_LABELS[name] || name, value,
  }));

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl font-bold text-primary-900 dark:text-white">{t('dashboard.title')}</h1>
          <p className="text-sm text-gray-500 mt-1 flex items-center gap-1 flex-wrap">
            <Wifi className="inline" size={14} />
            已发现 <span className="text-primary-600 font-semibold">{stats?.total || devices.length}</span> 台设备，
            <span className="text-green-500 font-semibold">{stats?.online || 0}</span> 台在线
            {networkInfo.length > 0 && (<span className="text-gray-400"> · 本机: {networkInfo[0]?.ip}</span>)}
            {hasFilters && (
              <Chip size="sm" variant="flat" color="primary" className="cursor-pointer ml-1" onClick={clearFilters}>
                已筛选 · 清除
              </Chip>
            )}
          </p>
        </div>
        <Button color="primary" variant="shadow"
          startContent={scanning ? <Spinner size="sm" color="white" /> : <RefreshCw className={scanning ? 'animate-spin' : ''} />}
          onPress={handleScan} isDisabled={scanning}
          className="bg-gradient-to-r from-primary-400 to-primary-600 shadow-lg shadow-primary-400/30 text-white"
        >
          {scanning ? t('dashboard.scanning') : t('dashboard.scan')}
        </Button>
      </motion.div>

      {stats && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
          className="grid grid-cols-2 md:grid-cols-5 gap-3"
        >
          <StatCard label={t('dashboard.total')} value={stats.total}
            icon={<span>🖥️</span>}
            bg="from-primary-50 to-primary-100 dark:from-primary-900 dark:to-primary-800"
            text="text-primary-600 dark:text-primary" border="border-primary-200/30"
            active={!hasFilters} onClick={clearFilters}
          />
          <StatCard label={t('dashboard.online')} value={stats.online}
            icon={<span>🟢</span>}
            bg="from-green-50 to-green-100 dark:from-green-900/20 dark:to-green-900/30"
            text="text-green-600 dark:text-green-400" border="border-green-200/30"
            active={statusFilter === 'online'}
            onClick={() => { setStatusFilter(statusFilter === 'online' ? null : 'online'); setTypeFilter(null); setOsFilter(null); }}
          />
          <StatCard label={t('dashboard.offline')} value={stats.offline}
            icon={<span>⚫</span>}
            bg="from-gray-50 to-gray-100 dark:from-gray-800 dark:to-gray-800/50"
            text="text-gray-500" border="border-gray-200/20"
            active={statusFilter === 'offline'}
            onClick={() => { setStatusFilter(statusFilter === 'offline' ? null : 'offline'); setTypeFilter(null); setOsFilter(null); }}
          />
          <StatCard label={t('dashboard.todayNew')} value={stats.todayNew}
            icon={<span>✨</span>}
            bg="from-tertiary-50 to-tertiary-100 dark:from-tertiary-900 dark:to-tertiary-800"
            text="text-tertiary-600 dark:text-tertiary" border="border-tertiary-200/30"
          />
          <StatCard label={t('dashboard.unidentified')} value={stats.unidentified}
            icon={<span>❓</span>}
            bg="from-amber-50 to-amber-100 dark:from-amber-900/20 dark:to-amber-900/30"
            text="text-amber-600 dark:text-amber-400" border="border-amber-200/30"
            active={typeFilter === 'unknown'}
            onClick={() => { setTypeFilter(typeFilter === 'unknown' ? null : 'unknown'); setStatusFilter(null); setOsFilter(null); }}
          />
        </motion.div>
      )}

      {stats && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          className="grid grid-cols-1 lg:grid-cols-2 gap-4"
        >
          <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2 shadow-sm">
            <CardHeader className="pb-0 pt-4 px-5">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <ChartPie className="text-primary-600" /> 设备类型分布
              </h3>
            </CardHeader>
            <CardBody className="p-2">
              {typeChartData.length === 0 ? (
                <p className="text-center py-8 text-gray-400 text-sm">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <PieChart>
                    <Pie data={typeChartData} cx="50%" cy="50%" innerRadius={55} outerRadius={95} paddingAngle={3}
                      dataKey="value" cursor="pointer"
                      onClick={(entry: any) => {
                        const key = Object.entries(TYPE_LABELS).find(([, v]) => v === entry.name)?.[0];
                        if (key) setTypeFilter(typeFilter === key ? null : key);
                      }}
                    >
                      {typeChartData.map((_, idx) => (
                        <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} stroke="transparent" />
                      ))}
                    </Pie>
                    <ReTooltip formatter={(val: any) => `${val} 台`} />
                    <Legend
                      content={({ payload }: any) => (
                        <div className="flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-xs mt-1">
                          {payload?.map((entry: any, idx: number) => (
                            <span key={idx} className="inline-flex items-center gap-1 cursor-pointer hover:underline"
                              onClick={() => {
                                const key = Object.entries(TYPE_LABELS).find(([, v]) => v === entry.value)?.[0];
                                if (key) setTypeFilter(typeFilter === key ? null : key);
                              }}
                            >
                              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: entry.color }} />
                              {entry.value}
                            </span>
                          ))}
                        </div>
                      )}
                    />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </CardBody>
          </Card>

          <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2 shadow-sm">
            <CardHeader className="pb-0 pt-4 px-5">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <ChartBar className="text-tertiary" /> 操作系统分布
              </h3>
            </CardHeader>
            <CardBody className="p-2">
              {osChartData.length === 0 ? (
                <p className="text-center py-8 text-gray-400 text-sm">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={osChartData} margin={{ top: 5, right: 5, left: -15, bottom: 5 }}>
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <ReTooltip formatter={(val: any) => `${val} 台`} />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]} cursor="pointer"
                      onClick={(entry: any) => {
                        const label = entry?.name || '';
                        const key = Object.entries(OS_LABELS).find(([, v]) => v === label)?.[0];
                        if (key) setOsFilter(osFilter === key ? null : key);
                      }}
                    >
                      {osChartData.map((_, idx) => {
                        const osName = osChartData[idx].name;
                        const osKey = Object.entries(OS_LABELS).find(([, v]) => v === osName)?.[0] || '';
                        return <Cell key={idx} fill={OS_COLORS[osKey] || PIE_COLORS[idx % PIE_COLORS.length]} />;
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardBody>
          </Card>
        </motion.div>
      )}

      {stats && stats.recent && stats.recent.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
          <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2 shadow-sm">
            <CardHeader className="pb-0 pt-4 px-5">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Clock className="text-tertiary" /> 最近活跃设备
              </h3>
            </CardHeader>
            <CardBody className="p-3">
              <div className="flex overflow-x-auto gap-2 pb-1">
                {stats.recent.slice(0, 10).map((d, i) => (
                  <motion.div key={d.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}
                    className="flex-shrink-0 bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 min-w-[180px] cursor-pointer hover:bg-primary-100/50 dark:hover:bg-content2/50 transition-colors"
                    onClick={() => { setSearch(d.ip); setSelectedTab('devices'); }}
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className={`status-dot ${d.is_online ? 'online' : 'offline'}`} />
                      <span className="text-xs font-medium text-primary-900 dark:text-white truncate">{d.display_name}</span>
                    </div>
                    <p className="text-[10px] text-gray-400 font-mono">{d.ip}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <Chip size="sm" variant="flat" className="h-5 text-[10px]"
                        style={{ backgroundColor: (OS_COLORS[d.os] || '#94a3b8') + '20', color: OS_COLORS[d.os] || '#94a3b8' }}
                      >{OS_LABELS[d.os] || d.os}</Chip>
                      <span className="text-[10px] text-gray-400">{formatTime(d.last_seen)}</span>
                    </div>
                  </motion.div>
                ))}
              </div>
            </CardBody>
          </Card>
        </motion.div>
      )}

      <Tabs selectedKey={selectedTab} onSelectionChange={(key) => setSelectedTab(String(key))}
        color="primary" variant="underlined"
        classNames={{ tabList: 'border-b border-primary-200/20', tab: 'data-[selected=true]:text-primary-600' }}
      >
        <Tab key="devices" title={<span className="flex items-center gap-1"><Monitor size={16} />{t('dashboard.deviceList')}</span>} />
        <Tab key="services" title={<span className="flex items-center gap-1"><Box size={16} />{t('services.title')}</span>} />
        <Tab key="network" title={<span className="flex items-center gap-1"><Network size={16} />{t('dashboard.network')}</span>} />
        <Tab key="history" title={<span className="flex items-center gap-1"><Clock size={16} />{t('dashboard.scanHistory')}</span>} />
      </Tabs>

      {selectedTab === 'devices' && (
        <DeviceList
          devices={devices}
          loading={loading}
          scanning={scanning}
          onScan={handleScan}
          onRefresh={load}
          onDelete={handleDelete}
          onUpdateNote={handleSaveNote}
          search={search}
          onSearchChange={setSearch}
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
          osFilter={osFilter}
          onOsFilterChange={setOsFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          onClearFilters={clearFilters}
        />
      )}

      {selectedTab === 'services' && (
        <ServicesPanel />
      )}

      {selectedTab === 'network' && (
        <div className="space-y-6">
          <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2">
            <CardHeader className="pb-0 pt-4 px-5">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Network className="text-tertiary" /> 本机网络接口
              </h3>
            </CardHeader>
            <CardBody className="p-5">
              {networkInfo.length === 0 ? (
                <p className="text-sm text-gray-400">未获取到网络信息</p>
              ) : (
                <div className="space-y-3">
                  {networkInfo.map((ni, i) => (
                    <div key={i} className="bg-gray-50/50 dark:bg-background/50 rounded-xl p-3 text-xs space-y-1">
                      <div className="flex justify-between"><span className="text-gray-400">接口</span><span className="font-medium">{ni.name}</span></div>
                      <div className="flex justify-between"><span className="text-gray-400">IP</span><span className="font-mono">{ni.ip}</span></div>
                      <div className="flex justify-between"><span className="text-gray-400">子网掩码</span><span className="font-mono">{ni.netmask}</span></div>
                      <div className="flex justify-between"><span className="text-gray-400">MAC</span><span className="font-mono">{ni.mac}</span></div>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {selectedTab === 'history' && (
        <Card className="bg-white/70 dark:bg-content1/70 backdrop-blur-lg border border-primary-200/20 dark:border-content2">
          <CardHeader className="pb-0 pt-4 px-5">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Clock className="text-tertiary" /> 扫描记录
            </h3>
          </CardHeader>
          <CardBody className="p-5">
            {history.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">暂无扫描记录</p>
            ) : (
              <div className="space-y-2">
                {history.map((h) => (
                  <div key={h.id} className="flex items-center justify-between bg-gray-50/50 dark:bg-background/50 rounded-xl px-4 py-3 text-xs">
                    <div className="flex items-center gap-3">
                      <Activity className="text-tertiary" size={14} />
                      <span>{h.scanned_at}</span>
                    </div>
                    <div className="flex gap-4">
                      <span>发现 <strong className="text-primary-600">{h.total_found}</strong> 台</span>
                      {h.new_devices > 0 && <span>新增 <strong className="text-green-500">{h.new_devices}</strong> 台</span>}
                      <span className="text-gray-400">{h.duration_ms}ms</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
