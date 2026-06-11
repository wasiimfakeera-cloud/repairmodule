/** RS256 keypair management — auto-generates a dev keypair on first boot if absent. */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

let privateKey: string | null = null;
let publicKey: string | null = null;

export function loadKeys(): { privateKey: string; publicKey: string } {
  if (privateKey && publicKey) return { privateKey, publicKey };
  const { privateKeyPath, publicKeyPath } = config.jwt;
  if (!fs.existsSync(privateKeyPath) || !fs.existsSync(publicKeyPath)) {
    fs.mkdirSync(path.dirname(privateKeyPath), { recursive: true });
    const pair = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    fs.writeFileSync(privateKeyPath, pair.privateKey, { mode: 0o600 });
    fs.writeFileSync(publicKeyPath, pair.publicKey);
  }
  privateKey = fs.readFileSync(privateKeyPath, 'utf8');
  publicKey = fs.readFileSync(publicKeyPath, 'utf8');
  return { privateKey, publicKey };
}
