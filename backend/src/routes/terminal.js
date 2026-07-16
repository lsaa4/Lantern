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

function createSession({ name, cols, rows, cwd } = {}) {
  const id = randomUUID();
  const { cmd, args, env, cwd: defCwd } = defaultShell();
  console.log(`[terminal] Spawning shell: ${cmd} ${args.join(' ')} (cwd: ${cwd || defCwd})`);
  let ptyProcess;
  try {
    ptyProcess = spawn(cmd, args, {
      name: 'xterm-256color',
      cols: cols || DEFAULT_COLS,
      rows: rows || DEFAULT_ROWS,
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
    cols: cols || DEFAULT_COLS,
    rows: rows || DEFAULT_ROWS,
    viewers: new Set(),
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
          send(ws, { type: 'sessions', list: [...sessions.values()].map(sessionMeta) });
          break;
        }
        case 'create': {
          let session;
          try {
            session = createSession({ name: parsed.name, cols: parsed.cols, rows: parsed.rows, cwd: parsed.cwd });
          } catch (err) {
            send(ws, { type: 'error', message: err.message || 'PTY spawn failed' });
            break;
          }
          send(ws, { type: 'created', sessionId: session.id, name: session.name, cols: session.cols, rows: session.rows });
          break;
        }
        case 'attach': {
          const session = sessions.get(parsed.sessionId);
          if (!session) { send(ws, { type: 'error', message: '会话不存在', sessionId: parsed.sessionId }); break; }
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
          if (session) {
            try { session.pty.write(parsed.data); } catch (e) { console.error('[terminal] pty.write error:', e.message); }
          } else {
            console.warn('[terminal] input for unknown session:', parsed.sessionId?.slice(0, 8));
          }
          break;
        }
        case 'resize': {
          const session = sessions.get(parsed.sessionId);
          if (session) {
            const c = parsed.cols || session.cols;
            const r = parsed.rows || session.rows;
            session.cols = c; session.rows = r;
            try { session.pty.resize(c, r); } catch {}
          }
          break;
        }
        case 'close': {
          const session = sessions.get(parsed.sessionId);
          if (session) {
            detachViewer(session, ws);
            mySessions.delete(session.id);
            closeSession(session);
            send(ws, { type: 'closed', sessionId: parsed.sessionId });
          }
          break;
        }
        default: break;
      }
    });

    const onWsClose = () => {
      for (const id of mySessions) {
        const session = sessions.get(id);
        if (session) detachViewer(session, ws);
      }
      mySessions.clear();
    };
    ws.on('close', onWsClose);
    ws.on('error', onWsClose);
  });
}
