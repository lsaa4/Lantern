import { useState, useEffect, useCallback } from 'react';
import { Button } from '@heroui/button';
import { Chip } from '@heroui/chip';
import { Input } from '@heroui/input';
import { Card, CardBody } from '@heroui/card';
import { Table, TableHeader, TableBody, TableColumn, TableRow, TableCell } from '@heroui/table';
import { Spinner } from '@heroui/spinner';
import { Tooltip } from '@heroui/tooltip';
import toast from 'react-hot-toast';
import {
  FolderOpen, File, ArrowLeft, RefreshCw, FolderPlus,
  Trash2, Download, Copy, Check, ExternalLink,
  LogIn, ChevronRight, Monitor, Grid3X3, List,
  Pencil, TriangleAlert,
} from 'lucide-react';
import { api, type DiscoveredService } from '../store/api';
import { useT } from '../store/i18n';
import { useSidebar } from '../shared/sidebar-context';

interface AlistFile {
  name: string;
  size: number;
  is_dir: boolean;
  modified: string;
  sign?: string;
  thumb?: string;
  type: number;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '-';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function getTokenKey(serviceId: number) {
  return `alist_token_${serviceId}`;
}

interface Props {
  isOpen: boolean;
  service: DiscoveredService;
  onClose: () => void;
  onOpenWeb: () => void;
}

export default function AListPanel({ isOpen, service, onClose, onOpenWeb }: Props) {
  const { t } = useT();
  const { sidebarWidth } = useSidebar();
  const [path, setPath] = useState('/');
  const [files, setFiles] = useState<AlistFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);

  const [token, setToken] = useState<string>(() => {
    try { return localStorage.getItem(getTokenKey(service.id)) || ''; } catch { return ''; }
  });
  const [showLogin, setShowLogin] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const callAlistApi = useCallback(async (apiPath: string, body: any = {}, tokenOverride?: string) => {
    const hdrs: Record<string, string> = {};
    const activeToken = tokenOverride !== undefined ? tokenOverride : token;
    if (activeToken) hdrs['Authorization'] = activeToken;

    const { data } = await api.post(`/services/${service.id}/proxy`, {
      path: apiPath,
      method: 'POST',
      body,
      headers: Object.keys(hdrs).length > 0 ? hdrs : undefined,
    });

    let result = data?.data;
    if (typeof result === 'string') {
      try { result = JSON.parse(result); } catch {}
    }
    return { statusCode: data?.statusCode, data: result };
  }, [service.id, token]);

