import { Router } from 'express';
import {
  getAllSettings, saveSettings,
  backupDatabase, getSystemLog, exportDevicesJson, cleanupOldLogs
} from '../settings.js';

const router = Router();

router.get('/', (req, res) => {
  try { res.json(getAllSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: '无效的配置格式' });
    }
    const settings = saveSettings(req.body);
    res.json({ success: true, settings });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/backup', (req, res) => {
  try {
    const result = backupDatabase();
    res.json({ success: true, ...result });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/logs', (req, res) => {
  try {
    const parsed = parseInt(req.query.limit, 10);
    const limit = Number.isInteger(parsed) ? Math.min(1000, Math.max(1, parsed)) : 100;
    res.json({ logs: getSystemLog(limit) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/export', (req, res) => {
  try {
    const data = exportDevicesJson();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=lan-devices-${new Date().toISOString().slice(0,10)}.json`);
    res.json(data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/cleanup-logs', (req, res) => {
  try {
    const raw = req.body?.keepDays;
    const parsed = raw !== undefined && raw !== '' ? Number(raw) : 90;
    if (!Number.isInteger(parsed) || parsed < 0) {
      return res.status(400).json({ error: 'keepDays 必须是非负整数' });
    }
    const result = cleanupOldLogs(parsed);
    res.json({ success: true, ...result });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
