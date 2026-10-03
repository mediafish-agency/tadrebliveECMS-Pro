import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  BIND: z.string().default('127.0.0.1'),
  PLATFORM_HOST: z.string().default('ecms.localhost'),
  TENANT_BASE_DOMAIN: z.string().default('ecms.localhost'),
  PUBLIC_IP: z.string().default('127.0.0.1'),
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().default(5433),
  DB_USER: z.string().default('ecms_app'),
  DB_PASSWORD: z.string().default('ecms_dev_pw'),
  /** require = TLS (with DB_SSL_CA verification of the CA, hostname not checked) */
  DB_SSL: z.enum(['disable', 'require']).default('disable'),
  DB_SSL_CA: z.string().optional(),
  PLATFORM_DB: z.string().default('ecms_platform'),
  TENANT_DB_PREFIX: z.string().default('ecms_t_'),
  JWT_SECRET: z.string().min(32),
  TENANT_POOL_MAX: z.coerce.number().default(3),
  TENANT_POOLS_MAX: z.coerce.number().default(30),
  DATA_DIR: z.string().default('./.data'),
  IMPORT_DIR: z.string().default('./.data/imports'),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;
/** Parsed, validated process.env (fail fast on first access). */
export function env(): Env {
  if (!cached) cached = EnvSchema.parse(process.env);
  return cached;
}
export const isProd = () => env().NODE_ENV === 'production';
