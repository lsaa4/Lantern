import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let _key = null;

function getKey() {
  if (_key) return _key;

  if (process.env.CREDENTIAL_ENCRYPTION_KEY) {
    _key = crypto.createHash('sha256').update(process.env.CREDENTIAL_ENCRYPTION_KEY).digest();
    return _key;
  }

  let secret = process.env.JWT_SECRET;
  if (!secret) {
    const secretPath = path.join(__dirname, '..', 'data', '.jwt_secret');
    try {
      if (fs.existsSync(secretPath)) {
        secret = fs.readFileSync(secretPath, 'utf8').trim();
      }
    } catch {}
  }

  if (!secret) {
    throw new Error(
      'CREDENTIAL_ENCRYPTION_KEY or JWT_SECRET must be set, or data/.jwt_secret must exist.\n' +
      'Please start the server at least once to generate the secret file.'
    );
  }

  _key = crypto.createHash('sha256').update(secret).digest();
  return _key;
}

export function encrypt(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return '';
  const text = typeof plaintext === 'string' ? plaintext : String(plaintext);
  const key = getKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decrypt(ciphertext) {
  if (!ciphertext || typeof ciphertext !== 'string') return '';
  const key = getKey();
  try {
    const [ivHex, authTagHex, encryptedHex] = ciphertext.split(':');
    if (!ivHex || !authTagHex || !encryptedHex) return '';
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    if (iv.length !== 12 || authTag.length !== 16) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return '';
  }
}
