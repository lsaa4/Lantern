export interface Device {
  id: number;
  ip: string;
  mac: string;
  hostname: string;
  display_name?: string;
  vendor: string;
  custom_name?: string;
  custom_vendor?: string;
  device_type: string;
  os?: string;
  os_info?: string;
  open_ports: string | Array<{ port: number; service: string; protocol: string }>;
  first_seen: string;
  last_seen: string;
  is_online: number;
  is_local?: boolean;
  tags: string;
  notes: string;
}

export interface ScanResult {
  devices: Device[];
  total: number;
  new: number;
  duration: number;
}

export interface DashboardStats {
  total: number;
  online: number;
  offline: number;
  todayNew: number;
  unidentified: number;
  typeDistribution: Record<string, number>;
  osDistribution: Record<string, number>;
  recent: RecentDevice[];
}

export interface RecentDevice {
  id: number;
  ip: string;
  hostname: string;
  vendor: string;
  device_type: string;
  os: string;
  is_online: number;
  last_seen: string;
  display_name: string;
}

export interface NetworkInterface {
  name: string;
  ip: string;
  netmask: string;
  mac: string;
}

export interface ScanHistoryEntry {
  id: number;
  scanned_at: string;
  total_found: number;
  new_devices: number;
  duration_ms: number;
}

export interface LogEntry {
  id: number;
  event_type: string;
  device_ip: string;
  hostname: string;
  created_at: string;
}
