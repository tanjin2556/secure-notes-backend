import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Note } from '../models/Note.js';
import { ApiError } from '../utils/ApiError.js';
import { isAdmin } from '../middleware/auth.js';
import { objectId } from '../validators/common.js';
import { paginated, paginationSchema, skipFor } from '../utils/pagination.js';

export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(20000),
});

export const updateNoteSchema = createNoteSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'Provide at least one field to update' },
);

export const listNotesQuerySchema = paginationSchema.extend({
  /** Admin only: `all` lists everyone's notes, `mine` (default) lists the caller's. */
  scope: z.enum(['mine', 'all']).default('mine'),
  /** Admin only: restrict an `all` listing to a single author. */
  ownerId: objectId.optional(),
});

const NOTE_FIELDS = 'title content owner createdAt updatedAt';

/**
 * GET /api/notes
 * Index usage — notes_by_owner_created { owner: 1, createdAt: -1 }:
 *   - owner-scoped list: equality on `owner` (prefix) + sort on `createdAt` -> IXSCAN, no in-memory sort
 *   - admin full list:  sorted by { owner: 1, createdAt: -1 }, i.e. the exact index order
 */
export async function listNotes(req: Request, res: Response): Promise<void> {
  const { page, limit, scope, ownerId } = req.query as unknown as z.infer<
    typeof listNotesQuerySchema
  >;
  const admin = isAdmin(req);

  if (!admin && (scope === 'all' || ownerId)) {
    throw ApiError.forbidden('Only admins can read other users’ notes');
  }

  const filter: Record<string, unknown> = {};
  let sort: Record<string, 1 | -1>;

  if (!admin) {
    filter.owner = new Types.ObjectId(req.auth!.userId);
    sort = { createdAt: -1 };
  } else if (ownerId) {
    filter.owner = new Types.ObjectId(ownerId);
    sort = { createdAt: -1 };
  } else if (scope === 'all') {
    sort = { owner: 1, createdAt: -1 };
  } else {
    filter.owner = new Types.ObjectId(req.auth!.userId);
    sort = { createdAt: -1 };
  }

  const pagination = { page, limit };
  const [items, total] = await Promise.all([
    Note.find(filter)
      .select(NOTE_FIELDS)
      .sort(sort)
      .skip(skipFor(pagination))
      .limit(limit)
      .populate('owner', 'name email')
      .lean(),
    Note.countDocuments(filter),
  ]);

  res.json(paginated(items, total, pagination));
}

/** GET /api/notes/:id — served by the default _id index. */
export async function getNote(req: Request, res: Response): Promise<void> {
  const note = await Note.findById(req.params.id)
    .select(NOTE_FIELDS)
    .populate('owner', 'name email')
    .lean();
  if (!note) throw ApiError.notFound('Note not found');

  const ownerId = String((note.owner as { _id?: unknown })?._id ?? note.owner);
  if (!isAdmin(req) && ownerId !== req.auth!.userId) {
    throw ApiError.forbidden('You can only read your own notes');
  }

  res.json({ note });
}

/** POST /api/notes */
export async function createNote(req: Request, res: Response): Promise<void> {
  const note = await Note.create({
    title: req.body.title,
    content: req.body.content,
    owner: req.auth!.userId,
  });
  res.status(201).json({ note });
}

/**
 * PATCH /api/notes/:id
 * Ownership is part of the query filter, so a non-owner never mutates the document.
 * Admins are read-only on other people's notes (see README > Design decisions).
 */
export async function updateNote(req: Request, res: Response): Promise<void> {
  const note = await Note.findOneAndUpdate(
    { _id: req.params.id, owner: req.auth!.userId },
    { $set: req.body },
    { new: true, runValidators: true },
  )
    .select(NOTE_FIELDS)
    .lean();

  if (!note) throw ApiError.notFound('Note not found or not owned by you');
  res.json({ note });
}

/** DELETE /api/notes/:id */
export async function deleteNote(req: Request, res: Response): Promise<void> {
  const deleted = await Note.findOneAndDelete({
    _id: req.params.id,
    owner: req.auth!.userId,
  }).lean();

  if (!deleted) throw ApiError.notFound('Note not found or not owned by you');
  res.status(204).send();
}
