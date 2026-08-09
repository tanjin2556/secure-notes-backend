# Secure Notes — Backend

REST API with JWT authentication and role-based access control.
Node.js · Express 4 · TypeScript 5 · MongoDB / Mongoose 8.

The React client lives in its own repository (`secure-notes-frontend`); it talks to this API on
`http://localhost:4000` via a Vite dev proxy, so the two can be developed independently.

- `docs/API.md` — endpoint reference
- `docs/INDEXES.md` — the indexing strategy and why each index exists

## Quick start

**1. MongoDB Atlas**

1. Atlas → your cluster → **Connect** → **Drivers** → copy the Node.js connection string.
2. **Database Access** — make sure the database user's password matches the string.
3. **Network Access** — add your current IP address (a cluster is unreachable until you do).

Put the string in `.env` as `MONGO_URI`, keeping a database name in the path:

```
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/secure_notes?retryWrites=true&w=majority
```

Percent-encode special characters in the password (`@` → `%40`, `#` → `%23`, `/` → `%2F`).

**2. Run**

```bash
cp .env.example .env        # then set MONGO_URI and JWT_SECRET
npm install
npm run indexes             # create the schema.index() definitions on the cluster
npm run seed                # optional sample data + admin account
npm run dev                 # http://localhost:4000
```

Seeded logins: `admin@example.com` / `Admin@12345` and `user1@example.com` / `User@12345`.

## Verifying the work

```bash
npm run smoke     # 42 end-to-end checks against a throwaway MongoDB — no Atlas needed
npm run explain   # prints the winning query plan for every indexed query (uses MONGO_URI)
npm run indexes   # creates declared indexes, drops any that are no longer declared
npm run typecheck
```

`npm run smoke` boots the real Express app against an in-memory MongoDB and asserts password
hashing, every RBAC rule, pagination maths, both aggregations, and that **exactly** the declared
indexes exist with no `COLLSCAN` in any plan.

## Deploying to Vercel

The app runs both as a long-lived server (`npm start`, any container host) and as a Vercel
Function. `src/index.ts` binds a port for the former; `src/serverless.ts` is the entry for the
latter, and `api/index.js` is the file Vercel discovers. `npm run vercel-build` compiles `src/`
to `dist/` before the function is bundled, so both paths run identical compiled output.

**1. Import the repo** at vercel.com. No framework preset — `vercel.json` supplies the routing.

**2. Set the environment variables** (Project Settings → Environment Variables):

| Variable | Value |
| --- | --- |
| `MONGO_URI` | the Atlas connection string, database name included |
| `JWT_SECRET` | a long random string — **not** the one from `.env.example` |
| `CORS_ORIGIN` | the deployed frontend URL, e.g. `https://<project>.vercel.app` |

All three are **required in production**: `config/env.ts` refuses the development fallbacks when
`NODE_ENV=production`, so a missing secret fails the boot instead of silently signing tokens with
a value that is public in this repository.

**3. Atlas Network Access** — serverless platforms have no fixed egress IP, so the allowlist has
to be `0.0.0.0/0`. The IP allowlist stops being a control at that point; JWT and bcrypt are the
perimeter.

**4. Create the indexes once**, pointing at the same cluster. `autoIndex` is off in production, so
nothing builds them implicitly:

```bash
MONGO_URI='<the same Atlas string>' NODE_ENV=production npm run indexes
```

**5. Point the frontend at it.** The client requests a relative `/api/...`, which only reaches the
backend through the Vite dev proxy. Deployed on its own domain it needs the absolute API URL.

### What changes under serverless

- **The connection is cached** on `globalThis` (`db/connect.ts`) and reused by every request a warm
  instance handles, with `maxPoolSize: 1`. Concurrency comes from more instances, so a large pool
  per instance is exactly what exhausts an Atlas M0's 500-connection cap.
- **The auth rate limiter counts in MongoDB** (`middleware/rateLimitStore.ts`). The default
  in-memory store gives each instance its own allowance, which turns 20 attempts per 15 minutes
  into 20 *per instance* — and load creates instances. A TTL index expires each window, and
  `npm run indexes` builds it.
