import { Router } from 'express';
import { networkInterfaces } from 'os';
import { getDevices, getStats, getDeviceDetail, identifyDevice, scanDevicePortsById, wakeDevice, updateDevice, deleteDevice, scanLAN, getScanHistory } from '../discover.js';
import { runSql, queryOne, queryAll } from '../db.js';
import { collectMonitoringData } from '../monitoring.js';
import { encrypt, decrypt } from '../crypto.js';
import os from 'os';
import { execSync } from 'child_process';

function atomicSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function collectLocalDisks() {
  const disks = [];
  if (process.platform === 'win32') {
    try {
      const output = execSync(
        'wmic logicaldisk where DriveType=3 get DeviceID,Size,FreeSpace /format:csv',
        { encoding: 'utf8', timeout: 5000 }
      );
      const lines = output.split('\n').filter(Boolean);
      for (const line of lines) {
        const parts = line.trim().split(',');
        if (parts.length >= 4) {
          const drive = parts[1]?.replace(/"|\s/g, '') || '';
          const total = parseInt(parts[2], 10);
          const free = parseInt(parts[3], 10);
          if (drive && !isNaN(total) && total > 0) {
            const used = total - free;
            const fb = (b) => { const gb=b/(1024*1024*1024); return `${gb.toFixed(1)} GB`; };
            disks.push({
              drive, label: drive,
              total, used, free: Math.max(free, 0),
              percent: Math.round(((used) / total) * 100),
              totalFormatted: fb(total),
              usedFormatted: fb(used),
              freeFormatted: fb(Math.max(free, 0)),
            });
          }
        }
      }
    } catch {}
  } else {
    try {
      const output = execSync('df -B1 --output=source,target,size,used,avail 2>/dev/null | tail -n +2',
        { encoding: 'utf8', timeout: 5000 }
      );
      const lines = output.split('\n').filter(Boolean);
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 5 && parts[0].startsWith('/') && !parts[0].startsWith('/dev/loop') && !parts[0].startsWith('/dev/ram')) {
          const total = parseInt(parts[2], 10);
          const used = parseInt(parts[3], 10);
          const free = parseInt(parts[4], 10);
          if (!isNaN(total) && total > 0) {
            const fb = (b) => { const gb=b/(1024*1024*1024); return `${gb.toFixed(1)} GB`; };
            disks.push({
              drive: parts[0], label: parts[1],
              total, used, free,
              percent: Math.round((used / total) * 100),
              totalFormatted: fb(total),
              usedFormatted: fb(used),
              freeFormatted: fb(free),
            });
          }
        }
      }
    } catch {}
  }
  return disks;
}

const router = Router();

function ensureMonitoringTable() {
  runSql(`CREATE TABLE IF NOT EXISTS monitoring_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL UNIQUE,
    method TEXT NOT NULL DEFAULT 'auto',
    ssh_port INTEGER DEFAULT 22,
    username TEXT DEFAULT '',
    password TEXT DEFAULT '',
    private_key TEXT DEFAULT '',
    snmp_community TEXT DEFAULT 'public',
    enabled INTEGER DEFAULT 0,
    last_collected DATETIME,
    collected_data TEXT DEFAULT '{}'
  )`);
}

router.get('/', (req, res) => {
  res.json({ devices: getDevices() });
});

router.post('/scan', async (req, res) => {
  try {
    const result = await scanLAN();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/stats', (req, res) => {
  try {
    res.json(getStats());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/history', (req, res) => {
  res.json({ history: getScanHistory() });
});

router.get('/network/info', (req, res) => {
  const nets = networkInterfaces();
  const info = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        info.push({ name, ip: addr.address, netmask: addr.netmask, mac: addr.mac });
      }
    }
  }
  res.json({ interfaces: info });
});

