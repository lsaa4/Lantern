export interface MikanTorrentItem {
  title: string;
  torrentUrl: string;
  size: string;
  sizeBytes: number;
  pubDate: string;
  anime: string;
  subgroup: string;
}

export interface MikanRSSGroups {
  [groupName: string]: MikanTorrentItem[];
}

export interface MikanAnime {
  title: string;
  groups: MikanRSSGroups;
  items: MikanTorrentItem[];
}

export interface QbInstance {
  id: number;
  name: string;
  host: string;
  port: number;
  protocol: string;
  url: string;
}
