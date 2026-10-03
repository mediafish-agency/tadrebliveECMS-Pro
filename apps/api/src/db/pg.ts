import { readFileSync } from 'node:fs';
import pg from 'pg';
import { env } from '../config/env.js';

// numeric → number, int8 → number, date → 'YYYY-MM-DD' string (no TZ shifting)
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);

let caCache: string | undefined;

/** Connection settings shared by every pool/client (database is set per tenant). */
export function baseConn(): pg.ClientConfig {
  const e = env();
  let ssl: pg.ClientConfig['ssl'] = false;
  if (e.DB_SSL === 'require') {
    if (e.DB_SSL_CA && !caCache) caCache = readFileSync(e.DB_SSL_CA, 'utf8');
    ssl = caCache ? { ca: caCache, checkServerIdentity: () => undefined } : { rejectUnauthorized: false };
  }
  return { host: e.DB_HOST, port: e.DB_PORT, user: e.DB_USER, password: e.DB_PASSWORD, ssl, application_name: 'ecms-api', keepAlive: true };
}

export function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

export { pg };
