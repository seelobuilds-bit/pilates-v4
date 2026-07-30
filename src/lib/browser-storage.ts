export type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

export function getBrowserLocalStorage(): BrowserStorage | null {
  if (typeof window === "undefined") return null

  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readStorageValue(storage: BrowserStorage | null, key: string) {
  if (!storage) return null

  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export function writeStorageValue(storage: BrowserStorage | null, key: string, value: string) {
  if (!storage) return false

  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function removeStorageValue(storage: BrowserStorage | null, key: string) {
  if (!storage) return false

  try {
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}
