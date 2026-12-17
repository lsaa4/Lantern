import type { Device } from '../types/device';

export const OS_COLORS: Record<string, string> = {
  'Windows': '#00a4ef',
  'macOS': '#a3a3a3',
  'iOS': '#60a5fa',
  'Linux': '#f97316',
  'Android': '#4ade80',
  'Embedded': '#fbbf24',
  'Virtual': '#a78bfa',
  'Unknown': '#94a3b8',
};

export const TYPE_LABELS: Record<string, string> = {
  desktop: '台式机/笔记本',
  phone: '手机',
  tablet: '平板',
  router: '路由器',
  server: '服务器',
  nas: 'NAS',
  virtual: '虚拟机',
  iot: 'IoT',
  smart: '智能设备',
  gaming: '游戏主机',
  printer: '打印机',
  camera: '摄像头',
  watch: '手表',
  tv: '电视',
  media: '媒体播放器',
  unknown: '未知',
};

export const OS_LABELS: Record<string, string> = {
  'Windows': 'Windows',
  'macOS': 'macOS',
  'iOS': 'iOS',
  'Linux': 'Linux',
  'Android': 'Android',
  'Embedded': '嵌入式',
  'Virtual': '虚拟机',
  'Unknown': '未知',
};

export function detectOS(vendor: string, deviceType: string): string {
  const v = (vendor || '').toLowerCase();
  if (v.includes('apple') || v.includes('mac')) return 'macOS';
  if (v.includes('microsoft') || v.includes('xbox')) return 'Windows';
  if (v.includes('xiaomi') || v.includes('samsung') || v.includes('huawei') || v.includes('oppo')
    || v.includes('vivo') || v.includes('oneplus') || v.includes('realme') || v.includes('motorola')
    || v.includes('meizu') || v.includes('nothing')) return 'Android';
  if (v.includes('intel') || v.includes('dell') || v.includes('hp') || v.includes('lenovo')
    || v.includes('acer') || v.includes('msi') || v.includes('razer') || v.includes('gigabyte')
    || v.includes('amd') || v.includes('nvidia') || v.includes('asrock')) return 'Windows';
  if (v.includes('tp-link') || v.includes('cisco') || v.includes('ubiquiti') || v.includes('d-link')
    || v.includes('netgear') || v.includes('h3c') || v.includes('aruba') || v.includes('juniper')
    || v.includes('mikrotik') || v.includes('fortinet') || v.includes('zte') || v.includes('ruijie')
    || v.includes('tenda') || v.includes('mercusys') || v.includes('sony') || v.includes('nintendo')
    || v.includes('roku') || v.includes('chromecast') || v.includes('amazon') || v.includes('google')
    || v.includes('sonos') || v.includes('philips') || v.includes('hikvision') || v.includes('dahua')
    || v.includes('reolink') || v.includes('brother') || v.includes('canon') || v.includes('epson')
    || v.includes('xerox') || v.includes('esp') || v.includes('tuya') || v.includes('shelly')
    || v.includes('sonoff') || v.includes('ring') || v.includes('nest') || v.includes('lg')) return 'Embedded';
  if (v.includes('raspberry') || v.includes('synology') || v.includes('qnap') || v.includes('terramaster')
    || v.includes('asustor') || v.includes('wd')) return 'Linux';
  if (v.includes('vmware') || v.includes('virtualbox') || v.includes('hyper-v') || v.includes('qemu')) return 'Virtual';
  if (deviceType === 'phone' || deviceType === 'tablet' || deviceType === 'watch') return 'Android';
  if (deviceType === 'router' || deviceType === 'iot' || deviceType === 'smart'
    || deviceType === 'gaming' || deviceType === 'printer' || deviceType === 'camera') return 'Embedded';
  if (deviceType === 'nas' || deviceType === 'server') return 'Linux';
  return 'Unknown';
}

function parseBackendTime(t: string): Date {
  if (t.includes('Z') || t.includes('T')) return new Date(t);
  return new Date(t.replace(' ', 'T'));
}