- **`trust proxy` is set to 1** when `VERCEL` is present, so the limiter keys on the real client
  from `X-Forwarded-For` rather than lumping every caller under the proxy's address. One hop, not
  `true`, so the header cannot be spoofed to dodge the limit.
- **Timeouts are shortened** to stay inside the function's `maxDuration` (30s in `vercel.json`),
  so the driver reports a failure rather than the platform killing the request first.

### Known limitations

- **Cold starts** add roughly a second before the first request of an idle period, and bcrypt at
  cost 12 is a deliberate ~250 ms of CPU on top. Login feels slow on a cold instance.
- **Vercel's Hobby tier is non-commercial** under their terms.
- A **long-lived host** (Render, Railway, Fly) suits this architecture with no code changes and
  none of the above caveats. The serverless path is additive, not a replacement.

## Roles

| Capability | User | Admin |
| --- | --- | --- |
| Create / update / delete own notes | yes | yes |
| List own notes | yes | yes |
| View everyone's notes | no | yes (`GET /api/notes?scope=all`) |
| Add / remove / update / list users | no | yes |
| Users grouped by interests | no | yes |
| Write a post, read any user's posts | yes | yes |

## Security

- **Passwords** — bcrypt, cost 12, hashed in a `pre('save')` hook so every write path (register,
  admin create, admin password change) is covered. The field is `select: false`, so it never
  reaches a response by accident, and is stripped again in `toJSON`.
- **JWT** — `{ sub, role }`, signed HS256, 1 day by default. Sent as a bearer token.
- **Privilege escalation** — `POST /auth/register` hard-codes `role: 'user'`; only an existing
  admin can mint an admin.
- **Ownership** — note updates and deletes put `owner` in the *query filter*, so a forged id
  cannot mutate someone else's document.
- **Input** — every body, query and param is parsed with Zod; unknown fields are dropped.
- **Other** — Helmet, CORS restricted to the frontend origin, a 256 kB JSON body cap, rate limiting
  on the auth routes, and identical errors for "unknown email" and "wrong password" so accounts
  cannot be enumerated.

## Design decisions

- **Admins are read-only on other people's notes.** The spec grants an admin "view everyone's
  notes" and user management, so `PATCH`/`DELETE` on a note someone else owns returns `404`.
  If admin note moderation is wanted, it is a one-line change in `note.controller.ts` — the
  ownership check is in the query filter.
- **The admin "all notes" list sorts by `{ owner, createdAt }`** so a single compound index serves
  it. Sorting by `createdAt` alone would need a second index for a non-critical view.
  See `docs/INDEXES.md`.
- **Scenario 1 paginates inside the pipeline** with `$facet`, because the task allows exactly one
  `collection.aggregate()` call and no other database method — a separate `countDocuments()` would
  break that constraint.
- **Interests are normalised** (trimmed, lowercased, de-duplicated) on write, so grouping keys are
  stable and the multikey index stays small.
- **Deleting a user cascades** to their notes and posts, so no orphaned documents remain.
- **`autoIndex` is on in development only.** In production, indexes belong in a deliberate step
  (`npm run indexes`) rather than being built implicitly at boot — building an index on a live
  Atlas cluster is not something that should happen as a surprise side effect of a deploy.

## Layout

```
src/
  config/env.ts            validated environment
  db/connect.ts            mongoose connection, cached for serverless reuse
  index.ts                 long-lived server entry (npm start)
  serverless.ts            Vercel Function entry
  models/                  User, Note, Post — all indexes via schema.index()
  middleware/              authenticate, authorize, Zod validate, error handler,
                           MongoDB-backed rate limit store
  controllers/             auth, note, user (incl. both aggregations), post
  routes/                  route wiring
  scripts/                 seed, explain, smoke, indexes
api/index.js               the file Vercel discovers; loads dist/serverless.js
public/index.html          placeholder page at the deployment root
vercel.json                routing, build env, function limits
docs/                      API.md, INDEXES.md (untracked — local reference)
```

## Stack

Express 4 · Mongoose 8 · jsonwebtoken · bcryptjs · Zod · Helmet · TypeScript 5
