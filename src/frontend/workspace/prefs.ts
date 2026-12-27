"use client";
import { useCallback, useEffect, useState } from "react";

/** Theme lives in the key the Infrastructure Center already uses, so both workspaces share one choice. */
export const THEME_KEY = "itweb-infra-prefs-v1";
const SHELL_KEY = "itweb-workspace-shell-v1";

export type Theme = "light" | "dark" | "system";
export type ShellPrefs = { collapsed: boolean; favorites: string[]; quick: Record<string, string[]>; closedGroups: string[] };

function readJson<T extends object>(key: string): Partial<T> {
  if (typeof window === "undefined") return {};
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Partial<T>) : {};
  } catch {
    return {};
  }
}

function writeJson(key: string, value: object) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable */ }
}

export function usePrefersDark() {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

export function useShellPrefs() {
  const [prefs, setPrefs] = useState<ShellPrefs>(() => {
    const raw = readJson<ShellPrefs>(SHELL_KEY);
    return {
      collapsed: raw.collapsed === true,
      favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x) => typeof x === "string").slice(0, 30) : [],
      closedGroups: Array.isArray(raw.closedGroups) ? raw.closedGroups.filter((x) => typeof x === "string").slice(0, 40) : [],
      quick: Object.fromEntries(Object.entries(raw.quick && typeof raw.quick === "object" ? raw.quick : {}).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 12) : []])),
    };
  });
  const update = useCallback((patch: (cur: ShellPrefs) => ShellPrefs) => {
    setPrefs((cur) => {
      const next = patch(cur);
      writeJson(SHELL_KEY, next);
      return next;
    });
  }, []);
  return [prefs, update] as const;
}

export function useSharedTheme() {
  const [theme, setThemeState] = useState<Theme>(() => {
    const t = readJson<{ theme: Theme }>(THEME_KEY).theme;
    return t === "light" || t === "dark" ? t : "system";
  });
  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    writeJson(THEME_KEY, { ...readJson(THEME_KEY), theme: next });
  }, []);
  return [theme, setTheme] as const;
}
