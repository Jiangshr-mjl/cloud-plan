"use client";
import { useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
};
const serverSnapshot = () => "";
export function useStoredValue(key: string) {
  return useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
  }, serverSnapshot);
}
const noSubscription = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(noSubscription, () => true, () => false);
}
