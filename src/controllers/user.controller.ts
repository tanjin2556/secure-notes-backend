import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { ROLES, User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';
import { ApiError } from '../utils/ApiError.js';
import { email, interests, password } from '../validators/common.js';
import { paginated, paginationSchema, skipFor } from '../utils/pagination.js';

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  password,
  role: z.enum(ROLES).default('user'),
  interests: interests.optional(),
});

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email,
    password,
    role: z.enum(ROLES),
    interests,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export const listUsersQuerySchema = paginationSchema;

export const interestGroupsQuerySchema = paginationSchema.extend({
  /** Optional exact-match filter, resolved by an equality scan on the multikey index. */
  interest: z.string().trim().toLowerCase().min(1).max(40).optional(),
});

export const userPostsQuerySchema = paginationSchema;

const USER_FIELDS = 'name email role interests createdAt updatedAt';

/**
 * GET /api/users  (admin)
 * Index usage — list_users_by_created { createdAt: -1, _id: -1 }: the sort is the
 * exact index order, so paging is a bounded index walk with no in-memory sort.
 */
export async function listUsers(req: Request, res: Response): Promise<void> {
  const pagination = req.query as unknown as z.infer<typeof listUsersQuerySchema>;

  const [items, total] = await Promise.all([
    User.find()
      .select(USER_FIELDS)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skipFor(pagination))
      .limit(pagination.limit)
      .lean(),
    User.estimatedDocumentCount(),
  ]);

  res.json(paginated(items, total, pagination));
}

/** GET /api/users/:id (admin) — served by the default _id index. */
export async function getUser(req: Request, res: Response): Promise<void> {
  const user = await User.findById(req.params.id).select(USER_FIELDS).lean();
  if (!user) throw ApiError.notFound('User not found');
  res.json({ user });
}

/** POST /api/users (admin) */
export async function createUser(req: Request, res: Response): Promise<void> {
  const user = await User.create(req.body);
  const { password: _password, ...safe } = user.toObject();
  res.status(201).json({ user: safe });
}

/**
 * PATCH /api/users/:id (admin)
 * Saved through the document API (not findOneAndUpdate) so the pre-save hook
 * re-hashes the password when it changes.
 */
export async function updateUser(req: Request, res: Response): Promise<void> {
  const payload = req.body as z.infer<typeof updateUserSchema>;

  if (payload.role && req.params.id === req.auth!.userId && payload.role !== 'admin') {
    throw ApiError.badRequest('You cannot remove your own admin role');
  }

  const user = await User.findById(req.params.id).select(`${USER_FIELDS} +password`);
  if (!user) throw ApiError.notFound('User not found');

  if (payload.name !== undefined) user.name = payload.name;
  if (payload.email !== undefined) user.email = payload.email;
  if (payload.role !== undefined) user.role = payload.role;
  if (payload.interests !== undefined) user.interests = payload.interests;
  if (payload.password !== undefined) user.password = payload.password;

  await user.save();

  const { password: _password, ...safe } = user.toObject();
  res.json({ user: safe });
}

/** DELETE /api/users/:id (admin) — cascades to the user's notes and posts. */
export async function deleteUser(req: Request, res: Response): Promise<void> {
  if (req.params.id === req.auth!.userId) {
    throw ApiError.badRequest('You cannot delete your own account');
  }

  const deleted = await User.findByIdAndDelete(req.params.id).lean();
  if (!deleted) throw ApiError.notFound('User not found');

  // Both deletes are equality lookups on the leading field of an existing index.
  await Promise.all([
    Note.deleteMany({ owner: deleted._id }),
    Post.deleteMany({ author: deleted._id }),
  ]);

  res.status(204).send();
}

/**
 * GET /api/users/interests/groups  (admin)
 * Aggregation Scenario 1 — users grouped by interest.
 *
 * Constraint: exactly ONE collection.aggregate() call, no other DB method.
 * Pagination and the total group count are therefore produced inside the
 * pipeline with $facet instead of a second countDocuments() query.
 *
 * Index usage — agg_users_by_interest { interests: 1 } (multikey):
 *   - with ?interest=chess  -> equality bounds on the index (IXSCAN)
 *   - without a filter      -> { $exists: true } is resolved by the index too,
 *                              so the group stage is fed straight from it.
 */
export async function groupUsersByInterest(req: Request, res: Response): Promise<void> {
  const { page, limit, interest } = req.query as unknown as z.infer<
    typeof interestGroupsQuerySchema
  >;
  const skip = (page - 1) * limit;

  const [result] = await User.collection
    .aggregate([
      { $match: interest ? { interests: interest } : { interests: { $exists: true } } },
      { $unwind: '$interests' },
      ...(interest ? [{ $match: { interests: interest } }] : []),
      {
        $group: {
          _id: '$interests',
          userCount: { $sum: 1 },
          users: { $push: { _id: '$_id', name: '$name', email: '$email', role: '$role' } },
        },
      },
      { $sort: { userCount: -1, _id: 1 } },
      {
        $facet: {
          groups: [
            { $skip: skip },
            { $limit: limit },
            {
              $project: {
                _id: 0,
                interest: '$_id',
                userCount: 1,
                // Cap the embedded sample so one popular interest cannot blow up the payload.
                users: { $slice: ['$users', 25] },
              },
            },
          ],
          total: [{ $count: 'value' }],
        },
      },
      {
        $project: {
          groups: 1,
          total: { $ifNull: [{ $arrayElemAt: ['$total.value', 0] }, 0] },
        },
      },
    ])
    .toArray();

  const groups = (result?.groups ?? []) as unknown[];
  const total = (result?.total ?? 0) as number;

  res.json(paginated(groups, total, { page, limit }));
}

/**
 * GET /api/users/:id/posts
 * Aggregation Scenario 2 — all posts of one user via a single pipeline with $lookup.
 *
 * Index usage:
 *   - $match on _id                         -> default _id index
 *   - $lookup foreignField `author` + sort  -> posts_by_author_created { author: 1, createdAt: -1 }
 *     (the same index also answers the $count sub-pipeline)
 */
export async function getUserPosts(req: Request, res: Response): Promise<void> {
  const { page, limit } = req.query as unknown as z.infer<typeof userPostsQuerySchema>;
  const skip = (page - 1) * limit;

  const [result] = await User.aggregate([
    { $match: { _id: new Types.ObjectId(req.params.id) } },
    {
      $lookup: {
        from: Post.collection.name,
        localField: '_id',
        foreignField: 'author',
        as: 'posts',
        pipeline: [
          { $sort: { createdAt: -1 } },
          { $skip: skip },
          { $limit: limit },
          { $project: { title: 1, body: 1, createdAt: 1 } },
        ],
      },
    },
    {
      $lookup: {
        from: Post.collection.name,
        localField: '_id',
        foreignField: 'author',
        as: 'postCount',
        pipeline: [{ $count: 'value' }],
      },
    },
    {
      $project: {
        _id: 1,
        name: 1,
        email: 1,
        posts: 1,
        total: { $ifNull: [{ $arrayElemAt: ['$postCount.value', 0] }, 0] },
      },
    },
  ]);

  if (!result) throw ApiError.notFound('User not found');

  res.json({
    author: { id: String(result._id), name: result.name, email: result.email },
    ...paginated(result.posts as unknown[], result.total as number, { page, limit }),
  });
}
