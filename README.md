# Pen Fight 3D

Flick your pen. Clack. Knock theirs off the desk. A 3D pen-fighting game with real physics,
chess.com-style online matchmaking with Elo ratings, and a computer opponent. Built on Supabase for Builder Day.

**Play it live: https://pen-fight-nu.vercel.app** (auto-deploys from `main`)

- **Play Online** (`/play/online`): one click, matched with whoever is searching (Postgres `FOR UPDATE SKIP LOCKED` queue).
- **Play vs Computer** (`/play/computer`): the CPU simulates candidate flicks with the same physics engine and picks the best (Easy / Normal / Hard).
- **Live**: shooter streams physics frames + aim over Realtime Broadcast; turns/results via Postgres Changes; Presence shows opponent + spectators.
- **Fair**: turns and results only change through `security definer` RPCs that check it is your turn; Elo is computed in Postgres.
- **Stack**: Next.js 16, Supabase (Auth anonymous sign-ins, Postgres + RLS, Realtime), Rapier 3D (WASM physics), three.js.

### Setup for Pen Fight
1. `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
2. Supabase SQL Editor: run `supabase/migrations/0003_pen_fight.sql`.
3. Authentication → Providers → enable **Anonymous sign-ins**.
4. `npm install && npm run dev` → http://localhost:3000

---

# Hivemind (working title): shared memory for your coding agents

You're running 5 tickets in parallel across Claude Code, Codex and Cursor, each in its own worktree. They still
collide (two migrations with the same timestamp, two agents rewriting `cart.ts`), and each one re-learns the
mistakes the others already fixed. And you burn your own context switching between sessions to check on them.

**Hivemind is a log registry + knowledge layer for every agent on a project, built on Supabase:**

- **One registry, any harness.** A Claude Code hook (or one `curl` from any other harness) streams every edit, command,
  test, migration and PR into Postgres.
- **Conflict radar.** A Postgres trigger spots two live sessions touching the same file, or both writing DB migrations,
  the moment it happens, and the dashboard lights up over Realtime.
- **Dream state.** `dream()` (scheduled by Supabase Cron) pairs each error with the fix that followed and distills it into a
  lesson. Before every prompt, agents `recall()` lessons *other* agents learned (Postgres full-text search) and get them injected
  into context. Mistakes get made once per team, not once per agent.
- **Flows.** Define how you want your engineering loop shaped (plan → code → migrate → tests → review → merge) and watch
  each agent move through it.
- **PR review.** Every PR gets its local test status, its collisions, and an AI review summary (Claude) built from the agent's own log.

## Supabase features used

| Feature | Where |
| --- | --- |
| Postgres + triggers | `on_event_insert()` keeps session status and detects conflicts in-database |
| Full-text search (tsvector, GIN) | log search box, `recall()` |
| Realtime (postgres_changes) | live lanes, graph, log stream, conflict and dream toasts |
| Supabase Cron (pg_cron) | `agent-dream` job runs `dream()` every 5 min |
| RLS + column grants | dashboard reads with the publishable key; ingest key hidden; writes only via secret key |
| Auth (starter) | magic link / anonymous sign-in at `/login` |

## Setup (5 min)

1. Fill `.env.local` (template: `.env.example`): project URL, publishable key, **secret key**
   (Dashboard → Project Settings → API Keys). Optional `ANTHROPIC_API_KEY` for AI PR reviews.
2. SQL Editor: run `supabase/migrations/0001_init.sql`, then `0002_agent_registry.sql`.
3. Optional: Database → Extensions → enable `pg_cron`, then re-run `0002` to schedule dreaming.
4. `npm run dev` → http://localhost:3000 → **▶ Simulate swarm** (5 agents, 5 tickets, ~45 s).

## Connect a real agent

- **Claude Code:** `select ingest_key from projects;` → copy `harness/claude-code/settings.example.json` into a project's
  `.claude/settings.json`, set `REGISTRY_KEY` and the absolute path to `hook.mjs`.
- **Anything else:** `POST /api/ingest` with header `x-ingest-key` and
  `{harness, session_id, kind, summary, files?, ok?, detail?, ticket?, branch?, flow?}`;
  `POST /api/recall` with `{q, harness, session_id}` returns `context` to inject into the agent's prompt.

## Layout

| Path | What |
| --- | --- |
| `supabase/migrations/0002_agent_registry.sql` | tables, conflict trigger, `dream()`, `recall()`, cron, RLS, Realtime, seed |
| `src/app/api/{ingest,recall,dream,review,simulate,flows}` | route handlers (secret key, server only) |
| `src/components/dashboard.tsx` | live dashboard (Realtime subscriptions) |
| `src/components/dev-graph.tsx` | agents ↔ files graph; shared files pulled to the center, collisions glow |
| `harness/claude-code/hook.mjs` | Claude Code hook: logs tool use, injects recalled lessons |
| `src/components/theme.ts` | `APP_NAME`: rename the product here |

## Next 16 gotchas

- `cacheComponents` is on: Server Components that read cookies per request must sit inside `<Suspense>`.
- Middleware is now `src/proxy.ts`.
- Only one `next dev` per folder.
