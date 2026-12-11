"use client";
import { createContext, useContext, useEffect, useId } from "react";

export const SettingsEdits = createContext<
  ((key: string, edited: boolean) => void) | null
>(null);

export function useSettingsEdits(edited: boolean) {
  const register = useContext(SettingsEdits);
  const key = useId();
  useEffect(() => {
    register?.(key, edited);
    return () => register?.(key, false);
  }, [register, key, edited]);
}
