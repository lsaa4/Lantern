import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { fetchDevices, fetchStats, scanLAN, updateDevice, deleteDevice, getScanHistory, api } from './api';
import { Device, DashboardStats, NetworkInterface, ScanHistoryEntry } from '../types/device';
import { useT } from './i18n';

const LS_TAB = 'lantern_dashboard_tab';

export interface DashboardContextValue {
  devices: Device[];
  stats: DashboardStats | null;
  loading: boolean;
  scanning: boolean;
  search: string;
  setSearch: (s: string) => void;
  networkInfo: NetworkInterface[];
  selectedTab: string;
  setSelectedTab: (t: string) => void;
  history: ScanHistoryEntry[];
  typeFilter: string | null;
  setTypeFilter: (f: string | null) => void;
  osFilter: string | null;
  setOsFilter: (f: string | null) => void;
  statusFilter: 'online' | 'offline' | null;
  setStatusFilter: (f: 'online' | 'offline' | null) => void;
  load: () => Promise<void>;
  loadNetworkInfo: () => Promise<void>;
  ensureStarted: () => void;
  handleScan: () => Promise<void>;
  handleSaveNote: (id: number, note: string) => Promise<void>;
  handleDelete: (id: number, ip: string) => Promise<void>;
  clearFilters: () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const [devices, setDevices] = useState<Device[]>([]);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [networkInfo, setNetworkInfo] = useState<NetworkInterface[]>([]);
  const [selectedTab, setSelectedTabState] = useState(() => localStorage.getItem(LS_TAB) || 'devices');
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [osFilter, setOsFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'online' | 'offline' | null>(null);

  const startedRef = useRef(false);
  const mountedRef = useRef(true);
  const intervalsRef = useRef<ReturnType<typeof setInterval>[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      intervalsRef.current.forEach(clearInterval);
      intervalsRef.current = [];
    };
  }, []);

  const setSelectedTab = useCallback((tab: string) => {
    setSelectedTabState(tab);
    localStorage.setItem(LS_TAB, tab);
  }, []);

  const load = useCallback(async () => {
    try {
      const [d, s, h] = await Promise.all([fetchDevices(), fetchStats(), getScanHistory()]);
      setDevices(d);
      setStats(s);
      setHistory(h);
    } catch (err: any) {
      if (err?.response?.status !== 401) {
        toast.error(t('backendError'));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadNetworkInfo = useCallback(async () => {
    try {
      const { data } = await api.get('/devices/network/info');
      setNetworkInfo(data.interfaces || []);
    } catch {}
  }, []);

  const ensureStarted = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    load();
    loadNetworkInfo();
    (async () => {
      let intervalMs = 30000;
      try {
        const { data } = await api.get('/settings');
        const intervalSec = parseInt(data['ui.refresh_interval'] || '30', 10);
        intervalMs = Number.isFinite(intervalSec) ? Math.max(5000, intervalSec * 1000) : 30000;
      } catch {}
      if (!mountedRef.current) return;
      const id = setInterval(() => {
        if (document.hidden) return;
        load();
      }, intervalMs);
      intervalsRef.current.push(id);
    })();
  }, [load, loadNetworkInfo]);

  const handleScan = useCallback(async () => {
    setScanning(true);
    try {
      const result = await scanLAN();
      toast.success(t('scanComplete', { total: result.total, new: result.new }));
      await load();
    } catch (e: any) {
      toast.error(e?.message || t('scanFailed'));
    } finally {
      setScanning(false);
    }
  }, [load, t]);

  const handleSaveNote = useCallback(async (id: number, note: string) => {
    await updateDevice(id, { notes: note });
    toast.success(t('saved'));
    load();
  }, [load]);

  const handleDelete = useCallback(async (id: number, ip: string) => {
    if (confirm(t('confirmDelete', { ip }))) {
      await deleteDevice(id);
      toast.success(t('deleted'));
      load();
    }
  }, [load, t]);

  const clearFilters = useCallback(() => {
    setTypeFilter(null); setOsFilter(null); setStatusFilter(null); setSearch('');
  }, []);

  const value: DashboardContextValue = {
    devices, stats, loading, scanning, search, setSearch, networkInfo,
    selectedTab, setSelectedTab, history,
    typeFilter, setTypeFilter, osFilter, setOsFilter, statusFilter, setStatusFilter,
    load, loadNetworkInfo, ensureStarted, handleScan, handleSaveNote, handleDelete, clearFilters,
  };

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboard() {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error('useDashboard must be used within a DashboardProvider');
  return ctx;
}
