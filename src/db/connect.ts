import mongoose from 'mongoose';
import { env, isProd } from '../config/env.js';

/** Hides the credentials before a URI is ever written to a log. */
export function redactUri(uri: string): string {
  return uri.replace(/\/\/([^:/?#]+):([^@]+)@/, '//$1:****@');
}

function explainConnectionError(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : String(error);

  if (/bad auth|Authentication failed/i.test(message)) {
    return 'Atlas rejected the credentials. Check the database user and password in MONGO_URI (special characters must be percent-encoded, e.g. @ -> %40).';
  }
  if (/IP that isn.t whitelisted|not allowed to connect|ETIMEDOUT|ServerSelectionError/i.test(message)) {
    return 'Could not reach the cluster. In Atlas, add your current IP under Network Access, and confirm the cluster is not paused.';
  }
  if (/ENOTFOUND|querySrv/i.test(message)) {
    return 'The cluster hostname did not resolve. Check the mongodb+srv:// host in MONGO_URI.';
  }
  return undefined;
}

export async function connectDatabase(): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);

  // In development Mongoose builds the schema.index() definitions on startup.
  // In production indexes should be created deliberately: `npm run indexes`.
  mongoose.set('autoIndex', !isProd);

  try {
    const connection = await mongoose.connect(env.mongoUri, {
      // Atlas clusters (especially free-tier ones waking up) need more headroom
      // than a local server for the initial handshake.
      serverSelectionTimeoutMS: 15000,
      // Fail fast on a dead socket instead of hanging a request forever.
      socketTimeoutMS: 45000,
      retryWrites: true,
    });

    console.log(
      `[db] connected to "${connection.connection.name}" at ${redactUri(env.mongoUri)}`,
    );
    return connection;
  } catch (error) {
    console.error(`[db] connection to ${redactUri(env.mongoUri)} failed`);
    const hint = explainConnectionError(error);
    if (hint) console.error(`[db] ${hint}`);
    throw error;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
