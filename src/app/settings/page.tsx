import { PhoneApp } from "../PhoneApp";

/** Settings is the phone app's third tab; this address opens the app on it. */
export default function SettingsPage() {
  return <PhoneApp initialTab="settings" />;
}
