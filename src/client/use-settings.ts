"use client";

import { resolveSettings, type SettingValues, type SettingsPatch } from "@/shared/settings";
import { useSync } from "./sync/react";

/** The household's settings (defaults filled in) and a way for an adult to change them. */
export function useSettings(): { settings: SettingValues; update: (patch: SettingsPatch) => void; canEdit: boolean } {
  const { view, viewer, mutate } = useSync();
  return {
    settings: resolveSettings(view.settings),
    update: (patch) => mutate({ type: "settings.update", patch }),
    canEdit: viewer?.kind === "user",
  };
}
