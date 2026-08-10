import { Router } from 'express';
import { authRouter } from './auth.routes.js';
import { noteRouter } from './note.routes.js';
import { userRouter } from './user.routes.js';
import { postRouter } from './post.routes.js';
import { env } from '../config/env.js';

export const apiRouter = Router();

// `env` is reported because it decides whether index building and the required
// -variable guards are active, and a hosting platform's NODE_ENV default is not
// something to take on trust. It exposes no secret.
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), env: env.nodeEnv });
});

apiRouter.use('/auth', authRouter);
apiRouter.use('/notes', noteRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/posts', postRouter);
