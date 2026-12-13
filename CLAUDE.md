# Home OS

A private household web app for one family in Auckland: a phone app (`/`) and a wall dashboard on an iPad (`/dashboard`), same data, live-synced.

## Read first, every session

1. Read `SPEC.md` in full. It is the source of truth. Do one step from Part D per session, only when asked.
2. Update the Status log at the bottom of `SPEC.md` when a piece of work is finished. Record any change to the spec under "Decisions changed from this spec", and feature ideas under "Ideas".
3. If an outside service in the spec has changed, become paid or is unavailable, stop and say so with alternatives. Do not swap it silently.

@AGENTS.md

## Commands

Run from `C:\dev\home-os`.

| What | Command |
|---|---|
| Local database (leave running in its own terminal) | `npm run db:dev` (Postgres on port 54330, data in `.local/pg`) |
| Apply migrations / create the household | `npm run db:migrate`, `npm run db:seed` |
| Run the app | `npm run dev` (port 3000; use `PORT=3100 npm run dev` if 3000 is taken) |
| Run the production build locally | `npm run build`, then `PORT=3100 npm run start` |
| Tests (start their own Postgres) | `npm test` |
| Type check, lint | `npm run typecheck`, `npm run lint` |
| New migration after changing `src/server/db/schema.ts` | `npm run db:generate -- --name what_changed` |
| Check quick add against the real model (costs a few cents) | `npm run check:quick-add` |

Run tests, type check, lint and build before saying a task is done.

Without `RESEND_API_KEY`, and only when `APP_URL` is `http://localhost…`, sign-in codes are printed to the server console instead of emailed.

## Deploy (Railway)

The GitHub repo is connected to a Railway service; pushing the deploy branch deploys it. Settings live in the Railway dashboard (Railway's `railway.json` config-as-code is deprecated, so the repo has none):

- Build command: `npm run build`. Start command: `npm run start`.
- Pre-deploy command: `npm run release` (migrations, then makes sure the household and its two members exist).
- Healthcheck path: `/manifest.webmanifest`. Restart policy: Always.
- Variables: everything in `.env.example`. `DATABASE_URL` references the Railway Postgres service. `APP_URL` is the public https address.

Never edit the production database by hand. Every schema change is a migration in `drizzle/`.

## How it fits together

- **Sync** (`src/shared/sync`, `src/server/sync`, `src/client/sync`): devices make changes as mutations (`mutations.ts`) and apply them locally at once. `apply.ts` is the one set of rules, run on the device (optimistic) and on the server (the record): idempotent adds, last-writer-wins per field by the time of the change, deletes win, clear-ticked spares items unticked later. `push.ts` applies a batch in one transaction; it first increments `household.sync_version` with UPDATE, which locks the household row until commit, so versions become visible in order and "pull after version N" never misses a change (tested in `tests/sync-db.test.ts`). `pull.ts` reads in one repeatable-read snapshot. `/api/stream` (SSE, fed by Postgres LISTEN/NOTIFY in `src/server/realtime/hub.ts`) only says "version moved"; data always comes from `/api/sync`.
- **Offline**: `src/client/sync/engine.ts` keeps the server copy, the unsent queue and the history in IndexedDB. `public/sw.js` caches pages and built files (production only). `/api` is never cached.
- **Auth** (`src/server/auth`): six-digit email codes, stored as HMACs with `AUTH_SECRET`, 10-minute expiry, single use, five wrong guesses per code, rate limits per address and per network address (`rate-limit.ts`). Sessions and dashboard device tokens are random tokens stored as SHA-256 hashes, sent as httpOnly cookies (Secure in production). `src/proxy.ts` only checks a cookie exists; every API route checks it is valid via `viewerFor`.
- **Quick add**: `src/shared/quick-add.ts` decides if text is one plain item (added at once, no model). Otherwise `src/server/quick-add/parse.ts` asks the model through `src/server/llm` (OpenAI-compatible chat API, Together AI by default, structured JSON-schema output), then the device adds the results as ordinary mutations with one undo.
- **Model calls**: only through `src/server/llm`. Base URL, key and model come from `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. Send only the text being parsed.
- **Theme**: every colour, size, space and radius is a CSS variable in `src/theme/tokens.css` (light and dark). Components use those variables only, so a restyle changes that file.
- **Time**: show everything in Pacific/Auckland (`src/shared/time.ts`), store UTC. Task due dates are local dates (`YYYY-MM-DD`).

## Rules

- Secrets only in `.env.local` (git-ignored) and Railway variables. Never in code, tests or commits.
- No analytics or third-party trackers.
- Large tap targets on phones (`--tap-min`), large type on the dashboard.
