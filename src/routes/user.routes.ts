import { Router } from 'express';
import {
  createUser,
  createUserSchema,
  deleteUser,
  getUser,
  getUserPosts,
  groupUsersByInterest,
  interestGroupsQuerySchema,
  listUsers,
  listUsersQuerySchema,
  updateUser,
  updateUserSchema,
  userPostsQuerySchema,
} from '../controllers/user.controller.js';
import { asyncHandler, validate } from '../middleware/validate.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { idParamSchema } from '../validators/common.js';

export const userRouter = Router();

userRouter.use(authenticate);

// Aggregation Scenario 1 — declared before '/:id' so it is not shadowed by the param route.
userRouter.get(
  '/interests/groups',
  authorize('admin'),
  validate(interestGroupsQuerySchema, 'query'),
  asyncHandler(groupUsersByInterest),
);

// Aggregation Scenario 2 — posts are public, so any authenticated user may read them.
userRouter.get(
  '/:id/posts',
  validate(idParamSchema, 'params'),
  validate(userPostsQuerySchema, 'query'),
  asyncHandler(getUserPosts),
);

// User management: admin only.
userRouter.get(
  '/',
  authorize('admin'),
  validate(listUsersQuerySchema, 'query'),
  asyncHandler(listUsers),
);
userRouter.post('/', authorize('admin'), validate(createUserSchema), asyncHandler(createUser));
userRouter.get(
  '/:id',
  authorize('admin'),
  validate(idParamSchema, 'params'),
  asyncHandler(getUser),
);
userRouter.patch(
  '/:id',
  authorize('admin'),
  validate(idParamSchema, 'params'),
  validate(updateUserSchema),
  asyncHandler(updateUser),
);
userRouter.delete(
  '/:id',
  authorize('admin'),
  validate(idParamSchema, 'params'),
  asyncHandler(deleteUser),
);
