import { Schema, model, type Model, type Types } from 'mongoose';

export interface IPost {
  _id: Types.ObjectId;
  title: string;
  body: string;
  author: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const postSchema = new Schema<IPost, Model<IPost>>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, trim: true, maxlength: 20000 },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
);

/* -------------------------------------------------------------------------- */
/*  Indexes                                                                    */
/* -------------------------------------------------------------------------- */

// Aggregation Scenario 2 ($lookup from users -> posts):
// the join matches on `author` (foreignField) and the sub-pipeline sorts by
// createdAt desc, so this one compound index covers both the join and the sort.
// It equally serves the plain list of a user's posts.
postSchema.index({ author: 1, createdAt: -1 }, { name: 'posts_by_author_created' });

/* -------------------------------------------------------------------------- */

export const Post = model<IPost>('Post', postSchema);
