import { useState } from 'react';
import { Button } from '@heroui/button';
import { Input } from '@heroui/input';
import { Chip } from '@heroui/chip';
import { Spinner } from '@heroui/spinner';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@heroui/dropdown';
import { Tooltip } from '@heroui/tooltip';
import {
  Send, Copy, Check, Trash2, Clock,
  ChevronDown, ArrowLeft,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../store/api';
import { useSidebar } from '../shared/sidebar-context';
import { useT } from '../store/i18n';

interface HistoryEntry {
  method: string;
  path: string;
  headers: string;
  body: string;
  statusCode: number;
  response: string;
  timestamp: number;
}

const HISTORY_KEY_PREFIX = 'api_debugger_history_';

function getHistoryKey(serviceId: number) {
  return `${HISTORY_KEY_PREFIX}${serviceId}`;
}

function loadHistory(serviceId: number): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(getHistoryKey(serviceId));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveHistory(serviceId: number, entries: HistoryEntry[]) {
  try {
    localStorage.setItem(getHistoryKey(serviceId), JSON.stringify(entries.slice(0, 20)));
  } catch {}
}

interface Props {
  serviceId: number;
  serviceName: string;
  apiPaths: string[];
  apiMethods: string[];
  onClose: () => void;
}

export default function ApiDebugger({ serviceId, serviceName, apiPaths, apiMethods, onClose }: Props) {
  const { sidebarWidth } = useSidebar();
  const { t } = useT();
  const methods = apiMethods.length > 0 ? apiMethods : ['GET', 'POST'];
  const [method, setMethod] = useState(methods[0] || 'GET');
  const [path, setPath] = useState(apiPaths[0] || '/');
  const [headers, setHeaders] = useState('{\n  "Content-Type": "application/json"\n}');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [resHeaders, setResHeaders] = useState<Record<string, string>>({});
  const [response, setResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory(serviceId));

  const isValidPath = apiPaths.length === 0 || apiPaths.some(p => path.startsWith(p));

  const handleSend = async () => {
    if (!isValidPath) {
      toast.error(`${t('apiDebug.invalidPath')}: ${apiPaths.join(', ') || '(any)'}`);
      return;
    }
    setSending(true);
    setStatusCode(null);
    setResponse('');
    setResHeaders({});
    try {
      let parsedHeaders: Record<string, string> = {};
      try { parsedHeaders = JSON.parse(headers); } catch {}

      let reqBody: any = null;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && body.trim()) {
        try { reqBody = JSON.parse(body); } catch { reqBody = body; }
      }

      const { data } = await api.post(`/custom-services/${serviceId}/proxy`, {
        method,
        path,
        headers: parsedHeaders,
        body: reqBody,
      });

      setStatusCode(data.statusCode);
      setResHeaders(data.headers || {});

      const resStr = typeof data.data === 'string' ? data.data : JSON.stringify(data.data, null, 2);
      setResponse(resStr);

      const entry: HistoryEntry = {
        method, path, headers, body,
        statusCode: data.statusCode,
        response: resStr,
        timestamp: Date.now(),
      };
      const newHistory = [entry, ...history].slice(0, 20);
      setHistory(newHistory);
      saveHistory(serviceId, newHistory);
    } catch (e: any) {
      setStatusCode(0);
      setResponse(e?.response?.data?.error || e?.message || t('backendError'));
    } finally {
      setSending(false);
    }
  };

  const copyResponse = () => {
    navigator.clipboard.writeText(response);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const clearHistory = () => {
    setHistory([]);
    saveHistory(serviceId, []);
  };

  const loadHistoryEntry = (entry: HistoryEntry) => {
    setMethod(entry.method);
    setPath(entry.path);
    setHeaders(entry.headers);
    setBody(entry.body);
    setStatusCode(entry.statusCode);
    setResponse(entry.response);
  };

  const formatJson = () => {
    try {
      const parsed = JSON.parse(response);
      setResponse(JSON.stringify(parsed, null, 2));
    } catch {}
  };

  return (
    <div className="fixed top-0 bottom-0 right-0 z-40 flex flex-col bg-white dark:bg-content1" style={{ left: `${sidebarWidth}px` }}>
      <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100 dark:border-gray-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Button isIconOnly size="sm" variant="light" onPress={onClose}>
            <ArrowLeft size={18} />
          </Button>
          <h2 className="text-sm font-bold text-primary-900 dark:text-white truncate">
            {t('apiDebug.title')} - {serviceName}
          </h2>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <Tooltip content={t('apiDebug.clearHistory')} delay={300}>
            <Button isIconOnly size="sm" variant="light" color="danger" onPress={clearHistory}>
              <Trash2 size={14} />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col overflow-hidden border-r border-gray-100 dark:border-gray-800">
          <div className="p-4 space-y-3 overflow-y-auto flex-1">
            <div className="flex gap-2 items-start">
              <Dropdown>
                <DropdownTrigger>
                  <Button size="sm" variant="flat" className="justify-between min-w-[80px]">
                    {method} <ChevronDown size={12} />
                  </Button>
                </DropdownTrigger>
                <DropdownMenu aria-label="Method" selectionMode="single"
                  selectedKeys={new Set([method])}
                  onSelectionChange={keys => setMethod([...(keys as Set<string>)][0] || 'GET')}>
                  {methods.map(m => <DropdownItem key={m}>{m}</DropdownItem>)}
                </DropdownMenu>
              </Dropdown>
              <div className="flex-1">
                <Input size="sm" placeholder={t('apiDebug.pathPlaceholder')} value={path}
                  onChange={e => setPath(e.target.value)}
                  isInvalid={!isValidPath}
                  errorMessage={!isValidPath ? `${t('apiDebug.invalidPath')}: ${apiPaths.join(', ') || 'any'}` : undefined}
                />
              </div>
              <Button size="sm" color="primary" onPress={handleSend}
                isDisabled={sending || !path.trim() || !isValidPath}
                startContent={sending ? <Spinner size="sm" color="white" /> : <Send size={14} />}>
                {sending ? t('apiDebug.sending') : t('apiDebug.send')}
              </Button>
            </div>

            <div>
              <label className="text-[10px] text-gray-400 mb-1 block">{t('apiDebug.headers')}</label>
              <textarea
                value={headers}
                onChange={e => setHeaders(e.target.value)}
                className="w-full h-20 text-xs font-mono bg-gray-50 dark:bg-background border border-gray-200 dark:border-gray-700 rounded-lg p-2 resize-none outline-none focus:border-primary-600"
                placeholder='{"Content-Type": "application/json"}'
              />
            </div>

            {['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && (
              <div>
                <label className="text-[10px] text-gray-400 mb-1 block">{t('apiDebug.body')}</label>
                <textarea
                  value={body}
                  onChange={e => setBody(e.target.value)}
                  className="w-full h-24 text-xs font-mono bg-gray-50 dark:bg-background border border-gray-200 dark:border-gray-700 rounded-lg p-2 resize-none outline-none focus:border-primary-600"
                  placeholder='{"key": "value"}'
                />
              </div>
            )}

            {(statusCode !== null || response) && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] text-gray-400">{t('apiDebug.response')}</label>
                  <div className="flex gap-1">
                    {statusCode !== null && (
                      <Chip size="sm" variant="flat" color={statusCode >= 200 && statusCode < 300 ? 'success' : statusCode >= 400 ? 'danger' : 'warning'}>
                        {statusCode || t('backendError')}
                      </Chip>
                    )}
                    {Object.keys(resHeaders).length > 0 && (
                      <span className="text-[10px] text-gray-400 truncate max-w-[200px]">
                        {resHeaders['content-type'] || resHeaders['server'] || ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="relative">
                  <textarea
                    readOnly
                    value={response}
                    className="w-full h-48 text-xs font-mono bg-gray-50 dark:bg-background border border-gray-200 dark:border-gray-700 rounded-lg p-2 resize-none outline-none"
                  />
                  <div className="absolute top-2 right-2 flex gap-1">
                    <Tooltip content={t('apiDebug.format')} delay={300}>
                      <Button isIconOnly size="sm" variant="light" className="bg-white/80 dark:bg-content1/80" onPress={formatJson}>
                        {'{}'}
                      </Button>
                    </Tooltip>
                    <Tooltip content={copied ? t('services.copied') : t('services.copy')} delay={300}>
                      <Button isIconOnly size="sm" variant="light" className="bg-white/80 dark:bg-content1/80" onPress={copyResponse}>
                        {copied ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="w-64 flex-shrink-0 overflow-y-auto p-3 hidden lg:block">
          <div className="flex items-center gap-2 mb-2">
            <Clock size={14} className="text-gray-400" />
            <span className="text-xs font-semibold text-gray-400">{t('apiDebug.history')}</span>
          </div>
          {history.length === 0 ? (
            <p className="text-[10px] text-gray-400 text-center py-4">{t('apiDebug.noHistory')}</p>
          ) : (
            <div className="space-y-1">
              {history.map((entry, i) => (
                <button
                  key={i}
                  onClick={() => loadHistoryEntry(entry)}
                  className="w-full text-left p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-background transition-colors group"
                >
                  <div className="flex items-center gap-1.5">
                    <Chip size="sm" variant="flat"
                      color={entry.statusCode >= 200 && entry.statusCode < 300 ? 'success' : 'danger'}
                      className="text-[9px] h-4 min-w-0 px-1">
                      {entry.statusCode}
                    </Chip>
                    <span className="text-[10px] font-mono font-semibold">{entry.method}</span>
                    <span className="text-[10px] text-gray-400 truncate flex-1">{entry.path}</span>
                  </div>
                  <span className="text-[9px] text-gray-400 mt-0.5 block">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
