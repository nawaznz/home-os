# Home OS — Structural Decisions & UX Reasoning

## 1. Two Devices, Two Jobs (Same Live-Synced Data)
- **iPhone PWA (Capture & Act):** Used one-handed in a Woolworths aisle or in the car before pulling out. Every primary control—**Quick Add**, **4-tab navigation**, and **48px-tall grocery rows**—lives in the lower thumb zone or is reachable with a single thumb tap.
- **iPad mini 8.3" Stand (Ambient Glanceability):** Sits plugged in on a kitchen bench and is glanced at from 2–3 metres away far more often than it is tapped. It uses an **Editorial Morning Paper** layout with large `Fraunces` display typography (`56px` clock, `40px` greetings), high-contrast `JetBrains Mono` leave-by countdowns, and zero scrolling.

## 2. Phone Navigation: 4 Tabs + Persistent Quick Add Dock
- **Groceries, Tasks, Calendar, Inbox** sit in a fixed 4-tab bottom bar because they map cleanly to the four mental modes of running a home (*buying, doing, going, triaging*).
- **Quick Add floats directly above the tab bar** across every screen so a messy thought (`"milk, eggs, dentist Friday 2pm, call plumber"`) never requires switching tabs first. Confirming or undoing happens in an inline bottom sheet so the user never loses their place.

## 3. Speed & Simplicity for Both Adults
- **Groceries first:** Opening the app on the phone lands on Groceries (or the active supermarket aisle) with instant tap-to-tick rows grouped by store section (Produce, Dairy & Fridge, Pantry). No quantities modal or mandatory categories—just type and enter.
- **Partner attribution without clutter:** Tasks use three plain-spoken chips (**Mine**, **Yours**, **Ours**) rather than complex assignee dropdowns. When Sam adds an item on his phone, Maia's screen highlights it briefly with a calm `"Sam just added..."` pill so changes never feel mysterious.

## 4. Time-of-Day Rhythm on the Tablet
- **Morning (6:00–11:00 am):** Shows the **Morning Brief**—merged schedule, leave-by times, Auckland weather, open tasks, and **Bin Day** (Red/Yellow council bins).
- **Daytime (11:00 am–6:00 pm):** Promotes **Leave Now** with live Auckland traffic driving time to the top hero slot, alongside live grocery count and **What's On** local community picks.
- **Evening (6:00 pm+):** Automatically shifts to **warm low-glare dark mode** (`#141310`), dims the clock, previews tomorrow morning's first event, and transitions into the **Idle Family Photo Frame** after 15 minutes of inactivity.

## 5. Room Left for Future Features
- **Voice wake word (`"Hey Home"`):** Reserved as a quiet status pill in the tablet's top-right header.
- **Camera receipt/pantry scan:** Reserved as a subtle camera icon inside the phone's Quick Add bar.
- **Idle family photos:** Previewed in the tablet's Evening wind-down card before taking over full-screen when idle.

## 6. Prayer Times, Azan & Ramadan
- **Always-visible Prayer Strip on Tablet:** All five daily prayers (`Fajr`, `Dhuhr` / `Jumu'ah` on Fridays, `Asr`, `Maghrib`, `Isha`), the Hijri date, and a live countdown to the next prayer sit in a dedicated horizontal strip right below the tablet header so they are readable from across the kitchen without displacing the morning brief or leave-now card.
- **Granular Azan Controls:** A short azan on the tablet can be toggled globally or per prayer (for example, muting `Fajr` and `Isha` while keeping `Dhuhr`, `Asr`, and `Maghrib` audible) from the phone's Prayer & Ramadan screen.
- **Ramadan Shift & Moon-Sighting Nudge:** During Ramadan, the tablet's primary hero shifts to the active fast (`Suhoor end` / `Iftar` countdown and day of the month), while `−1d / +1d` nudges let the family align Ramadan and Eid dates to local Auckland moon sightings in one tap.

## 7. Planes Overhead (Playful Ambient Detail)
- **Quiet sky band:** When an aircraft passes near Grey Lynn, a small plane rotated to its real compass heading glides across a dedicated top sky band with a concise pill (`Airline · Aircraft · Origin → Destination`). It never overlaps the clock, prayer strip, or Leave Now card, and reveals altitude, speed, and flight number only when tapped.
