/**
 * Ops alerts written straight into the local e2e stack's platform DB (stack.sh's E2E_PLATFORM_DB, default
 * ecms_platform_e2e) through the docker compose service `db`, as pci-scan.ts reads it: the API raises alerts only on
 * billing / OTP / startup events, and the console specs need a few known ones to check how the list and a record read.
 * Rows are opened like raiseOpsAlert() opens them (one open row per kind + subject: a repeat bumps it) and closed again
 * (acked) by the spec. Only an `ecms_platform_<name>` database is ever touched, never the shared `ecms_platform`.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DB = process.env['E2E_PLATFORM_DB']?.trim() || 'ecms_platform_e2e';

export interface SeedAlert {
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  subject: string;
  details: Record<string, unknown>;
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

function psql(sql: string): string {
  if (!/^ecms_platform_[a-z0-9_]+$/.test(DB)) throw new Error(`E2E_PLATFORM_DB must be ecms_platform_<name>, not ${DB}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', DB],
    { input: sql, encoding: 'utf8', timeout: 30_000 });
}

/** Open (or bump) these alerts; answers their ids. */
export function seedOpsAlerts(alerts: readonly SeedAlert[]): number[] {
  const values = alerts.map((a) => `(${q(a.kind)}, ${q(a.severity)}, ${q(a.subject)}, ${q(JSON.stringify(a.details))}::jsonb)`).join(',\n');
  const out = psql(`insert into ops_alerts (kind, severity, subject, details) values ${values}
    on conflict (kind, subject) where acked_at is null
    do update set count = ops_alerts.count + 1, last_at = now(), severity = excluded.severity, details = excluded.details
    returning id;`);
  return out.split('\n').map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0);
}

/** Close these alerts (as «إغلاق التنبيه» does, without an admin). */
export function ackOpsAlerts(ids: readonly number[]): void {
  if (ids.length) psql(`update ops_alerts set acked_at = now() where id in (${ids.map((n) => Number(n)).join(', ')}) and acked_at is null;`);
}