  const loadFiles = useCallback(async (dirPath: string, tokenOverride?: string) => {
    setLoading(true);
    try {
      const resp = await callAlistApi('/api/fs/list', { path: dirPath, password: '', page: 1, per_page: 0, refresh: false }, tokenOverride);

      if (resp.statusCode === 200 && resp.data?.code === 200) {
        const content = resp.data.data?.content || [];
        setFiles(content);
        setPath(dirPath);
      } else if (resp.statusCode === 401 || resp.data?.code === 401) {
        setShowLogin(true);
        setFiles([]);
      } else {
        setFiles([]);
      }
    } catch {
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [callAlistApi]);

  useEffect(() => {
    if (!isOpen || !service) return;
    loadFiles(path);
  }, [isOpen, service?.id]);

  const handleLogin = async () => {
    if (!username || !password) return;
    setLoggingIn(true);
    try {
      const resp = await callAlistApi('/api/auth/login', { username, password, otp_code: '' });
      if (resp.data?.code === 200 && resp.data?.data?.token) {
        const newToken = resp.data.data.token;
        setToken(newToken);
        try { localStorage.setItem(getTokenKey(service.id), newToken); } catch {}
        setShowLogin(false);
        toast.success(t('alist.loginSuccess') || '登录成功');
        loadFiles(path, newToken);
      } else {
        toast.error(resp.data?.message || t('alist.loginFailed') || '登录失败');
      }
    } catch {
      toast.error(t('alist.loginFailed') || '登录失败');
    } finally {
      setLoggingIn(false);
    }
  };

  const navigateTo = (target: string) => {
    loadFiles(target);
  };

  const goUp = () => {
    if (path === '/') return;
    const parts = path.replace(/\/$/, '').split('/');
    parts.pop();
    const parent = parts.join('/') || '/';
    navigateTo(parent);
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const folderPath = path === '/' ? `/${newFolderName.trim()}` : `${path}/${newFolderName.trim()}`;
      const resp = await callAlistApi('/api/fs/mkdir', { path: folderPath });
      if (resp.data?.code === 200) {
        toast.success(t('alist.folderCreated'));
        setNewFolderName('');
        loadFiles(path);
      } else {
        toast.error(resp.data?.message || t('alist.folderCreateFailed') || '创建失败');
      }
    } catch {
      toast.error(t('alist.folderCreateFailed') || '创建失败');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRename = async (oldPath: string) => {
    if (!renameValue.trim()) { setRenaming(null); return; }
    try {
      const resp = await callAlistApi('/api/fs/rename', { path: oldPath, name: renameValue.trim() });
      if (resp.data?.code === 200) {
        toast.success(t('alist.renamed'));
        loadFiles(path);
      } else {
        toast.error(resp.data?.message || t('alist.renameFailed') || '重命名失败');
      }
    } catch {
      toast.error(t('alist.renameFailed') || '重命名失败');
    } finally {
      setRenaming(null);
    }
  };

  const handleDelete = async (filePath: string) => {
    const fileName = filePath.split('/').pop() || '';
    const parentDir = filePath.substring(0, filePath.length - fileName.length).replace(/\/+$/, '') || '/';
    if (!confirm(`${t('confirmDelete', { ip: fileName })}`)) return;
    setDeleting(prev => new Set(prev).add(filePath));
    try {
      const resp = await callAlistApi('/api/fs/remove', { names: [fileName], dir: parentDir });
      if (resp.data?.code === 200) {
        toast.success(t('alist.deleted'));
        loadFiles(path);
      } else {
        toast.error(resp.data?.message || t('alist.deleteFailed') || '删除失败');
      }
    } catch {
      toast.error(t('alist.deleteFailed') || '删除失败');
    } finally {
      setDeleting(prev => { const n = new Set(prev); n.delete(filePath); return n; });
    }
  };

  const copyDownloadLink = (filePath: string) => {
    const directUrl = `${service.protocol}://${service.device_ip}:${service.port}/d${filePath}`;
    navigator.clipboard.writeText(directUrl);
    setCopied(filePath);
    setTimeout(() => setCopied(null), 2000);
  };

  const openDownload = (filePath: string) => {
    const directUrl = `${service.protocol}://${service.device_ip}:${service.port}/d${filePath}`;
    window.open(directUrl, '_blank', 'noopener,noreferrer');
  };

  const breadcrumbs = (() => {
    if (path === '/') return [{ label: t('alist.home'), path: '/' }];
    const parts = path.split('/').filter(Boolean);
    const crumbs = [{ label: t('alist.home'), path: '/' }];
    let accum = '';
    for (const p of parts) {
      accum += `/${p}`;
      crumbs.push({ label: p, path: accum });
    }
    return crumbs;
  })();

  if (!isOpen) return null;

  return (
    <div className="fixed top-0 bottom-0 right-0 z-40 flex flex-col bg-white dark:bg-content1" style={{ left: `${sidebarWidth}px` }}>
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Button isIconOnly size="sm" variant="light" onPress={onClose}>
            <ArrowLeft size={18} />
          </Button>
          <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
            style={{ background: `${service.color}18`, color: service.color }}>
            <FolderOpen size={18} />
          </div>
          <h2 className="text-sm font-bold text-primary-900 dark:text-white truncate">
            {service.service_name} - {t('services.fileBrowser')}
          </h2>
          <Chip size="sm" variant="flat" className="font-mono text-[10px] hidden sm:flex">{service.device_ip}:{service.port}</Chip>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <Tooltip content={t('services.refresh')} delay={300}>
            <Button isIconOnly size="sm" variant="light" onPress={() => loadFiles(path)}>
              <RefreshCw size={14} />
            </Button>
          </Tooltip>
          <Tooltip content={viewMode === 'list' ? t('alist.gridView') || '网格视图' : t('alist.listView') || '列表视图'} delay={300}>
            <Button isIconOnly size="sm" variant="light" onPress={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}>
              {viewMode === 'list' ? <Grid3X3 size={14} /> : <List size={14} />}
            </Button>
          </Tooltip>
          <Button size="sm" variant="flat" onPress={onOpenWeb} startContent={<ExternalLink size={14} />}>
            {t('alist.openWeb')}
          </Button>
        </div>
      </div>

      {showLogin && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/40">
          <Card className="w-full max-w-sm mx-4" radius="lg">
            <CardBody className="p-6 space-y-4">
              <div className="text-center">
                <TriangleAlert size={32} className="text-amber-500 mx-auto mb-2" />
                <h3 className="font-bold text-lg">{t('alist.loginRequired')}</h3>
                <p className="text-xs text-gray-400 mt-1">{t('alist.loginSubtitle') || '此 AList 实例启用了身份验证'}</p>
              </div>
              <Input size="sm" placeholder={t('alist.username')} value={username} onChange={e => setUsername(e.target.value)} />
              <Input size="sm" type="password" placeholder={t('alist.password')} value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }} />
              <div className="flex gap-2">
                <Button size="sm" variant="flat" fullWidth onPress={onClose}>{t('custom.cancel')}</Button>
                <Button size="sm" color="primary" fullWidth onPress={handleLogin}
                  isDisabled={loggingIn || !username.trim()}
                  startContent={loggingIn ? <Spinner size="sm" color="white" /> : <LogIn size={14} />}>
                  {loggingIn ? t('alist.loggingIn') || '登录中...' : t('alist.login')}
                </Button>
              </div>
            </CardBody>
          </Card>
        </div>
      )}

      <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-100 dark:border-gray-800 shrink-0 flex-wrap">
        <Tooltip content={t('alist.home')} delay={300}>
          <Button isIconOnly size="sm" variant="light" onPress={() => navigateTo('/')}>
            <Monitor size={16} />
          </Button>
        </Tooltip>
        <Button isIconOnly size="sm" variant="light" onPress={goUp} isDisabled={path === '/'}>
          <ArrowLeft size={16} />
        </Button>

        <div className="flex items-center gap-1 text-xs text-gray-400 overflow-x-auto flex-1">
          {breadcrumbs.map((crumb, i) => (
            <span key={crumb.path} className="flex items-center gap-1 whitespace-nowrap">
              {i > 0 && <ChevronRight size={12} />}
              <button
                onClick={() => navigateTo(crumb.path)}
                className={`hover:text-primary-600 transition-colors ${i === breadcrumbs.length - 1 ? 'text-primary-600 font-semibold' : ''}`}
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center gap-1 bg-gray-50 dark:bg-background rounded-lg px-2 py-1">
            <Input
              size="sm"
              placeholder={t('alist.newFolder')}
              value={newFolderName}
              onChange={e => setNewFolderName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder(); }}
              className="w-36"
              classNames={{ input: 'text-xs', inputWrapper: 'h-7 min-h-0 bg-transparent shadow-none' }}
            />
            <Button isIconOnly size="sm" variant="light" color="primary"
              onPress={handleCreateFolder} isDisabled={creatingFolder || !newFolderName.trim()}>
              {creatingFolder ? <Spinner size="sm" /> : <FolderPlus size={14} />}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Spinner size="lg" color="primary" />
          </div>
        ) : files.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-400">
            <FolderOpen size={48} className="opacity-30 mb-3" />
            <p className="text-sm">{t('alist.emptyDir')}</p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-3">
            {files.map(f => {
              const filePath = path === '/' ? `/${f.name}` : `${path}/${f.name}`;
              const isDeleting = deleting.has(filePath);
              return (
                <div
                  key={f.name}
                  role="button"
                  tabIndex={0}
                  onClick={() => f.is_dir ? navigateTo(filePath) : openDownload(filePath)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f.is_dir ? navigateTo(filePath) : openDownload(filePath); } }}
                  className="flex flex-col items-center gap-1.5 p-3 rounded-xl hover:bg-gray-50 dark:hover:bg-background transition-colors group relative cursor-pointer"
                >
                  {f.is_dir ? <FolderOpen size={32} className="text-tertiary" /> : <File size={32} className="text-gray-400" />}
                  <span className="text-[10px] text-center leading-tight line-clamp-2 break-all w-full">{f.name}</span>
                  <span className="text-[9px] text-gray-400">{f.is_dir ? '' : formatBytes(f.size)}</span>
                  <div className="absolute top-1 right-1 flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Tooltip content={t('delete')} delay={300}>
                      <button
                        className="min-w-0 w-6 h-6 flex items-center justify-center rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-gray-400 hover:text-red-500 transition-colors"
                        onClick={(e) => { e.stopPropagation(); handleDelete(filePath); }}
                        disabled={isDeleting}>
                        {isDeleting ? <Spinner size="sm" /> : <Trash2 size={10} />}
                      </button>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Table aria-label="文件" removeWrapper className="text-xs">
            <TableHeader>
              <TableColumn>{t('custom.name') || '名称'}</TableColumn>
              <TableColumn>大小</TableColumn>
              <TableColumn>修改时间</TableColumn>
              <TableColumn>{t('col.actions')}</TableColumn>
            </TableHeader>
            <TableBody emptyContent={t('alist.emptyDir')}>
              {files.map(f => {
                const filePath = path === '/' ? `/${f.name}` : `${path}/${f.name}`;
                const isDeleting = deleting.has(filePath);
                return (
                  <TableRow key={f.name}>
                    <TableCell>
                      {renaming === filePath ? (
                        <div className="flex items-center gap-1">
                          <Input size="sm" value={renameValue} onChange={e => setRenameValue(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') handleRename(filePath); }}
                            className="w-40" classNames={{ input: 'text-xs', inputWrapper: 'h-7 min-h-0' }} autoFocus />
                          <Button isIconOnly size="sm" variant="light" color="success" onPress={() => handleRename(filePath)}>
                            <Check size={12} />
                          </Button>
                          <Button isIconOnly size="sm" variant="light" onPress={() => setRenaming(null)}>
                            <ArrowLeft size={12} />
                          </Button>
                        </div>
                      ) : (
                        <button onClick={() => f.is_dir ? navigateTo(filePath) : openDownload(filePath)}
                          className="flex items-center gap-2 hover:text-primary-600 transition-colors text-left">
                          {f.is_dir ? <FolderOpen size={14} className="text-tertiary flex-shrink-0" /> : <File size={14} className="text-gray-400 flex-shrink-0" />}
                          <span className="truncate max-w-[300px]">{f.name}</span>
                        </button>
                      )}
                    </TableCell>
                    <TableCell><span className="text-[10px]">{f.is_dir ? '-' : formatBytes(f.size)}</span></TableCell>
                    <TableCell><span className="text-[10px] text-gray-400">{f.modified || '-'}</span></TableCell>
                    <TableCell>
                      <div className="flex gap-0.5">
                        {!f.is_dir && (
                          <>
                            <Tooltip content={t('services.open')} delay={300}>
                              <Button isIconOnly size="sm" variant="light"
                                onPress={() => openDownload(filePath)}>
                                <Download size={12} />
                              </Button>
                            </Tooltip>
                            <Tooltip content={copied === filePath ? t('services.copied') : t('services.copy')} delay={300}>
                              <Button isIconOnly size="sm" variant="light"
                                onPress={() => copyDownloadLink(filePath)}>
                                {copied === filePath ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                              </Button>
                            </Tooltip>
                          </>
                        )}
                        <Tooltip content={t('alist.rename') || '重命名'} delay={300}>
                          <Button isIconOnly size="sm" variant="light"
                            onPress={() => { setRenaming(filePath); setRenameValue(f.name); }}>
                            <Pencil size={12} />
                          </Button>
                        </Tooltip>
                        <Tooltip content={t('delete')} delay={300}>
                          <Button isIconOnly size="sm" variant="light" color="danger"
                            onPress={() => handleDelete(filePath)}
                            isDisabled={isDeleting}>
                            {isDeleting ? <Spinner size="sm" /> : <Trash2 size={12} />}
                          </Button>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
