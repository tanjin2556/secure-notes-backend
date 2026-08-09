import type { Request, Response } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { signToken } from '../utils/jwt.js';
import { email, interests, password } from '../validators/common.js';

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  password,
  interests: interests.optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required'),
});

function publicUser(user: {
  _id: unknown;
  name: string;
  email: string;
  role: string;
  interests: string[];
  createdAt: Date;
}) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    interests: user.interests,
    createdAt: user.createdAt,
  };
}

/** POST /api/auth/register — always creates a plain `user`; admins are created by an admin. */
export async function register(req: Request, res: Response): Promise<void> {
  const { name, email: mail, password: rawPassword, interests: userInterests } = req.body;

  // Uses the unique `email` index; the index is also the last line of defence on a race.
  const exists = await User.exists({ email: mail });
  if (exists) throw ApiError.conflict('Email is already registered');

  const user = await User.create({
    name,
    email: mail,
    password: rawPassword,
    interests: userInterests ?? [],
    role: 'user',
  });

  const token = signToken({ sub: String(user._id), role: user.role });
  res.status(201).json({ token, user: publicUser(user) });
}

/** POST /api/auth/login */
export async function login(req: Request, res: Response): Promise<void> {
  const { email: mail, password: rawPassword } = req.body;

  // `password` is select:false on the schema, so it must be requested explicitly.
  const user = await User.findOne({ email: mail }).select('+password');
  // Same message for "no such user" and "wrong password" so emails cannot be enumerated.
  if (!user || !(await user.comparePassword(rawPassword))) {
    throw ApiError.unauthorized('Invalid email or password');
  }

  const token = signToken({ sub: String(user._id), role: user.role });
  res.json({ token, user: publicUser(user) });
}

/** GET /api/auth/me — served by the default _id index. */
export async function me(req: Request, res: Response): Promise<void> {
  const user = await User.findById(req.auth!.userId).lean();
  if (!user) throw ApiError.notFound('User not found');
  res.json({ user: publicUser(user) });
}
