/** The house from the app icon, in the current text colour. */
export function HomeMark({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden focusable="false">
      <path d="M32 8 L58 30 L52 30 L52 56 L12 56 L12 30 L6 30 Z" fill="currentColor" />
      <rect x="26" y="38" width="12" height="18" rx="2" fill="var(--colour-primary)" />
    </svg>
  );
}
