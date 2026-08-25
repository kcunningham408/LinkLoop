const crypto = require('crypto');

const VERSION = 'v1';

function getEncryptionKey() {
  const encoded = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!encoded) {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY is required to store health-service credentials');
  }

  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
  }
  return key;
}

function encryptCredential(plaintext) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('Cannot encrypt an empty credential');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

function decryptCredential(payload) {
  if (typeof payload !== 'string' || !payload.startsWith(`${VERSION}:`)) {
    throw new Error('Unsupported encrypted credential format');
  }

  const parts = payload.split(':');
  if (parts.length !== 4) throw new Error('Invalid encrypted credential');

  const [, ivEncoded, tagEncoded, ciphertextEncoded] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivEncoded, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagEncoded, 'base64'));

  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextEncoded, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function isCurrentCredential(payload) {
  return typeof payload === 'string' && payload.startsWith(`${VERSION}:`);
}

module.exports = { encryptCredential, decryptCredential, isCurrentCredential };
