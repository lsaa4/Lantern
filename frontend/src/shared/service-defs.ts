export interface ServiceDef {
  id: string;
  name: string;
  port: number;
  protocol: string;
  path: string;
  description: string;
  color: string;
  icon: string;
  category: string;
}

export const SERVICE_DEFS: ServiceDef[] = [
  { id: 'alist',         name: 'AList',              port: 5244,  protocol: 'http',  path: '/',           description: '📁 文件列表 / 网盘聚合',      color: '#3b82f6',    icon: 'folder',     category: 'storage' },
  { id: 'aria2',         name: 'Aria2',              port: 6800,  protocol: 'http',  path: '/',           description: '⬇️ 下载工具 (JSON-RPC)',      color: '#10b981',    icon: 'download',   category: 'download' },
  { id: 'qbittorrent',   name: 'qBittorrent',        port: 8080,  protocol: 'http',  path: '/',           description: '🧲 BT 下载客户端',            color: '#6d28d9',    icon: 'magnet',     category: 'download' },
  { id: 'transmission',  name: 'Transmission',       port: 9091,  protocol: 'http',  path: '/transmission/web/', description: '🧲 BT 下载客户端',     color: '#d97706',    icon: 'download',   category: 'download' },
  { id: 'jellyfin',      name: 'Jellyfin',           port: 8096,  protocol: 'http',  path: '/web/',       description: '🎬 媒体服务器',               color: '#1e40af',    icon: 'play',       category: 'media' },
  { id: 'emby',          name: 'Emby',               port: 8096,  protocol: 'http',  path: '/web/',       description: '🎬 媒体服务器',               color: '#52b54b',    icon: 'play',       category: 'media' },
  { id: 'plex',          name: 'Plex',               port: 32400, protocol: 'http',  path: '/web/',       description: '🎬 媒体服务器',               color: '#e5a00d',    icon: 'play',       category: 'media' },
  { id: 'homeassistant', name: 'Home Assistant',     port: 8123,  protocol: 'http',  path: '/',           description: '🏠 智能家居平台',              color: '#18bcf2',    icon: 'home',       category: 'automation' },
  { id: 'clash',         name: 'Clash',              port: 9090,  protocol: 'http',  path: '/',           description: '⚡ 代理 / 网络工具',          color: '#ef4444',    icon: 'zap',        category: 'network' },
  { id: 'adguard',       name: 'AdGuard Home',        port: 3000,  protocol: 'http',  path: '/',           description: '🛡️ DNS 广告过滤',             color: '#65c466',    icon: 'shield',     category: 'network' },
  { id: 'openwrt',       name: 'OpenWrt',             port: 80,    protocol: 'http',  path: '/',           description: '📶 路由器管理系统',           color: '#00b5e2',    icon: 'wifi',       category: 'network' },
  { id: 'synology',      name: 'Synology DSM',        port: 5000,  protocol: 'http',  path: '/',           description: '💾 群晖 NAS 管理',            color: '#1d1d1d',    icon: 'hard-drive', category: 'storage' },
  { id: 'synologyssl',   name: 'Synology DSM (SSL)',  port: 5001,  protocol: 'https', path: '/',           description: '💾 群晖 NAS 管理 (SSL)',      color: '#1d1d1d',    icon: 'hard-drive', category: 'storage' },
  { id: 'portainer',     name: 'Portainer',           port: 9443,  protocol: 'https', path: '/',           description: '🐳 Docker 容器管理',          color: '#13bef9',    icon: 'container',  category: 'devops' },
  { id: 'proxmox',       name: 'Proxmox VE',          port: 8006,  protocol: 'https', path: '/',           description: '🖥️ 虚拟化管理平台',           color: '#e57000',    icon: 'server',     category: 'devops' },
];

export const CATEGORY_LABELS: Record<string, string> = {
  storage: '📁 存储',
  download: '⬇️ 下载',
  media: '🎬 媒体',
  automation: '🏠 自动化',
  network: '🌐 网络',
  devops: '🐳 容器/虚拟化',
  unknown: '❓ 未识别',
};

export const CATEGORY_EMOJIS: Record<string, string> = {
  storage: '📁',
  download: '⬇️',
  media: '🎬',
  automation: '🏠',
  network: '🌐',
  devops: '🐳',
  unknown: '❓',
};

export const SERVICE_EMOJIS: Record<string, string> = {
  folder: '📁',
  download: '⬇️',
  magnet: '🧲',
  play: '🎬',
  home: '🏠',
  zap: '⚡',
  shield: '🛡️',
  wifi: '📶',
  'hard-drive': '💾',
  container: '🐳',
  server: '🖥️',
};

export const SERVICE_ICONS: Record<string, string> = {
  folder: '📁',
  download: '⬇️',
  magnet: '🧲',
  play: '🎬',
  home: '🏠',
  zap: '⚡',
  shield: '🛡️',
  wifi: '📶',
  'hard-drive': '💾',
  container: '🐳',
  server: '🖥️',
};
