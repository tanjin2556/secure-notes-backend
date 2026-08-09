import { Schema, model, type HydratedDocument, type Model, type Types } from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = ['user', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  password: string;
  role: Role;
  interests: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IUserMethods {
  comparePassword(candidate: string): Promise<boolean>;
}

type UserModel = Model<IUser, {}, IUserMethods>;

const BCRYPT_ROUNDS = 12;

const userSchema = new Schema<IUser, UserModel, IUserMethods>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    // `select: false` keeps the hash out of every query result unless explicitly requested.
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'user' },
    interests: {
      type: [String],
      default: [],
      // Interests are normalised (trimmed + lowercased) so grouping keys are stable.
      set: (values: string[]) =>
        Array.isArray(values)
          ? [...new Set(values.map((v) => String(v).trim().toLowerCase()).filter(Boolean))]
          : values,
    },
  },
  { timestamps: true, versionKey: false },
);

/* -------------------------------------------------------------------------- */
/*  Indexes — declared with schema.index() only (see docs/INDEXES.md)          */
/* -------------------------------------------------------------------------- */

// 1) Unique login lookup: findOne({ email }) on login/register, plus uniqueness.
userSchema.index({ email: 1 }, { unique: true, name: 'uniq_email' });

// 2) Admin user listing: find().sort({ createdAt: -1, _id: -1 }) with pagination.
//    _id is the tiebreaker so the sort is fully deterministic and served by the index.
userSchema.index({ createdAt: -1, _id: -1 }, { name: 'list_users_by_created' });

// 3) Aggregation Scenario 1 (group by interests): the pipeline's leading
//    $match { interests: { $exists: true } } is served by this multikey index,
//    and the index scan already returns documents in interest order.
userSchema.index({ interests: 1 }, { name: 'agg_users_by_interest' });

/* -------------------------------------------------------------------------- */

userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, BCRYPT_ROUNDS);
  next();
});

userSchema.method('comparePassword', function comparePassword(candidate: string) {
  return bcrypt.compare(candidate, this.password);
});

userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    const { password: _password, ...safe } = ret;
    return safe;
  },
});

export type UserDocument = HydratedDocument<IUser, IUserMethods>;

export const User = model<IUser, UserModel>('User', userSchema);
