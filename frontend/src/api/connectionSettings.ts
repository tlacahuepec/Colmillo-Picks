import { readStorage, removeStorage, writeStorage } from "../state/safeStorage";

export const API_URL_STORAGE_KEY = "COLMILLO_API_URL";
export const API_KEY_STORAGE_KEY = "COLMILLO_API_KEY";

const INVALID_URL_MESSAGE = "Enter a full URL starting with http:// or https://, or leave it empty to use the default.";

export interface ConnectionSettings {
  apiUrl: string;
  apiKey: string;
}

export function loadConnectionSettings(): ConnectionSettings {
  return {
    apiUrl: readStorage(API_URL_STORAGE_KEY) ?? "",
    apiKey: readStorage(API_KEY_STORAGE_KEY) ?? "",
  };
}

/** Returns an error message for an unusable base URL, or null. Empty means "use the built-in proxy". */
export function validateApiUrl(value: string): string | null {
  if (!value) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? null : INVALID_URL_MESSAGE;
  } catch {
    return INVALID_URL_MESSAGE;
  }
}

function persist(key: string, value: string): boolean {
  if (value) return writeStorage(key, value);
  removeStorage(key);
  return true;
}

/** Saves trimmed settings, removing emptied ones so defaults apply. Returns false if the browser refused. */
export function saveConnectionSettings({ apiUrl, apiKey }: ConnectionSettings): boolean {
  const urlSaved = persist(API_URL_STORAGE_KEY, apiUrl.trim());
  const keySaved = persist(API_KEY_STORAGE_KEY, apiKey.trim());
  return urlSaved && keySaved;
}
