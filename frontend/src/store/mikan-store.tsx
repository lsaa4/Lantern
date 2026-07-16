import { createContext, useContext, useState, useCallback, type ReactNode, useEffect } from 'react';
import { api, fetchServices } from './api';
import type { MikanAnime, MikanTorrentItem, QbInstance } from '../types/mikan';

export interface MikanStatus { loggedIn: boolean; subscriptionCount: number; hasCredentials: boolean; }

export interface MikanContextValue {
  // Login
  loginStatus: MikanStatus | null;
  loginLoading: boolean;
  loginError: string;
  checkStatus: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;

  // RSS data
  rssItems: MikanTorrentItem[];
  rssAnimes: MikanAnime[];
  rssLoading: boolean;
  rssError: string;
  fetchRSS: () => Promise<void>;

  // Download
  downloading: string | null;
  downloadError: string;
  downloadToQb: (torrentUrl: string, qbServiceId: number, filename: string) => Promise<{ok: boolean; error?: string}>;

  // qBittorrent
  qbInstances: QbInstance[];
  qbLoading: boolean;
  selectedQbId: number | null;
  setSelectedQbId: (id: number | null) => void;
  fetchQbInstances: () => Promise<void>;
}

const MikanContext = createContext<MikanContextValue | null>(null);

export function MikanProvider({ children }: { children: ReactNode }) {
  const [loginStatus, setLoginStatus] = useState<MikanStatus | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [rssItems, setRssItems] = useState<MikanTorrentItem[]>([]);
  const [rssAnimes, setRssAnimes] = useState<MikanAnime[]>([]);
  const [rssLoading, setRssLoading] = useState(false);
  const [rssError, setRssError] = useState('');

  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');

  const [qbInstances, setQbInstances] = useState<QbInstance[]>([]);
  const [qbLoading, setQbLoading] = useState(false);
  const [selectedQbId, setSelectedQbId] = useState<number | null>(null);

  // ── Login / Status ──────────────────────────────────────
  const checkStatus = useCallback(async () => {
    try {
      const { data } = await api.get('/mikan/status');
      setLoginStatus(data);
    } catch { setLoginStatus(null); }
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<boolean> => {
    setLoginLoading(true);
    setLoginError('');
    try {
      const { data } = await api.post('/mikan/login', { username, password });
      setLoginStatus({ loggedIn: true, subscriptionCount: data.subscriptionCount, hasCredentials: true });
      setLoginLoading(false);
      return true;
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || '登录失败';
      setLoginError(msg);
      setLoginLoading(false);
      return false;
    }
  }, []);

  const logout = useCallback(async () => {
    await api.post('/mikan/logout');
    setLoginStatus(null);
    setRssItems([]);
    setRssAnimes([]);
  }, []);

  // ── RSS Fetch ────────────────────────────────────────────
  const fetchRSS = useCallback(async () => {
    console.log('[mikan-ui] fetchRSS called');
    setRssLoading(true);
    setRssError('');
    try {
      const { data } = await api.post('/mikan/rss', {});
      console.log('[mikan-ui] fetchRSS response:', data.total, 'items');
      setRssItems(data.items || []);
      setRssAnimes(data.animes || []);
      if ((data.items || []).length === 0) setRssError('RSS 中没有找到种子项');
      if (data.errors) setRssError('部分番剧获取失败: ' + data.errors.join(', '));
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || 'RSS 解析失败';
      console.error('[mikan-ui] fetchRSS error:', msg, e?.response?.status);
      setRssError(msg);
      setRssItems([]);
      setRssAnimes([]);
    } finally { setRssLoading(false); }
  }, []);

  // ── Download ─────────────────────────────────────────────
  const downloadToQb = useCallback(async (torrentUrl: string, qbServiceId: number, filename: string): Promise<{ok: boolean; error?: string}> => {
    setDownloading(filename);
    setDownloadError('');
    try {
      await api.post('/mikan/download', { torrentUrl, qbServiceId, filename });
      setDownloading(null);
      return { ok: true };
    } catch (e: any) {
      const msg = e?.response?.data?.error || e?.message || '下载失败';
      setDownloadError(msg);
      setDownloading(null);
      return { ok: false, error: msg };
    }
  }, []);

  // ── qBittorrent ──────────────────────────────────────────
  const fetchQbInstances = useCallback(async () => {
    setQbLoading(true);
    try {
      const { data } = await api.get('/mikan/qb-instances');
      console.log('[mikan] qb-instances from mikan route:', data.instances?.length || 0, 'items', data.instances?.map((s: any) => ({id: s.id, name: s.name})));
      setQbInstances(data.instances || []);
    } catch (err1) {
      console.warn('[mikan] qb-instances route failed, trying /services fallback:', err1);
      try {
        const svcs = await fetchServices();
        const qb = svcs.filter(s => s.service_id === 'qbittorrent' || (s.service_id === 'unknown' && s.port === 8080));
        console.log('[mikan] qb-instances from /services fallback:', qb.length, 'items', qb.map(s => ({id: s.id, name: s.service_name})));
        setQbInstances(qb.map(s => ({
          id: s.id, name: s.service_name || `qBittorrent @ ${s.device_ip}`,
          host: s.device_ip, port: s.port, protocol: s.protocol, url: s.url,
        })));
      } catch (err2) {
        console.error('[mikan] qb-instances /services fallback also failed:', err2);
        setQbInstances([]);
      }
    } finally { setQbLoading(false); }
  }, []);

  return (
    <MikanContext.Provider value={{
      loginStatus, loginLoading, loginError, checkStatus, login, logout,
      rssItems, rssAnimes, rssLoading, rssError, fetchRSS,
      downloading, downloadError, downloadToQb,
      qbInstances, qbLoading, selectedQbId, setSelectedQbId, fetchQbInstances,
    }}>
      {children}
    </MikanContext.Provider>
  );
}

export function useMikan() {
  const ctx = useContext(MikanContext);
  if (!ctx) throw new Error('useMikan must be used within MikanProvider');
  return ctx;
}
