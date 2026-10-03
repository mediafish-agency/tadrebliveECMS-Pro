/**
 * Locates a local database that has the SQL function `ecms_norm(text)` so the TypeScript
 * `normalizeArabic` can be compared with it. Defaults match docker-compose (port 5433) and can be
 * overridden with ECMS_TEST_DB_{HOST,PORT,USER,PASSWORD,NAME}. Returns null when nothing is reachable,
 * so the parity suite can skip instead of failing on machines without the docker DB.
 */
import pg from 'pg';

export interface NormDb {
  database: string;
  normalize(inputs: readonly string[]): Promise<string[]>;
  close(): Promise<void>;
}

const env = process.env;
const conn: pg.ClientConfig = {
  host: env['ECMS_TEST_DB_HOST'] ?? 'localhost',
  port: Number(env['ECMS_TEST_DB_PORT'] ?? 5433),
  user: env['ECMS_TEST_DB_USER'] ?? 'ecms_app',
  password: env['ECMS_TEST_DB_PASSWORD'] ?? 'ecms_dev_pw',
  connectionTimeoutMillis: 2000,
  statement_timeout: 5000,
};
const PRIMARY_DB = env['ECMS_TEST_DB_NAME'] ?? 'ecms_platform';

async function connect(database: string): Promise<pg.Client | null> {
  const client = new pg.Client({ ...conn, database });
  try {
    await client.connect();
    return client;
  } catch {
    await client.end().catch(() => undefined);
    return null;
  }
}

async function hasNormFunction(client: pg.Client): Promise<boolean> {
  const { rows } = await client.query<{ ok: boolean }>(
    "select exists(select 1 from pg_proc where proname = 'ecms_norm') as ok",
  );
  return rows[0]?.ok === true;
}

/** Candidate databases: the platform DB first, then any migrated center DB (ecms_t_*). */
async function candidates(primary: pg.Client): Promise<string[]> {
  const { rows } = await primary.query<{ datname: string }>(
    "select datname from pg_database where datname like 'ecms\\_t\\_%' and datallowconn order by datname",
  );
  return rows.map((r) => r.datname);
}

function wrap(client: pg.Client, database: string): NormDb {
  return {
    database,
    async normalize(inputs) {
      const { rows } = await client.query<{ out: string }>(
        'select ecms_norm(x) as out from unnest($1::text[]) with ordinality as u(x, n) order by n',
        [inputs],
      );
      return rows.map((r) => r.out);
    },
    close: () => client.end(),
  };
}

export async function openNormDb(): Promise<NormDb | null> {
  const primary = await connect(PRIMARY_DB);
  if (!primary) return null;
  try {
    if (await hasNormFunction(primary)) return wrap(primary, PRIMARY_DB);
    for (const name of await candidates(primary)) {
      const client = await connect(name);
      if (!client) continue;
      if (await hasNormFunction(client).catch(() => false)) {
        await primary.end();
        return wrap(client, name);
      }
      await client.end();
    }
  } catch {
    // unexpected catalog/permission errors: treat the DB as unavailable
  }
  await primary.end().catch(() => undefined);
  return null;
}