router.get('/:id/detail', async (req, res) => {
  try {
    const detail = await getDeviceDetail(parseInt(req.params.id));
    if (!detail) return res.status(404).json({ error: 'Device not found' });
    res.json({ device: detail });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/identify', (req, res) => {
  try {
    const result = identifyDevice(parseInt(req.params.id), req.body);
    if (!result) return res.status(404).json({ error: 'Device not found' });
    res.json({ device: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/scan-ports', async (req, res) => {
  try {
    const ports = await scanDevicePortsById(parseInt(req.params.id));
    if (!ports) return res.status(404).json({ error: 'Device not found' });
    res.json({ ports });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/wake', (req, res) => {
  try {
    const result = wakeDevice(parseInt(req.params.id));
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/:id', (req, res) => {
  const id = parseInt(req.params.id);
  const device = updateDevice(id, req.body);
  if (!device) return res.status(404).json({ error: 'Device not found' });
  res.json({ device });
});

router.delete('/:id', (req, res) => {
  const deleted = deleteDevice(parseInt(req.params.id));
  if (!deleted) return res.status(404).json({ error: 'Device not found' });
  res.json({ success: true });
});

router.get('/:id/monitoring-config', (req, res) => {
  try {
    ensureMonitoringTable();
    const id = parseInt(req.params.id);
    const row = queryOne('SELECT * FROM monitoring_config WHERE device_id = ?', [id]);
    if (!row) {
      return res.json({
        device_id: id,
        method: 'auto',
        ssh_port: 22,
        username: '',
        password: '',
        private_key: '',
        snmp_community: 'public',
        enabled: 0,
        last_collected: null,
        collected_data: {},
      });
    }
    row.collected_data = row.collected_data ? JSON.parse(row.collected_data) : {};
    row.password = decrypt(row.password || '');
    row.private_key = decrypt(row.private_key || '');
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.patch('/:id/monitoring-config', (req, res) => {
  try {
    ensureMonitoringTable();
    const id = parseInt(req.params.id);
    const { method, ssh_port, username, password, private_key, snmp_community, enabled } = req.body;

    const existing = queryOne('SELECT id, password, private_key FROM monitoring_config WHERE device_id = ?', [id]);
    if (existing) {
      const sets = [];
      const vals = [];
      if (method !== undefined) { sets.push('method = ?'); vals.push(method); }
      if (ssh_port !== undefined) { sets.push('ssh_port = ?'); vals.push(ssh_port); }
      if (username !== undefined) { sets.push('username = ?'); vals.push(username); }
      if (password !== undefined) {
        if (password === '' || password === '••••••••') {
        } else {
          sets.push('password = ?'); vals.push(encrypt(password));
        }
      }
      if (private_key !== undefined) {
        if (private_key === '' || private_key === '••••••••') {
        } else {
          sets.push('private_key = ?'); vals.push(encrypt(private_key));
        }
      }
      if (snmp_community !== undefined) { sets.push('snmp_community = ?'); vals.push(snmp_community); }
      if (enabled !== undefined) { sets.push('enabled = ?'); vals.push(enabled ? 1 : 0); }
      if (sets.length > 0) {
        vals.push(id);
        runSql(`UPDATE monitoring_config SET ${sets.join(', ')} WHERE device_id = ?`, vals);
      }
    } else {
      runSql(
        'INSERT INTO monitoring_config (device_id, method, ssh_port, username, password, private_key, snmp_community, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [id, method || 'auto', ssh_port || 22, username || '', encrypt(password || ''), encrypt(private_key || ''), snmp_community || 'public', enabled ? 1 : 0]
      );
    }

    const row = queryOne('SELECT * FROM monitoring_config WHERE device_id = ?', [id]);
    if (row) {
      row.collected_data = row.collected_data ? JSON.parse(row.collected_data) : {};
      row.password = decrypt(row.password || '');
      row.private_key = decrypt(row.private_key || '');
    }
    res.json(row);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/:id/monitoring/collect', async (req, res) => {
  try {
    ensureMonitoringTable();
    const id = parseInt(req.params.id);
    const device = await getDeviceDetail(id);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    let config = queryOne('SELECT * FROM monitoring_config WHERE device_id = ?', [id]);
    if (!config) {
      config = { method: 'auto', ssh_port: 22, username: '', password: '', private_key: '', snmp_community: 'public' };
    }
    config.password = decrypt(config.password || '');
    config.private_key = decrypt(config.private_key || '');

    let localInfo = null;
    if (device.is_local) {
      const cpus1 = os.cpus();
      const idle1 = cpus1.reduce((a, c) => a + c.times.idle, 0);
      const total1 = cpus1.reduce((a, c) => a + Object.values(c.times).reduce((s, t) => s + t, 0), 0);
      await atomicSleep(150);
      const cpus2 = os.cpus();
      const idle2 = cpus2.reduce((a, c) => a + c.times.idle, 0);
      const total2 = cpus2.reduce((a, c) => a + Object.values(c.times).reduce((s, t) => s + t, 0), 0);
      const idleDelta = idle2 - idle1;
      const totalDelta = total2 - total1;
      const cpuUsage = totalDelta > 0 ? Math.round(((1 - idleDelta / totalDelta)) * 100) : 0;

      const localDisks = collectLocalDisks();

      const uptimeSeconds = os.uptime();
      localInfo = {
        uptime: {
          seconds: uptimeSeconds,
          days: Math.floor(uptimeSeconds / 86400),
          hours: Math.floor((uptimeSeconds % 86400) / 3600),
          minutes: Math.floor((uptimeSeconds % 3600) / 60),
          label: `${Math.floor(uptimeSeconds / 86400)}天 ${Math.floor((uptimeSeconds % 86400) / 3600)}小时 ${Math.floor((uptimeSeconds % 3600) / 60)}分钟`,
        },
        cpu: { model: cpus1[0]?.model || '', cores: cpus1.length, usagePercent: cpuUsage },
        memory: (() => {
          const t=os.totalmem(), f=os.freemem(), u=t-f;
          const fb = (b) => { const gb=b/(1024*1024*1024); return `${gb.toFixed(1)} GB`; };
          return { total:t, used:u, free:f, percent:Math.round(u/t*100), totalFormatted:fb(t), usedFormatted:fb(u), freeFormatted:fb(f) };
        })(),
        osName: os.type(),
        hostname: os.hostname(),
        os: { name: os.type(), hostname: os.hostname() },
        disks: localDisks,
      };
    }

    const data = await collectMonitoringData(device, config, localInfo);

    if (data._passive && device.hw_info) {
      const hw = device.hw_info || {};
      if (hw.ttl) data.ttl = hw.ttl;
      if (hw.osSource && !data._source) data._source = hw.osSource;
      if (hw.confidence) data._confidence = hw.confidence;
    }

    runSql(
      'INSERT OR IGNORE INTO monitoring_config (device_id, method) VALUES (?, ?)',
      [id, config.method || 'auto']
    );
    runSql(
      'UPDATE monitoring_config SET collected_data = ?, last_collected = datetime(\'now\',\'localtime\') WHERE device_id = ?',
      [JSON.stringify(data), id]
    );

    res.json({ success: true, data, timestamp: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/:id/monitoring/data', (req, res) => {
  try {
    ensureMonitoringTable();
    const id = parseInt(req.params.id);
    const row = queryOne('SELECT collected_data, last_collected FROM monitoring_config WHERE device_id = ?', [id]);
    if (!row || !row.collected_data) {
      return res.json({ data: null, last_collected: null });
    }
    res.json({
      data: JSON.parse(row.collected_data),
      last_collected: row.last_collected,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
