import { api } from './api';

export interface Aria2Connection {
  id: number;
  name: string;
  protocol: string;
  host: string;
  port: number;
  secret: string;
  is_default: number;
  created_at: string;
  last_used: string | null;
}

export async function listConnections(): Promise<Aria2Connection[]> {
  const { data } = await api.get('/aria2/connections');
  return data.connections;
}

export async function createConnection(body: Partial<Aria2Connection>): Promise<Aria2Connection> {
  const { data } = await api.post('/aria2/connections', body);
  return data.connection;
}

export async function updateConnection(id: number, body: Partial<Aria2Connection>): Promise<Aria2Connection> {
  const { data } = await api.patch(`/aria2/connections/${id}`, body);
  return data.connection;
}

export async function deleteConnection(id: number): Promise<void> {
  await api.delete(`/aria2/connections/${id}`);
}

export async function testConnection(id: number): Promise<{ reachable: boolean; tcp?: boolean; version?: string; error?: string; needSecret?: boolean }> {
  const { data } = await api.post(`/aria2/connections/${id}/test`);
  return data;
}

export async function testUnsavedConnection(body: { host: string; port: number; protocol?: string; secret?: string }): Promise<{ reachable: boolean; tcp?: boolean; version?: string; error?: string; needSecret?: boolean }> {
  const { data } = await api.post('/aria2/test', body);
  return data;
}

export async function rpcCall(connId: number, method: string, params: any[] = []): Promise<any> {
  const { data } = await api.post(`/aria2/connections/${connId}/rpc`, { method, params });
  const payload = data.data;
  if (payload && payload.error) {
    const msg = payload.error.message || 'RPC 错误';
    const code = payload.error.code;
    const err: any = new Error(msg);
    err.code = code;
    err.rpcError = payload.error;
    err.needSecret = (code === 1 || msg.toLowerCase().includes('unauthorized'));
    throw err;
  }
  return payload;
}

export async function rpcBatch(connId: number, requests: { method: string; params?: any[]; id?: string }[]): Promise<any[]> {
  const { data } = await api.post(`/aria2/connections/${connId}/rpc`, {
    method: '', batch: true, requests,
    params: [],
  });
  const payloads = data.data;
  if (Array.isArray(payloads)) {
    for (const p of payloads) {
      if (p && p.error) {
        const msg = p.error.message || 'RPC 错误';
        const err: any = new Error(msg);
        err.code = p.error.code;
        err.rpcError = p.error;
        err.needSecret = (p.error.code === 1 || msg.toLowerCase().includes('unauthorized'));
        throw err;
      }
    }
  }
  return payloads;
}

export async function getVersion(connId: number) {
  const r = await rpcCall(connId, 'aria2.getVersion');
  return r?.result;
}

export async function getGlobalStat(connId: number) {
  const r = await rpcCall(connId, 'aria2.getGlobalStat');
  return r?.result;
}

export async function tellActive(connId: number) {
  const r = await rpcCall(connId, 'aria2.tellActive');
  return r?.result || [];
}

export async function tellWaiting(connId: number, offset = 0, num = 1000) {
  const r = await rpcCall(connId, 'aria2.tellWaiting', [offset, num]);
  return r?.result || [];
}

export async function tellStopped(connId: number, offset = 0, num = 1000) {
  const r = await rpcCall(connId, 'aria2.tellStopped', [offset, num]);
  return r?.result || [];
}

export async function addUri(connId: number, uris: string[], options: Record<string, any> = {}) {
  const r = await rpcCall(connId, 'aria2.addUri', [uris, options]);
  return r?.result;
}

export async function addTorrent(connId: number, torrentBase64: string, uris: string[] = [], options: Record<string, any> = {}) {
  const r = await rpcCall(connId, 'aria2.addTorrent', [torrentBase64, uris, options]);
  return r?.result;
}

export async function addMetalink(connId: number, metalinkBase64: string, options: Record<string, any> = {}) {
  const r = await rpcCall(connId, 'aria2.addMetalink', [metalinkBase64, options]);
  return r?.result;
}

export async function pauseTask(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.pause', [gid]);
  return r?.result;
}

