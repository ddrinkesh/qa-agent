// Self-signed TLS certificate for the office-network dashboard (made once with openssl).
// Browsers show a warning the first time; users accept it once per browser.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DASH_DIR } from './auth.js';

export function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

export function ensureCert() {
  const dir = path.join(DASH_DIR, 'tls');
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  if (fs.existsSync(key) && fs.existsSync(cert)) return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const host = os.hostname().replace(/[^\w.-]/g, '');
  const san = [`DNS:${host}`, 'DNS:localhost', 'IP:127.0.0.1', ...lanAddresses().map((ip) => `IP:${ip}`)].join(',');
  const cnf = path.join(dir, 'openssl.cnf');
  fs.writeFileSync(cnf, `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=${host} Shopify QA\n[ext]\nsubjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825', '-keyout', key, '-out', cert, '-config', cnf], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`openssl could not create the HTTPS certificate: ${String(e.stderr || e.message).slice(0, 200)}`);
  }
  fs.chmodSync(key, 0o600);
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}
