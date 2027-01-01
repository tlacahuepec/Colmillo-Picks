/**
 * Browsers can deny storage access outright (privacy modes, sandboxed frames, blocked cookies), in which
 * case merely touching `localStorage` throws. These helpers keep the app usable without persistence.
 */
export function readStorage(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Returns false when the value could not be persisted so callers can tell the user. */
export function writeStorage(key: string, value: string): boolean {
  try {
    if (typeof window === "undefined") return false;
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorage(key: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(key);
  } catch {
    // Nothing was persisted, so there is nothing to remove.
  }
}
