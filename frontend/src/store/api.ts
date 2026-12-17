import axios from 'axios';
import { Device, ScanResult, DashboardStats } from '../types/device';

const AUTH_TOKEN_KEY = 'lantern_auth_token';
const STORAGE_TOKEN_KEY = 'lantern_storage_token';

export function getToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
}

export function isAuthenticated(): boolean {
  return !!getToken();
}

export function getStorageToken(): string | null {
  return localStorage.getItem(STORAGE_TOKEN_KEY);
}

export function decodeJwtPayload(token: string | null): Record<string, any> | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function setStorageToken(token: string): void {
  localStorage.setItem(STORAGE_TOKEN_KEY, token);
}

export function clearStorageToken(): void {
  localStorage.removeItem(STORAGE_TOKEN_KEY);
}

export function isStorageAuthenticated(): boolean {
  return !!getStorageToken();
}

export const api = axios.create({ baseURL: '/api', timeout: 10000 });

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      clearToken();
      window.dispatchEvent(new Event('auth:logout'));
    }
    return Promise.reject(error);
  }
);

export const storageApi = axios.create({ baseURL: '/api' });

storageApi.interceptors.request.use((config) => {
  const token = getStorageToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

storageApi.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      clearStorageToken();
      window.dispatchEvent(new Event('storage:logout'));
    }
    return Promise.reject(error);
  }
);

export async function login(key: string): Promise<string> {
  const { data } = await api.post('/auth/login', { key });
  setToken(data.token);
  window.dispatchEvent(new Event('auth:login'));
  return data.token;
}

export async function fetchAuthKey(): Promise<string> {
  const { data } = await api.get('/auth/key');
  return data.key;
}

export async function loginStorage(key: string): Promise<string> {
  const { data } = await storageApi.post('/auth/login-storage', { key });
  setStorageToken(data.token);
  window.dispatchEvent(new Event('storage:login'));
  return data.token;
}

export async function fetchStorageKey(): Promise<string> {
  const { data } = await api.get('/auth/storage-key');
  return data.key;
}

export async function fetchDevices(): Promise<Device[]> {
  const { data } = await api.get('/devices');
  return data.devices;
}

export interface MonitoringConfig {
  device_id: number;
  method: 'auto' | 'ssh' | 'wmi' | 'snmp';
  ssh_port: number;
  username: string;
  password: string;
  private_key: string;
  snmp_community: string;
  enabled: number;
  last_collected: string | null;
  collected_data: any;
}

export async function fetchMonitoringConfig(deviceId: number): Promise<MonitoringConfig> {
  const { data } = await api.get(`/devices/${deviceId}/monitoring-config`);
  return data;
}

export async function saveMonitoringConfig(deviceId: number, config: Partial<MonitoringConfig>): Promise<MonitoringConfig> {
  const { data } = await api.patch(`/devices/${deviceId}/monitoring-config`, config);
  return data;
}

export async function collectMonitoringData(deviceId: number): Promise<{ success: boolean; data: any; timestamp: string }> {
  const { data } = await api.post(`/devices/${deviceId}/monitoring/collect`);
  return data;
}

export async function fetchMonitoringData(deviceId: number): Promise<{ data: any; last_collected: string | null }> {
  const { data } = await api.get(`/devices/${deviceId}/monitoring/data`);
  return data;
}

export async function fetchStats(): Promise<DashboardStats> {
  const { data } = await api.get('/devices/stats');
  return data;
}

export async function scanLAN(): Promise<ScanResult> {
  const { data } = await api.post('/devices/scan', undefined, { timeout: 120000 });
  return data;
}

export async function updateDevice(id: number, body: Partial<Device>): Promise<Device> {
  const { data } = await api.patch(`/devices/${id}`, body);
  return data.device;
}

export async function deleteDevice(id: number): Promise<void> {
  await api.delete(`/devices/${id}`);
}

export async function getScanHistory() {
  const { data } = await api.get('/devices/history');
  return data.history;
}

