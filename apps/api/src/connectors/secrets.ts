import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { conflict } from '../errors.js';

const key = () => {
  const secret = process.env.CONNECTOR_SECRET_KEY;
  if (!secret) throw conflict('This server has no CONNECTOR_SECRET_KEY, so it cannot store API tokens. See /docs/operations/install/#how-saved-credentials-are-encrypted');
  return createHash('sha256').update(secret).digest();
};

/** Encrypted for one organisation: the org id is authenticated, so a value cannot be copied to another. */
export function encryptToken(orgId: string, token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(orgId));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

export function decryptToken(orgId: string, stored: string): string {
  const k = key();
  const [, iv, tag, body] = stored.split(':');
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(iv!, 'base64'));
    decipher.setAAD(Buffer.from(orgId));
    decipher.setAuthTag(Buffer.from(tag!, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(body!, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    throw conflict('The saved API token cannot be read, probably because CONNECTOR_SECRET_KEY changed. Enter the token again in Settings');
  }
}
