import { Router } from 'express';
import {
  getAllSettings, getSetting, saveSettings,
  backupDatabase, getSystemLog, exportDevicesJson, cleanupOldLogs
} from '../settings.js';

const router = Router();

router.get('/', (req, res) => {
  try { res.json(getAllSettings()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/', (req, res) => {
  try {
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
    const limit = parseInt(req.query.limit) || 100;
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
    const keepDays = parseInt(req.body.keepDays) || 90;
    const result = cleanupOldLogs(keepDays);
    res.json({ success: true, ...result });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
