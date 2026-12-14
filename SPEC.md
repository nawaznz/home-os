# Home OS: build spec

Working title: **Home OS**. A private household web app for one family in Auckland, New Zealand. It replaces a paid family-assistant app (PAM) and a separate grocery list app, and runs on two phones plus an always-on iPad mini in the home.

This file is the source of truth for the build. Claude Code should read it at the start of every session and update the "Status log" at the bottom after each piece of work.

---

## Part A. How to run this build (process)

### A1. One-time setup (about 30 minutes, done by the owner)

1. Create an empty private GitHub repo called `home-os` and clone it locally.
2. Put this file in the repo root as `SPEC.md` and commit it.
3. Have these accounts and keys ready. Only the first two are needed for step 1.
   - **Railway**: a new project, separate from Nawaz OS, with a Postgres database added.
   - **LLM API key**: for quick-add parsing (step 1) and the inbox pipeline (step 4).
   - **Google Cloud project** (step 2): OAuth client for Google Calendar, plus a Routes API key (step 3).
   - **Inbound email address** (step 4): a provider that turns received email into a webhook.
4. Create one shared Google Calendar called "Home" and share it with both adults with edit rights. Before cancelling PAM, export or sync its events into this calendar.
5. Open the repo in Claude Code.

### A2. Kickoff prompt (first session)

Paste this into Claude Code:

```
Read SPEC.md in full. We are building Home OS one step at a time.

Today: do "Step 0: Foundation" and then "Step 1: Groceries, tasks and quick add" from Part D, and nothing beyond them.

Before writing code, tell me in a short list: the folder structure you will use, the libraries you will add, and any decision in the spec you think is wrong or underspecified. Wait for my OK.

Then build it, run it locally, write tests for the sync and quick-add logic, and walk me through deploying to Railway. Ask me for each secret when you need it and never commit secrets.

When done, update the Status log in SPEC.md and create a CLAUDE.md with the commands to run, test and deploy this project.
```

### A3. Prompt for every later step

```
Read SPEC.md and CLAUDE.md. Do "Step N: <name>" from Part D only.
List your plan and any questions first, then wait for my OK.
Build, test, deploy, and update the Status log when finished.
```

### A4. Working rules for Claude Code

- One step per session. Do not start the next step without being asked.
- Deploy at the end of every step. A step is not done until it works on the real phones and the iPad: the Android phone (Chrome), the iPhone (Safari) and the iPad mini.
- Every step ends with the acceptance checks in Part D passing.
- Keep secrets in Railway variables and a local `.env` that is git-ignored.
- Use database migrations for every schema change. Never edit the production database by hand.
- Small commits with clear messages. Work on a branch per step and merge when the step is accepted.
- If a third-party service in this spec has changed, is paid, or is unavailable, stop and say so with alternatives. Do not silently swap it.
- Do not add features that are not in this spec. Suggest them in the Status log under "Ideas".

### A5. Owner's test routine after each step

1. Install or refresh the app on both phones: on the Android phone, Chrome's menu, then Install app (or Add to Home screen); on the iPhone, Safari, Share, then Add to Home Screen.
2. Open the dashboard from its home screen icon on the iPad and lock it with Guided Access (settings in A5a).
3. Run the acceptance checks for the step on the real devices.
4. **Every step, on both phones (Android and iPhone), check these four as well**, since the two browsers behave differently:
   - **Install**: the app installs to the home screen, opens full screen, and stays signed in after closing and reopening.
   - **Offline**: in flight mode the app opens, shows the last grocery list, and accepts changes, which sync once back online.
   - **Sync**: a change on one phone appears on the other phone and the iPad within about a second, both ways.
   - **Updates**: after a deploy, the open app picks up the new build by itself, and reopening loads it.
5. Use it for a few days before starting the next step. Note anything annoying in the Status log.

### A5a. iPad setup (kitchen screen)

The dashboard asks for a screen wake lock and asks again whenever the page is shown, when iPadOS drops it, on a touch and every 30 seconds while it is not held. It shows a small "Screen may sleep" mark when the lock is not held. The wake lock alone is not enough on an iPad, so check these settings once, and again after an iPadOS update:

