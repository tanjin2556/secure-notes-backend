import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { login, loginSchema, me, register, registerSchema } from '../controllers/auth.controller.js';
import { asyncHandler, validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { MongoRateLimitStore } from '../middleware/rateLimitStore.js';

// Throttles credential stuffing against register/login without touching the rest of the API.
// The counter lives in MongoDB so the limit holds across every serverless
// instance; an in-memory store would give each instance its own allowance.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, try again later' },
  store: new MongoRateLimitStore('auth'),
});

export const authRouter = Router();

authRouter.post('/register', authLimiter, validate(registerSchema), asyncHandler(register));
authRouter.post('/login', authLimiter, validate(loginSchema), asyncHandler(login));
authRouter.get('/me', authenticate, asyncHandler(me));
