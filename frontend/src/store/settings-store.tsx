import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { api } from './api';

const CACHE_TTL = 60 * 1000;

export interface SettingsContextValue {
  settings: Record<string, any>;
  loading: boolean;
  saving: boolean;
  ensureLoaded: () => void;
  refresh: () => Promise<void>;
  updateSetting: (key: string, value: any) => void;
  save: (updates: Record<string, any>) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const lastFetchedRef = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const { data } = await api.get('/settings');
      setSettings(data);
      lastFetchedRef.current = Date.now();
    } catch { toast.error('无法加载设置'); }
    finally { setLoading(false); }
  }, []);

  const ensureLoaded = useCallback(() => {
    if (Date.now() - lastFetchedRef.current < CACHE_TTL && lastFetchedRef.current > 0) {
      setLoading(false);
      return;
    }
    refresh();
  }, [refresh]);

  const updateSetting = useCallback((key: string, value: any) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  }, []);

  const save = useCallback(async (updates: Record<string, any>) => {
    setSaving(true);
    try {
      const { data } = await api.put('/settings', updates);
      setSettings(data.settings);
      lastFetchedRef.current = Date.now();
      toast.success('已保存');
    } catch { toast.error('保存失败'); }
    finally { setSaving(false); }
  }, []);

  const value: SettingsContextValue = { settings, loading, saving, ensureLoaded, refresh, updateSetting, save };
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within a SettingsProvider');
  return ctx;
}
