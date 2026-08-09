import type { Request, Response } from 'express';
import { z } from 'zod';
import { Post } from '../models/Post.js';

export const createPostSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
});

/**
 * POST /api/posts — the authenticated user writes a post.
 * Reading posts goes through the Scenario 2 aggregation: GET /api/users/:id/posts
 * (posts are public, so that route only requires authentication, not ownership).
 */
export async function createPost(req: Request, res: Response): Promise<void> {
  const post = await Post.create({
    title: req.body.title,
    body: req.body.body,
    author: req.auth!.userId,
  });
  res.status(201).json({ post });
}
