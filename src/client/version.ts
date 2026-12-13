/**
 * Keeping installed apps on the latest deploy.
 *
 * Every build has one id, baked into both the server and the pages it serves
 * (next.config.ts). The server reports its id in /api/health and in the first
 * message of the live stream. When a page sees a different id, it reloads at
 * the next safe moment: straight away if nobody is typing, otherwise when the
 * app is next brought to the front. Unsent changes are in IndexedDB, so a
 * reload loses nothing. The reload fetches fresh HTML (the service worker
 * fetches pages from the network first), which loads the new build's files.
 */

export const CLIENT_BUILD = process.env.APP_BUILD_ID ?? "unknown";

/** True when the server is running a different build from this page. */
export function isOtherBuild(serverBuild: string | null | undefined, clientBuild = CLIENT_BUILD): boolean {
  return typeof serverBuild === "string" && serverBuild.length > 0 && serverBuild !== clientBuild;
}

export async function fetchServerBuild(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl("/api/health", { cache: "no-store" });
    const body = (await res.json()) as { build?: string | null };
    return body.build ?? null;
  } catch {
    return null;
  }
}

let reloadArmed = false;

/** Someone is mid-edit: a text field has focus or an edit panel is open. */
function busy(): boolean {
  const el = document.activeElement;
  const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  return typing || document.querySelector("[role=dialog]") !== null;
}

export function reloadWhenSafe() {
  if (reloadArmed) return;
  reloadArmed = true;
  const tryReload = () => {
    if (document.visibilityState === "hidden" || !busy()) {
      window.location.reload();
      return true;
    }
    return false;
  };
  if (tryReload()) return;
  const onChange = () => {
    if (tryReload()) {
      document.removeEventListener("visibilitychange", onChange);
      document.removeEventListener("focusout", onFocusOut);
    }
  };
  const onFocusOut = () => setTimeout(onChange, 500);
  document.addEventListener("visibilitychange", onChange);
  document.addEventListener("focusout", onFocusOut);
}
