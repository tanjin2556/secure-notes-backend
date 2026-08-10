import mongoose from 'mongoose';
import { env, isProd, isServerless } from '../config/env.js';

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
    return 'Could not reach the cluster. In Atlas, add your current IP under Network Access, and confirm the cluster is not paused. Serverless platforms have no fixed egress IP, so a deployed API needs 0.0.0.0/0.';
  }
  if (/ENOTFOUND|querySrv/i.test(message)) {
    return 'The cluster hostname did not resolve. Check the mongodb+srv:// host in MONGO_URI.';
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/*  Connection cache                                                           */
/* -------------------------------------------------------------------------- */

type ConnectionCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

// A warm serverless instance handles many requests, so the connection must be
// opened once and reused. The cache lives on globalThis rather than in module
// scope because a bundler may evaluate this module more than once; without it
// every invocation opens a fresh pool and an Atlas M0 (500 connections) is
// exhausted long before the traffic justifies it.
const globalWithCache = globalThis as typeof globalThis & {
  __secureNotesMongoose?: ConnectionCache;
};

const cache: ConnectionCache = (globalWithCache.__secureNotesMongoose ??= {
  conn: null,
  promise: null,
});

function connectionOptions(): mongoose.ConnectOptions {
  if (isServerless) {
    return {
      // Fluid Compute serves many concurrent requests from one instance, so a
      // pool of 1 would serialise every query behind a single socket. This is
      // small enough that a burst of instances still stays well inside an
      // Atlas M0's 500-connection cap, but wide enough to overlap queries.
      maxPoolSize: 5,
      // The server connects before it listens, so buffering could only ever
      // hide a dead socket instead of surfacing it.
      bufferCommands: false,
      // Short enough to fail a cold start quickly rather than sit through the
      // platform's much longer request limit.
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      retryWrites: true,
    };
  }

  return {
    // Atlas clusters (especially free-tier ones waking up) need more headroom
    // than a local server for the initial handshake.
    serverSelectionTimeoutMS: 15000,
    // Fail fast on a dead socket instead of hanging a request forever.
    socketTimeoutMS: 45000,
    retryWrites: true,
  };
}

async function openConnection(): Promise<typeof mongoose> {
  mongoose.set('strictQuery', true);

  // In development Mongoose builds the schema.index() definitions on startup.
  // In production indexes should be created deliberately: `npm run indexes`.
  mongoose.set('autoIndex', !isProd);

  try {
    const connection = await mongoose.connect(env.mongoUri, connectionOptions());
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

/**
 * Opens the connection, or hands back the one this instance already holds.
 * Safe to call on every request: only the first call does any work.
 */
export async function connectDatabase(): Promise<typeof mongoose> {
  if (cache.conn) return cache.conn;

  if (!cache.promise) {
    cache.promise = openConnection().catch((error) => {
      // A rejected promise must never be cached, or one failed cold start
      // would poison every later request handled by this instance.
      cache.promise = null;
      throw error;
    });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

export async function disconnectDatabase(): Promise<void> {
  cache.conn = null;
  cache.promise = null;
  await mongoose.disconnect();
}
