import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { apiRouter } from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { env, isServerless } from './config/env.js';

export function createApp() {
  const app = express();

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
