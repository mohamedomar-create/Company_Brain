/** Phase 4: light/dark. "system" follows the phone; the switch cycles system → light → dark. */
export const THEME_COOKIE = "cb_theme";
export type Theme = "system" | "light" | "dark";
export function parseTheme(v: string | undefined | null): Theme {
  return v === "light" || v === "dark" ? v : "system";
}
export function nextTheme(t: Theme): Theme {
  return t === "system" ? "light" : t === "light" ? "dark" : "system";
}
