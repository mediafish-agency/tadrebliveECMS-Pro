// The Meta campaign's signup funnel from the platform DB, for the media-buyer Claude session on the VPS.
// Read-only transaction, aggregates only (no phone, name, slug or id). Run by /usr/local/sbin/ecms-meta-funnel,
// which loads /etc/ecms/api.env; the connection settings follow apps/api/src/db/pg.ts.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const pg = createRequire('/srv/ecms/current/api/package.json')('pg');
const e = process.env;
const ssl = e.DB_SSL === 'require'
  ? (e.DB_SSL_CA ? { ca: readFileSync(e.DB_SSL_CA, 'utf8'), checkServerIdentity: () => undefined } : { rejectUnauthorized: false })
  : false;
const SINCE = '2026-10-24 19:57+03';
const CAMPAIGN = 'p7_leads_owners_202611%';
const COUNTS = `count(*)::int as started,
  count(*) filter (where s.status in ('verified','awaiting_approval','provisioning','done'))::int as verified,
  count(*) filter (where s.status = 'done')::int as done,
  count(*) filter (where s.status = 'done' and s.ad_ctx->'consent'->>'m' = 'true')::int as done_consented,
  count(distinct s.tenant_id) filter (where exists (select 1 from billing_invoices i
    where i.tenant_id = s.tenant_id and i.state = 'paid' and i.environment = 'production'))::int as paid,
  count(*) filter (where s.status = 'done' and exists (select 1 from tenant_activity a join tenants t on t.id = a.tenant_id
    where a.tenant_id = s.tenant_id and a.first_attendance_at <= t.created_at + interval '72 hours'))::int as activated,
  count(*) filter (where s.status = 'done' and exists (select 1 from tenant_activity a
    where a.tenant_id = s.tenant_id and coalesce((a.metrics->>'students')::int, 0) > 0))::int as with_students`;

const c = new pg.Client({
  host: e.DB_HOST, port: Number(e.DB_PORT), user: e.DB_USER, password: e.DB_PASSWORD,
  database: e.PLATFORM_DB || 'ecms_platform', ssl, application_name: 'ecms-meta-funnel',
});
await c.connect();
try {
  await c.query('BEGIN READ ONLY');
  await c.query("SET LOCAL statement_timeout = '10s'");
  const byAd = await c.query(`select coalesce(s.utm->>'content','(none)') as ad, ${COUNTS}
    from signups s where s.created_at >= $1 and s.utm->>'campaign' like $2 group by 1 order by done desc, started desc`, [SINCE, CAMPAIGN]);
  const byDay = await c.query(`select to_char(s.created_at at time zone 'Africa/Cairo', 'YYYY-MM-DD') as day, ${COUNTS}
    from signups s where s.created_at >= $1 and s.utm->>'campaign' like $2 group by 1 order by 1`, [SINCE, CAMPAIGN]);
  const bySource = await c.query(`select coalesce(s.utm->>'source','(none)') as source, ${COUNTS}
    from signups s where s.created_at >= $1 group by 1 order by started desc`, [SINCE]);
  await c.query('ROLLBACK');
  console.log(JSON.stringify({
    now: new Date().toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }), since: SINCE,
    note: 'campaign signups by utm_content and by Cairo day; verified = past the OTP; done = center created; done_consented = done with marketing consent (only these reach Meta as CompleteRegistration); paid = a paid production invoice; activated = the center took its first attendance within 72 h of its creation; with_students = the center has students (both read hourly from the center)',
    byAd: byAd.rows, byDay: byDay.rows, allSignupsBySource: bySource.rows,
  }, null, 1));
} finally {
  await c.end();
}