export interface FsEntry {
  id: string;
  name: string;
  type: 'file' | 'folder';
  size: number;
  modified: string;
  ext: string;
}

export interface LocalDeviceInfo {
  uptime: { seconds: number; days: number; hours: number; minutes: number; label: string };
  cpu: { model: string; cores: number; physicalCores: number; usagePercent: number };
  memory: {
    total: number; used: number; free: number; percent: number;
    totalFormatted: string; usedFormatted: string; freeFormatted: string;
  };
  gpu: { gpus: Array<{ name: string; vram: string; driverVersion: string }> };
  os: { platform: string; name: string; version: string; arch: string; hostname: string };
  disks: {
    disks: Array<{
      drive: string; label: string;
      total: number; used: number; free: number; percent: number;
      totalFormatted: string; usedFormatted: string; freeFormatted: string;
    }>
  };
  timestamp: string;
}

export async function fetchLocalDeviceInfo(): Promise<LocalDeviceInfo> {
  const { data } = await api.get('/local-device/info');
  return data;
}

export async function fetchLocalFsList(dirPath?: string): Promise<{ path: string; files: FsEntry[] }> {
  const { data } = await storageApi.get('/local-device/fs/list', { params: { path: dirPath || '' } });
  return data;
}

export async function fetchLocalFsDrives(): Promise<{ path: string; files: FsEntry[] }> {
  const { data } = await storageApi.get('/local-device/fs/drives');
  return data;
}

export async function createLocalFsDir(parentPath: string, name: string): Promise<FsEntry> {
  const { data } = await storageApi.post('/local-device/fs/mkdir', { parentPath, name });
  return data;
}

export async function deleteLocalFsEntry(filePath: string): Promise<{ success: boolean }> {
  const { data } = await storageApi.delete('/local-device/fs/delete', { params: { path: filePath } });
  return data;
}

export async function renameLocalFsEntry(filePath: string, newName: string): Promise<{ success: boolean; newPath: string }> {
  const { data } = await storageApi.post('/local-device/fs/rename', { subPath: filePath, newName });
  return data;
}

export function getLocalDeviceDownloadUrl(filePath: string, download?: boolean): string {
  const token = getStorageToken();
  const params = new URLSearchParams({ path: filePath });
  if (token) params.set('token', token);
  if (download) params.set('download', '1');
  return `/api/local-device/fs/download?${params.toString()}`;
}

export function getLocalDeviceMediaUrl(filePath: string): string {
  const token = getStorageToken();
  const params = new URLSearchParams({ path: filePath });
  if (token) params.set('token', token);
  return `/api/local-device/fs/download?${params.toString()}`;
}

export interface DiscoveredService {
  id: number;
  device_id: number;
  device_ip: string;
  service_id: string;
  service_name: string;
  port: number;
  protocol: string;
  url: string;
  category: string;
  color: string;
  icon: string;
  description: string;
  is_reachable: number;
  status_code: number | null;
  last_checked: string;
  device_name: string;
  hostname: string;
}

export async function fetchServices(): Promise<DiscoveredService[]> {
  const { data } = await api.get('/services');
  return data.services;
}

export async function discoverAllServices(): Promise<{ services: DiscoveredService[]; total: number }> {
  const { data } = await api.post('/services/discover-all', undefined, { timeout: 120000 });
  return data;
}

export async function discoverDeviceServices(deviceId: number): Promise<{ services: any[] }> {
  const { data } = await api.post(`/services/discover/${deviceId}`, undefined, { timeout: 60000 });
  return data;
}

export async function checkServiceStatus(serviceId: number): Promise<{ service: DiscoveredService }> {
  const { data } = await api.post(`/services/${serviceId}/check`);
  return data;
}

export type ServiceDetail = Record<string, string | number>;

export async function deleteService(serviceId: number): Promise<void> {
  await api.delete(`/services/${serviceId}`);
}

