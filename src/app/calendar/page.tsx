import { PhoneApp } from "../PhoneApp";

/** The calendar is a tab of the phone app; this address opens the app on it. */
export default function CalendarPage() {
  return <PhoneApp initialTab="calendar" />;
}
