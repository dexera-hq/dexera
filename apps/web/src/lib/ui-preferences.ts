/**
 * Interface preferences kept in a plain cookie so the server renders the same layout the
 * browser will. They hold no personal data.
 */
export const SIDEBAR_COOKIE = "dexera_sidebar";
export const SIDEBAR_COLLAPSED = "collapsed";

export function rememberSidebar(collapsed: boolean) {
  document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? SIDEBAR_COLLAPSED : "expanded"}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