export async function forcePauseTask(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.forcePause', [gid]);
  return r?.result;
}

export async function unpauseTask(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.unpause', [gid]);
  return r?.result;
}

export async function removeTask(connId: number, gid: string, force = false) {
  const method = force ? 'aria2.forceRemove' : 'aria2.remove';
  const r = await rpcCall(connId, method, [gid]);
  return r?.result;
}

export async function pauseAll(connId: number) {
  const r = await rpcCall(connId, 'aria2.pauseAll');
  return r?.result;
}

export async function forcePauseAll(connId: number) {
  const r = await rpcCall(connId, 'aria2.forcePauseAll');
  return r?.result;
}

export async function unpauseAll(connId: number) {
  const r = await rpcCall(connId, 'aria2.unpauseAll');
  return r?.result;
}

export async function tellStatus(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.tellStatus', [gid]);
  return r?.result;
}

export async function getFiles(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.getFiles', [gid]);
  return r?.result || [];
}

export async function getPeers(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.getPeers', [gid]);
  return r?.result || [];
}

export async function getServers(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.getServers', [gid]);
  return r?.result || [];
}

export async function getOption(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.getOption', [gid]);
  return r?.result;
}

export async function changeOption(connId: number, gid: string, options: Record<string, any>) {
  const r = await rpcCall(connId, 'aria2.changeOption', [gid, options]);
  return r?.result;
}

export async function getGlobalOption(connId: number) {
  const r = await rpcCall(connId, 'aria2.getGlobalOption');
  return r?.result;
}

export async function changeGlobalOption(connId: number, options: Record<string, any>) {
  const r = await rpcCall(connId, 'aria2.changeGlobalOption', [options]);
  return r?.result;
}

export async function changePosition(connId: number, gid: string, pos: number, how: string) {
  const r = await rpcCall(connId, 'aria2.changePosition', [gid, pos, how]);
  return r?.result;
}

export async function purgeDownloadResult(connId: number) {
  const r = await rpcCall(connId, 'aria2.purgeDownloadResult');
  return r?.result;
}

export async function removeDownloadResult(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.removeDownloadResult', [gid]);
  return r?.result;
}

export async function getUris(connId: number, gid: string) {
  const r = await rpcCall(connId, 'aria2.getUris', [gid]);
  return r?.result || [];
}

export async function changeUri(connId: number, gid: string, fileIndex: number, delUris: string[], addUris: string[]) {
  const r = await rpcCall(connId, 'aria2.changeUri', [gid, fileIndex, delUris, addUris]);
  return r?.result;
}

export async function getSessionInfo(connId: number) {
  const r = await rpcCall(connId, 'aria2.getSessionInfo');
  return r?.result;
}

export async function saveSession(connId: number) {
  const r = await rpcCall(connId, 'aria2.saveSession');
  return r?.result;
}

export async function shutdown(connId: number, force = false) {
  const method = force ? 'aria2.forceShutdown' : 'aria2.shutdown';
  const r = await rpcCall(connId, method);
  return r?.result;
}

export async function systemMulticall(connId: number, methods: { methodName: string; params: any[] }[]) {
  const r = await rpcCall(connId, 'system.multicall', [methods]);
  return r?.result;
}

export async function autoConnect(host: string, port: number, protocol = 'http'): Promise<Aria2Connection> {
  const { data } = await api.post('/aria2/connections/auto', { host, port, protocol });
  return data.connection;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function formatEta(seconds: number): string {
  if (!seconds || seconds < 0 || !isFinite(seconds) || seconds > 86400 * 365) return '∞';
  if (seconds < 60) return Math.round(seconds) + 's';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm' + Math.floor(seconds % 60) + 's';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h' + Math.floor((seconds % 3600) / 60) + 'm';
  return Math.floor(seconds / 86400) + 'd' + Math.floor((seconds % 86400) / 3600) + 'h';
}

export function formatRatio(uploadLength: number, completedLength: number): string {
  if (!completedLength || completedLength === 0) return '0.00';
  const r = uploadLength / completedLength;
  if (!isFinite(r)) return '0.00';
  return r.toFixed(3);
}