- [ ] iPadOS 18.4 or later (earlier versions don't hold a wake lock in a home screen app).
- [ ] Settings, Display & Brightness, **Auto-Lock: Never**.
- [ ] Settings, Accessibility, Guided Access, **Display Auto-Lock: Never** (Guided Access has its own auto-lock, which applies while a session runs).
- [ ] Settings, Battery, **Low Power Mode off** (it forces Auto-Lock to 30 seconds and can stop the wake lock).
- [ ] **Plugged in** all the time.
- [ ] Opened from the **home screen icon**, then locked with Guided Access. If the icon opens the pairing page, pair again there: a home screen app keeps its own sign-in, separate from Safari.
- [ ] No "Screen may sleep" mark in the corner after a minute. If it shows, check the items above.

### A6. Design process

- Steps 0 to 2 are built with a plain, clean interface. Do not wait for design.
- All colours, type sizes, spacing and radii come from one set of theme tokens (CSS variables), so a restyle touches one place.
- When the owner supplies final screens from the design exploration, do a dedicated "restyle" session that changes presentation only, not behaviour.
- Support at least a light and a dark theme, with automatic day and night switching on the iPad.
- **iPad dashboards are laid out for the iPad mini in landscape (about 1133 × 744 CSS pixels) and never scroll.** When there is too much to show, show less (fewer rows, then "and N more"), never a scroll bar.
- **Prayer times always include sunrise** (shown, not a prayer, with no azan).

**Stitch screens** (received 2026-12-13, in `design/stitch/`, reference only; details in its README):

| Screen | Device | Step |
|---|---|---|
| `phone-groceries` | Phone | 1 |
| `phone-tasks` | Phone | 1 (the nudge card is Step 5) |
| `phone-quick-add-confirmation` | Phone | 1 (the calendar row is Step 2b) |
| `phone-empty-offline-states` | Phone | 1 |
| `phone-first-time-setup` | Phone | 0 (largely replaced by seeded accounts), plus 2 (calendar) and 3 (suburb) |
| `phone-prayer-times-ramadan` | Phone | 2a |
| `phone-calendar-leave-now` | Phone | 2b (agenda; weather and prayer are in 2a), 3 (leave now, bins), 4 (What's on) |
| `phone-inbox` | Phone | 4 |
| `ipad-dashboard-morning` | iPad | 2a (layout, weather, prayer), 3 (morning brief, bins, leave now, planes) |
| `ipad-dashboard-daytime` | iPad | 2a, 2b (calendar), 3 (leave now, planes), 4 (What's on) |
| `ipad-dashboard-evening` | iPad, dark | 2a (evening and night looks), 3 (bins), Later (idle photos) |
| `ipad-dashboard-ramadan` | iPad | 2a (Ramadan mode) |

Not designed: sign-in, dashboard pairing, settings, error states, task editing, grocery item editing, calendar week view and event editing, the "tap to enable sound" prompt, and dark mode on the phone. The restyle (branch `restyle`) designed all of these except the calendar and sound screens, in the same system.

### A7. Replacing PAM and the grocery app

- Run Home OS alongside the existing apps for one month.
- Cancel PAM only after steps 1, 2, 4 and 5 are in daily use by both adults.
- Calendar data lives in Google Calendar, so the family calendar still works if Home OS is down.

---

## Part B. Product

### B1. People

- Two adults who share everything in the app. One is technical (the owner), one is not.
- The less technical adult must prefer this to the apps it replaces, with no explanation needed.
- Everyone in the household drives.
- The household is Muslim. Prayer times and Ramadan support are core features, not extras.

### B2. Surfaces

| Surface | Device | How it is used |
|---|---|---|
| Phone app | Two phones: one Android (Chrome) and one iPhone (Safari), each installed to the home screen as a web app | On the move, one-handed, often in a supermarket. Speed of adding and ticking off matters most. |
| Dashboard | iPad mini (2021, 8.3 inch), on a stand, always on and plugged in | Glanced at from a few metres away far more than touched. Must be useful to someone who never taps it. Never shows private tasks. |

Same app, same data, live-synced. The phone and the dashboard are different layouts with different jobs.

### B3. What good looks like

- Adding a grocery item on the phone is faster than in a dedicated grocery app.
- A change made on one device appears on the others in about a second.
- The dashboard answers "what is happening today and what do I need to do" in a two-second glance.
- It feels like something made for a home, not a work tool.

---

## Part C. Technical decisions

### C1. Stack

- **App**: Next.js (App Router) with TypeScript, one codebase serving the phone app, the dashboard and the API.
- **Hosting**: Railway. Separate project, database and logins from Nawaz OS.
- **Database**: Postgres on Railway, with an ORM and migrations (Prisma or Drizzle, builder's choice).
- **Live sync**: server pushes changes to all connected clients (Server-Sent Events or WebSockets, driven by Postgres LISTEN/NOTIFY). Clients update optimistically and reconcile.
- **Offline**: the phone app must open and show the last known grocery list with no signal, queue changes, and sync when back online.
- **Installable**: web app manifest, icons and a service worker so it installs to the home screen on both phones and runs full screen: Android through Chrome's install prompt or menu, iPhone through Safari's Share, Add to Home Screen. On iPhone a home-screen app keeps its own sign-in, separate from Safari; on Android the installed app shares Chrome's.
- **Time zone**: everything is displayed in Pacific/Auckland. Store timestamps in UTC.
- **Future native wrap**: keep the front end free of server-only assumptions so it can later be wrapped with Capacitor for always-on voice and azan audio.

### C2. Accounts and access

- One household. Two user accounts, created from environment variables (name, username, initial password). Each adult signs in with username and password inside the installed app. Sessions last a year. Passwords are stored only as Argon2id hashes; an admin script resets a password.
- The dashboard signs in once with a long-lived device token so it never shows a login screen on the wall.
- No public sign-up and no email. Only the two seeded accounts can sign in.

### C3. Outside services

| Need | Service | Notes |
|---|---|---|
| Calendar storage | Google Calendar API | Home OS reads and writes the shared "Home" calendar. It does not store events itself. |
| Weather | Open-Meteo | Free, no key. |
| Drive time with traffic | Google Routes API | Called only for events with a location starting within 3 hours, and cached; a daily budget (100, with 40 kept for On my way home) stops leave now using up the key's cap. |
| Prayer times | `adhan` JavaScript library | Calculated on the device. No API. |
| Bin collection | A schedule entered on a phone | The Auckland Council lookup was closed to automated use by December 2026 (see Step 3). If a public source returns, add it behind the same schedule shape. |
| Aircraft nearby | adsb.lol, with adsb.fi as fallback (airplanes.live needs a key since late 2026) | Poll from the server, not from each client. Both are free, keyless and for non-commercial use; adsb.lol says keys may be required in future. |
| Flight routes | adsbdb | Callsign to airline, origin and destination. Cache by callsign. |
| Text understanding | A cloud LLM API behind one internal module | Used for quick add and the inbox pipeline. Provider must be swappable. |
| Inbound email | Any provider that posts received email to a webhook | Step 4. |
| Push notifications | Web Push | Android (Chrome) receives pushes whether or not the app is installed. iPhone receives them only when installed to the home screen. |

All outside calls go through small server modules with caching and timeouts. If a service is down, the affected panel shows its last good data with a small "stale" mark, and the rest of the app carries on.

### C4. Data model (starting point, builder may refine)

- `household`: id, name, home location (lat, lon, address), settings (JSON).
- `user`: id, household_id, name, username, password_hash, colour.
- `device`: id, household_id, kind (phone or dashboard), token, last_seen.
- `grocery_item`: id, household_id, name, quantity, note, category, checked, checked_at, added_by, created_at, updated_at.
- `task`: id, household_id, title, note, owner (user id, or "both"), due_at, recurrence, done, done_at, created_by, private (seen only by created_by; the owner must then be created_by, enforced by a database check), unshared_at_version (when a shared task last went private, so the others' devices are told to remove it).
- `grocery_purchase`: id, household_id, item_id, name_key, name, bought_by, bought_at. One row each time an item is ticked off; an untick within 5 minutes removes it. Server only, never synced to devices. Feeds Step 6.
- `suggestion`: id, household_id, source (quick_add, email, photo, newsletter), kind (event, task, grocery), payload (JSON), status (pending, accepted, dismissed), created_at.
- `local_event`: id, household_id, title, starts_at, ends_at, place, url, source, saved.
- `saved_place`: id, household_id, label, address, lat, lon (for example work, daycare, masjid).
- `push_subscription`: id, user_id, endpoint, keys.
- `flight_sighting`: id, household_id, callsign, airline, aircraft_type, origin, destination, seen_at (for the daily tally).

Calendar events are not stored locally beyond a short cache.

### C5. Household settings

Guest mode (welcome message, weather and prayer times switches, background, mute azan, auto-off time; whether it is on and the PIN hash are kept by the server, not in the settings), home address and coordinates, saved places, calendar id, prayer calculation method, Asr school, per-prayer minute offsets, azan on or off (overall and per prayer), Hijri date adjustment (minus 1, 0, plus 1), Ramadan mode (auto, on, off), plane radius and minimum altitude, quiet hours, theme.

---

## Part D. Build steps

Build in this order. Each step lists what to build and how to know it is done.

### Step 0: Foundation

- Repo, Next.js app, Postgres, migrations, Railway deploy, environment handling.
- Username and password sign-in for the two seeded accounts. Dashboard device token, by pairing code.
- Installable web app shell with two layouts: `/` for phones and `/dashboard` for the iPad.
- Theme tokens with light and dark themes.
- Live sync plumbing, proven with a trivial shared counter or similar.

Done when: both adults can log in on their phones (Android and iPhone), the app installs to the home screen on both, the iPad shows `/dashboard` without a login prompt after first setup, and a change on one device appears on another within about a second.

### Step 1: Groceries, tasks and quick add

- **Groceries**: add, edit, tick off, untick, delete, clear ticked items. Remembers past items and suggests them while typing. Optional quantity and note. Ticked items sink to the bottom.
- **Tasks**: title, owner (mine, yours, ours), optional due date, optional recurrence (daily, weekly, monthly), mark done. Views: mine, all.
- **Private tasks**: a "Private" switch when editing a task, and a lock button in the quick-add bar on the Tasks tab for the next add (quick add stays shared by default). A private task is seen only by the person who created it, shown with a lock, listed under Mine, never Yours or Ours, and cannot be given to the other person. Only its creator can make it private or shared again. The server enforces this: a private task, its changes and its deletion never reach the other adult's devices or the dashboard, in the live stream, the sync pull or any other response, and any change they send to it is ignored. Making a shared task private removes it from the other adult's devices and the dashboard; making it shared sends it to them. Groceries are always shared.
- **Quick add**: one text box on phone and dashboard. Free text such as "milk, eggs, dentist Friday 2pm, call plumber" is sent to the LLM module, which returns grocery items, tasks and events. Grocery items and tasks are added immediately with an undo. Events become pending suggestions until step 2 connects the calendar.
- Plain single-item add must not wait on the LLM. If the text is a short single item, add it to groceries instantly.
- Offline support for the grocery list on phones.
- Dashboard shows the grocery list and today's open tasks.

Done when: two phones editing the same list at once never lose an item; adding an item takes two taps or fewer from opening the app; the list is usable in flight mode and syncs afterwards; quick add correctly splits a mixed sentence; undo works.

### Step 2a: Dashboard, weather and prayer times

- **Dashboard layout**: iPad mini landscape, about 1133 × 744, no scrolling (see A6), built to `ipad-dashboard-morning`, `-daytime`, `-evening` and `-ramadan`. Left column: Gregorian and Hijri date, a greeting with both names, a large clock, weather now, and the prayer list. Right side: the Ramadan card in Ramadan, otherwise the next three days' weather; then groceries and today's tasks side by side (never private tasks), each showing what fits and then "and N more"; then quick add. Task rows show a small owner badge (the initial, or two letters such as "Nw" and "Nb" when both names start the same; "Us" in the Ours colour) and a title may wrap to two lines before it is cut short. The page keeps the 32px iPad margin on every side. Nothing is cut off at any width from 1024 to 1194; the forecast shows as many of the next three days as fit. Tapping the Groceries or Tasks panel (or "and N more") opens the full list as a large overlay that scrolls, where items can be ticked, unticked and added; it has a clear Close button and closes itself after 2 minutes without a touch. The resting dashboard never scrolls, and neither view ever shows private tasks. Panels for steps not built yet (calendar, leave now, bins, planes, What's on) are left out, not faked; the layout closes up. Readable from across a room. Never sleeps (wake lock), never shows browser chrome, recovers by itself after a network drop. Data and state refresh in place; the page reloads only when a new build is deployed, never on a daily timer (a reload blocks sound until someone taps).
- **Looks**: day from Fajr to Maghrib (light), evening from Maghrib to the night start (dark), night from the night start to Fajr (dark, dimmed, a larger clock and the next prayer only; a tap shows the lists for two minutes). The night start is a household setting, default 10 pm.
- **Weather**: Open-Meteo, current conditions, today's high, low and rain chance, and the next three days. Shared by the household's devices, kept for 15 minutes on the server, with the last reading shown marked stale if Open-Meteo is down.
- **Prayer times**: five daily prayers plus sunrise, next prayer highlighted with a countdown, Jumu'ah shown on Fridays, Hijri date. Calculated with `adhan`. Default method Moonsighting Committee with Hanafi Asr. Settings for method, Asr school and per-prayer offsets (−30 to +30 minutes) so times can match the local masjid's timetable.
- **Azan**: at each prayer time the dashboard can play the azan recording (one recording for all five prayers). Overall on or off, and per-prayer toggles (default on for Dhuhr, Asr and Maghrib). It checks the wall clock every 5 seconds rather than setting one long timer, plays within 3 minutes of the time, once per prayer per day (remembered across reloads), and plays in every look, night included. Whenever the browser has sound locked (after a load or a deploy reload), the dashboard shows a clear "tap to turn on sound" prompt and a small persistent "Sound off" mark until someone taps. Phones get no azan audio in the web version. If the recording file is missing, the dashboard shows "No azan recording".
- **Azan settings** (Settings, adults): volume (10 to 100 percent, default 80); a short version that plays about the first 30 seconds and fades out over the last 4; and "Test azan now", which plays it once on the kitchen screen within a few seconds (even with the azan switched off), at the chosen volume and length. Settings carries a credits line for the recording.
- **Recording**: "The Adhan - Muslim Call to Prayer - Aaqib Azeez.mp3" by Atcovi (own work, 2020), from Wikimedia Commons, https://commons.wikimedia.org/wiki/File:The_Adhan_-_Muslim_Call_to_Prayer_-_Aaqib_Azeez.mp3. Bundled unaltered as `public/azan/azan.mp3` (1,448,294 bytes, SHA-1 971bced4b0bf6067358afc78cac6e9d219226c19, as published). Licence: the file page marks it CC0 1.0 (public domain dedication), but its structured data says CC BY-SA 4.0, so it is treated as CC BY-SA 4.0: credited to Atcovi with links to the source and the licence, and never edited (the short version and the fade happen at playback).
- **Preview a look** (Settings, Kitchen screen): Day, Evening, Night or Ramadan shows on the kitchen screen for 10 minutes, with a "Preview" mark and its end time, then it returns to the live look by itself. "Back to live" ends it early. The Ramadan preview uses today's real times.
- **Ramadan mode**: during Ramadan, show suhoor end (Fajr) and iftar (Maghrib) with a live countdown to whichever is next, the fasting day number and the expected Eid. Start and end follow the Hijri adjustment setting (minus 1, 0, plus 1) so they can be nudged a day for the local moon sighting, and Eid has its own nudge. Ramadan mode can be auto, on or off. This must be solid before Ramadan 2027 (1 Ramadan 1448 is expected on 8 February 2027).
- **Phone**: a Prayer tab (between Tasks and Settings) with the next prayer, today's times with sunrise, the azan switches, the Hijri and Eid nudges, Ramadan mode, and the timetable settings. A Home location card in Settings: search for a suburb or town, or use the phone's location; only coordinates and a short label are kept. The night start is in Settings under Kitchen screen. Only the adults can change settings.

Done when: prayer times match the chosen masjid timetable to the minute after offsets; azan plays at the right time, respects every toggle and plays at night; the "Sound off" mark and prompt appear whenever sound is locked and go after one tap; the dashboard never scrolls in any look; the dashboard runs for 48 hours untouched without freezing or logging out.

### Step 2c: Guest mode

- **What it is**: a calm kitchen screen for when people visit. A flat background (Sand, Sage, Dusk or Stone, each with a day and a night version), the clock and the Gregorian and Hijri date, "Assalamu Alaikum" (or the Jumu'ah, Ramadan or Eid greeting) with "Welcome to the home of" and the family's names, or a custom welcome message (up to 80 characters), and, each behind its own switch, the weather and the prayer times. Built in the existing design system: tokens only, flat colour, no scrolling at 1133 × 744.
- **Night**: guest mode has its own night look (from the night start to Fajr): dimmed, the clock and, if prayer times are on, the next prayer. A tap never reveals lists; it only offers the PIN pad.
- **Hidden**: groceries, tasks, quick add and the full-list overlays, and **every personal panel added later** (calendar, inbox, leave now, suggestions, and anything else about a person's plans, lists or messages). See the rule below.
- **No data on the screen**: while guest mode is on, the server sends the kitchen screen no list data at all: its sync answers carry no groceries, tasks, suggestions or history, only the settings and the guest state, and its changes and quick add are refused. The screen clears what it already holds, from memory and from its offline copy, and takes a fresh full copy when guest mode ends. Phones are unaffected.
- **Turning it on**: from either phone (the switch in Settings, then Guest mode, or the quick toggle in the header) or from the kitchen screen (a "Guest mode" button, with a confirmation). Anyone at the kitchen screen can turn it on.
- **Turning it off**: from either phone with no PIN, or on the kitchen screen with the household's 4-digit PIN. The PIN is set and changed from a phone, stored only as an Argon2id hash, and never sent to any device. Wrong tries are counted for the household (whichever screen they come from): after 5 wrong tries within 15 minutes of each other, the kitchen screen locks for 15 minutes, refusing even the right PIN, and says to wait or use a phone. Setting a new PIN clears the lock. With no PIN set, the kitchen screen says guest mode can only be turned off from a phone.
- **Auto-off**: at a chosen time (default 2:00 am) in Pacific/Auckland, never sooner than 4 hours after guest mode was turned on: if the next occurrence is sooner, the following day's is used (turned on at 1:30 am with a 2:00 am auto-off, it ends at 2:00 am the next night). Or "on until I turn it off". On the night the clocks go forward a time that doesn't exist (2:00 to 2:59 am) moves an hour later; on the night they go back, a time that happens twice means the first. The server decides from the time it was turned on, so it ends on time even if nobody is using the app.
- **Azan**: keeps playing in guest mode unless "Mute azan in guest mode" is on. "Test azan now" plays either way.
- **Phones**: a banner on every tab while guest mode is on ("Guest mode is on until 2:00 am Tue", with Turn off).
- **Rule for every later step**: any panel or route that shows personal data (lists, calendar, inbox, leave now, suggestions, messages, anything about a person's plans) is hidden in guest mode, and the server must not send its data to the kitchen screen while guest mode is on. Server code checks `mayReceivePersonal` (`src/server/guest.ts`); a test lists every API route and fails if a new one is not marked personal or not, or if a personal one skips the check.

Done when: the kitchen screen receives no grocery or task data in guest mode and holds none; the PIN works, is hashed and is rate limited; auto-off happens at the right time in Pacific/Auckland, never sooner than 4 hours.

### Step 2b: Calendar

- **Connections**: each adult connects their own Google accounts (any number, Gmail or Workspace) from Settings, and picks which of each account's calendars to show. Each adult sees and manages only their own connections. A calendar with no Google access can be added by its secret ICS link (read only). Setup is in `docs/google-calendar-setup.md`.
- **Per calendar**: whose it is (an adult or Ours), colour, Full details or Busy (times only), on the kitchen screen (on by default), and, for one Google calendar, "our family calendar". The family calendar is Ours, is shown once even when both adults reach it, and keeps working if either adult disconnects.
- **Shared by default**: every shown calendar, work ones included, is seen in full by both adults, on the kitchen screen and in the morning brief. Events marked private or confidential in Google (or CLASS:PRIVATE in an ICS file) always show as Busy, with no title or place.
- **What shows**: events the connecting adult declined are hidden; tentative ones are lighter and marked Maybe. All-day, multi-day and overnight events are split across the days they cover. Events made in another time zone show in Pacific/Auckland. Each event's place is stored for leave now (Step 3).
- **Phone**: a Calendar tab with Agenda (eight weeks) and Week (Monday to Sunday) views, coloured by person. New event, edit and delete for events in calendars the adult can write to (title, who it's for, all day, dates, times, place). Who it's for is saved in Google as a private extended property, `homeosFor`. A person's events go to their chosen calendar for new events, Ours goes to the family calendar. Quick-add event suggestions are accepted from the Calendar tab.
- **Kitchen screen**: today's events still to come and the next three days, first and titled Today in the morning brief, "Coming up" otherwise, with "and N more" when they don't fit. Never in guest mode: the server sends no calendar data then.
- **Privacy**: refresh tokens are encrypted (AES-256-GCM, `CALENDAR_TOKEN_KEY`). Disconnecting revokes the token and deletes the account's cached events. Event titles and details are never logged.

Done when: events created on a phone appear on the dashboard and in Google Calendar.

### Step 3: Leave now, bin day, morning brief and planes overhead

- **Leave now**: for the next event with a location, show driving time with live traffic and a "leave by" time, on the dashboard and the phone. Also show drive times to saved places in the morning. Driving only.
  - *As built (branch `leave-now`, 2026-12-15, not merged):* `/api/leave` (personal: nothing to the kitchen screen in guest mode) takes the next events with a place (timed, not Busy, starting within 24 hours, not a video call or link; the same place and time once; at most three), asks the drive-time module for each drive from the home location to the event's place as typed (Google gets the address; departing about 45 minutes before the start, or now if sooner), and gives "Leave by 2:35 pm · 25 min drive": the start less the drive and 5 minutes to park, to the minute before. From 15 minutes before it is shown in the warning colour, then "Leave now", and it goes once the event starts. The kitchen screen shows it under the next such event in Coming up; the morning brief under each of today's; the phone's Calendar tab under the next one. Each answer is kept 10 minutes per household, place and quarter hour, so a screen asking every 5 minutes costs at most about 18 Routes requests an hour for three events. *Changed 2026-12-15 (branch `routes-budget`), after the Routes key went on with a cap of 100 requests a day:* only events starting within 3 hours get a drive time; each answer is kept 30 minutes, or 10 once the event is under an hour away; and every Google call claims a slot from a daily budget first (see the decision below). Event places are never stored by this, never logged and never kept on the device. Built against the stand-in (a steady made-up 8 to 40 minutes per address) until there is a Routes key. Drive times to saved places in the morning are not built yet.
- **Bin day**: show which bins go out this week, and a prominent reminder the evening before.
- **Morning brief**: between 6am and 9am the dashboard switches to a start-of-day view: today's events with leave-by times, weather, prayer times, open tasks (never private ones) and bins. Optional push of the same summary to both phones.
  - *As built (branch `bins-brief`):* Auckland Council has no public collection-day lookup any more (December 2026: the old property search answers "Authorisation error. Current IP address logged" and the old detail page is gone), so bin day comes from a schedule entered on a phone (Settings, Bin day): the weekday, and for rubbish, recycling, food scraps and garden each "every week", "every second week" (choosing which week) or not collected. The schedule holds no address. The dashboard shows a bin card from 4 pm the day before a collection ("Tonight") until 9 am on the day ("Today"), in the day and evening looks, and a line in the night look; never in guest mode. The morning brief (6 to 9 am while the day look shows; a switch under Kitchen screen; previewable as "Morning") puts the bin card and today's weather at the top, then open tasks (wider, first) beside groceries. Leave now and the calendar are left out until they exist.
  - *Public holiday weeks (branch `bins-holiday`):* Settings, Bin day, Public holidays lists the next four usual collection days, labelled with any New Zealand public holiday on that date (a hint only; nothing moves by itself). Turning one on ("Collection is a day later this week") moves that week's bins to the next day and keeps every fortnightly rhythm. Several weeks can be moved at once (Christmas Day and New Year's Day 2027 are both Fridays); past ones are dropped when the setting is next saved. In a moved week the dashboard shows a "Bin day Saturday" card with the reason ("a day later for Christmas Day") and when to put them out, from the Sunday before; on the usual bins-out evening the night look says "Not tonight". The usual 4 pm and 9 am reminders follow the moved day.
- **Planes overhead**: when an aircraft is within the configured radius of the house, a small plane crosses the top or bottom of the dashboard in its real direction of travel, labelled with airline, aircraft type, and origin to destination. Tap for a detail card. Keep a daily tally. Respect quiet hours, the minimum altitude and the radius setting. Aircraft with no known route show type and callsign only. It should delight without distracting.
  - *As built (branch `planes`):* the "Overhead now" band at the top of the dashboard's right column (Stitch `ipad-dashboard-daytime`) shows the nearest plane's bearing, airline and type, and route, with today's tally; a new plane crosses the band left to right when heading east and right to left when heading west (none with reduced motion); tap for the detail card, which closes itself after 30 seconds. Not shown at night. In guest mode it is hidden, and `/api/planes` refuses the kitchen screen, unless "Show planes to guests" is on. Defaults: on, 8 km, 500 ft, quiet 10 pm to 7 am. The server polls only while a screen asks (every 20 seconds), reuses a reading for 20 seconds, falls back from adsb.lol to adsb.fi (airplanes.live now needs a key), pauses a minute after both fail, and looks up at most 3 new routes per poll on adsbdb, each remembered for a day. The tally is `plane_sighting`, one row per aircraft per day.

Done when: leave-by times are within a few minutes of Google Maps for the same trip; bin day is correct for the home address for four weeks running; the morning brief appears and disappears on schedule; a plane seen out the window shows up on the dashboard within about a minute.

### On my way home (added 2026-12-14, branch `on-my-way`)

- **Trip**: an "On my way home" button on the phone (every tab but Settings) and an Android app shortcut. It reads the phone's location once, gets a traffic-aware drive time to the home location from Google's Routes API, and starts a trip. Only the start time and expected arrival are kept, never the location. "I'm home" or Cancel end it; otherwise it ends by itself 10 minutes after the arrival time. With no Routes key, no home location or no location permission, the trip starts without an arrival time. The drive-time module (`src/server/drive`) is built for leave now to reuse.
- **Kitchen screen**: a road along the top of the main column (along the bottom at night), with one lane per adult on the way. Each adult's car carries their face (or their badge), positioned by trip progress, labelled with their name and "home about H:MM". When a trip ends at home, the car pulls up by the house with "Welcome home, <name>!" for 45 seconds. It is hidden in guest mode. Cars: two built-in car pictures (`public/cars`), the household's greenish-grey coupe and blue SUV, transparent side views facing right. Each adult picks which is theirs in Settings (the first adult by account order starts with the coupe, the second with the SUV). On the road both are drawn at the same length, each keeping its own proportions, so the SUV stands taller; they always drive left to right, never flipped, with a gentle bounce, a soft ground shadow and faint speed lines. Each adult's face (or badge) floats above their car in a round pin with a small pointer, ringed in their colour.
- **Announcement**: a soft chime, then "<Name> is on the way home, arriving about <time>" in the browser's own voice (NZ, then UK English). It never plays over the azan and is dropped in quiet hours or in guest mode. Settings: on or off, volume, quiet hours, "silent in guest mode", an arrival announcement and "Test announcement".
- **Notification**: the other adult gets a web push with the arrival time (Android Chrome, and iPhone once installed to the Home Screen). Each adult turns it on per phone and can switch trip notifications off.

Done when: a trip started on each phone shows the right arrival time (within a few minutes of Google Maps), the car crosses the kitchen screen and is announced once, the other adult's phone gets the push with the app closed, and "I'm home" brings the welcome.

### Step 4: Inbox pipeline and What's on

- A private inbound email address. Anything forwarded to it (school notices, invitations, bookings) is read by the LLM module and turned into pending suggestions for events and tasks.
- Photo upload from the phone (a flyer, a notice, a screenshot) goes through the same pipeline.
- **Suggestions inbox** on phone and dashboard: accept, edit or dismiss each one. Tasks made from an email or photo start shared; they never read or mention anyone's private tasks. Accepted events go to Google Calendar with location filled in where known.
- **What's on**: community newsletters (starting with Crescent Chronicles, plus any others the owner forwards) are parsed into local events for the coming two weeks. Shown as a short list on the dashboard and a fuller list on the phone, with one tap to save an event to the calendar.
- Only accept inbound email from the two household addresses and an allow-list of newsletter senders. Treat email content as data, never as instructions.

Done when: a forwarded school email becomes a correct event suggestion in under a minute; a newsletter produces a sensible What's on list with right dates; nothing from an unknown sender is processed.

### Step 5: Nudges

- Web push to the right person: task due, leave now for an event, bins tonight, new suggestion waiting, optional prayer time notice. A nudge about a private task goes only to its creator, and its text never appears in anything sent to the other adult.
- Per-person settings for which nudges they receive, and quiet hours.
- Gentle by default. No repeat nagging.

Done when: both phones (Android and iPhone, installed) receive pushes with the app closed, and each person can turn any nudge type off.

### Step 6 (future): Smart groceries. Do not build until asked

Builds on the purchase history recorded since Step 1 (`grocery_purchase`: one row per item ticked off, with the tidied name, who and when).

- **Learn the rhythm**: from the purchase history, work out how often the household buys each item (for example milk about every 4 days, rice about monthly). Ignore items bought only once or twice.
- **Suggest when due**: when an item is due by its usual rhythm and is not already on the list, suggest it to both adults, on the phone and the dashboard, as a one-tap add. Never add it by itself. Dismissing a suggestion pushes it back by one cycle.
- **Staples**: either adult can mark an item as a staple with a frequency set by hand (for example "eggs, every week"). A staple's frequency wins over the learned one.
- **Usual shop**: a household setting for when the main shop happens, Friday evening or Saturday morning. Suggestions are timed so that anything due before the next shop is suggested ahead of it.
- **Finish the list**: on Thursday evening, a push to both phones reminding them to finish the list before the shop, with the count of due items not yet on it. Uses Step 5's Web Push, nudge settings and quiet hours.
- Groceries stay shared: suggestions and the reminder go to both adults.

Done when: after a month of real use the suggested items and timings look right to both adults; staples appear on their set rhythm; the Thursday reminder arrives on both phones and respects quiet hours and the nudge settings.

### Later (parked, do not build until asked)

- **Voice**: push-to-talk first, then a spoken wake word on the iPad. Likely path is wrapping the app with Capacitor for reliable always-on listening, adding an external USB-C speakerphone, and a conversational mode that can answer questions aloud ("what's on tomorrow?"). Keep quick add's parsing reusable for this. Voice on the iPad is a shared surface: it never reads out private tasks.
- **Pantry**: scan receipts or groceries with the camera to track what is in the house, and suggest recipes from it.
- **Photos**: family photos on the dashboard when idle.
- **Meal planner** that feeds the grocery list.
- **Native azan audio and richer notifications on phones** via the native wrap.
- **Wifi QR code in guest mode**: a QR code on the guest look so visitors can join the wifi. Noted for later, not built.

---

## Part E. Quality bar

- **Speed**: the phone app is interactive within about a second on a warm start.
- **Resilience**: any outside service can fail without breaking the rest. The dashboard must recover alone, since nobody will be watching it.
- **Privacy**: household data only. No analytics or third-party trackers. LLM calls send only the text or image being parsed. Server logs never contain task titles or notes, or any other household content: errors are logged by type and code only.
- **Private tasks are private from the other household member, in the app.** They are not secret from the services that run it: quick-add text, private tasks included, is sent to the model provider to be sorted, and the database host (Railway) can read everything stored, private tasks included. Anyone with access to the Railway project can too.
- **Shared surfaces never show or speak private tasks**: the iPad dashboard, the morning brief, voice, the inbox and any summary sent to both adults. They read tasks only through the shared view (`src/server/sync/visibility.ts`), which leaves private tasks out.
- **Security**: all routes require a logged-in household member or a valid device token. Inbound webhooks are verified. Secrets never reach the client.
- **Accessibility**: large tap targets on phones, high contrast and large type on the dashboard.
- **Tests**: unit tests for sync conflict handling, quick-add parsing, recurrence, prayer time and Ramadan logic, and leave-by calculation.

---

## Status log

Claude Code updates this section at the end of every session.

| Date | Step | What was done | What is next |
|---|---|---|---|
| 2026-12-13 | 0 and 1 | Built Step 0 (Next.js 16 app, Postgres with Drizzle migrations, sign-in for the two adults, dashboard pairing, installable app shell with offline service worker, light and dark theme tokens, live sync over SSE and LISTEN/NOTIFY) and Step 1 (groceries, tasks, quick add with undo, offline grocery list, dashboard lists). 73 automated tests pass, including concurrent-write ordering, two phones editing at once, offline queue surviving a restart, and sign-in security. Run locally and checked end to end in a browser: changes reached a second phone in about 40 ms; the list reopened offline and synced on reconnect. | Deploy to Railway and run the Step 0 and 1 acceptance checks on the Android phone, the iPhone and the iPad. Run `npm run check:quick-add` with the Together key to confirm the model sorts mixed sentences correctly. |
| 2026-12-13 | 0 (revision) | Replaced emailed codes with username and password sign-in (Argon2id, year-long sessions, rate limits kept, password reset script). Added `/api/health` for Railway. Added build-id checks so open apps move to a new deploy by themselves. 84 automated tests pass, including the service worker in a sandbox. Checked against a local production build: a deploy made while the app was open was picked up within seconds, the reload waited while someone was typing, and reopening loaded the new build. | Deploy to Railway; run the Step 0 and 1 acceptance checks on the Android phone, the iPhone and the iPad. |
| 2026-12-13 | 0 (deploy) | Deployed to Railway (Postgres, migrations and seed in the pre-deploy step, healthcheck on `/api/health`). Fixed a bug found live: the same-origin check refused every sign-in, sync and pairing request behind Railway's proxy, because the app sees its own address as http; it now compares host names and reads `APP_URL` leniently, with tests. The sign-in form now tells a refused request apart from a wrong password. Both adults' passwords were set with the reset script. Signed in on a desktop browser. Chrome marks the `up.railway.app` address as Dangerous (Google Safe Browsing). | Move to a custom domain before daily use, then update `APP_URL`. Run the Step 0 and 1 acceptance checks on the Android phone, the iPhone and the iPad. Rotate the Postgres password and turn off its public networking. Run `npm run check:quick-add` with the Together key. |
| 2026-12-13 | 1 (restyle) | Restyled the Step 1 screens from the Stitch export, presentation only, on branch `restyle`. Theme tokens now hold the exported colours, type, spacing, corners, motion and shadows, plus a phone dark theme taken from the evening iPad screen. Fonts (Bricolage Grotesque, Plus Jakarta Sans, JetBrains Mono) and Material Symbols icons are bundled; nothing loads from Google. One quick-add bar at the bottom, a Groceries / Tasks / Settings tab bar, who-added labels and a "just added" note, task filters All, Mine, Yours, Ours, and a non-blocking quick-add summary with Undo. Designed sign-in, pairing, settings, both edit panels, offline and error states. 99 automated tests pass, including new ones that refuse Google or CDN font links and loose colour values outside the theme. Screenshots taken in light and dark. | Owner reviews the screenshots, then tests on the Android phone, the iPhone and the iPad. Merge to main once accepted. Then propose aisle grouping as its own change. |
| 2026-12-13 | 1 (private tasks) | Merged the accepted restyle into main. Added private tasks on branch `private-tasks`: a Private switch in the task panel, a lock button in the quick-add bar, and a lock tag on the row. The server sends a private task, its edits and its deletion only to its creator: the sync pull, the live change signal and every response leave it out for the other adult and the dashboard, and it ignores their changes to it. Making a task private removes it from the other devices; making it shared sends it back. New database check: a private task is always owned by its creator. Sync, push and quick-add errors are now logged by type and code only, never with task text. Phones updated in the spec: one Android (Chrome) and one iPhone (Safari), with install, offline, sync and updates checked on both every step. 114 automated tests pass (15 new for private tasks), and a browser check with both accounts confirmed the live behaviour. | Owner tests private tasks on both phones and the iPad. Merge to main once accepted, then Step 2. |
| 2026-12-13 | 1 (purchase history) | Merged private tasks into main (build `d95aa2292336`). Added purchase history on branch `purchase-history`: each time a grocery item is ticked off, the server records the tidied name, who ticked it (none for the kitchen screen) and when; unticking within 5 minutes removes it as a mis-tap. Server only, no screens, never sent to devices. Added Smart groceries to Part D as a future Step 6, not to be built yet. 121 automated tests pass (7 new). | Merge to main and deploy so history starts building up. Then Step 2. |
| 2026-12-13 | 2a | Split Step 2 into 2a (dashboard, weather, prayer times) and 2b (Google Calendar, later), and built 2a on branch `step-2a`. Kitchen screen rebuilt to the Stitch layout with day, evening and night looks, weather from Open-Meteo, prayer times with sunrise and countdown, Jumu'ah, Hijri date, Ramadan card, azan scheduling with the sound prompt and "Sound off" mark, wake lock, and groceries and tasks that show what fits then "and N more". Phone gains a Prayer tab and a Home location card; settings sync to every device, last-writer-wins per setting, adults only. Prayer times match published Moonsighting Committee times for central Auckland within one minute on all 365 days of 2026. 154 automated tests pass (33 new), and a browser check at 1133 × 744 confirmed no scrolling in every look, no private tasks, the prompt clearing on one tap, and settings changes reaching the server. No azan recording is bundled yet. | Owner approves an azan recording (and a Fajr one). Sets the home location in Settings. Tests the dashboard on the iPad for 48 hours and the Prayer tab on both phones. Merge to main once accepted. |
| 2026-12-13 | 2a (azan and previews) | Owner accepted the prayer times. Bundled the approved azan recording (Atcovi, Wikimedia Commons; one recording for all prayers, no separate Fajr) with a credits line in Settings; its source and licence are recorded in Step 2a. Added azan volume (through Web Audio on iPad, where Safari ignores an audio element's volume), a short version (about 30 seconds with a fade), "Test azan now" from Settings, and a 10-minute look preview (day, evening, night, Ramadan) from Settings. 156 automated tests pass, and the browser check confirmed the test plays on the kitchen screen within seconds, the short version stops at about 30 seconds, and each preview appears and ends. | Owner tests on a laptop at 1133 × 744, then on the iPad (check volume and the short version there), then says merge. |
| 2026-12-13 | 2a (dashboard feedback) | From the owner's browser test: added the tap-to-expand full list (scrolls, tick, untick and add, Close button, closes after 2 minutes untouched); 32px margins and more space between and inside cards; owner badges (Nw, Nb, Us) instead of name pills, with titles wrapping to two lines; forecast days that drop out rather than being cut off; a clock sized to the screen and a prayer card that fills the left column. "Sending 2" was the local database missing the purchase-history table (its migration had not been run locally), so ticks failed with a server error and stayed queued; migrated, and the queue cleared. The 6 console errors were those failed sends; the warnings were Chrome's "form field has no id or name" notices from the app, now fixed. 157 automated tests pass; a browser check at 1024 × 768, 1133 × 744 and 1194 × 834 found nothing cut off or scrolling in any look, and no console errors or warnings. | Owner retests at 1133 × 744, then says merge. |
| 2026-12-13 | 2a (accepted) | Owner accepted Step 2a. Two last changes: the kitchen screen no longer shows a permanent "Live" pill; a mark appears only when the connection is lost ("Offline", "Can't connect"), changes have waited over a minute ("Not up to date"), or the server refused them. When the server answers a device's changes with an error 3 times in a row (any 4xx or 5xx, not a lost connection), the device stops retrying, keeps the changes, and says "Couldn't save": a banner on every phone tab with Try again and Discard, and "Couldn't save · tap to try again" on the kitchen screen. The server logs each refusal by status and error type (validation problem kinds and field names only, never values). 166 automated tests pass (9 new), and a browser check forced refusals on a phone and the kitchen screen and saw both states appear and clear on Try again. Merged into main. | Plan Guest mode for the owner's OK. |
| 2026-12-13 | 2c (guest mode) | Built guest mode on branch `guest-mode` (Step 2c above), with the owner's changes: auto-off never sooner than 4 hours after it starts, its own dimmed night look where a tap only offers the PIN pad, and, separately, the normal night look shows a small mark when the connection is lost or a save failed. The server sends the kitchen screen no lists in guest mode and refuses its changes; the screen clears its copy and refills when guest mode ends. PIN: 4 digits, Argon2id hash, 5 wrong tries lock it for 15 minutes. New: one migration (household.guest_since, household.guest_pin_hash), `/api/guest`, the guest settings card, the header quick toggle and the phone banner. 192 automated tests pass (26 new: no list data in guest mode, the clearing, every API route classified, PIN hashing and rate limiting including parallel tries, auto-off in Pacific/Auckland including both daylight-saving nights). A browser check at 1133 × 744 confirmed no lists on screen, in storage or from the server, every background with and without weather and prayer times, the PIN pad, and both ways of turning it off. | Owner reviews the screenshots, then says merge. |
| 2026-12-14 | 0 (domain) | The app moved to `https://home.nawazahmed.xyz` and `APP_URL` was updated. The calendar setup guide uses that address for the Google redirect. | Check the Chrome warning has gone on both phones and the iPad. |
| 2026-12-14 | 2b | Built Step 2b on branch `step-2b` (Step 2b above), replacing the single shared calendar with per-adult Google connections and ICS links. New tables `calendar_account`, `calendar_source`, `calendar_access`, `calendar_event` and `calendar_pref` (migration 0006). Calendar tab on the phone, calendar settings, and a Today / Coming up panel on the kitchen screen and in the morning brief. 37 new automated tests, including time zones, recurring ICS events, private events as Busy, declined and tentative events, the family calendar kept once and through another adult's account when one is revoked, own-accounts-only, guest mode and no titles in logs. A browser check with made-up events at 390 wide and 1133 × 744 passed. Not yet tried against real Google. | Owner finishes the Google setup and replies "Calendar set up"; then connect each account on the live app (including the Workspace one) and test events both ways. Merge to main once accepted. |
| 2026-12-14 | 2b (merged), privacy and security | Owner finished the Google setup (app in production, variables on Railway, both redirects registered). Merged `step-2b` into main (build `1d4a32c531cd`). On branch `privacy-security`: a public `/privacy` notice for Google's consent screen (what calendar data is used for, never sold or shared, the Limited Use statement, how to disconnect, no names), linked from sign-in; `robots.txt` that disallows everything; and on every response `X-Robots-Tag: noindex`, a content security policy that allows only this origin, HSTS, `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, a permissions policy and no `X-Powered-By`. Audit of everything reachable without signing in (pages, redirects, icons, manifest, service worker, every API route and every built script and style): nothing names the household, and only health, sign-in, sign-out and pairing answer a signed-out visitor; a test now fails if a new API route skips the sign-in check. A browser run through every screen showed no content-policy errors. | Owner connects the Google accounts on both phones and reports back. Merge `privacy-security` when approved, so `/privacy` is live for Google's review. |
| 2026-12-14 | privacy and security (merged) | Merged `privacy-security` into main (build `7e805811e315`); `/privacy` is live. Cloudflare's managed robots.txt, which applies to the whole zone, puts an "Allow: /" group ahead of the app's own rules, so robots.txt no longer blocks search engines. The owner chose to leave it, since it also serves their personal site. The requirement is now the noindex header and meta tag; the test checks those instead of the robots.txt contents. | None. |
| 2026-12-14 | 2b (live) | Both adults connected their Google accounts on the live app (two personal accounts and one Workspace account); all three work. Fixed a bug found live: after Google sent the adult back, the app redirected to `http://localhost:8080`, the server's internal address behind Railway's proxy, although the connection had saved. Every redirect to the app (the calendar callback and connect, and the sign-in proxy) is now built from `APP_URL`, falling back to the proxy's forwarded host and only in local development to the request itself. Audited for the same mistake: no other server code uses the request's own URL; a test now fails if any does. | Owner checks the redirect after reconnecting one account. |
| 2026-12-14 | dashboard columns and task times | From the owner's iPad photo (three narrow columns broke words mid-word). On branch `dashboard-columns`: with calendars connected, Coming up takes the wide column on the right side, full height, with full titles (wrapped between words, up to three lines), times, who each event is for (badge), and as many of the next 7 days as fit, then "and N more this week"; a narrower column holds Tasks over Groceries, three items each then "and N more" (tapping still opens the full list). No word on the dashboard breaks across lines: list item names stay on one line with an ellipsis. The prayer column narrowed slightly (26vw) so the side column can be 30vw; the morning brief's weather card became one row; FitList now measures the "and N more" line instead of giving up a whole row for it. Tasks gained an optional due time (migration 0007, with a check that a time needs a date): set it in the task's edit sheet; rows show date and time, sort by when due (a day's untimed tasks after its timed ones), and are overdue once the time passes, marked in red with a warning icon. Shared tasks with a date and time appear in Coming up on their day, with a hollow circle and "Task · due 3:30 pm"; private tasks never do. Checked at 1133 × 744 and 1133 × 720 (the installed app's status bar) in the day, evening, night and morning-brief looks and guest mode: nothing scrolls, no word is broken, item names stay on one line. Quick add does not set task times yet. | Owner reviews the screenshots, then merge. |
| 2026-12-14 | dashboard columns (merged), task wrap and quick-add times | Merged `dashboard-columns` and `noindex-requirement` into main (build `fe79394e92dc`). On branch `task-wrap-quick-add-times`: Tasks on the kitchen screen let a title wrap to two lines; anything too long ends after the last whole word that fits, with an ellipsis, never inside a word. The same rule now covers every truncated text on the dashboard: grocery names (one line, the quantity always shown), due lines, Coming up titles (three lines) and the planes line. CSS ellipses cut inside words, so a new `WordClamp` component measures in place before paint and trims by whole words. With three long tasks there isn't room for every title on two lines, so the list wraps from the top row down as far as space allows and keeps three rows (`FitList`'s `tighten`); the Tasks panel takes a little more of the column (1.2 : 1). Quick add now reads a task's time as well as its day ("call plumber Friday 3pm" is a task due Friday 3:00 pm, Auckland time); a time is kept only with a valid date. The phone summary shows it, and the kitchen screen's "Added" message says when one task is due, both with Undo. Checked at 1133 × 744 and 1133 × 720 in every look and guest mode. The prompt change hasn't been run against the real model yet (`npm run check:quick-add`, a few cents). | Owner runs `npm run check:quick-add`, reviews the Tasks panel screenshot, then merge. |
| 2026-12-14 | task wrap (merged), iPhone widget | Merged `task-wrap-quick-add-times` into main (build `0c2f81176c7b`). On branch `widget`: a read-only iPhone home screen widget made with the free Scriptable app. New feed `/api/widget/feed` for one adult: today's and tomorrow's events as their calendar view shows them, the rest of today's prayers and tomorrow's Fajr, the grocery count and first three, their tasks due today and the overdue count, and the bins on put-out night. It takes only a personal widget key (migration 0008, `widget_token`): made in Settings, shown once inside the copied script, stored as a SHA-256 hash, one live key per adult, revocable, useless anywhere else, limited to 120 reads an hour per key and 20 bad keys an hour per address. The other adult's private tasks never appear; the adult's own appear only if they turn on "Show my private tasks". Each feed is cached for a minute (until the household changes) with an ETag, and nothing from it is logged. The script draws small, medium and large widgets and the three lock screen shapes, light and dark, with an "Updated" time and friendly states for setup, offline (keeps the last copy), busy and a turned-off key. On first run it moves the key into Scriptable's Keychain and removes it from the script. Taps open the most relevant tab through `/?tab=prayer`, `calendar`, `tasks` or `groceries`, which also survive sign-in. Settings has a "Home screen widget" card with six steps written for following on the iPhone. 366 automated tests pass (40 new: feed privacy, key handling, rate limits, caching, no logging, and the script run in a mock of Scriptable). Renders of every size and state, and an end-to-end check against a local production build, passed. Not yet tried on a real iPhone. | Owner reviews the renders, then the other adult sets it up on their iPhone. Merge once accepted. |
| 2026-12-14 | widget (merged), on my way home | Merged `widget` into main (build `62cc7c4614b9`). Built "On my way home" on branch `on-my-way` (section after Step 3). New: migration 0009 (`trip` with no location column and one open trip per adult; `person_profile` for each adult's car, face photo and trip-notification choice; `push_subscription`), `/api/trips`, `/api/people`, `/api/people/photo` and `/api/push`, trips and members sent with every pull, the drive-time module (Google Routes API, traffic-aware, duration only; a stand-in for development), Web Push with the `web-push` package and push handlers in the service worker, the phone's trip bar and Android shortcut, the kitchen screen's road with cars and the welcome, spoken announcements, and Settings cards for the car and photo, notifications and announcements. 415 automated tests pass (49 new: trip timing and expiry, no position stored or logged, drive time, guest mode, the announcement queue around the azan, quiet hours, push subscriptions and who is told, the service worker's push, cars and photos). A browser run against a local production build (29 checks) passed: both adults on the way at once, the announcement said once and not again after a reload, the welcome, night, guest mode with no cars or photos, the shortcut and no scrolling at 1133 × 744. Screenshots of the three car looks, light and dark. Not yet tried with a real Routes key, a real push to a phone, or speech on the iPad. | Owner creates the Routes key and VAPID keys (see the hand-over), tests on both phones and the iPad, picks a car look, then merge. |
| 2026-12-14 | on my way home: Photo look | The owner disliked the drawn cars. Added a fourth look, Photo, now the default: migration 0010 (car picture, its type and version on `person_profile`), `/api/people/car-image` (GET for the household's devices, not the kitchen screen in guest mode; PUT and DELETE for the adult's own), the byte checks in `src/server/car-image.ts`, `PersonCar` (picture, face pin, bounce, shadow, speed lines; the Flat drawing until a picture is uploaded) on the kitchen screen, the phone's trip bar and the Settings preview, and a "Your car picture" row in Settings. 418 automated tests pass. A browser run (31 checks) with two sample car pictures (a PNG coupe, a WebP SUV) and sample faces passed: both cars and faces on the road at 1133 × 744 with no scrolling, light, dark and night, never flipped, the Flat fallback, the badge in the pin, a white-background PNG and a JPEG refused, no car picture or face to the kitchen screen in guest mode (409) or signed out (401). | Not merged: replaced the next day by built-in cars. |
| 2026-12-15 | on my way home: built-in cars | The owner replaced the Photo look with fixed cars: their coupe and SUV pictures built in as WebP (720 pixels long, 37 KB and 50 KB, edges eroded a pixel and pale fringe faded, cropped tight). Removed car picture uploads, the drawn Flat, Toy and Outline cars, and the car style, body and colour settings (migration 0011 drops the unused columns; `car_body` now holds "coupe" or "suv"). Added pinch and scroll zoom to the face crop. 416 automated tests pass. A browser run (36 checks) passed: both cars on the kitchen screen at once in light, dark and night at 1133 × 744 with no scrolling, same length with the SUV taller, never flipped, faces and the badge in pins, the welcome, guest mode (no cars, no face photo), signed out (no face photo), only the two cars choosable, a real two-finger pinch zooming the crop and only the 256-pixel crop stored. Screenshots in `overnight/on-my-way-photo`. | Owner reviews, then merges. |
| 2026-12-15 | leave now | Built leave now on branch `leave-now` (from `on-my-way`; Step 3 above): `src/shared/leave.ts` (which events, leave-by time, the words), `src/server/leave.ts` and `/api/leave`, the drive-time module taking an address, `useLeave`, and the line under events on the kitchen screen, in the morning brief and on the phone calendar. 14 new automated tests, 430 in all (which events, video calls skipped, leave-by and urgency, the brief showing today's, Google given the address and departure time, the stand-in, guest mode, no home, no provider, the cache, no places in logs, no sharing between households). A browser run against a local build with made-up events (16 checks) passed. Not tried with a real Routes key. | Owner adds the Routes key, compares a few leave-by times with Google Maps, then merges after `on-my-way`. |
| 2026-12-15 | leave now (merged), Routes budget | Merged `leave-now` into main (build `76c89b3c9cd9`). On branch `routes-budget`, after the owner put the Routes key on Railway with a daily cap of 100 requests: leave now looks only at events starting within 3 hours, keeps each answer 30 minutes (10 in the event's last hour), and every Google call claims a slot from a per-day count in the database first (migration 0012, `routes_usage`: the day and two numbers). Leave now stops at 60 a day so On my way home always has 40. Each claim logs the day's counts, numbers only. Settings (Your car) shows today's count when Google is in use, from `/api/drive-usage` (adults only). New tests for the budget, the quota day, the cache times, the 3-hour window and the trip claim. | Owner watches the count in Settings for a few days. |

### Decisions changed from this spec

- **Sign-in is username and password, with no email at all** (A1, C2, C3, Step 0). This replaces the magic link (and the emailed six-digit code briefly used in its place, which needed an email provider). The two accounts come from `MEMBER_1_*` and `MEMBER_2_*` variables (name, username, initial password). The initial password is used only when an account is first created; a redeploy never overwrites a changed password. Passwords are at least 10 characters and stored as Argon2id hashes. Sign-in happens inside the installed app, because on iPhone a home-screen app has its own cookies, separate from Safari (on Android the installed app shares Chrome's sign-in). Attempts are rate limited per username (10 an hour) and per network address (20 an hour), and an unknown username gets the same answer in the same time as a wrong password. Sessions are random tokens, stored hashed, sent as httpOnly, Secure, same-site cookies, lasting a year and renewed while in use. `npm run user:password -- <username>` resets a password (asked for without echo, never as an argument) and signs that person out everywhere. No Resend account is needed.
- **Dashboard pairing** (C2): an adult makes a one-time code in Settings on their phone (10 minutes, single use) and types it on the iPad at `/pair`. The iPad then holds a revocable device cookie for 400 days, the longest browsers allow. Adults can unpair it from Settings.
- **Model provider is Together AI** (C3): OpenAI-compatible chat API behind `src/server/llm`, with base URL, key and model set by `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. Default model `MiniMaxAI/MiniMax-M3.1-Flash`, confirmed listed as serverless with structured-output support on Together's model list on 2026-12-13. Quick add uses a strict JSON schema.
- **Sync ordering** (C1): every write transaction for a household first increments `household.sync_version` with UPDATE, which holds the household's row lock until commit. Writes for one household are therefore serialised and versions become visible in order, so a device pulling "changes after version N" can never miss one. A plain sequence would allow two transactions to commit out of order. A test proves the lock works and that a sequence fails it.
- **Conflict rules** (C1): each field is last-writer-wins by the time the person made the change, so edits to different fields both survive; a delete wins over any edit; "clear ticked" spares an item someone unticked after the clear; adds are idempotent. A device clock more than a minute ahead counts as now.
- **Recurring tasks** (Step 1): completing one moves its due date to the next occurrence after both the current due date and today, and records `last_completed_at`. A recurring task with no date starts today. Two people completing it at once advance it once. Monthly repeats keep the original day where the month has it (31 Jan, 28 Feb, 31 Mar).
- **Quick add** (Step 1): a short single item is added at once with no model call, to groceries, or to tasks when the tasks list is open. Anything else goes to the model. Adding an item already on the list does not duplicate it; adding a ticked one unticks it. Quick-add events wait as pending suggestions until Step 2.
- **Dashboard "today's open tasks"** shows open tasks due today or overdue, plus open tasks with no due date.
- **Step numbers corrected** in A1, A7 and C3: the inbox is Step 4, leave-now (Routes API) is Step 3, and PAM can be cancelled once Steps 1, 2, 4 and 5 are in daily use.
- **Railway settings live in the dashboard, not a `railway.json`**: Railway has deprecated config-as-code, and existing files stop working on 2027-01-01. The settings are listed in CLAUDE.md. The healthcheck path is `/api/health`, which returns 200 only when the database answers.
- **Keeping installed apps current after a deploy**: each build has one id, in both the server and its pages. The service worker fetches pages from the network first, so reopening the app online always loads the latest build, and built files have unique names so an old file is never mixed in. The browser always re-checks `/sw.js` (no-cache), and a new worker takes over at once. An app left open notices a new build (in `/api/health` and the first message of the live stream) and reloads itself, waiting if someone is typing or has an edit panel open. If the server refuses an old build's queued changes, they are kept for the new build to send instead of being dropped. Changes the server refuses for any other reason (an error answer, 3 times in a row) are never dropped silently either: the device stops retrying, keeps them, and shows "Couldn't save" with Try again (and Discard on a phone). Settings shows the build in use.
- **The database no longer holds the adults' email addresses.** Step 4 accepts inbound email only from the two household addresses, so it will need them as configuration (a variable such as `INBOUND_ALLOWED_SENDERS`) rather than from the user table.
- **Local development uses `embedded-postgres`** (real Postgres binaries from npm, no install) because this machine has no Docker. Tests use it too, since the ordering test needs two transactions running at once.
- **Service worker is hand-written** (`public/sw.js`) rather than a library, to avoid build-tool compatibility problems with Next.js 16's Turbopack.
- **Restyle (A6, Step 1)**: quick add stays instant with one Undo. The Stitch confirmation sheet became a summary panel above the bar that blocks nothing and closes by itself after 20 seconds; only calendar events wait for a decision. The tab bar shows only what exists (Groceries, Tasks, Settings); Calendar and Inbox join when their steps ship. Task filter "Mine" means tasks that are mine alone, "Yours" the other adult's alone, "Ours" shared. Each person's colour is set by account order (first cobalt, second mint, shared saffron), not chosen. Shadows were chosen from the export's own values for light, and deeper, softer ones for dark. Fonts and icons are bundled from npm packages under open licences (`npm run icons` regenerates the icon file). The Stitch camera and mic buttons, setup flow and photo frame are not built.
- **Private tasks** (Step 1, added 2026-12-13): only the task's creator can make it private, and only a task they created; a shared task someone else created stays shared. Making a task private makes it the creator's (an "Ours" task becomes "Mine"), and it stays theirs if shared again. Quick add makes private tasks only with the lock on, and only for that one add; the tasks are private from their first write, never briefly shared. The dashboard cannot create private tasks. What the other adult's app can still tell: when a task they had seen goes private, it receives that task's id so it can remove it; for a task that was always private it receives nothing, not even a change signal. The household's change counter is shared, so a gap in it shows that something changed, but never what. A copy already on the other phone is removed the next time it connects; nothing can be removed from a phone that stays offline.
- **Two phones, two browsers** (B2, A5): one phone is Android (Chrome) and one is an iPhone (Safari), replacing "iPhones". Install, offline, sync and updates are checked on both at the end of every step.
- **Purchase history starts now, ahead of Smart groceries** (Step 1, Step 6): recorded at the moment of the tick, in the same transaction as the tick, using the time of the tap. A tick that loses to a later edit, a resent change, an item that was already ticked, clearing ticked items and deleting all record nothing. Unticking more than 5 minutes after a tick keeps the purchase, since the item was bought and is being put back on the list.
- **Step 2 split into 2a and 2b** (Part D): 2a is the dashboard, weather and prayer times; 2b is Google Calendar, later. The dashboard leaves out panels for steps not built yet instead of showing placeholders.
- **No daily reload of the dashboard** (Step 2a): it refreshes data and state in place and reloads only for a new build, because a reload blocks sound until someone taps. After any reload, the sound prompt and a "Sound off" mark show until a tap.
- **Moonsighting Committee calculation** (Step 2a): `adhan`'s built-in method differs from the published times, so Fajr always uses the seasonal Moonsighting Committee formula (adhan uses it only above 55° latitude and otherwise a fixed 18°), and adhan's extra +5 minutes on Dhuhr and +3 on Maghrib are removed. With Hanafi Asr and general shafaq for Isha this matches the published times for central Auckland within one minute on every day of 2026. Reference: the Aladhan API's "Moonsighting Committee Worldwide (Moonsighting.com)" method (method 15, school 1, shafaq general), fetched 2026-12-13 and kept as a test fixture; moonsighting.com publishes no timetable that could be fetched.
- **Household settings are a flat map synced like the lists** (C4, C5): stored in `household.settings` with a last-writer-wins clock per setting, sent to every device including the dashboard, changeable only by the adults. The home location lives there (coordinates and a short label, no street address), not in separate columns. Plane, quiet-hours and saved-place settings arrive with their steps.
- **Night look** (Step 2a): its start is a setting, default 10 pm; it ends at Fajr. The azan still plays at night.
- **One azan recording, with volume, short version, test and previews** (Step 2a, added 2026-12-13): no separate Fajr recording. "Test azan now" and the look preview are sent as household settings, so they reach the kitchen screen through the normal sync; the test plays once within a minute of being asked for, and a preview can never last more than about 10 minutes.

- **Calendar is per adult, not one shared calendar** (Step 2b, changed 2026-12-14): each adult connects their own Google accounts and ICS links, all merged into one view, rather than one calendar chosen by a variable. There is no `GOOGLE_CALENDAR_ID`.
- **Calendar refresh reads the whole window** (Step 2b): instead of Google's sync tokens, each refresh reads 14 days back to 56 days ahead, at most every 5 minutes for Google and 30 for ICS links, and only when a device asks for events (no timer). It is simpler, handles removed events without extra bookkeeping, and is a few requests per household. A change made in the app is written to the cache at once.
- **Busy also hides the place** (Step 2b): a Busy event keeps only its times. Declined events can't be detected in ICS links, so they show there.

- **Keeping the app out of search engines** (added 2026-12-14): the requirement is the `X-Robots-Tag: noindex` header on every response and the `noindex` robots meta tag on every page, not robots.txt. Cloudflare manages robots.txt for the whole zone, and a crawler must be able to fetch a page to see its noindex. The app's own robots.txt is left as it is but is not relied on or tested.
- **Redirects use `APP_URL`** (added 2026-12-14): a route handler behind Railway's proxy sees its own address as `http://localhost:8080`, so no redirect may be built from the request's URL. `appAddress` (`src/server/app-url.ts`) builds every one.
- **Task due times** (added 2026-12-14): optional, local time on the due date, stored as "HH:MM" text with a database check; cleared with the date. A task with a date and no time is due by the end of that day and overdue from the next day; with a time, overdue once it passes. Quick add sets the time when a sentence gives one, in Auckland time; a time with no day means today if it is still to come, otherwise tomorrow.
- **Dashboard layout with calendars** (added 2026-12-14): Coming up wide and full height beside a narrower Tasks-over-Groceries column, three items each. Words are never broken across lines anywhere on the dashboard, and truncated text ends after the last whole word that fits, with an ellipsis (`WordClamp`). Grocery names keep to one line; task titles may take two, from the top row down, while three tasks still fit (changed 2026-12-14).
- **iPhone widget** (added 2026-12-14): built with Scriptable rather than a native app. It reads one feed with a personal widget key, separate from sign-in: a key opens only the feed, and a session opens everything except the feed. In guest mode the widget keeps showing, because it is the adult's own phone (the guest-mode test now has an "adult's own" category for this). Taps open the app in Safari, not the installed app, because iOS gives widget links to Safari; each adult signs in to Safari once. `/?tab=` (prayer, calendar, tasks, groceries, settings) opens a phone tab and is kept through sign-in.
- **On my way home** (added 2026-12-14): a trip ends by itself 10 minutes after its arrival time, with the welcome; with no arrival time it ends after 2 hours with no welcome, and its car creeps along without arriving. Starting a new trip replaces the adult's open one. The Android shortcut starts a trip straight away (no confirm), and the adult can cancel from the trip card; if the phone is signed out, the shortcut opens sign-in and no trip starts. At most 20 trips an hour per adult, which also caps the Routes API cost. Announcements are dropped, not delayed, in quiet hours (default 10 pm to 7 am), in guest mode (unless "silent in guest mode" is off) and after 10 minutes of waiting. One cut off by the azan is said again afterwards. A test plays whatever the settings say. The adults' phones see trips in guest mode; the kitchen screen gets none. Pushes go to every phone the other adult turned on, through Google's or Apple's push service (encrypted; a first name and a time). Face photos are cropped on the phone to a 256-pixel JPEG (no location or camera data), stored in the database, and served only to the household's devices, never to the kitchen screen in guest mode. Default cars follow account order: the first adult a greenish-grey coupe, the second a blue SUV. The cars are fixed (2026-12-15, at the owner's request): the two pictures the owner supplied are built in, with no car upload, no drawn cars and no car style, body or colour settings; the only car setting is which of the two is yours. Face photos stay uploadable: a circular crop on the phone (drag, pinch or slider to zoom) makes a 256-pixel JPEG and only that is sent and stored. Adults are listed by account creation, then username, so the order never changes.

### Ideas (not approved)

- Grocery aisles, grouped in the list: items appear at once, are sorted into an aisle in the background, and each item's aisle is remembered so a repeat never calls the model (the `category` column exists).
  - *As built (branch `aisles`):* 14 fixed aisles in New Zealand walking order (`src/shared/aisles.ts`). When an item is saved, its aisle comes from the household's memory (`grocery_aisle`) or a built-in list of common items, so most items arrive already placed. Anything else is sorted after the reply (`after()` in `/api/sync`) by one model call per batch of up to 25 names, sending the names only; each answer is remembered, so a repeat never asks again. Choosing an aisle in the edit sheet is remembered as the household's own and is never replaced by the model. After a model failure the household waits 10 minutes before asking again; with no `LLM_API_KEY` unknown items simply stay at the top of the list, unsorted. The phone list shows unsorted items first, then each aisle under its heading; the kitchen screen keeps one list. Settings, Groceries, "Group by aisle" (on by default) turns it all off, including every model call.
- A QR code on the phone for dashboard pairing instead of typing six digits.

### Annoyances noticed in real use

- Chrome (and possibly Safari) warned that the Railway address is dangerous. The app moved to a custom domain on 2026-12-14, which should fix it.
- **Google Routes budget** (added 2026-12-15): the Routes key has a daily cap of 100 requests. Every Google call claims a slot first, in one database statement, from a count per Google quota day (Google resets at midnight Pacific time, 9 pm in Auckland in summer). Leave now may claim while the day's total is under 60; On my way home while under 100, so it always has at least 40. Both numbers can be changed with `ROUTES_DAILY_CAP` and `ROUTES_TRIP_RESERVE`. Leave now asks only about events starting within 3 hours, and keeps each answer 30 minutes, or 10 in the event's last hour; a failed or refused answer is kept as long, so it is not retried at every request. When the leave-now share is spent, leave-by lines just do not show until 9 pm. The stand-in costs nothing and is not counted. The count holds numbers only, and the log line is the day and the counts.
