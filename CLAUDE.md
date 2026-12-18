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
| Reset a member's password (signs them out everywhere) | `npm run user:password -- <username>`; against production, prefix `DATABASE_URL=<Railway public Postgres URL>` |

Run tests, type check, lint and build before saying a task is done.


## Deploy (Railway)

The GitHub repo is connected to a Railway service; pushing the deploy branch deploys it. Settings live in the Railway dashboard (Railway's `railway.json` config-as-code is deprecated, so the repo has none):

- Build command: `npm run build`. Start command: `npm run start`.
- Pre-deploy command: `npm run release` (migrations, then creates the household and any member account that does not exist yet; existing passwords are never changed).
- Healthcheck path: `/api/health` (200 only when the database answers). Restart policy: Always.
- Variables: everything in `.env.example`. `DATABASE_URL` references the Railway Postgres service. `APP_URL` is the public https address.
- Serverless (app sleeping) must stay off: the reminder timer runs only while the server does. Settings on a phone (Shopping) says whether it is running.

Never edit the production database by hand. Every schema change is a migration in `drizzle/`.

## How it fits together

- **Sync** (`src/shared/sync`, `src/server/sync`, `src/client/sync`): devices make changes as mutations (`mutations.ts`) and apply them locally at once. `apply.ts` is the one set of rules, run on the device (optimistic) and on the server (the record): idempotent adds, last-writer-wins per field by the time of the change, deletes win, clear-ticked spares items unticked later. `push.ts` applies a batch in one transaction; it first increments `household.sync_version` with UPDATE, which locks the household row until commit, so versions become visible in order and "pull after version N" never misses a change (tested in `tests/sync-db.test.ts`). `pull.ts` reads in one repeatable-read snapshot. `/api/stream` (SSE, fed by Postgres LISTEN/NOTIFY in `src/server/realtime/hub.ts`) only says "version moved"; data always comes from `/api/sync`.
- **Offline and updates**: `src/client/sync/engine.ts` keeps the server copy, the unsent queue and the history in IndexedDB. `public/sw.js` (production only) fetches pages network-first, caches built files by their unique names, never caches `/api`, and takes over at once when it changes. Each build has one id (`next.config.ts`, shown on `<html data-build>` and in Settings); an open app that sees a different id from `/api/health` or the live stream reloads itself when nobody is typing (`src/client/version.ts`). `tests/service-worker.test.ts` runs the real worker in a sandbox. After `FAIL_LIMIT` (3) error answers in a row the engine stops retrying and sets `status.failed`; `retryNow()` and `discardUnsent()` clear it (`SaveFailedBanner` and `DashboardSyncMark` in `src/components/SyncBadge.tsx`, tested in `tests/sync-failures.test.ts`). The kitchen screen shows no connection mark while all is well.

  Manual check after a deploy: note the version at the bottom of Settings on a phone, deploy, then open the app to its home screen and wait a few seconds; Settings now shows the new version, with no reinstall.
- **Auth** (`src/server/auth`): username and password for the two accounts seeded from `MEMBER_1_*` / `MEMBER_2_*` (`household-setup.ts`). Passwords are Argon2id (`passwords.ts`); sign-in is rate limited per username and per network address (`rate-limit.ts`). Sessions (a year, sliding) and dashboard device tokens are random tokens stored as SHA-256 hashes, sent as httpOnly cookies (Secure in production). Dashboard pairing codes are HMACs with `AUTH_SECRET`, 10 minutes, single use. `src/proxy.ts` only checks a cookie exists; every API route checks it is valid via `viewerFor`.
- **Quick add**: `src/shared/quick-add.ts` decides if text is one plain item (added at once, no model). Otherwise `src/server/quick-add/parse.ts` asks the model through `src/server/llm` (OpenAI-compatible chat API, Together AI by default, structured JSON-schema output), then the device adds the results as ordinary mutations with one undo.
- **Model calls**: only through `src/server/llm`. Base URL, key and model come from `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. Send only the text being parsed.
- **Theme**: every colour, size, space and radius is a CSS variable in `src/theme/tokens.css` (light and dark). Components use those variables only, so a restyle changes that file. A test refuses hex colours elsewhere in the UI folders and any Google or CDN font link. Fonts come from `@fontsource-variable` packages (`src/theme/fonts.css`); icons are Material Symbols paths in `src/components/icon-paths.generated.ts`, made by `npm run icons` (add a name in `scripts/icons.mts` first) and drawn by `Icon`. The Stitch export in `design/stitch/` is reference only: never copy its code or its placeholder names and content.
- **Private tasks** (`src/server/sync/visibility.ts`): a private task goes only to its creator. Every read of tasks takes an `Audience` (`audienceOf(viewer)`; the dashboard and any shared summary, such as the morning brief, voice or the inbox, use `SHARED`) and filters with `visibleTasks`. `pull.ts` also returns `removedTaskIds` for tasks the reader saw before they went private. `push.ts` tells only the creator's devices about a change to their own private tasks (`onlyUser` in the notification, checked by `hearsChange` in `/api/stream`). `apply.ts` ignores anyone else's change to a private task. Tests: `tests/private-tasks.test.ts`.
- **Purchase history**: `push.ts` writes a `grocery_purchase` row when an item goes from unticked to ticked, and an untick within `PURCHASE_UNDO_MS` (5 minutes) deletes it. Server only, never synced or shown; it feeds smart groceries. Tests: `tests/purchases.test.ts`.
- **Smart groceries** (`src/shared/shopping.ts`, `src/shared/item-name.ts`, `src/server/shopping`, `/api/groceries/usual`): what is usually bought around the coming shop, learned in code from purchases; `itemKey` is how names match, everywhere. Reminders are sent by the one-minute timer started in `src/instrumentation.ts`: add later timed jobs to it, claim a database row before sending anything, and only log counts. Tests: `tests/shopping.test.ts`.
- **This weekend** (`src/shared/weekend.ts`, `src/server/news`, `/api/weekend`): events from Crescent Chronicles' RSS feed (`NEWS_FEED_CRESCENT`, on Railway; unset, nothing is read). Code or the model only labels events; `judge` decides what shows, and no thumb or always-include name gets past an exclusion. Alcohol served or sold (`alcoholIn`) keeps an event off the card; "alcohol-free" and "halal" do not. Newsletter text is data. Never fetch a newsletter's web pages: feeds or forwarded email only. Run by the same timer. Tests: `tests/weekend.test.ts`.
- **Settings** (`src/shared/settings.ts`): a flat map of household settings with a zod schema and default per key, stored in `household.settings` with a last-writer-wins clock per key and synced to every device by the `settings.update` mutation (adults only; `apply.ts` ignores the dashboard). Read them with `useSettings()`. Tests: `tests/settings.test.ts`.
- **Prayer times** (`src/shared/prayer.ts`, `src/shared/hijri.ts`): `adhan`, with Moonsighting Committee customised to match the published times (seasonal Fajr at every latitude, no +5/+3 method adjustments); checked against a year of reference times in `tests/fixtures/moonsighting-auckland-2026.json`. Hijri dates use the Umm al-Qura calendar from `Intl` plus the household's nudge. Never record whether anyone prayed.
- **Dashboard** (`src/app/dashboard`): `lookAt` and `dueAzan` (`src/shared/dashboard-time.ts`) are pure and tested. `useAzan` checks the wall clock every 5 seconds and keeps one audio element unlocked by a tap; the page never reloads on a timer. Lists use `FitList` (show what fits, then "and N more"); the page must never scroll at 1133 × 744. Weather comes from `/api/weather` (`src/server/weather.ts`, Open-Meteo, 15-minute cache, stale fallback); place search from `/api/places`. The azan is one recording, `public/azan/azan.mp3` (source and licence in SPEC.md Step 2a; keep the credits line in Settings and never edit the file). Volume goes through a Web Audio gain on iPad, where Safari ignores the element's volume. "Test azan now" (`azan.test`) and the look preview (`dashboard.preview`) are settings, so they reach the screen through sync.
- **On my way home** (`src/shared/trips.ts`, `src/server/trips`, `src/server/drive`): an adult starts a trip from the phone (or the Android shortcut, `/?action=on-my-way`); the phone's position is read once, sent to `driveTime` for a traffic-aware drive time and dropped (never stored or logged; the `trip` table has no column for it). A trip ends as arrived only on evidence: "I'm home" (the card or the "Home yet?" notification) or `POST /api/arrive` with the adult's arrival key from the kitchen screen's network (`src/server/trips/arrive.ts`); never by the clock. Past the arrival time it stays out ("should be close") and `askHomeYet` (run each minute from `src/server/shopping/timer.ts`) pushes "Home yet?" once; Stopping somewhere / Back on the road / Running late / the quiet refresh on opening the app go through `recalcTrip`, which claims the Routes budget; a trip with no news lapses after `EXPIRE_MS` (3 h, `HARD_END_MS` 8 h) with no welcome (`tripPhase`, no write needed). Trips and members (cars, photo versions) ride with every pull; a trip change bumps the household version (`src/server/sync/bump.ts`). The kitchen screen draws `HomeRoad` (never in guest mode) and speaks through `useAnnouncements`: a chime, then a clip from `POST /api/announce/speech` (`src/server/speech`: Together AI text-to-speech, cached in `speech_clip` by hash, capped per day, the sentence never logged). **All kitchen-screen sound goes through the one speaker in `src/client/sound.ts`** (the azan too), so one tap unlocks everything on iPad; `tests/sound-path.test.ts` fails if anything else makes a sound; the queue rules (azan first, quiet hours, guest mode, stale) are pure in `src/shared/announce.ts`. Push: `src/server/push` (web-push with VAPID keys) and `public/sw.js`. Drive times: Google Routes API with `GOOGLE_ROUTES_API_KEY`, the stand-in with `DRIVE_TIME_STANDIN=1`, otherwise none. Cars are `PersonCar` (`src/components/cars`): one of two built-in pictures (`public/cars`, listed in `CAR_ART` in `src/shared/cars.ts`) drawn at `--car-len`, with the face in a pin above; each adult picks which car is theirs (`PATCH /api/people`). Tests: `tests/trips.test.ts`, `tests/announce.test.ts`, `tests/push.test.ts`.
- **Coming up** (`src/client/coming-up.ts`): what the kitchen screen shows day by day, for both the panel and its 14-day overlay (`CalendarPanel.tsx`). Full lists over the dashboard (groceries, tasks, Coming up) all use `Overlay` in `DashboardApp.tsx`, which has Close and the 2-minute idle close; guest mode and the night look close it.
- **Leave now** (`src/shared/leave.ts`, `src/server/leave.ts`, `/api/leave`): drive times from home to the next events with a place, through `driveTime` with `{ address }`, and when to leave by; personal (guest mode gets nothing), only events starting within 3 hours, cached 30 minutes (10 in the event's last hour) per household, place and start, places never logged. Every Google Routes call (leave now and trips) claims a slot first from the daily budget in `src/server/drive/usage.ts` (`claimRoutesCall`, table `routes_usage`; leave now stops at cap less reserve, defaults 100 and 40); Settings shows the count from `/api/drive-usage`. Tests: `tests/routes-usage.test.ts`. `useLeave` feeds `CalendarPanel` (the next event, or today's in the morning brief) and the phone's `CalendarTab` (the next event). Tests: `tests/leave.test.ts`.
- **Time**: show everything in Pacific/Auckland (`src/shared/time.ts`), store UTC. Task due dates are local dates (`YYYY-MM-DD`).

## Rules

- Secrets only in `.env.local` (git-ignored) and Railway variables. Never in code, tests or commits.
- No analytics or third-party trackers.
- Large tap targets on phones (`--tap-min`), large type on the dashboard.
- **Guest mode** (SPEC Step 2c): the server holds whether it is on (`household.guest_since`) and the PIN hash; the look is in the `guest.*` settings. Rules are in `src/shared/guest.ts` (auto-off) and `src/server/guest.ts` (`mayReceivePersonal`, PIN and lockout). Any new route or panel with personal data must check `mayReceivePersonal`, and must be added to the route list in `tests/guest.test.ts`. The kitchen screen's guest look is `src/app/dashboard/GuestView.tsx`.
- Never write household content (task titles and notes, grocery names, quick-add text, model replies) to server logs. Log failures with `logSafely` (`src/server/log.ts`), which keeps only the error's type and code: database errors carry the failing row in their message.
- Never send a private task to anyone but its creator. New features that show or speak tasks to more than one person read them through `visibleTasks(SHARED)`.
- Check every step on both phones, the Android phone (Chrome) and the iPhone (Safari): install, offline, sync and updates.