export function formatTime(t: string): string {
  if (!t) return '-';
  const d = parseBackendTime(t);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatTimeFull(t: string): string {
  if (!t) return '-';
  const d = parseBackendTime(t);
  return d.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function parseTags(tags: string): string[] {
  try {
    const p = JSON.parse(tags);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

export function parsePorts(ports: string | Array<number | string | { port: number; service?: string }>): string {
  if (!ports) return '-';
  try {
    const p = typeof ports === 'string' ? JSON.parse(ports) : ports;
    if (!Array.isArray(p) || p.length === 0) return '-';
    return p.map((x: any) => {
      if (x && typeof x === 'object' && 'port' in x) {
        return x.service ? `${x.port}/${x.service}` : String(x.port);
      }
      return String(x);
    }).join(', ');
  } catch {
    return typeof ports === 'string' ? ports : '-';
  }
}

export function getDeviceTypeIcon(device: Pick<Device, 'device_type' | 'vendor'>): string {
  const type = device.device_type || 'unknown';
  const vendor = (device.vendor || '').toLowerCase();
  if (vendor.includes('apple') || vendor.includes('mac')) return 'laptop';
  if (type === 'phone') return 'phone';
  if (type === 'tablet') return 'tablet';
  if (type === 'router') return 'router';
  if (type === 'server' || type === 'nas') return 'server';
  if (type === 'virtual') return 'virtual';
  if (vendor.includes('microsoft') || vendor.includes('intel') || vendor.includes('hp') || vendor.includes('dell') || vendor.includes('lenovo')) return 'desktop';
  return 'desktop';
}

const VENDOR_TYPE_HINTS: Array<{ keywords: string[]; type: string }> = [
  { keywords: ['apple', 'mac'], type: 'desktop' },
  { keywords: ['xiaomi', 'samsung', 'huawei', 'oppo', 'vivo', 'oneplus', 'realme', 'motorola', 'meizu', 'nothing', 'google'], type: 'phone' },
  { keywords: ['tp-link', 'tplink', 'd-link', 'netgear', 'ubiquiti', 'cisco', 'h3c', 'mikrotik', 'fortinet', 'zte', 'ruijie', 'tenda', 'mercusys', 'aruba', 'juniper'], type: 'router' },
  { keywords: ['synology', 'qnap', 'terramaster', 'asustor', 'wd '], type: 'nas' },
  { keywords: ['raspberry', 'vmware', 'virtualbox', 'hyper-v', 'qemu', 'xen'], type: 'virtual' },
  { keywords: ['hikvision', 'dahua', 'reolink', 'ring', 'amcrest', 'foscam'], type: 'camera' },
  { keywords: ['brother', 'canon', 'epson', 'xerox', 'ricoh', 'lexmark'], type: 'printer' },
  { keywords: ['playstation', 'nintendo', 'xbox', 'steam'], type: 'gaming' },
  { keywords: ['lg ', 'lg-', 'sony', 'sharp', 'hisense', 'tcl', 'skyworth', 'konka', 'changhong', 'panasonic', 'vizio', 'mitsubishi'], type: 'tv' },
  { keywords: ['sonos', 'roku', 'chromecast', 'amazon', 'logitech', 'apple tv', 'fire tv'], type: 'media' },
  { keywords: ['esp32', 'esp8266', 'tuya', 'shelly', 'sonoff', 'philips hue', 'nest', 'ecobee'], type: 'iot' },
  { keywords: ['intel', 'dell', 'hp ', 'hewlett', 'lenovo', 'acer', 'msi', 'gigabyte', 'asus', 'razer', 'amd', 'nvidia', 'asrock', 'microsoft'], type: 'desktop' },
];

const HOSTNAME_TYPE_HINTS: Array<{ keywords: string[]; type: string }> = [
  { keywords: ['iphone', 'android', 'phone', 'pixel', 'galaxy'], type: 'phone' },
  { keywords: ['ipad', 'tablet'], type: 'tablet' },
  { keywords: ['tv', 'cast', 'firetv', 'roku', 'shield'], type: 'tv' },
  { keywords: ['nas', 'synology', 'qnap'], type: 'nas' },
  { keywords: ['router', 'gateway', 'ap-', 'openwrt'], type: 'router' },
  { keywords: ['cam', 'camera', 'ipc'], type: 'camera' },
  { keywords: ['printer', 'print'], type: 'printer' },
  { keywords: ['homeassistant', 'hass', 'hub', 'smart'], type: 'iot' },
  { keywords: ['server', 'ubuntu', 'debian', 'centos'], type: 'server' },
];

export function resolveDeviceIconType(device: { device_type?: string; vendor?: string; hostname?: string }): string {
  const dt = (device.device_type || '').toLowerCase().trim();
  if (dt && dt !== 'unknown') return dt;

  const vendor = (device.vendor || '').toLowerCase();
  for (const hint of VENDOR_TYPE_HINTS) {
    if (hint.keywords.some(k => vendor.includes(k))) return hint.type;
  }

  const hostname = (device.hostname || '').toLowerCase();
  for (const hint of HOSTNAME_TYPE_HINTS) {
    if (hint.keywords.some(k => hostname.includes(k))) return hint.type;
  }

  return 'unknown';
}
