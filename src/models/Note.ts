import { Schema, model, type Model, type Types } from 'mongoose';

export interface INote {
  _id: Types.ObjectId;
  title: string;
  content: string;
  owner: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const noteSchema = new Schema<INote, Model<INote>>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    content: { type: String, required: true, trim: true, maxlength: 20000 },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
);

/* -------------------------------------------------------------------------- */
/*  Indexes                                                                    */
/* -------------------------------------------------------------------------- */

// A single compound index serves every note list view:
//   - user listing own notes:      find({ owner }).sort({ createdAt: -1 })  -> prefix + sort
//   - admin filtering by owner:    find({ owner }).sort({ createdAt: -1 })  -> prefix + sort
//   - admin listing everyone's:    find().sort({ owner: 1, createdAt: -1 }) -> full index order
// GET /notes/:id is served by the default _id index, so no extra index is needed.
noteSchema.index({ owner: 1, createdAt: -1 }, { name: 'notes_by_owner_created' });

/* -------------------------------------------------------------------------- */

export const Note = model<INote>('Note', noteSchema);
