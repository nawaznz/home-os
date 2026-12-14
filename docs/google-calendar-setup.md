# Google Calendar setup (for Step 2b)

This guide gets Google ready for Step 2b. In Step 2b, each adult connects their own Google accounts to Home OS, picks which calendars to show, and the phones and kitchen screen show one merged view. The app doesn't use any of this yet. Once you've done these steps and added the variables to Railway, Step 2b can be built and tested straight away.

It takes about 20 minutes, done once by one adult. You don't need billing, because the Calendar API is free at this size.

Google renames console menus from time to time. If a label below doesn't match what you see exactly, look for the nearest equivalent. The order of the steps stays the same.

## How it works

- **One Google Cloud project and one OAuth client for the whole household.** Every Google account connects through it. You create it once, from any personal Gmail account.
- **Each adult connects their own accounts, in Settings on their own phone.** Connect as many as you like (for example a personal Gmail and a work Google Workspace account), and for each account choose which calendars to show. Nobody can see or change anyone else's connections.
- **Your existing shared family calendar stays as it is.** Don't create a new calendar. The family calendar already shows in both adults' personal accounts. In Step 2b you mark it as the family calendar in Home OS, and each event shows once, even though both accounts can see it.
- **Fallback for a blocked account:** if a Workspace admin won't let Home OS connect, add that calendar with its private read-only ICS link instead (step 8). That shows the events but can't add new ones.

## Before you start

- **Know the app's final web address.** Google only sends people back to addresses you list in step 5. If you later move from the `up.railway.app` address to your own domain, add the new address in step 5 at the same time as you change `APP_URL`.
- **List every Google account that will connect.** For this household that is three accounts:
  - your personal Gmail
  - your work Google Workspace account
  - the other adult's personal Gmail

## 1. Create a Google Cloud project

1. Open [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate) signed in to **your personal Gmail**, not the work account. A project made inside a work account belongs to your employer's organisation.
2. **Project name**: `Home OS`. Leave **Location** as **No organization**, which is normal for a personal Gmail account.
3. Click **Create** and wait a minute. Then check the project picker at the top of the page shows **Home OS**.

## 2. Turn on the Google Calendar API

1. Open the menu (☰), then **APIs & Services**, then **Library**.
2. Search for `Google Calendar API`, open it and click **Enable**.

## 3. Set up the consent screen ("Google Auth platform")

This is the page each person sees when they connect an account to Home OS.

1. Open the menu (☰), then **Google Auth platform**, then **Branding**. If you see "Google Auth platform not configured yet", click **Get started**.
2. **App information**: App name `Home OS`. For **User support email**, choose your own address. Click **Next**.
3. **Audience**: choose **External**. Personal Gmail accounts can't use Internal, and your work account isn't part of this project's organisation either. Click **Next**.
4. **Contact information**: your email. Click **Next**.
5. Tick **I agree to the Google API Services: User Data Policy**, then click **Continue** and **Create**.

## 4. Add the scopes

Go to **Data Access** and click **Add or remove scopes**. Tick these four, then click **Update** and **Save**:

| Scope | Shown by Google as | Why Home OS needs it |
|---|---|---|
| `openid` | Associate you with your personal info on Google | Identifies which account connected. |
| `.../auth/userinfo.email` | See your primary Google Account email address | Settings shows each connection by its address. |
| `.../auth/calendar.calendarlist.readonly` | See the list of Google calendars you're subscribed to | Lists your calendars so you can choose which to show. |
| `.../auth/calendar.events` | View and edit events on all your calendars | Reads events from the calendars you choose, and adds events to your default calendar. Needed for shared calendars too, such as the family calendar. |

Home OS never creates or deletes calendars, never changes sharing, and never reads your Gmail.

The first two scopes are basic, and the last two are "sensitive". Sensitive scopes are why Google warns that the app is unverified (step 6). Verification is for public apps and you don't need it for a household.

## 5. Create the OAuth client

1. Go to **Google Auth platform**, then **Clients**, then **Create client**.
2. **Application type**: **Web application**. **Name**: `Home OS server`.
3. Leave **Authorized JavaScript origins** empty. All calendar calls happen on the server.
4. Under **Authorized redirect URIs**, click **Add URI** twice and enter:
   - `https://YOUR-APP-ADDRESS/api/calendar/callback`, using exactly the same address as `APP_URL` on Railway (for example `https://home.example.nz/api/calendar/callback`)
   - `http://localhost:3100/api/calendar/callback`, for local development. The app runs locally on port 3100, which is the address in your `.env.local` `APP_URL`, because port 3000 is often taken by another project on this machine. Start it with `PORT=3100 npm run dev`.
5. Leave any agent-related checkbox unticked. Click **Create**.
6. **Copy the Client ID and the Client secret straight away**, or click **Download JSON**. Google may not show the secret again. If you lose it, open the client, add a new secret, and delete the old one.
7. Keep the **Client ID** somewhere handy. You'll need it again if your work admin has to allow the app (step 7). The Client ID isn't secret.

Keep the **secret** out of chat, email and git. It goes only into Railway (step 9) and your local `.env.local`.

## 6. Add the test users and publish

Go to **Audience**:

1. Under **Test users**, click **Add users** and add all three accounts:
   - your personal Gmail
   - your work Workspace address
   - the other adult's personal Gmail

   Click **Save**. This matters only while the app is in Testing, but it keeps a record of who should connect, and it lets you test before publishing.
