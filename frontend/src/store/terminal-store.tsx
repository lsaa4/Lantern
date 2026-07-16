import { createContext, useContext, useState, useCallback, useRef, useEffect, type ReactNode } from 'react';

type SessionStatus = 'idle' | 'connecting' | 'attached' | 'error';
export type Tab = {
  sessionId: string;
  name: string;
  status: SessionStatus;
  statusMsg: string;
};

const LS_ACTIVE = 'lantern_terminal_active';
const MAX_HISTORY = 256 * 1024;

let modulesLoaded = false;
let xtermModules: any = null;
async function loadXterm() {
  if (!modulesLoaded) {
    const [xtermMod, { FitAddon }, { WebLinksAddon }] = await Promise.all([
      import('@xterm/xterm'),
      import('@xterm/addon-fit'),
      import('@xterm/addon-web-links'),
    ]);
    xtermModules = { TerminalClass: xtermMod.Terminal, FitAddon, WebLinksAddon };
    modulesLoaded = true;
  }
  return xtermModules;
}

function buildTerminal(opts?: { cols?: number; rows?: number }) {
  const { TerminalClass, FitAddon, WebLinksAddon } = xtermModules;
  const terminal = new TerminalClass({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
    theme: { background: '#0d1117', foreground: '#c9d1d9', cursor: '#c9d1d9', selectionBackground: '#264f78' },
    allowProposedApi: true,
    cols: opts?.cols || 120,
    rows: opts?.rows || 32,
  });
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.loadAddon(new WebLinksAddon());
  return { terminal, fitAddon };
}

export interface TerminalContextValue {
  tabs: Tab[];
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  pendingClose: string | null;
  setPendingClose: (id: string | null) => void;
  newTab: () => void;
  requestClose: (id: string) => void;
  confirmClose: (action: 'kill' | 'detach' | 'cancel') => void;
  reconnect: () => void;
  registerContainer: (sessionId: string, el: HTMLDivElement) => void;
  unregisterContainer: (sessionId: string) => void;
  ensureStarted: () => void;
  fitActive: () => void;
  focusActive: () => void;
  wsConnected: boolean;
}

const TerminalContext = createContext<TerminalContextValue | null>(null);

