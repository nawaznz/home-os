# Stitch design export (reference only)

Unzipped from `stitch_home_os_ux_system.zip` (exported 2026-12-13). The zip itself is not committed.

These files are **reference material**. Do not run them, link to them from the app, or copy their markup into `src/`. They load Tailwind, Google Fonts and icons from CDNs and use placeholder people (Sam, Maia), places and events. Never copy that sample content into the app, seed data or tests.

Every screen is a single HTML file (Tailwind via CDN, one shared config). There are no images or separate CSS files. The `notes/` folder holds Stitch's design-system and UX-reasoning write-ups. Where a note disagrees with the HTML, the HTML values win.

| File | Original folder | Device | Shows | Spec step |
|---|---|---|---|---|
| `phone-groceries.html` | `phone_groceries_live_sync` | Phone | Grocery list grouped by aisle, "just added" sync pill, ticked items in "In the trolley", quick-add dock, 4-tab bar | 1 |
| `phone-tasks.html` | `phone_tasks` | Phone | Tasks with All / Mine / Yours / Ours filters, grouped Today and This week, repeating tasks, a nudge card | 1 (nudge card: 5) |
| `phone-quick-add-confirmation.html` | `phone_quick_add_confirmation` | Phone | Sheet sorting a mixed sentence into groceries, calendar and tasks, with Confirm and Undo | 1 (calendar row: 2) |
| `phone-empty-offline-states.html` | `phone_empty_offline_states` | Phone | Offline banner with a queued item; empty grocery list | 1 |
| `phone-first-time-setup.html` | `phone_first_time_setup` | Phone | Three-step household setup: names, suburb, pair devices, connect calendar | 0 (partly superseded), 2, 3 |
| `phone-calendar-leave-now.html` | `phone_calendar_leave_now` | Phone | Leave-now card, bin day, weather, prayer summary, today's agenda, What's on | 2, 3, 4 |
| `phone-prayer-times-ramadan.html` | `phone_prayer_times_azan_ramadan` | Phone | Next prayer, per-prayer azan toggles, Hijri and Eid date nudges | 2 |
| `phone-inbox.html` | `phone_inbox` | Phone | Suggestions from forwarded emails and photos, accept, edit or dismiss | 4 |
| `ipad-dashboard-morning.html` | `tablet_stand_morning_brief_7_35_am` | iPad | Morning brief: clock, weather, prayer strip, plane, bin day, first drive, today's plan, tasks, groceries | 2, 3 |
| `ipad-dashboard-daytime.html` | `tablet_stand_daytime_1_50_pm` | iPad | Daytime: Jumu'ah, prayer strip, plane with detail popover, leave now, later today, groceries, What's on | 2, 3, 4 |
| `ipad-dashboard-evening.html` | `tablet_stand_evening_8_45_pm` | iPad (dark) | Evening: bins done, tomorrow preview, idle photo frame placeholder | 2, 3, Later (photos) |
| `ipad-dashboard-ramadan.html` | `tablet_stand_ramadan_mode` | iPad | Ramadan: fast day, iftar countdown, suhoor, evening plans, iftar groceries, Eid estimate | 2 |
