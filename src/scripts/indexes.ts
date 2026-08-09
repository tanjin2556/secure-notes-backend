/**
 * Creates (and prunes) the indexes declared with schema.index() on the target
 * database:
 *
 *   npm run indexes
 *
 * Mongoose only builds indexes automatically when autoIndex is on (development).
 * Against Atlas — and always in production — run this once after deploying so
 * index creation is a deliberate, observable step.
 *
 * syncIndexes() also DROPS indexes that are no longer declared in the schema,
 * which keeps the "no unnecessary indexes" guarantee true over time.
 */
import { connectDatabase, disconnectDatabase } from '../db/connect.js';
import { User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';

async function main(): Promise<void> {
  await connectDatabase();

  for (const model of [User, Note, Post]) {
    const dropped = await model.syncIndexes();
    const indexes = await model.collection.indexes();
    console.log(`\n${model.collection.name}`);
    for (const index of indexes) {
      console.log(`  ${index.name} ${JSON.stringify(index.key)}${index.unique ? ' [unique]' : ''}`);
    }
    if (dropped.length) console.log(`  dropped stale: ${dropped.join(', ')}`);
  }

  console.log('\n[indexes] done');
  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error('[indexes] failed', error);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
