import { z } from 'zod';

const Env = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LISTD_DATA_DIR: z.string().default('./data'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Hashes PINs. Without it the API serves only /api/health and reports "needs-config". */
  LISTD_SECRET: z.string().min(32, 'LISTD_SECRET must be at least 32 characters (openssl rand -hex 32)').optional(),
  LISTD_SESSION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  LISTD_DEFAULT_TZ: z.string().default('Pacific/Auckland'),
  /** Nightly backups to keep in <data>/backups; 0 turns them off. */
  LISTD_BACKUP_KEEP: z.coerce.number().int().min(0).max(3650).default(14),
  /** When the nightly backup runs, in LISTD_DEFAULT_TZ (HH:mm, 24-hour). */
  LISTD_BACKUP_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'LISTD_BACKUP_TIME is HH:mm, for example 03:30').default('03:30'),
  /** Optional unattended first-run account. */
  LISTD_ADMIN_USERNAME: z.string().optional(),
  LISTD_ADMIN_EMAIL: z.string().optional(),
  LISTD_ADMIN_PIN: z.string().optional(),
});

export type Config = z.infer<typeof Env>;

// Compose passes unset variables as "" (e.g. LISTD_SECRET: ${LISTD_SECRET:-}); treat those as unset.
const blankToUndefined = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(blankToUndefined(env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return parsed.data;
}
