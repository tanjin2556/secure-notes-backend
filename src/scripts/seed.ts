import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../db/connect.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';

const INTEREST_POOL = ['chess', 'reading', 'cycling', 'cooking', 'photography', 'gaming'];

function pickInterests(index: number): string[] {
  return [
    INTEREST_POOL[index % INTEREST_POOL.length],
    INTEREST_POOL[(index + 2) % INTEREST_POOL.length],
  ];
}

async function seed(): Promise<void> {
  await connectDatabase();

  console.log('[seed] clearing users, notes and posts');
  await Promise.all([User.deleteMany({}), Note.deleteMany({}), Post.deleteMany({})]);

  // Ensure the schema.index() definitions exist before anything queries them.
  await Promise.all([User.syncIndexes(), Note.syncIndexes(), Post.syncIndexes()]);

  const admin = await User.create({
    name: 'Site Admin',
    email: env.seedAdminEmail,
    password: env.seedAdminPassword,
    role: 'admin',
    interests: ['chess', 'reading'],
  });

  const users = [];
  for (let i = 0; i < 8; i += 1) {
    users.push(
      await User.create({
        name: `User ${i + 1}`,
        email: `user${i + 1}@example.com`,
        password: 'User@12345',
        role: 'user',
        interests: pickInterests(i),
      }),
    );
  }

  const everyone = [admin, ...users];

  await Note.insertMany(
    everyone.flatMap((user, userIndex) =>
      Array.from({ length: 3 }, (_, noteIndex) => ({
        title: `${user.name} — note ${noteIndex + 1}`,
        content: `Private note #${noteIndex + 1} belonging to ${user.email}.`,
        owner: user._id,
        createdAt: new Date(Date.now() - (userIndex * 3 + noteIndex) * 60_000),
      })),
    ),
  );

  await Post.insertMany(
    everyone.flatMap((user, userIndex) =>
      Array.from({ length: 2 }, (_, postIndex) => ({
        title: `${user.name} — public post ${postIndex + 1}`,
        body: `A public post written by ${user.name}.`,
        author: user._id,
        createdAt: new Date(Date.now() - (userIndex * 2 + postIndex) * 90_000),
      })),
    ),
  );

  console.log(`[seed] admin       : ${env.seedAdminEmail} / ${env.seedAdminPassword}`);
  console.log('[seed] sample user : user1@example.com / User@12345');
  console.log(
    `[seed] created ${everyone.length} users, ${await Note.countDocuments()} notes, ${await Post.countDocuments()} posts`,
  );

  await disconnectDatabase();
}

seed().catch(async (error) => {
  console.error('[seed] failed', error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
