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
    cachedShell = { cmd: 'bash', args: [], isBash: true };
  }
  return cachedShell;
}

function nextName() {
  const used = new Set();
  for (const s of sessions.values()) {
    const m = s.name && s.name.match(/Terminal\s+(\d+)/i);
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
  if (isBash) {
    env.MSYSTEM = env.MSYSTEM || 'MINGW64';
    env.MINGW_PREFIX = env.MINGW_PREFIX || '/mingw64';
    if (!env.HOME && process.env.USERPROFILE) env.HOME = process.env.USERPROFILE;
  }
  const cwd = env.HOME || process.env.USERPROFILE || process.cwd();
  return { cmd, args, env, cwd };
}

const sessions = new Map();
const MAX_SCROLLBACK = 256 * 1024;
const MAX_SESSIONS = 32;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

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
  console.log(`[terminal] Spawning shell: ${cmd} ${args.join(' ')} (cwd: ${cwd || defCwd})`);
  // cols/rows 类型与上限钳制（与 resize 一致），spawn 与 session 共用同一值
  const effCols = Number.isInteger(cols) && cols >= 10 && cols <= 500 ? cols : DEFAULT_COLS;
  const effRows = Number.isInteger(rows) && rows >= 5 && rows <= 200 ? rows : DEFAULT_ROWS;
  let ptyProcess;
  try {
    ptyProcess = spawn(cmd, args, {
      name: 'xterm-256color',
      cols: effCols,
      rows: effRows,
      cwd: cwd || defCwd,
      env,
    });
    console.log(`[terminal] PTY spawned OK (pid: ${ptyProcess.pid})`);
  } catch (err) {
    const msg = 'PTY spawn failed: ' + (err && err.message || err);
    console.error(`[terminal] ${msg}`);
    console.error('[terminal] Shell:', cmd, args.join(' '));
    console.error('[terminal] cwd:', cwd || defCwd);
    const e = new Error(msg);
    e.spawnFailed = true;
    throw e;
  }
  const session = {
    id,
    pty: ptyProcess,
    name: name || nextName(),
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
  sessions.delete(session.id);
}

function send(ws, obj) {
  try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch {}
}

export function attachTerminal(server) {
  const wss = new WebSocketServer({ server, path: '/api/terminal' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');

    if (!token) { send(ws, { type: 'error', message: 'Missing token' }); ws.close(); return; }
    const payload = verifyToken(token);
    if (!payload) { send(ws, { type: 'error', message: 'Invalid token' }); ws.close(); return; }

    const mySessions = new Set();

    ws.on('message', (msg) => {
      let parsed;
      try { parsed = JSON.parse(msg.toString()); } catch { return; }

      switch (parsed.type) {
        case 'list': {
          // 仅返回当前 ws 创建的会话，避免枚举他人会话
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
          mySessions.add(session.id);
          send(ws, { type: 'created', sessionId: session.id, name: session.name, cols: session.cols, rows: session.rows });
          break;
        }
        case 'attach': {
          const session = sessions.get(parsed.sessionId);
          if (!session) { send(ws, { type: 'error', message: '会话不存在', sessionId: parsed.sessionId }); break; }
          // 仅允许会话创建者 attach，防止跨用户会话窃取/注入
          if (session.owner !== ws) { send(ws, { type: 'error', message: '无权访问该会话', sessionId: parsed.sessionId }); break; }
          const sb = session.scrollback;
          attachViewer(session, ws);
          mySessions.add(session.id);
          send(ws, { type: 'attached', sessionId: session.id, name: session.name, cols: session.cols, rows: session.rows, scrollback: sb });
          break;
        }
        case 'detach': {
          const session = sessions.get(parsed.sessionId);
          if (session) { detachViewer(session, ws); mySessions.delete(session.id); }
          break;
        }
        case 'input': {
          const session = sessions.get(parsed.sessionId);
          if (!session) {
            console.warn('[terminal] input for unknown session:', parsed.sessionId?.slice(0, 8));
            break;
          }
          // 仅允许会话创建者输入；消息限长防内存压力
          if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: parsed.sessionId }); break; }
          const data = typeof parsed.data === 'string' ? parsed.data.slice(0, 64 * 1024) : '';
          session.lastActive = Date.now();
          try { session.pty.write(data); } catch (e) { console.error('[terminal] pty.write error:', e.message); }
          break;
        }
        case 'resize': {
          const session = sessions.get(parsed.sessionId);
          if (!session) break;
          if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: parsed.sessionId }); break; }
          // 参数类型与上限钳制
          const c = Number.isInteger(parsed.cols) && parsed.cols >= 10 && parsed.cols <= 500 ? parsed.cols : session.cols;
          const r = Number.isInteger(parsed.rows) && parsed.rows >= 5 && parsed.rows <= 200 ? parsed.rows : session.rows;
          session.cols = c; session.rows = r;
          try { session.pty.resize(c, r); } catch {}
          break;
        }
        case 'close': {
          const session = sessions.get(parsed.sessionId);
          if (!session) break;
          if (session.owner !== ws) { send(ws, { type: 'error', message: '无权操作该会话', sessionId: parsed.sessionId }); break; }
          detachViewer(session, ws);
          mySessions.delete(session.id);
          closeSession(session);
          send(ws, { type: 'closed', sessionId: parsed.sessionId });
          break;
        }
        default: break;
      }
    });

    const onWsClose = () => {
      for (const id of mySessions) {
        const session = sessions.get(id);
        if (!session) continue;
        detachViewer(session, ws);
        // 创建者断线且无其他 viewer：关闭会话（杀 PTY），防止泄漏
        if (session.owner === ws && session.viewers.size === 0) {
          console.log(`[terminal] Closing session ${id} (owner disconnected)`);
          closeSession(session);
        }
      }
      mySessions.clear();
    };
    ws.on('close', onWsClose);
    ws.on('error', onWsClose);
  });
}
