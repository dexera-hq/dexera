import { useEffect, useState } from "react";

const SIDEBAR_STORAGE_KEY = "dexera.sidebar.collapsed";
const NARROW_SIDEBAR_QUERY = "(max-width: 767px)";

function readStoredSidebarState() {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    return value === "true" ? true : value === "false" ? false : null;
  } catch {
    return null;
  }
}

function isNarrowViewport() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(NARROW_SIDEBAR_QUERY).matches
  );
}

export function useCollapsedSidebar() {
  const [storedPreference, setStoredPreference] = useState<boolean | null>(readStoredSidebarState);
  const [narrow, setNarrow] = useState(isNarrowViewport);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(NARROW_SIDEBAR_QUERY);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  function setCollapsed(value: boolean) {
    setStoredPreference(value);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(value));
    } catch {
      // The preference is optional when storage is unavailable.
    }
  }

  return [storedPreference ?? narrow, setCollapsed] as const;
}
