/**
 * Sent with every response (next.config.ts). The app loads nothing from other
 * sites (fonts, icons and the azan are bundled; weather and planes come through
 * the server), so the content policy allows only this origin. Next.js puts
 * small inline scripts and styles in each page, hence 'unsafe-inline';
 * development also needs eval and a websocket for fast refresh.
 */
export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  const contentPolicy = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self' data: blob:", // data: is the silent clip that unlocks sound on the kitchen screen
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return [
    // A private household app: never indexed, on any path.
    { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
    { key: "Content-Security-Policy", value: contentPolicy },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    // Location is asked for only to set the home location in Settings.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)" },
    // HTTPS only, for two years. Railway serves HTTPS; local development is plain http.
    ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
  ];
}
