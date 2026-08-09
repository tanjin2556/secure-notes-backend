/**
 * Serverless entry point.
 *
 * `src/index.ts` owns the long-lived server: it binds a port and closes the
 * connection on SIGTERM. Neither of those has any meaning on a platform that
 * starts a process per request burst and freezes it afterwards, so the
 * serverless path gets its own bootstrap and keeps that file untouched for
 * local development and any container deployment.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.js';
import { connectDatabase } from './db/connect.js';

// Built once per instance and reused by every request that instance handles.
const app = createApp();

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    // Resolves immediately once the instance is warm; connectDatabase caches
    // both the connection and the in-flight promise.
    await connectDatabase();
  } catch (error) {
    console.error('[api] database unavailable', error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Service unavailable' }));
    return;
  }

  app(req, res);
}
