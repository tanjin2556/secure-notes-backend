import { Router } from 'express';
import { createPost, createPostSchema } from '../controllers/post.controller.js';
import { asyncHandler, validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';

export const postRouter = Router();

postRouter.use(authenticate);

postRouter.post('/', validate(createPostSchema), asyncHandler(createPost));
