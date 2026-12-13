import { PhoneApp } from "../PhoneApp";

/** Prayer times is the phone app's third tab; this address opens the app on it. */
export default function PrayerPage() {
  return <PhoneApp initialTab="prayer" />;
}
