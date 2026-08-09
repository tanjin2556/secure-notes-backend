/**
 * Prints the winning execution plan for every indexed query and aggregation in
 * the API, so the indexing strategy can be verified during review:
 *
 *   npm run explain
 *
 * Expect IXSCAN / COUNT_SCAN / DISTINCT_SCAN stages and zero COLLSCANs.
 */
import mongoose, { Types } from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../db/connect.js';
import { User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';

type PlanStage = {
  stage?: string;
  indexName?: string;
  inputStage?: PlanStage;
  inputStages?: PlanStage[];
};

function describePlan(stage: PlanStage | undefined): string {
  if (!stage) return 'n/a';
  const children = [stage.inputStage, ...(stage.inputStages ?? [])].filter(Boolean) as PlanStage[];
  const self = stage.indexName ? `${stage.stage}(${stage.indexName})` : stage.stage ?? '?';
  return children.length ? `${self} <- ${children.map(describePlan).join(' , ')}` : self;
}

function report(label: string, explain: any): void {
  // find() returns an object; aggregate({ explain: true }) returns a one-element array
  // whose plan lives under stages[0].$cursor.
  const root = Array.isArray(explain) ? explain[0] : explain;
  const winning =
    root?.queryPlanner?.winningPlan ?? root?.stages?.[0]?.$cursor?.queryPlanner?.winningPlan;
  const plan = describePlan(winning?.queryPlan ?? winning);
  const collscan = plan.includes('COLLSCAN');
  console.log(`${collscan ? 'X ' : 'OK'}  ${label}\n     ${plan}\n`);
}

/**
 * Explains a pipeline through the `explain` database command rather than
 * `aggregate(pipeline, { explain: true })`.
 *
 * An Atlas connection string carries `w=majority`, which the driver resolves
 * into a client-level write concern — and it refuses to combine a write concern
 * with the explain option. The command form has no such coupling, so this works
 * against both Atlas and a plain local server.
 */
async function explainAggregate(collection: string, pipeline: object[]): Promise<unknown> {
  return mongoose.connection.db!.command({
    explain: { aggregate: collection, pipeline, cursor: {} },
    verbosity: 'queryPlanner',
  });
}

async function main(): Promise<void> {
  await connectDatabase();
  await Promise.all([User.syncIndexes(), Note.syncIndexes(), Post.syncIndexes()]);

  const sample = await User.findOne().lean();
  if (!sample) throw new Error('No users found — run `npm run seed` first.');
  const userId = new Types.ObjectId(sample._id);

  console.log('\n--- Declared indexes -------------------------------------------\n');
  for (const model of [User, Note, Post]) {
    const indexes = await model.collection.indexes();
    console.log(
      `${model.collection.name}: ${indexes.map((i) => `${i.name} ${JSON.stringify(i.key)}`).join(' | ')}`,
    );
  }

  console.log('\n--- Query plans ------------------------------------------------\n');

  report('login / register: users.findOne({ email })', await User.findOne({ email: sample.email }).explain());

  report(
    'admin list users: users.find().sort({ createdAt: -1, _id: -1 })',
    await User.find().sort({ createdAt: -1, _id: -1 }).skip(0).limit(10).explain(),
  );

  report('GET /users/:id', await User.findById(userId).explain());

  report(
    'user list own notes: notes.find({ owner }).sort({ createdAt: -1 })',
    await Note.find({ owner: userId }).sort({ createdAt: -1 }).limit(10).explain(),
  );

  report(
    'user note count (pagination meta): notes.count({ owner })',
    await Note.db.db!.command({
      explain: { count: Note.collection.name, query: { owner: userId } },
      verbosity: 'queryPlanner',
    }),
  );

  report(
    'admin list all notes: notes.find().sort({ owner: 1, createdAt: -1 })',
    await Note.find().sort({ owner: 1, createdAt: -1 }).limit(10).explain(),
  );

  report('GET /notes/:id', await Note.findById(userId).explain());

  report(
    'Scenario 1 — group users by interests',
    await explainAggregate(User.collection.name, [
      { $match: { interests: { $exists: true } } },
      { $unwind: '$interests' },
      { $group: { _id: '$interests', userCount: { $sum: 1 } } },
      { $sort: { userCount: -1, _id: 1 } },
    ]),
  );

  report(
    'Scenario 1 — filtered by a single interest',
    await explainAggregate(User.collection.name, [
      { $match: { interests: 'chess' } },
      { $unwind: '$interests' },
    ]),
  );

  report(
    'Scenario 2 — posts of one author (the $lookup sub-query)',
    await Post.find({ author: userId }).sort({ createdAt: -1 }).limit(10).explain(),
  );

  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error('[explain] failed', error);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
