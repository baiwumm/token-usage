"use client";

// Format preference store (zustand + persist). Owns the localStorage
// round-trip; writes go to a single JSON key.

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

import {
  DEFAULT_FORMAT_PREFERENCES,
  sanitizePreferences,
  type FormatPreferences,
} from "@/lib/format/core";

const STORAGE_KEY = "token-usage.format-preferences";

interface PersistedFormatState {
  preferences: FormatPreferences;
}

interface FormatPreferenceState {
  preferences: FormatPreferences;
  setPreference: <K extends keyof FormatPreferences>(
    key: K,
    value: FormatPreferences[K],
  ) => void;
  resetPreferences: () => void;
}

export const useFormatPreferenceStore = create<FormatPreferenceState>()(
  persist(
    (set) => ({
      preferences: DEFAULT_FORMAT_PREFERENCES,
      setPreference: (key, value) =>
        set((state) => ({
          preferences: sanitizePreferences({
            ...state.preferences,
            [key]: value,
          }),
        })),
      resetPreferences: () => set({ preferences: DEFAULT_FORMAT_PREFERENCES }),
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => window.localStorage),
      version: 4,
      partialize: (state) => ({ preferences: state.preferences }),
      // v2 adds preferences.font; v3 adds preferences.dateFormat; v4 flips the
      // token-display default compact → full and clears the stored value so
      // existing installs fall back to the new default instead of keeping the
      // old one.
      migrate: (persisted) => {
        const state = persisted as Partial<PersistedFormatState> | undefined;

        return {
          preferences: sanitizePreferences({
            ...state?.preferences,
            tokenDisplay: undefined,
          }),
        } satisfies PersistedFormatState;
      },
    },
  ),
);
