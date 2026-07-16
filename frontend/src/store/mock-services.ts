import type { ServiceDetail } from './api';

export const MOCK_SERVICE_DETAIL: Record<string, ServiceDetail> = {
  qbittorrent: {
    version: 'v4.6.5',
    uptime: '7d 12h',
    downloadSpeed: '12.5 MB/s',
    uploadSpeed: '3.2 MB/s',
    activeDownloads: 5,
    completedDownloads: 124,
    totalSize: '1.2 TB',
    freeSpace: '3.4 TB',
  },
  aria2: {
    version: '1.36.0',
    downloadSpeed: '8.1 MB/s',
    uploadSpeed: '1.0 MB/s',
    numActive: 3,
    numWaiting: 2,
    numStopped: 48,
  },
  transmission: {
    version: '4.0.5',
    downloadSpeed: '5.2 MB/s',
    uploadSpeed: '1.8 MB/s',
    activeTorrents: 2,
    totalTorrents: 67,
  },
  jellyfin: {
    version: '10.9.11',
    activeStreams: 1,
    totalMovies: 842,
    totalShows: 156,
    totalEpisodes: 3204,
  },
  alist: {
    version: '3.35.0',
    storages: 6,
    totalFiles: 12580,
  },
  homeassistant: {
    version: '2024.12.5',
    entities: 86,
    automations: 12,
    integrations: 8,
  },
};

export function getMockServiceDetail(serviceId: string): ServiceDetail | null {
  return MOCK_SERVICE_DETAIL[serviceId] || null;
}
