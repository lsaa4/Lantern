import { getSetting } from './settings.js';
import { isValidProtocol, isDangerousHost } from './net-guard.js';
import https from 'https';
import http from 'http';

function isEnabled(key) {
  const val = getSetting(key);
  return val === 'true' || val === true;
}

function getWebhookUrl() {
  return getSetting('notify.webhook_url') || '';
}

// Track offline grace period per device/target
const offlineFirstSeen = new Map();

export function clearOfflineTracker(ip) {
  if (ip) offlineFirstSeen.delete(ip);
}

function sendWebhook(payload) {
  const url = getWebhookUrl();
  if (!url || typeof url !== 'string') return;
  try {
    const parsed = new URL(url);
    const proto = parsed.protocol.replace(/:$/, '');
    if (!isValidProtocol(proto)) return;
    if (isDangerousHost(parsed.hostname, { allowLoopback: false })) {
      console.warn(`[notifier] Blocked dangerous webhook target: ${parsed.hostname}`);
      return;
    }

    const body = JSON.stringify(payload);
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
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

export function notify(eventType, data = {}) {
  const keyMap = {
    discovered: 'notify.new_device',
    offline: 'notify.offline_device',
    service_offline: 'services.alert_offline',
    ip_change: 'notify.ip_change',
    port_scan: 'notify.new_port',
  };
  const settingKey = keyMap[eventType];
  if (!settingKey || !isEnabled(settingKey)) return;

  const offlineMinutes = Math.max(0, parseInt(getSetting('notify.offline_minutes') || '10', 10) || 0);

  // Enforce offline_minutes grace period for device offline events when lastSeen is known
  if (eventType === 'offline' && offlineMinutes > 0 && data.ip) {
    const now = Date.now();
    let offlineSince = offlineFirstSeen.get(data.ip);
    if (!offlineSince) {
      if (data.lastSeen) {
        const parsedTs = Date.parse(String(data.lastSeen).replace(' ', 'T'));
        offlineSince = Number.isFinite(parsedTs) ? parsedTs : now;
      } else {
        offlineSince = now;
      }
      offlineFirstSeen.set(data.ip, offlineSince);
    }
    if (now - offlineSince < offlineMinutes * 60 * 1000) {
      return;
    }
    offlineFirstSeen.delete(data.ip);
  }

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