2. Under **Publishing status**, click **Publish app** and confirm, so the status reads **In production**. This step matters: while an app is in **Testing**, Google ends every connection after 7 days, and each account would have to reconnect each week. In production a connection lasts until it's revoked, or until it goes unused for six months.

When each person connects, Google shows a "Google hasn't verified this app" warning. That's expected for a private app. Click **Advanced**, then **Go to Home OS (unsafe)**, then tick the calendar permissions and continue. Only the accounts you choose ever connect.

## 7. If your work account is blocked

Workspace admins can stop staff connecting outside apps, or block unverified ones. When you connect your work account, you'll see one of these:

- **"Access blocked: [your organisation] has not given you access to this app"** or **Error 400: admin_policy_enforced**: the admin only lets trusted apps in.
- **"This app is blocked"**: the admin blocks apps that ask for sensitive scopes.
- **Connection works**: nothing to do.

If it's blocked, ask your Workspace admin to allow Home OS by its Client ID. Send them this (the Client ID isn't secret):

> Please allow a personal OAuth app for my account only. In the Admin console: **Security** > **Access and data control** > **API controls** > **Manage Third-Party App Access** > **Configure new app** (or **Add app** > **OAuth App Name Or Client ID**). Search for the Client ID `PASTE-CLIENT-ID-HERE.apps.googleusercontent.com`, select it, choose my organisational unit or just my account, and set access to **Trusted** (or **Limited**, allowing the Google Calendar scopes). It asks only for calendar list (read-only) and calendar events.

The change can take a few hours to reach your account. If the admin says no, use the ICS link in step 8 for the work calendar.

## 8. Getting a private ICS link (fallback)

An ICS link lets Home OS read a calendar without signing in. It's read-only, so Home OS shows the events but can't add any, and changes can take up to a few hours to appear (Google refreshes the link itself on its own schedule).

**From Google Calendar** (works for personal and Workspace accounts, unless the admin has turned it off):

1. Open [calendar.google.com](https://calendar.google.com) on a computer, signed in to the account that has the calendar.
2. In the left sidebar, hover over the calendar, click the three dots and choose **Settings and sharing**.
3. Scroll to **Integrate calendar** and copy **Secret address in iCal format**. It ends in `/basic.ics`. Use the *secret* address, not the public one: the public address works only if the calendar is made public, and it shouldn't be.
4. In Home OS (Step 2b), go to Settings, Calendars, **Add by link**, and paste it.

If **Secret address in iCal format** isn't there, your Workspace admin has turned it off. Ask them to allow it, or to allow the app (step 7).

**From Outlook or Microsoft 365**, if a work calendar ever lives there: Outlook on the web > **Settings** > **Calendar** > **Shared calendars** > **Publish a calendar**. Choose the calendar and **Can view all details** (or **Can view when I'm busy**), click **Publish**, and copy the **ICS** link.

Treat an ICS link like a password: anyone who has it can read that calendar. Home OS stores it encrypted, the same as a Google connection. If a link leaks, use **Reset** next to the secret address in Google Calendar. The old link stops working, and you paste the new one into Home OS.

## 9. Add the variables to Railway

In Railway, open the Home OS service, then **Variables**, and add:

| Variable | Value | Notes |
|---|---|---|
| `GOOGLE_CLIENT_ID` | The Client ID from step 5 | Ends in `.apps.googleusercontent.com`. |
| `GOOGLE_CLIENT_SECRET` | The Client secret from step 5 | Secret. |
| `CALENDAR_TOKEN_KEY` | A random 32-byte key, base64 | Encrypts stored Google connections and ICS links in the database. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Secret. If it changes, everyone has to reconnect. |

There's no calendar ID variable. Calendars are chosen in the app by each adult, and the family calendar is marked there too. If you added `GOOGLE_CALENDAR_ID` from an earlier version of this guide, delete it.

The redirect address is built from the existing `APP_URL`, so `APP_URL` must match the address you entered in step 5 exactly, including `https://` and with no trailing slash.

For local development, put the same three names in `.env.local`. You can use the same client, because the `localhost:3100` redirect is already listed. `.env.example` lists the names with empty values.

## 10. What to send me

- Reply "Calendar set up" once the variables are on Railway. Don't paste any of the values.
- Tell me whether your work account connected, was blocked, or is waiting for the admin. Without that, I'll build and test with the personal accounts first.

## Later: Routes API key (Step 3, leave now)

Not needed yet. When leave-now is built, the same project will need the **Routes API** enabled and an API key restricted to it. That will have its own short guide.

## If something goes wrong later

- **"redirect_uri_mismatch"** when connecting: the address in step 5 doesn't exactly match `APP_URL` plus `/api/calendar/callback`. Locally it must be `http://localhost:3100/api/calendar/callback`, with the app started on port 3100. Fix it in **Clients** and wait a few minutes.
- **"Access blocked: Home OS has not completed the Google verification process"**: the app is still in Testing and that account isn't a test user. Add it (step 6.1), or publish the app (step 6.2).
- **"[organisation] has not given you access"** or **admin_policy_enforced**: a Workspace admin block (step 7).
- **A connection stops updating after a week**: the app is still in Testing (step 6.2).
- **Revoking access**: disconnect in Home OS Settings, which deletes the stored connection and its cached events. To revoke on Google's side too, remove Home OS at [myaccount.google.com/permissions](https://myaccount.google.com/permissions), signed in to that account.
