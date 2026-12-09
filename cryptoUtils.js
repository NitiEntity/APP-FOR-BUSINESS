// cryptoUtils.js - Cryptographic Security, Credential Encryption & Webhook Verification for Niti Entity
const crypto = require('node:crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit IV for GCM
const AUTH_TAG_LENGTH = 16;

const fs = require('node:fs');
const path = require('node:path');

const KEY_FILE_PATH = path.join(__dirname, '.master_key');

/**
 * Get or generate the master encryption key
 * Priority:
 * 1. process.env.APP_ENCRYPTION_KEY
 * 2. .master_key file (excluded from git)
 * 3. settings.encryption_key in DB
 */
function getMasterKey(db) {
  // 1. Environment variable
  if (process.env.APP_ENCRYPTION_KEY && process.env.APP_ENCRYPTION_KEY.length === 64) {
    return Buffer.from(process.env.APP_ENCRYPTION_KEY, 'hex');
  }

  // 2. Secret file outside git
  try {
    if (fs.existsSync(KEY_FILE_PATH)) {
      const fileKey = fs.readFileSync(KEY_FILE_PATH, 'utf8').trim();
      if (fileKey && fileKey.length === 64) {
        return Buffer.from(fileKey, 'hex');
      }
    }
  } catch (_) {}

  // 3. Database stored key (tenant_settings or legacy settings fallback)
  let settings = null;
  try {
    settings = db.prepare('SELECT encryption_key FROM settings WHERE id = 1').get();
  } catch (_) {
    try {
      settings = db.prepare("SELECT encryption_key FROM tenant_settings WHERE encryption_key != '' LIMIT 1").get();
    } catch (_) {}
  }
  if (settings && settings.encryption_key && settings.encryption_key.length === 64) {
    // Also save to .master_key file if missing
    try {
      if (!fs.existsSync(KEY_FILE_PATH)) {
        fs.writeFileSync(KEY_FILE_PATH, settings.encryption_key, { mode: 0o600 });
      }
    } catch (_) {}
    return Buffer.from(settings.encryption_key, 'hex');
  }

  // 4. Generate a cryptographically secure 256-bit random key
  const newKey = crypto.randomBytes(32);
  const keyHex = newKey.toString('hex');
  try {
    db.prepare('UPDATE settings SET encryption_key = ? WHERE id = 1').run(keyHex);
    fs.writeFileSync(KEY_FILE_PATH, keyHex, { mode: 0o600 });
  } catch (_) {}
  return newKey;
}

/**
 * Encrypt sensitive credentials at rest using AES-256-GCM
 */
function encryptCredential(plainText, masterKey) {
  if (!plainText || typeof plainText !== 'string') return '';
  if (plainText.startsWith('enc::')) return plainText; // already encrypted

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, masterKey, iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');

  // Format: enc::iv::authTag::ciphertext
  return `enc::${iv.toString('hex')}::${authTag}::${encrypted}`;
}

/**
 * Decrypt sensitive credentials
 */
function decryptCredential(cipherText, masterKey) {
  if (!cipherText || typeof cipherText !== 'string') return '';
  if (!cipherText.startsWith('enc::')) return cipherText; // plain unencrypted value

  try {
    const parts = cipherText.split('::');
    if (parts.length !== 4) return cipherText;

    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const encryptedText = parts[3];

    const decipher = crypto.createDecipheriv(ALGORITHM, masterKey, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.error('Decryption failed for credential:', err.message);
    return '';
  }
}

/**
 * Mask sensitive tokens for frontend UI display
 */
function maskSecret(secret) {
  if (!secret || typeof secret !== 'string') return '';
  if (secret.length <= 8) return '••••••••';
  return secret.slice(0, 4) + '••••••••••••' + secret.slice(-4);
}

/**
 * Generate a cryptographically secure random verify token
 */
function generateSecureToken(byteLength = 24) {
  return crypto.randomBytes(byteLength).toString('hex');
}

/**
 * Verify Meta HMAC-SHA256 signature
 */
function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) return { valid: false, reason: 'fb_app_secret not configured' };
  if (!signatureHeader) return { valid: false, reason: 'x-hub-signature-256 header missing' };

  try {
    const parts = signatureHeader.split('=');
    if (parts.length !== 2 || parts[0] !== 'sha256') {
      return { valid: false, reason: 'Invalid signature algorithm (sha256 required)' };
    }

    const providedSignature = parts[1];
    const hmac = crypto.createHmac('sha256', appSecret);
    const expectedDigest = hmac.update(rawBody).digest('hex');

    const expectedBuf = Buffer.from(expectedDigest, 'hex');
    const providedBuf = Buffer.from(providedSignature, 'hex');

    if (expectedBuf.length !== providedBuf.length) {
      return { valid: false, reason: 'Signature buffer length mismatch' };
    }

    const match = crypto.timingSafeEqual(expectedBuf, providedBuf);
    return { valid: match, reason: match ? 'OK' : 'HMAC mismatch' };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

module.exports = {
  getMasterKey,
  encryptCredential,
  decryptCredential,
  maskSecret,
  generateSecureToken,
  verifyMetaSignature
};