export async function updateService(serviceId: number, body: Partial<DiscoveredService>): Promise<DiscoveredService> {
  const { data } = await api.patch(`/services/${serviceId}`, body);
  return data.service;
}

export interface CustomService {
  id: number;
  name: string;
  protocol: string;
  host: string;
  port: number;
  base_path: string;
  icon: string;
  color: string;
  category: string;
  api_paths: string;
  api_methods: string;
  notes: string;
  created_at: string;
  last_opened: string | null;
}

export async function fetchCustomServices(): Promise<CustomService[]> {
  const { data } = await api.get('/custom-services');
  return data.services;
}

export type CustomServicePayload = Partial<Omit<CustomService, 'api_paths'>> & {
  api_paths?: string | string[];
};

export async function createCustomService(body: CustomServicePayload): Promise<CustomService> {
  const { data } = await api.post('/custom-services', body);
  return data.service;
}

export async function updateCustomService(id: number, body: CustomServicePayload): Promise<CustomService> {
  const { data } = await api.patch(`/custom-services/${id}`, body);
  return data.service;
}

export async function deleteCustomService(id: number): Promise<void> {
  await api.delete(`/custom-services/${id}`);
}

export async function probeCustomService(id: number): Promise<{
  reachable: boolean;
  tcp: boolean;
  statusCode: number | null;
  server: string | null;
  bodyPreview: string;
}> {
  const { data } = await api.post(`/custom-services/${id}/probe`);
  return data;
}

// ── Media / ffmpeg ──────────────────────────────────────────────

export function getThumbnailUrl(filePath: string, options?: { time?: number; width?: number; mountId?: string }): string {
  const token = options?.mountId ? getToken() : getStorageToken();
  const params = new URLSearchParams({ path: filePath });
  if (options?.time !== undefined) params.set('time', String(options.time));
  if (options?.width) params.set('width', String(options.width));
  if (options?.mountId) params.set('mountId', options.mountId);
  if (token) params.set('token', token);
  return `/api/media/thumbnail?${params.toString()}`;
}

export interface MediaInfo {
  duration?: number;
  width?: number;
  height?: number;
  videoCodec?: string;
  fps?: number;
  audioCodec?: string;
  bitrate?: number;
  size?: number;
  format?: string;
  streams?: any;
  file_size?: number;
  file_mtime?: string;
}

export async function getMediaInfo(filePath: string, mountId?: string): Promise<MediaInfo> {
  const params: Record<string, string> = { path: filePath };
  if (mountId) params.mountId = mountId;
  const client = mountId ? api : storageApi;
  const { data } = await client.get('/media/info', { params, timeout: 30000 });
  return data;
}

export async function getVideoDuration(filePath: string, mountId?: string): Promise<number> {
  const params: Record<string, string> = { path: filePath };
  if (mountId) params.mountId = mountId;
  const client = mountId ? api : storageApi;
  const { data } = await client.get('/media/duration', { params, timeout: 30000 });
  return data.duration || 0;
}

export function getCameraStreamUrl(rtspUrl: string): string {
  const token = getToken();
  const params = new URLSearchParams({ url: rtspUrl });
  if (token) params.set('token', token);
  return `/api/media/camera/stream?${params.toString()}`;
}

export interface SpriteMeta {
  url: string;
  interval: number;
  cols: number;
  rows: number;
  thumbWidth: number;
  totalThumbs: number;
}

export async function fetchSprite(filePath: string, mountId?: string, interval?: number, thumbWidth?: number): Promise<SpriteMeta | null> {
  try {
    const params: Record<string, string> = { path: filePath };
    if (mountId) params.mountId = mountId;
    if (interval) params.interval = String(interval);
    if (thumbWidth) params.thumbWidth = String(thumbWidth);
    const client = mountId ? api : storageApi;
    const { data } = await client.get('/media/sprite', { params, timeout: 120000 });
    return data;
  } catch {
    return null;
  }
}
