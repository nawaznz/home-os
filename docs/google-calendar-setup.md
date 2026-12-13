# Google Calendar setup (for Step 2b)

This guide gets everything ready on Google's side so Step 2b can connect Home OS to the family calendar. Nothing in the app uses these settings yet. Once you have done these steps and added the variables to Railway, Step 2b can be built and tested straight away.

It takes about 20 minutes. Use the Google account that will own the shared calendar (one adult's personal Gmail). You do not need billing: the Calendar API is free at this size.

Google renames console menus from time to time. If a label below doesn't match what you see exactly, look for the nearest equivalent. The order of the steps stays the same.

## Before you start

- **Decide the app's final web address.** Google only sends people back to addresses you list in step 4. If you move from the `up.railway.app` address to your own domain later (recommended in the Status log), add the new address in step 4 at the same time as you change `APP_URL`.
- Have both adults' Gmail addresses to hand.

## 1. Create the shared "Home" calendar

1. Open [calendar.google.com](https://calendar.google.com) as the owning adult.
2. In the left sidebar, next to **Other calendars**, click **+** and then **Create new calendar**.
3. Name: `Home`. Time zone: **(GMT+13:00) New Zealand Time - Auckland**. Click **Create calendar**.
4. In the left sidebar, hover over **Home**, click the three dots and choose **Settings and sharing**.
5. Under **Share with specific people or groups**, click **+ Add people and groups**. Add the other adult's Gmail with the permission **Make changes and manage sharing**, then click **Send**.
6. Scroll down to **Integrate calendar** and copy the **Calendar ID**. It looks like `abc123…@group.calendar.google.com`. This becomes `GOOGLE_CALENDAR_ID` in step 6.

Leave **Make available to public** unticked.

## 2. Create a Google Cloud project

1. Open [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate) with the same Google account.
2. **Project name**: `Home OS`. Leave **Location** as **No organization**, which is normal for a personal Gmail account.
3. Click **Create** and wait a minute. Then check the project picker at the top of the page shows **Home OS**.

## 3. Turn on the Google Calendar API

1. Open the menu (☰), then **APIs & Services**, then **Library**.
2. Search for `Google Calendar API`, open it and click **Enable**.

## 4. Set up the consent screen ("Google Auth platform")

This is the page each adult sees once when they let Home OS use the calendar.

1. Open the menu (☰), then **Google Auth platform**, then **Branding**. If you see "Google Auth platform not configured yet", click **Get started**.
2. **App information**: App name `Home OS`; for **User support email**, choose your own address. Click **Next**.
3. **Audience**: choose **External** (personal Gmail accounts can't use Internal). Click **Next**.
4. **Contact information**: your email. Click **Next**.
5. Tick **I agree to the Google API Services: User Data Policy**, then click **Continue** and **Create**.
6. Go to **Data Access** and click **Add or remove scopes**. Filter for `calendar.events` and tick **…/auth/calendar.events** ("View and edit events on all your calendars"). Click **Update**, then **Save**. Home OS only needs to read and write events: it does not need to create calendars or change sharing.
7. Go to **Audience**. Under **Test users**, click **Add users**, add both adults' Gmail addresses and click **Save**. Strictly this only matters while the app is in Testing, but it does no harm and keeps a record of who should connect.
8. Still on **Audience**, under **Publishing status**, click **Publish app** and confirm, so the status reads **In production**. This step matters. While an app is in **Testing**, Google lets the connection lapse every 7 days and someone would have to reconnect each week. In production it lasts until revoked (or six months unused).

Because the app is not verified by Google (verification is for public apps and isn't needed for two people), Google will show a "Google hasn't verified this app" warning when each adult connects. That is expected for a private app: click **Advanced**, then **Go to Home OS (unsafe)**, then continue. Only accounts you choose ever connect, and Home OS asks only for calendar events.

## 5. Create the OAuth client

1. Go to **Google Auth platform**, then **Clients**, then **Create client**.
2. **Application type**: **Web application**. **Name**: `Home OS server`.
3. Leave **Authorized JavaScript origins** empty. All calendar calls happen on the server.
4. Under **Authorized redirect URIs**, click **Add URI** twice and enter:
   - `https://YOUR-APP-ADDRESS/api/calendar/callback`, using the same address as `APP_URL` on Railway (for example `https://home.example.nz/api/calendar/callback`)
   - `http://localhost:3000/api/calendar/callback`, for local development
5. Leave any agent-related checkbox unticked. Click **Create**.
6. **Copy the Client ID and the Client secret straight away**, or click **Download JSON**. Google may not show the secret again. If you lose it, open the client, add a new secret, and delete the old one.

Keep the secret out of chat, email and git. It goes only into Railway (step 6) and your local `.env.local`.

## 6. Add the variables to Railway

In Railway, open the Home OS service, then **Variables**, and add:

| Variable | Value | Notes |
|---|---|---|
| `GOOGLE_CLIENT_ID` | The Client ID from step 5 | Ends in `.apps.googleusercontent.com`. |
| `GOOGLE_CLIENT_SECRET` | The Client secret from step 5 | Secret. |
| `GOOGLE_CALENDAR_ID` | The Calendar ID from step 1 | Ends in `@group.calendar.google.com`. |
| `CALENDAR_TOKEN_KEY` | A random 32-byte key, base64 | Encrypts the stored calendar connection in the database. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Secret. If it changes, someone has to reconnect the calendar. |

No other new variables are needed. The redirect address is built from the existing `APP_URL`, so `APP_URL` must match the address you entered in step 5 exactly, including `https://` and with no trailing slash.

For local development, put the same four names in `.env.local`. You can use the same client, because the localhost redirect is already listed. `.env.example` lists the names with empty values.

## 7. What to send me

- Reply "Calendar set up" once the variables are on Railway. Don't paste any of the values.
- Tell me which adult's account owns the Home calendar. That adult connects first.

## Later: Routes API key (Step 3, leave now)

Not needed yet. When leave-now is built, the same project will need the **Routes API** enabled and an API key restricted to it. That will have its own short guide.

## If something goes wrong later

- **"redirect_uri_mismatch"** when connecting: the address in step 5 doesn't exactly match `APP_URL` plus `/api/calendar/callback`. Fix it in **Clients** and wait a few minutes.
- **"Access blocked: Home OS has not completed the Google verification process"**: the app is still in Testing and that person isn't a test user. Click **Publish app** (step 4.8).
- **The calendar stops updating after a week**: the app is still in Testing (step 4.8).
- **Revoking access**: each adult can remove Home OS at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
