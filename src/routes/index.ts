import { Router } from 'express';
import { authRouter } from './auth.routes.js';
import { noteRouter } from './note.routes.js';
import { userRouter } from './user.routes.js';
import { postRouter } from './post.routes.js';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

apiRouter.use('/auth', authRouter);
apiRouter.use('/notes', noteRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/posts', postRouter);
