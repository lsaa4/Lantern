import { getSetting } from './settings.js';
import https from 'https';
import http from 'http';

function isEnabled(key) {
  const val = getSetting(key);
  return val === 'true' || val === true;
}

function getWebhookUrl() {
  return getSetting('notify.webhook_url') || '';
}

function sendWebhook(payload) {
  const url = getWebhookUrl();
  if (!url) return;
  try {
    const body = JSON.stringify(payload);
    const parsed = new URL(url);
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 5000,
    }, (res) => {
      res.resume();
    });
    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
    req.write(body);
    req.end();
  } catch {}
}

export function notify(eventType, data) {
  const keyMap = {
    discovered: 'notify.new_device',
    offline: 'notify.offline_device',
    ip_change: 'notify.ip_change',
    port_scan: 'notify.new_port',
  };
  const settingKey = keyMap[eventType];
  if (!settingKey || !isEnabled(settingKey)) return;

  const offlineMinutes = parseInt(getSetting('notify.offline_minutes') || '10');

  const payload = {
    event: eventType,
    timestamp: new Date().toISOString(),
    device_ip: data.ip || '',
    hostname: data.hostname || '',
    vendor: data.vendor || '',
    old_value: data.oldValue || '',
    new_value: data.newValue || '',
    offline_threshold_minutes: offlineMinutes,
  };

  sendWebhook(payload);
}
