/** The plain cookies that keep interface preferences, so the server renders what the browser will.
 *  They hold no personal data. */
export const PREFERENCE_COOKIES = {
  controls: "dexera_controls",
  sidebar: "dexera_sidebar",
  tools: "dexera_tools",
  intelligence: "dexera_intelligence",
  replaySpeed: "dexera_replay_speed",
} as const;
export type PreferenceCookie = keyof typeof PREFERENCE_COOKIES;

const YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Keeps a preference for a year. Where cookies are blocked it lasts as long as the page. */
export function writePreference(cookie: PreferenceCookie, value: string) {
  try {
    document.cookie = `${PREFERENCE_COOKIES[cookie]}=${value}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax`;
  } catch {
    // The page keeps the value itself.
  }
}
