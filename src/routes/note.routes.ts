import { Router } from 'express';
import {
  createNote,
  createNoteSchema,
  deleteNote,
  getNote,
  listNotes,
  listNotesQuerySchema,
  updateNote,
  updateNoteSchema,
} from '../controllers/note.controller.js';
import { asyncHandler, validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { idParamSchema } from '../validators/common.js';

export const noteRouter = Router();

noteRouter.use(authenticate);

noteRouter.get('/', validate(listNotesQuerySchema, 'query'), asyncHandler(listNotes));
noteRouter.post('/', validate(createNoteSchema), asyncHandler(createNote));
noteRouter.get('/:id', validate(idParamSchema, 'params'), asyncHandler(getNote));
noteRouter.patch(
  '/:id',
  validate(idParamSchema, 'params'),
  validate(updateNoteSchema),
  asyncHandler(updateNote),
);
noteRouter.delete('/:id', validate(idParamSchema, 'params'), asyncHandler(deleteNote));
