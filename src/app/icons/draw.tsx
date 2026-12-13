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
