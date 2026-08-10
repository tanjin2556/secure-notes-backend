import express from 'express';
import { configureApp } from './createApp.js';
import { connectDatabase, disconnectDatabase } from './db/connect.js';
import { env } from './config/env.js';

// The Express instance is built here rather than inside createApp() because
// Vercel's Node entrypoint detection inspects this file for an express import
// and refuses to boot without one — it does not follow the imports. This file
// is also deliberately not named app.ts: the detector prefers a compiled
// app.js over index.js, and would start the app without the connection below.
const app = configureApp(express());

async function main(): Promise<void> {
  await connectDatabase();

  const server = app.listen(env.port, () => {
    console.log(`[api] listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = (signal: string) => {
    console.log(`\n[api] ${signal} received, shutting down`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[api] failed to start', error);
  process.exit(1);
});
