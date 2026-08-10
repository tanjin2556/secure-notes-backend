/**
 * End-to-end smoke test against a throwaway MongoDB instance.
 *
 *   npm run smoke
 *
 * It boots the real Express app, exercises every route (RBAC included) and
 * asserts the index/aggregation behaviour, so the API can be verified without
 * a locally installed MongoDB server.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../createApp.js';
import { User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';
import { MongoRateLimitStore, RateLimitHit } from '../middleware/rateLimitStore.js';

let passed = 0;
const failures: string[] = [];

async function check(label: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (error) {
    failures.push(label);
    console.log(`  FAIL  ${label}\n        ${(error as Error).message}`);
  }
}

async function main(): Promise<void> {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('secure_notes_smoke'));
  await Promise.all([User.syncIndexes(), Note.syncIndexes(), Post.syncIndexes()]);

  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api`;

  const call = async (
    method: string,
    path: string,
    options: { token?: string; body?: unknown } = {},
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };

  console.log('\n[auth]');

  const admin = await User.create({
    name: 'Admin',
    email: 'admin@example.com',
    password: 'Admin@12345',
    role: 'admin',
    interests: ['chess', 'reading'],
  });

  let adminToken = '';
  let aliceToken = '';
  let bobToken = '';
  let aliceId = '';

  await check('password is hashed, never stored in clear', async () => {
    const stored = await User.findById(admin._id).select('+password').lean();
    assert.notEqual(stored!.password, 'Admin@12345');
    assert.match(stored!.password, /^\$2[aby]\$/);
  });

  await check('admin can log in', async () => {
    const res = await call('POST', '/auth/login', {
      body: { email: 'admin@example.com', password: 'Admin@12345' },
    });
    assert.equal(res.status, 200);
    adminToken = res.body.token;
    assert.ok(adminToken);
  });

  await check('login with a wrong password is rejected', async () => {
    const res = await call('POST', '/auth/login', {
      body: { email: 'admin@example.com', password: 'Nope@12345' },
    });
    assert.equal(res.status, 401);
  });

  await check('register creates a plain user (role cannot be escalated)', async () => {
    const res = await call('POST', '/auth/register', {
      body: {
        name: 'Alice',
        email: 'alice@example.com',
        password: 'Alice@12345',
        role: 'admin',
        interests: ['Chess', 'cycling'],
      },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'user');
    aliceToken = res.body.token;
    aliceId = res.body.user.id;
  });

  await check('interests are normalised to lowercase and de-duplicated', async () => {
    const alice = await User.findById(aliceId).lean();
    assert.deepEqual(alice!.interests, ['chess', 'cycling']);
  });

  await check('duplicate email is rejected with 409', async () => {
    const res = await call('POST', '/auth/register', {
      body: { name: 'Alice 2', email: 'alice@example.com', password: 'Alice@12345' },
    });
    assert.equal(res.status, 409);
  });

  await check('weak password is rejected with 400', async () => {
    const res = await call('POST', '/auth/register', {
      body: { name: 'Weak', email: 'weak@example.com', password: 'abc' },
    });
    assert.equal(res.status, 400);
  });

  await check('protected route requires a token', async () => {
    assert.equal((await call('GET', '/notes')).status, 401);
    assert.equal((await call('GET', '/auth/me', { token: 'garbage' })).status, 401);
  });

  await check('second user registers', async () => {
    const res = await call('POST', '/auth/register', {
      body: {
        name: 'Bob',
        email: 'bob@example.com',
        password: 'Bob@123456',
        interests: ['reading'],
      },
    });
    assert.equal(res.status, 201);
    bobToken = res.body.token;
  });

  console.log('\n[notes + RBAC]');

  let aliceNoteId = '';

  await check('user creates a note', async () => {
    const res = await call('POST', '/notes', {
      token: aliceToken,
      body: { title: 'Alice note', content: 'secret' },
    });
    assert.equal(res.status, 201);
    aliceNoteId = res.body.note._id;
  });

  await check('user only lists their own notes', async () => {
    await call('POST', '/notes', { token: bobToken, body: { title: 'Bob note', content: 'b' } });
    const res = await call('GET', '/notes?page=1&limit=10', { token: aliceToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].title, 'Alice note');
    assert.equal(res.body.meta.total, 1);
  });

  await check('user cannot read another user’s note', async () => {
    const res = await call('GET', `/notes/${aliceNoteId}`, { token: bobToken });
    assert.equal(res.status, 403);
  });

  await check('user cannot update or delete another user’s note', async () => {
    assert.equal(
      (await call('PATCH', `/notes/${aliceNoteId}`, { token: bobToken, body: { title: 'hax' } }))
        .status,
      404,
    );
    assert.equal((await call('DELETE', `/notes/${aliceNoteId}`, { token: bobToken })).status, 404);
    const still = await Note.findById(aliceNoteId).lean();
    assert.equal(still!.title, 'Alice note');
  });

  await check('user updates their own note', async () => {
    const res = await call('PATCH', `/notes/${aliceNoteId}`, {
      token: aliceToken,
      body: { title: 'Alice note v2' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.note.title, 'Alice note v2');
  });

  await check('non-admin cannot request scope=all', async () => {
    const res = await call('GET', '/notes?scope=all', { token: aliceToken });
    assert.equal(res.status, 403);
  });

  await check('admin views everyone’s notes', async () => {
    const res = await call('GET', '/notes?scope=all&page=1&limit=10', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 2);
  });

  await check('admin reads a single note owned by someone else', async () => {
    const res = await call('GET', `/notes/${aliceNoteId}`, { token: adminToken });
    assert.equal(res.status, 200);
  });

  await check('pagination metadata is correct', async () => {
    for (let i = 0; i < 4; i += 1) {
      await call('POST', '/notes', {
        token: aliceToken,
        body: { title: `extra ${i}`, content: 'x' },
      });
    }
    const res = await call('GET', '/notes?page=2&limit=2', { token: aliceToken });
    assert.equal(res.body.meta.total, 5);
    assert.equal(res.body.meta.totalPages, 3);
    assert.equal(res.body.items.length, 2);
    assert.equal(res.body.meta.hasNextPage, true);
    assert.equal(res.body.meta.hasPrevPage, true);
  });

  await check('limit is capped at 100', async () => {
    assert.equal((await call('GET', '/notes?limit=5000', { token: aliceToken })).status, 400);
  });

  await check('user delete removes only their own note', async () => {
    const res = await call('DELETE', `/notes/${aliceNoteId}`, { token: aliceToken });
    assert.equal(res.status, 204);
    assert.equal(await Note.countDocuments({ _id: aliceNoteId }), 0);
  });

  console.log('\n[user management]');

  let createdUserId = '';

  await check('non-admin cannot list or create users', async () => {
    assert.equal((await call('GET', '/users', { token: aliceToken })).status, 403);
    assert.equal(
      (
        await call('POST', '/users', {
          token: aliceToken,
          body: { name: 'X', email: 'x@example.com', password: 'Xxxx@1234' },
        })
      ).status,
      403,
    );
  });

  await check('admin lists users with pagination', async () => {
    const res = await call('GET', '/users?page=1&limit=2', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 3);
    assert.equal(res.body.items.length, 2);
    assert.ok(!('password' in res.body.items[0]));
  });

  await check('admin creates a user', async () => {
    const res = await call('POST', '/users', {
      token: adminToken,
      body: {
        name: 'Carol',
        email: 'carol@example.com',
        password: 'Carol@1234',
        role: 'admin',
        interests: ['reading'],
      },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'admin');
    assert.ok(!('password' in res.body.user));
    createdUserId = res.body.user._id;
  });

  await check('admin-created user can log in (password was hashed on create)', async () => {
    const res = await call('POST', '/auth/login', {
      body: { email: 'carol@example.com', password: 'Carol@1234' },
    });
    assert.equal(res.status, 200);
  });

  await check('admin updates a user, and a new password still hashes', async () => {
    const res = await call('PATCH', `/users/${createdUserId}`, {
      token: adminToken,
      body: { name: 'Carol Updated', password: 'Carol@9999' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'Carol Updated');
    const login = await call('POST', '/auth/login', {
      body: { email: 'carol@example.com', password: 'Carol@9999' },
    });
    assert.equal(login.status, 200);
  });

  await check('admin cannot delete their own account', async () => {
    const res = await call('DELETE', `/users/${admin._id}`, { token: adminToken });
    assert.equal(res.status, 400);
  });

  await check('admin deletes a user and cascades their notes/posts', async () => {
    await call('POST', '/notes', { token: bobToken, body: { title: 'bob 2', content: 'y' } });
    const bob = await User.findOne({ email: 'bob@example.com' }).lean();
    assert.ok((await Note.countDocuments({ owner: bob!._id })) > 0);

    const res = await call('DELETE', `/users/${bob!._id}`, { token: adminToken });
    assert.equal(res.status, 204);
    assert.equal(await Note.countDocuments({ owner: bob!._id }), 0);
    assert.equal(await Post.countDocuments({ author: bob!._id }), 0);
  });

  await check('invalid ObjectId is rejected with 400', async () => {
    assert.equal((await call('GET', '/users/not-an-id', { token: adminToken })).status, 400);
  });

  console.log('\n[aggregations]');

  await check('Scenario 1: users grouped by interests', async () => {
    const res = await call('GET', '/users/interests/groups?page=1&limit=10', {
      token: adminToken,
    });
    assert.equal(res.status, 200);
    const byInterest = Object.fromEntries(
      res.body.items.map((g: { interest: string; userCount: number }) => [g.interest, g.userCount]),
    );
    // admin: chess, reading | alice: chess, cycling | carol: reading
    assert.equal(byInterest.chess, 2);
    assert.equal(byInterest.reading, 2);
    assert.equal(byInterest.cycling, 1);
    assert.equal(res.body.meta.total, 3);
  });

  await check('Scenario 1: pagination inside the single aggregate() call', async () => {
    const res = await call('GET', '/users/interests/groups?page=2&limit=1', { token: adminToken });
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.meta.total, 3);
    assert.equal(res.body.meta.totalPages, 3);
  });

  await check('Scenario 1: filter by a single interest', async () => {
    const res = await call('GET', '/users/interests/groups?interest=chess', { token: adminToken });
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].interest, 'chess');
    assert.equal(res.body.items[0].userCount, 2);
  });

  await check('Scenario 1 is admin-only', async () => {
    assert.equal(
      (await call('GET', '/users/interests/groups', { token: aliceToken })).status,
      403,
    );
  });

  await check('Scenario 2: $lookup returns a user’s posts', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await call('POST', '/posts', {
        token: aliceToken,
        body: { title: `post ${i}`, body: 'hello' },
      });
      assert.equal(res.status, 201);
    }
    const res = await call('GET', `/users/${aliceId}/posts?page=1&limit=2`, { token: bobToken || aliceToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.author.name, 'Alice');
    assert.equal(res.body.meta.total, 3);
    assert.equal(res.body.items.length, 2);
    // Newest first.
    assert.equal(res.body.items[0].title, 'post 2');
  });

  await check('Scenario 2: unknown user id returns 404', async () => {
    const res = await call('GET', `/users/${new mongoose.Types.ObjectId()}/posts`, {
      token: adminToken,
    });
    assert.equal(res.status, 404);
  });

  console.log('\n[indexes]');

  const expected: Record<string, string[]> = {
    users: ['_id_', 'uniq_email', 'list_users_by_created', 'agg_users_by_interest'],
    notes: ['_id_', 'notes_by_owner_created'],
    posts: ['_id_', 'posts_by_author_created'],
  };

  for (const model of [User, Note, Post]) {
    await check(`${model.collection.name}: exactly the declared indexes exist`, async () => {
      const names = (await model.collection.indexes()).map((i) => i.name).sort();
      assert.deepEqual(names, [...expected[model.collection.name]].sort());
    });
  }

  const planOf = (explain: any): string => {
    const winning =
      explain?.queryPlanner?.winningPlan ?? explain?.stages?.[0]?.$cursor?.queryPlanner?.winningPlan;
    return JSON.stringify(winning ?? explain);
  };

  await check('no COLLSCAN on the note list query', async () => {
    const plan = planOf(
      await Note.find({ owner: new mongoose.Types.ObjectId(aliceId) })
        .sort({ createdAt: -1 })
        .explain(),
    );
    assert.ok(plan.includes('notes_by_owner_created'), plan);
    assert.ok(!plan.includes('COLLSCAN'), plan);
    // An index-ordered scan means no blocking in-memory SORT stage.
    assert.ok(!plan.includes('"SORT"'), plan);
  });

  await check('no COLLSCAN on the user list query', async () => {
    const plan = planOf(await User.find().sort({ createdAt: -1, _id: -1 }).limit(10).explain());
    assert.ok(plan.includes('list_users_by_created'), plan);
    assert.ok(!plan.includes('"SORT"'), plan);
  });

  await check('no COLLSCAN on the email lookup', async () => {
    const plan = planOf(await User.findOne({ email: 'alice@example.com' }).explain());
    assert.ok(plan.includes('uniq_email'), plan);
  });

  await check('no COLLSCAN on the interests aggregation', async () => {
    const plan = planOf(
      await User.collection
        .aggregate([{ $match: { interests: { $exists: true } } }, { $unwind: '$interests' }], {
          explain: true,
        })
        .toArray(),
    );
    assert.ok(plan.includes('agg_users_by_interest'), plan);
    assert.ok(!plan.includes('COLLSCAN'), plan);
  });

  await check('no COLLSCAN on the $lookup sub-query', async () => {
    const plan = planOf(
      await Post.find({ author: new mongoose.Types.ObjectId(aliceId) })
        .sort({ createdAt: -1 })
        .explain(),
    );
    assert.ok(plan.includes('posts_by_author_created'), plan);
    assert.ok(!plan.includes('"SORT"'), plan);
  });

  console.log('\n[rate limiting]');

  // Exercised directly rather than over HTTP: driving the limiter to its
  // threshold through /auth/login would spend the window the rest of the suite
  // relies on. What matters here is that the counter lives in the database, so
  // separate serverless instances share it.
  await check('the store counts across independent instances', async () => {
    const key = '203.0.113.7';
    const first = new MongoRateLimitStore('smoke');
    const second = new MongoRateLimitStore('smoke');
    for (const store of [first, second]) {
      store.init({ windowMs: 15 * 60 * 1000 } as never);
    }

    assert.equal((await first.increment(key)).totalHits, 1);
    // A different instance, and therefore different process memory, continues
    // the same count — the property an in-memory store cannot provide.
    assert.equal((await second.increment(key)).totalHits, 2);
    assert.equal((await first.increment(key)).totalHits, 3);

    assert.equal((await second.get(key))?.totalHits, 3);
    await second.decrement(key);
    assert.equal((await first.get(key))?.totalHits, 2);

    await first.resetKey(key);
    assert.equal(await second.get(key), undefined);
  });

  await check('an elapsed window starts a fresh count', async () => {
    const key = '203.0.113.8';
    const store = new MongoRateLimitStore('smoke');
    // A window already in the past, so the next increment must not extend it.
    store.init({ windowMs: -1000 } as never);

    assert.equal((await store.increment(key)).totalHits, 1);
    assert.equal((await store.increment(key)).totalHits, 1);
    await store.resetKey(key);
  });

  await check('the rate limit counter has its TTL index', async () => {
    await RateLimitHit.syncIndexes();
    const ttl = (await RateLimitHit.collection.indexes()).find(
      (i) => i.name === 'rate_limit_ttl',
    );
    assert.ok(ttl, 'rate_limit_ttl index is missing');
    // expireAfterSeconds: 0 means "expire at the date in expiresAt".
    assert.equal(ttl.expireAfterSeconds, 0);
  });

  server.close();
  await mongoose.disconnect();
  await mongo.stop();

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log(failures.map((f) => ` - ${f}`).join('\n'));
    process.exit(1);
  }
}

main().catch(async (error) => {
  console.error('[smoke] crashed', error);
  process.exit(1);
});
