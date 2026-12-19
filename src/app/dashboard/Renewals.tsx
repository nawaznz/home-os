import { Icon } from "@/components/Icon";
import { countdownText, isOverdue, type Renewal } from "@/shared/renewals";
import styles from "./dashboard.module.css";

/**
 * The top of the Tasks card: renewals due within a week or overdue, at most
 * two, most urgent first (`kitchenRenewals`). Nothing at all when none is due.
 * The kitchen screen gets no renewals in guest mode, so this is empty then.
 */
export function RenewalsStrip({ due, day }: { due: Renewal[]; day: string }) {
  if (due.length === 0) return null;
  return (
    <ul className={styles.renewals} aria-label="Renewals due">
      {due.map((r, i) => {
        const late = isOverdue(r.dueOn, day);
        return (
          <li key={r.id} className={late ? styles.renewalLate : styles.renewal}>
            <Icon name={late ? "error" : "event_repeat"} size={16} />
            <span className={styles.renewalName}>{r.name}</span>
            {/* Shown only when the card is too short for both lines and a task (see .tasksPanel). */}
            {i === 0 && due.length > 1 && <span className={styles.renewalMore}>+{due.length - 1} more</span>}
            <span className={styles.renewalWhen}>{countdownText(r.dueOn, day)}</span>
          </li>
        );
      })}
    </ul>
  );
}
