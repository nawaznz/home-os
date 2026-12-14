import type { Metadata } from "next";
import { HomeMark } from "@/components/HomeMark";
import styles from "../auth.module.css";
import privacy from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy",
  robots: { index: false, follow: false },
};

/**
 * The privacy notice linked from Google's consent screen. Public (no sign-in)
 * and never indexed. It names no one and gives no household details.
 */
export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <article className={`${styles.columnWide} ${privacy.text}`}>
        <div className={styles.brand}>
          <span className={styles.mark}>
            <HomeMark size={28} />
          </span>
          <h1 className={styles.title}>Privacy</h1>
          <p className={styles.subtitle}>Home OS · last updated 14 December 2026</p>
        </div>

        <section>
          <h2>Who this app is for</h2>
          <p>
            Home OS is a private app for one household. Only the two adults who live there can sign in, plus a paired
            screen in their kitchen. There is no public sign-up, and it is not offered to anyone else.
          </p>
        </section>

        <section>
          <h2>What it does with Google Calendar</h2>
          <p>
            When one of the two adults connects their Google account, the app reads the list of their calendars and the
            events in the calendars they choose. It shows those events to the household: on their phones, on the kitchen
            screen and in the morning summary. When they add or change an event in the app, it writes that event to
            their Google Calendar.
          </p>
          <p>
            Calendar data is used only to show and update the household&apos;s own calendar. It is never sold, never
            shared with anyone outside the household, never used for advertising, and never sent to an AI model. The
            app has no analytics and no ads.
          </p>
          <p>
            Home OS&apos;s use and transfer of information received from Google APIs adheres to the{" "}
            <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noreferrer">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
        </section>

        <section>
          <h2>What is stored</h2>
          <ul>
            <li>The Google account&apos;s email address, to tell connected accounts apart.</li>
            <li>A token from Google, stored encrypted, so the app can refresh the calendar.</li>
            <li>
              A copy of events from two weeks ago to eight weeks ahead, so the screens load quickly. It is refreshed
              from Google every few minutes.
            </li>
          </ul>
          <p>
            Event titles and details are never written to the app&apos;s logs. Data is kept on the app&apos;s hosting
            provider and is not copied anywhere else.
          </p>
        </section>

        <section>
          <h2>How to disconnect</h2>
          <p>
            In the app, open Settings, go to Calendars, and choose Disconnect next to the account. The app tells Google
            to cancel its access and deletes that account&apos;s token and stored events straight away.
          </p>
          <p>
            You can also remove access from your Google account at any time: go to{" "}
            <a href="https://myaccount.google.com/connections" rel="noreferrer">
              myaccount.google.com/connections
            </a>
            , choose Home OS and remove its access. The app then stops reading that account&apos;s calendars.
          </p>
        </section>

        <section>
          <h2>Questions</h2>
          <p>Questions about this app go to the household member who runs it.</p>
        </section>
      </article>
    </main>
  );
}
