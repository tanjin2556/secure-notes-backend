/**
 * A rate-limit store backed by MongoDB.
 *
 * express-rate-limit's default store keeps counters in process memory. That is
 * fine for one long-lived server, but on a serverless platform each instance
 * gets its own memory, so "20 attempts per 15 minutes" silently becomes
 * "20 per instance" — and load spawns instances. Counting in the database the
 * API is already connected to makes the limit hold across every instance
 * without introducing another service.
 */
import mongoose, { Schema, model, type Model } from 'mongoose';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';

interface IRateLimitHit {
  /** `${prefix}:${client key}` — the document id is the counter key. */
  _id: string;
  count: number;
  /** End of the current window; also drives TTL expiry. */
  expiresAt: Date;
}

const rateLimitHitSchema = new Schema<IRateLimitHit>(
  {
    _id: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

/* -------------------------------------------------------------------------- */
/*  Indexes                                                                    */
/* -------------------------------------------------------------------------- */

// TTL index: MongoDB reaps each counter once its window has elapsed, so the
// collection stays proportional to active clients rather than to total traffic.
// expireAfterSeconds: 0 means "expire at the time in this field".
rateLimitHitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'rate_limit_ttl' });

/* -------------------------------------------------------------------------- */

// Re-registering a model throws, and a bundled serverless build may evaluate
// this module more than once.
export const RateLimitHit: Model<IRateLimitHit> =
  (mongoose.models.RateLimitHit as Model<IRateLimitHit>) ??
  model<IRateLimitHit>('RateLimitHit', rateLimitHitSchema);

export class MongoRateLimitStore implements Store {
  /** Counters are shared through the database, not local to one instance. */
  localKeys = false;

  prefix: string;

  private windowMs = 15 * 60 * 1000;

  constructor(prefix = 'rl') {
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private id(key: string): string {
    return `${this.prefix}:${key}`;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const now = new Date();
    const _id = this.id(key);

    // Increment inside the window that is still live. Matching on expiresAt
    // means an elapsed counter is simply not found, which is what starts a new
    // window below — no read-then-write race on the common path.
    const current = await RateLimitHit.findOneAndUpdate(
      { _id, expiresAt: { $gt: now } },
      { $inc: { count: 1 } },
      { new: true },
    ).lean();

    if (current) {
      return { totalHits: current.count, resetTime: current.expiresAt };
    }

    // No live window: open one, taking over an expired document if the TTL
    // monitor has not swept it yet. Two requests arriving in the same instant
    // can both land here and each write count: 1, so a client may get one extra
    // attempt at a window boundary. That is an acceptable trade for keeping
    // this to a single round-trip and no transaction.
    const started = await RateLimitHit.findOneAndUpdate(
      { _id },
      { $set: { count: 1, expiresAt: new Date(now.getTime() + this.windowMs) } },
      { new: true, upsert: true },
    ).lean();

    return { totalHits: started.count, resetTime: started.expiresAt };
  }

  async decrement(key: string): Promise<void> {
    await RateLimitHit.updateOne(
      { _id: this.id(key), expiresAt: { $gt: new Date() } },
      { $inc: { count: -1 } },
    );
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const hit = await RateLimitHit.findOne({
      _id: this.id(key),
      expiresAt: { $gt: new Date() },
    }).lean();

    return hit ? { totalHits: hit.count, resetTime: hit.expiresAt } : undefined;
  }

  async resetKey(key: string): Promise<void> {
    await RateLimitHit.deleteOne({ _id: this.id(key) });
  }

  async resetAll(): Promise<void> {
    await RateLimitHit.deleteMany({ _id: new RegExp(`^${this.prefix}:`) });
  }
}