export function TerminalProvider({ children }: { children: ReactNode }) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveIdState] = useState<string | null>(() => localStorage.getItem(LS_ACTIVE));
  const [pendingClose, setPendingClose] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const instancesRef = useRef<Map<string, { terminal: any; fitAddon: any; el: HTMLDivElement | null; wired: boolean }>>(new Map());
  const containersRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const historyRef = useRef<Map<string, string>>(new Map());
  const sessionGen = useRef(Symbol());
  const connectingRef = useRef(false);
  const startedRef = useRef(false);

  const setActiveId = useCallback((id: string | null) => {
    setActiveIdState(id);
    if (id) localStorage.setItem(LS_ACTIVE, id); else localStorage.removeItem(LS_ACTIVE);
  }, []);

  useEffect(() => {
    if (activeId) localStorage.setItem(LS_ACTIVE, activeId);
    else localStorage.removeItem(LS_ACTIVE);
  }, [activeId]);

  const send = useCallback((obj: any) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      console.warn('[term] send dropped — ws not open (readyState:', ws?.readyState, ')', JSON.stringify(obj).slice(0, 80));
      return;
    }
    ws.send(JSON.stringify(obj));
  }, []);

  const updateTab = useCallback((sessionId: string, patch: Partial<Tab>) => {
    setTabs(prev => prev.map(t => (t.sessionId === sessionId ? { ...t, ...patch } : t)));
  }, []);

  const appendHistory = useCallback((sessionId: string, data: string) => {
    const cur = historyRef.current.get(sessionId) || '';
    let next = cur + data;
    if (next.length > MAX_HISTORY) next = next.slice(-MAX_HISTORY);
    historyRef.current.set(sessionId, next);
  }, []);

  const ensureInstance = useCallback((sessionId: string, opts?: { cols?: number; rows?: number }) => {
    if (instancesRef.current.has(sessionId)) return instancesRef.current.get(sessionId)!;
    const { terminal, fitAddon } = buildTerminal(opts);
    const inst = { terminal, fitAddon, el: null as HTMLDivElement | null, wired: false };
    instancesRef.current.set(sessionId, inst);
    return inst;
  }, []);

  const wireInstance = useCallback((inst: { terminal: any; wired: boolean }, sessionId: string) => {
    if (inst.wired) return;
    inst.wired = true;
    console.log('[term] wiring onData for', sessionId.slice(0, 8));
    inst.terminal.onData((data: string) => {
      console.log('[term] onData:', JSON.stringify(data), 'ws:', wsRef.current?.readyState);
      send({ type: 'input', sessionId, data });
    });
    inst.terminal.onResize(({ cols, rows }: any) => send({ type: 'resize', sessionId, cols, rows }));
    // Debug: add native keydown listener to check if keys reach terminal element
    const termEl = inst.terminal.element;
    if (termEl) {
      const onKeyDown = (e: Event) => {
        const ke = e as KeyboardEvent;
        console.log('[term] native keydown:', ke.key, 'target:', (ke.target as HTMLElement)?.tagName);
      };
      termEl.addEventListener('keydown', onKeyDown);
      console.log('[term] native keydown listener added');
    }
  }, [send]);

  const openTerminal = useCallback((sessionId: string, el: HTMLDivElement, opts?: { cols?: number; rows?: number }) => {
    const inst = ensureInstance(sessionId, opts);
    if (inst.el !== el) {
      const hist = historyRef.current.get(sessionId) || '';
      try { inst.terminal.open(el); } catch {}
      inst.el = el;
      wireInstance(inst, sessionId);
      if (hist) { try { inst.terminal.write(hist); } catch {} }
      requestAnimationFrame(() => { try { inst.fitAddon.fit(); } catch {} });
    }
    try { inst.terminal.focus(); } catch {}
    return inst;
  }, [ensureInstance, wireInstance]);

  const disposeInstance = useCallback((sessionId: string) => {
    const inst = instancesRef.current.get(sessionId);
    if (inst) {
      try { inst.terminal.dispose(); } catch {}
      instancesRef.current.delete(sessionId);
    }
  }, []);

  const createTab = useCallback((sessionId: string, name: string) => {
    setTabs(prev => (prev.find(t => t.sessionId === sessionId) ? prev : [...prev, { sessionId, name, status: 'idle', statusMsg: '' }]));
  }, []);

  const removeTab = useCallback((sessionId: string) => {
    setTabs(prev => prev.filter(t => t.sessionId !== sessionId));
  }, []);

  const handleOutput = useCallback((sessionId: string, data: string) => {
    appendHistory(sessionId, data);
    const inst = instancesRef.current.get(sessionId);
    if (inst) { try { inst.terminal.write(data); } catch {} }
  }, [appendHistory]);

  const connect = useCallback(async () => {
    connectingRef.current = true;
    const gen = Symbol();
    sessionGen.current = gen;
    try {
      await loadXterm();
      if (sessionGen.current !== gen) { return; }
      const token = localStorage.getItem('lantern_auth_token') || '';
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/api/terminal?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onopen = () => { if (sessionGen.current === gen) { setWsConnected(true); send({ type: 'list' }); } };
      ws.onmessage = (event) => {
        if (sessionGen.current !== gen) return;
        let msg: any;
        try { msg = JSON.parse(event.data); } catch { return; }
        switch (msg.type) {
          case 'sessions': {
            if (msg.list && msg.list.length > 0) {
              for (const s of msg.list) { createTab(s.id, s.name); send({ type: 'attach', sessionId: s.id }); }
              setActiveIdState(cur => (cur && msg.list.find((s: any) => s.id === cur) ? cur : msg.list[0].id));
            } else { send({ type: 'create' }); }
            break;
          }
          case 'created': {
            createTab(msg.sessionId, msg.name);
            historyRef.current.set(msg.sessionId, '');
            ensureInstance(msg.sessionId, { cols: msg.cols, rows: msg.rows });
            setActiveId(msg.sessionId);
            send({ type: 'attach', sessionId: msg.sessionId });
            break;
          }
          case 'attached': {
            const inst = ensureInstance(msg.sessionId, { cols: msg.cols, rows: msg.rows });
            if (msg.scrollback) { appendHistory(msg.sessionId, msg.scrollback); try { inst.terminal.write(msg.scrollback); } catch {} }
            updateTab(msg.sessionId, { status: 'attached', statusMsg: '' });
            const el = containersRef.current.get(msg.sessionId);
            if (el) openTerminal(msg.sessionId, el, { cols: msg.cols, rows: msg.rows });
            break;
          }
          case 'output': handleOutput(msg.sessionId, msg.data); break;
          case 'exited': updateTab(msg.sessionId, { status: 'error', statusMsg: `进程退出 (code ${msg.exitCode})` }); break;
          case 'closed':
            disposeInstance(msg.sessionId);
            historyRef.current.delete(msg.sessionId);
            removeTab(msg.sessionId);
            setTabs(prev => {
              if (prev.length === 0) send({ type: 'create' });
              else setActiveIdState(cur => (cur === msg.sessionId ? prev[0].sessionId : cur));
              return prev;
            });
            break;
          case 'error':
            if (msg.sessionId) updateTab(msg.sessionId, { status: 'error', statusMsg: msg.message });
            break;
          default: break;
        }
      };
      ws.onerror = () => { if (sessionGen.current === gen) { setWsConnected(false); setTabs(prev => prev.map(t => ({ ...t, status: 'error', statusMsg: '连接失败' }))); } };
      ws.onclose = () => {
        if (sessionGen.current === gen) { setWsConnected(false); setTabs(prev => prev.map(t => ({ ...t, status: 'error', statusMsg: '已断开' }))); }
        if (wsRef.current === ws) connectingRef.current = false;
      };
    } catch { connectingRef.current = false; }
  }, [send, createTab, ensureInstance, wireInstance, openTerminal, updateTab, handleOutput, disposeInstance, removeTab, setActiveId, appendHistory]);

  const reconnect = useCallback(() => {
    const old = wsRef.current;
    sessionGen.current = Symbol();
    connectingRef.current = false;
    try { old?.close(); } catch {}
    wsRef.current = null;
    connect();
  }, [connect]);

  const ensureStarted = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    connect();
  }, [connect]);

  const newTab = useCallback(() => { send({ type: 'create' }); }, [send]);
  const requestClose = useCallback((id: string) => { setPendingClose(id); }, []);
  const confirmClose = useCallback((action: 'kill' | 'detach' | 'cancel') => {
    const sid = pendingClose;
    setPendingClose(null);
    if (!sid || action === 'cancel') return;
    if (action === 'kill') {
      send({ type: 'close', sessionId: sid });
    } else {
      send({ type: 'detach', sessionId: sid });
      disposeInstance(sid);
      removeTab(sid);
      setTabs(prev => {
        const next = prev.filter(t => t.sessionId !== sid);
        setActiveIdState(cur => (cur === sid ? (next[0]?.sessionId ?? null) : cur));
        if (next.length === 0) send({ type: 'create' });
        return next;
      });
    }
  }, [pendingClose, send, disposeInstance, removeTab, setActiveId]);

  const registerContainer = useCallback((sessionId: string, el: HTMLDivElement) => {
    containersRef.current.set(sessionId, el);
    const tab = tabs.find(t => t.sessionId === sessionId);
    if (tab && tab.status === 'attached') openTerminal(sessionId, el);
  }, [tabs, openTerminal]);

  const unregisterContainer = useCallback((sessionId: string) => {
    containersRef.current.delete(sessionId);
    disposeInstance(sessionId);
  }, [disposeInstance]);

  const fitActive = useCallback(() => {
    if (!activeId) return;
    const inst = instancesRef.current.get(activeId);
    if (inst) { try { inst.fitAddon.fit(); } catch {} }
  }, [activeId]);

  const focusActive = useCallback(() => {
    if (!activeId) return;
    const inst = instancesRef.current.get(activeId);
    if (inst) { try { inst.terminal.focus(); } catch {} }
  }, [activeId]);

  const value: TerminalContextValue = {
    tabs, activeId, setActiveId, pendingClose, setPendingClose,
    newTab, requestClose, confirmClose, reconnect,
    registerContainer, unregisterContainer, ensureStarted, fitActive,
    focusActive, wsConnected,
  };

  return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>;
}

export function useTerminal() {
  const ctx = useContext(TerminalContext);
  if (!ctx) throw new Error('useTerminal must be used within a TerminalProvider');
  return ctx;
}
