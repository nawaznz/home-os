import { ImageResponse } from "next/og";

/** The app icon: a simple house on the primary cobalt. Flat, no text, safe inside a maskable crop. */
export function iconResponse(size: number) {
  const house = size * 0.5;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#014ae5",
        }}
      >
        <svg width={house} height={house} viewBox="0 0 64 64">
          <path d="M32 8 L58 30 L52 30 L52 56 L12 56 L12 30 L6 30 Z" fill="#ffffff" />
          <rect x="26" y="38" width="12" height="18" rx="2" fill="#014ae5" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}

/** The "On my way home" shortcut's icon (Android): a small car on the same cobalt. */
export function shortcutCarResponse(size: number) {
  const car = size * 0.66;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#014ae5",
          borderRadius: "50%",
        }}
      >
        <svg width={car} height={car} viewBox="0 0 64 64">
          <path d="M8 40 Q8 30 16 28 L22 18 Q24 15 28 15 L40 15 Q44 15 46 18 L52 28 Q58 30 58 40 L58 44 L8 44 Z" fill="#ffffff" />
          <circle cx="20" cy="45" r="6" fill="#ffffff" stroke="#014ae5" strokeWidth="3" />
          <circle cx="46" cy="45" r="6" fill="#ffffff" stroke="#014ae5" strokeWidth="3" />
          <rect x="25" y="20" width="16" height="8" rx="2" fill="#014ae5" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
