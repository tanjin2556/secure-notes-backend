import 'dotenv/config';

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const isProd = nodeEnv === 'production';

/** True when running as a Vercel Function rather than a long-lived server. */
export const isServerless = Boolean(process.env.VERCEL);

/**
 * Reads a variable, falling back to a development-only default.
 *
 * The fallbacks exist so `npm run dev` works on a fresh clone. In production
 * they are refused outright — silently signing tokens with a well-known secret
 * is worse than failing to boot.
 */
function required(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value) return value;

  if (isProd) {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        'Development fallbacks are not used when NODE_ENV=production.',
    );
  }
  return devFallback;
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv,
  mongoUri: required('MONGO_URI', 'mongodb://127.0.0.1:27017/secure_notes'),
  jwtSecret: required('JWT_SECRET', 'dev-only-insecure-secret'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1d',
  // In production the frontend is on its own domain, so there is no sensible
  // default: a wrong value here fails as an opaque CORS error in the browser.
  corsOrigin: required('CORS_ORIGIN', 'http://localhost:5173'),
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL ?? 'admin@example.com',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345',
} as const;
