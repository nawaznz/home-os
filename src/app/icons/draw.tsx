import { ImageResponse } from "next/og";

/** The app icon: a simple house on the accent colour. Flat, no text, safe inside a maskable crop. */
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
          background: "#2f6f62",
        }}
      >
        <svg width={house} height={house} viewBox="0 0 64 64">
          <path d="M32 8 L58 30 L52 30 L52 56 L12 56 L12 30 L6 30 Z" fill="#f6f3ec" />
          <rect x="26" y="38" width="12" height="18" rx="2" fill="#2f6f62" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
