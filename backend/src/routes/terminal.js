import { WebSocketServer } from 'ws';
import { verifyToken } from '../auth.js';
import { spawn } from 'node-pty';
import { platform } from 'os';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';

const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 32;

const GIT_BASH_PATHS = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  `${process.env.LOCALAPPDATA || ''}\\Programs\\Git\\bin\\bash.exe`,
];

let cachedShell = null;
function pickShell() {
  if (cachedShell) return cachedShell;
  const isWin = platform() === 'win32';
  if (isWin) {
    const bash = GIT_BASH_PATHS.find((p) => p && existsSync(p));
    if (bash) {
      cachedShell = { cmd: bash, args: ['--login', '-i'], isBash: true };
      console.log('[terminal] Using Git Bash:', bash);
    } else {
      cachedShell = { cmd: 'powershell.exe', args: [], isBash: false };
      console.log('[terminal] Git Bash not found, using PowerShell');
    }
  } else {
    const sh = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    cachedShell = { cmd: sh, args: [], isBash: sh.endsWith('bash') };
  }
  return cachedShell;
}

const sessions = new Map();
const MAX_SCROLLBACK = 256 * 1024;
const MAX_SESSIONS = 32;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function nextName() {
  const used = new Set();
  for (const s of sessions.values()) {
    const m = typeof s.name === 'string' && s.name.match(/Terminal\s+(\d+)/i);
    if (m) used.add(parseInt(m[1], 10));
  }
  let n = 1;
  while (used.has(n)) n++;
  return `Terminal ${n}`;
}

function defaultShell() {
  const { cmd, args, isBash } = pickShell();
  const env = { ...process.env };
  if (platform() === 'win32' && process.env.PSModulePath) env.PSModulePath = process.env.PSModulePath;
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  if (isBash && platform() === 'win32') {
    env.MSYSTEM = env.MSYSTEM || 'MINGW64';
    env.MINGW_PREFIX = env.MINGW_PREFIX || '/mingw64';
    if (!env.HOME && process.env.USERPROFILE) env.HOME = process.env.USERPROFILE;
  }
  const cwd = env.HOME || process.env.USERPROFILE || process.cwd();
  return { cmd, args, env, cwd };
}

// 定期清理空闲会话（30 分钟无输入）
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - (s.lastActive || s.createdAt) > SESSION_IDLE_TIMEOUT_MS) {
      console.log(`[terminal] Closing idle session ${id} (${s.name})`);
      closeSession(s);
    }
  }
}, 10 * 60 * 1000).unref();

function createSession({ name, cols, rows, cwd, owner } = {}) {
  if (sessions.size >= MAX_SESSIONS) {
    const e = new Error('终端会话数量已达上限，请先关闭其他会话');
    e.spawnFailed = true;
    throw e;
  }
  const id = randomUUID();
  const { cmd, args, env, cwd: defCwd } = defaultShell();
  const safeName = (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 64) : nextName();
  const safeCwd = (typeof cwd === 'string' && cwd && existsSync(cwd)) ? cwd : defCwd;
  const effCols = Number.isInteger(cols) && cols >= 10 && cols <= 500 ? cols : DEFAULT_COLS;
  const effRows = Number.isInteger(rows) && rows >= 5 && rows <= 200 ? rows : DEFAULT_ROWS;
  let ptyProcess;
  try {
    ptyProcess = spawn(cmd, args, {
      name: 'xterm-256color',
      cols: effCols,
      rows: effRows,
      cwd: safeCwd,
      env,
    });
    console.log(`[terminal] PTY spawned OK (pid: ${ptyProcess.pid})`);
  } catch (err) {
    const msg = 'PTY spawn failed: ' + (err && err.message || err);
    console.error(`[terminal] ${msg}`);
    const e = new Error(msg);
    e.spawnFailed = true;
    throw e;
  }
  const session = {
    id,
    pty: ptyProcess,
    name: safeName,
    createdAt: Date.now(),
    lastActive: Date.now(),
    cols: effCols,
    rows: effRows,
    viewers: new Set(),
    owner,
    scrollback: '',
  };
  sessions.set(id, session);

  ptyProcess.onData((data) => {
    session.scrollback += data;
    if (session.scrollback.length > MAX_SCROLLBACK) {
      session.scrollback = session.scrollback.slice(-MAX_SCROLLBACK);
    }
    const payload = JSON.stringify({ type: 'output', sessionId: id, data });
    for (const v of session.viewers) {
      try { if (v.readyState === 1) v.send(payload); } catch {}
    }
  });
  ptyProcess.onExit(({ exitCode }) => {
    const payload = JSON.stringify({ type: 'exited', sessionId: id, exitCode });
    for (const v of session.viewers) {
      try { if (v.readyState === 1) v.send(payload); } catch {}
    }
    session.viewers.clear();
    sessions.delete(id);
  });
  return session;
}

function sessionMeta(s) {
  return { id: s.id, name: s.name, createdAt: s.createdAt, cols: s.cols, rows: s.rows, alive: true };
}

function attachViewer(session, ws) {
  session.viewers.add(ws);
}

function detachViewer(session, ws) {
  session.viewers.delete(ws);
}

