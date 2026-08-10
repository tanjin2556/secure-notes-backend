import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { apiRouter } from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { env, isServerless } from './config/env.js';

/**
 * Applies every middleware and route to an existing Express instance.
 *
 * Taking the instance as an argument, rather than constructing it here, lets
 * the process entry point own the `express()` call — which is what Vercel's
 * Node entrypoint detection looks for (see the note in index.ts).
 */
export function configureApp(app: Express): Express {
  app.disable('x-powered-by');

  if (isServerless) {
    // The platform terminates TLS and forwards exactly one hop, so the client
    // address only survives in X-Forwarded-For. Without this every request
    // looks like it comes from the proxy and the auth rate limiter throttles
    // all users as if they were one. Trusting a single hop — rather than `true`
    // — stops a client from spoofing the header to dodge the limit.
    app.set('trust proxy', 1);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',').map((o) => o.trim()),
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/** Convenience for tests and scripts that just want a ready-to-serve app. */
export function createApp(): Express {
  return configureApp(express());
}
