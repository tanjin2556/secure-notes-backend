import { Types } from 'mongoose';
import { z } from 'zod';

export const objectId = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), { message: 'Invalid id' });

export const idParamSchema = z.object({ id: objectId });

export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/\d/, 'Password must contain a digit');

export const email = z.string().email().max(254).toLowerCase().trim();

export const interests = z.array(z.string().trim().min(1).max(40)).max(25);