function closeSession(session) {
  try { session.pty.kill(); } catch {}
  session.viewers.clear();
  sessions.delete(session.id);
}

export function closeAllTerminalSessions() {
  for (const s of [...sessions.values()]) {
    closeSession(s);
  }
}

function send(ws, obj) {
  try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch {}
}

export function attachTerminal(server, allowedOrigins = null) {
  const wss = new WebSocketServer({ server, path: '/api/terminal' });

  wss.on('connection', (ws, req) => {
    // Validate Origin header against allowedOrigins when present (browser WS CSRF defense)
    const origin = req.headers.origin;
    if (origin && allowedOrigins && !allowedOrigins.has(origin)) {
      send(ws, { type: 'error', message: '来源不被允许' });
      ws.close(1008, 'Origin not allowed');
      return;
    }

    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');

    if (!token) { send(ws, { type: 'error', message: 'Missing token' }); ws.close(1008, 'Missing token'); return; }
    const payload = verifyToken(token);
    if (!payload) { send(ws, { type: 'error', message: 'Invalid token' }); ws.close(1008, 'Invalid token'); return; }
    // Local OS shell grants full host filesystem access -> strictly require storage-scope token
    if (payload.scope !== 'storage') {
      send(ws, { type: 'error', code: 'STORAGE_AUTH_REQUIRED', message: '访问宿主机终端需要存储访问密钥' });
      ws.close(1008, 'Storage auth required');
      return;
    }

    ws.on('message', (msg) => {
      let parsed;
      try { parsed = JSON.parse(msg.toString()); } catch { return; }
      if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;

      try {
        const sid = typeof parsed.sessionId === 'string' ? parsed.sessionId : '';

        switch (parsed.type) {
          case 'list': {
            send(ws, { type: 'sessions', list: [...sessions.values()].filter(s => s.owner === ws).map(sessionMeta) });
            break;
          }
          case 'create': {
            let session;
            try {
              session = createSession({ name: parsed.name, cols: parsed.cols, rows: parsed.rows, cwd: parsed.cwd, owner: ws });
            } catch (err) {
              send(ws, { type: 'error', message: err.message || 'PTY spawn failed' });
              break;
            }
            send(ws, { type: 'created', sessionId: session.id, name: session.name, cols: session.cols, rows: session.rows });
            break;
          }
          case 'attach': {
            if (!sid) { send(ws, { type: 'error', message: '无效的会话 ID' }); break; }
            const session = sessions.get(sid);
            if (!session) { send(ws, { type: 'error', message: '会话不存在', sessionId: sid }); break; }
            if (session.owner !== ws) { send(ws, { type: 'error', message: '无权访问该会话', sessionId: sid }); break; }
            const sb = session.scrollback;
            attachViewer(session, ws);
            send(ws, { type: 'attached', sessionId: session.id, name: session.name, cols: session.cols, rows: session.rows, scrollback: sb });
            break;
          }
          case 'detach': {
            if (!sid) break;
            const session = sessions.get(sid);
            if (session && session.owner === ws) { detachViewer(session, ws); }
            break;
          }
          case 'input': {
            if (!sid) break;
            const session = sessions.get(sid);
            if (!session) {
              console.warn('[terminal] input for unknown session:', sid.slice(0, 8));
              break;
            }
            if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: sid }); break; }
            const data = typeof parsed.data === 'string' ? parsed.data.slice(0, 64 * 1024) : '';
            session.lastActive = Date.now();
            try { session.pty.write(data); } catch (e) { console.error('[terminal] pty.write error:', e.message); }
            break;
          }
          case 'resize': {
            if (!sid) break;
            const session = sessions.get(sid);
            if (!session) break;
            if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: sid }); break; }
            const c = Number.isInteger(parsed.cols) && parsed.cols >= 10 && parsed.cols <= 500 ? parsed.cols : session.cols;
            const r = Number.isInteger(parsed.rows) && parsed.rows >= 5 && parsed.rows <= 200 ? parsed.rows : session.rows;
            session.cols = c; session.rows = r;
            try { session.pty.resize(c, r); } catch {}
            break;
          }
          case 'close': {
            if (!sid) break;
            const session = sessions.get(sid);
            if (!session) {
              // Still confirm closure so dead tabs on frontend are cleaned up
              send(ws, { type: 'closed', sessionId: sid });
              break;
            }
            if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: sid }); break; }
            closeSession(session);
            send(ws, { type: 'closed', sessionId: sid });
            break;
          }
          default: break;
        }
      } catch (err) {
        console.error('[terminal] message handler error:', err.message);
        send(ws, { type: 'error', message: '终端消息处理失败' });
      }
    });

    const onWsClose = () => {
      // Scan ALL sessions owned by this ws (including detached ones) so no PTY leaks
      for (const session of [...sessions.values()]) {
        detachViewer(session, ws);
        if (session.owner === ws && session.viewers.size === 0) {
          console.log(`[terminal] Closing session ${session.id} (owner disconnected)`);
          closeSession(session);
        }
      }
    };
    ws.on('close', onWsClose);
    ws.on('error', onWsClose);
  });
}
