import { Icon } from "@/components/Icon";
import { binsText, type BinNotice } from "@/shared/bins";
import { nzHoliday } from "@/shared/nz-holidays";
import { addDaysToDate } from "@/shared/time";
import { describeWeather, type WeatherDay } from "@/shared/weather";
import styles from "./bins.module.css";
import { shortDate } from "./parts";

/**
 * The bin reminder: from 4 pm the day before a collection, and until 9 am on
 * the day. In a week when a public holiday moves the collection a day later,
 * it says so all week, so nobody puts the bins out on the usual night.
 */
export function BinsCard({ notice, large = false }: { notice: BinNotice; large?: boolean }) {
  const weekday = (day: string) => shortDate(day, { weekday: "long" });
  const usual = addDaysToDate(notice.day, -1);
  const holiday = notice.moved ? nzHoliday(usual) : null;
  const reason = holiday ? `a day later for ${holiday}` : "a day later this week";
  // A moved week names the new day in the pill, where "Tonight" and "Today" usually go.
  const pill = notice.when === "tonight" ? "Tonight" : notice.when === "today" ? "Today" : weekday(notice.day);
  const when =
    notice.when === "tonight"
      ? `Put them out tonight for ${weekday(notice.day)} morning${notice.moved ? `, ${reason}` : ""}`
      : notice.when === "today"
        ? `Collected this morning${notice.moved ? `, ${reason}` : ""}`
        : `Collected ${weekday(notice.day)}, ${reason}. Put them out ${weekday(usual)} night.`;
  return (
    <section className={large ? styles.cardLarge : styles.card} aria-label="Bins">
      <span className={styles.top}>
        <span className={styles.kicker}>
          <Icon name="recycling" size={large ? 26 : 22} />
          Bin day
        </span>
        <span className={styles.pill}>{pill}</span>
      </span>
      <span className={styles.what}>{binsText(notice.kinds)}</span>
      <span className={styles.when}>{when}</span>
    </section>
  );
}

/** Today's weather for the morning brief. */
export function TodayCard({ today, label }: { today: WeatherDay; label?: string }) {
  const desc = describeWeather(today.code);
  return (
    <section className={styles.today} aria-label="Today's weather">
      <span className={styles.kicker}>Today</span>
      <span className={styles.todayRow}>
        <Icon name={desc.icon} size={44} />
        <span className={styles.todayHigh}>{today.high}°</span>
        <span className={styles.todayLow}>{today.low}°</span>
      </span>
      <span className={styles.when}>
        {label ?? desc.label}
        {today.rainChance !== null && ` · ${today.rainChance}% chance of rain`}
      </span>
    </section>
  );
}
