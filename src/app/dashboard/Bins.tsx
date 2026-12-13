import { Icon } from "@/components/Icon";
import { binsText, type BinNotice } from "@/shared/bins";
import { describeWeather, type WeatherDay } from "@/shared/weather";
import styles from "./bins.module.css";
import { shortDate } from "./parts";

/** The bin reminder: from 4 pm the day before a collection, and until 9 am on the day. */
export function BinsCard({ notice, large = false }: { notice: BinNotice; large?: boolean }) {
  const tonight = notice.when === "tonight";
  return (
    <section className={large ? styles.cardLarge : styles.card} aria-label="Bins">
      <span className={styles.top}>
        <span className={styles.kicker}>
          <Icon name="recycling" size={large ? 26 : 22} />
          Bin day
        </span>
        <span className={styles.pill}>{tonight ? "Tonight" : "Today"}</span>
      </span>
      <span className={styles.what}>{binsText(notice.kinds)}</span>
      <span className={styles.when}>
        {tonight ? `Put them out tonight for ${shortDate(notice.day, { weekday: "long" })} morning` : "Collected this morning"}
      </span>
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
