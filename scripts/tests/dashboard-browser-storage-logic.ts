import assert from "node:assert/strict"
import {
  getBrowserLocalStorage,
  readStorageValue,
  removeStorageValue,
  writeStorageValue,
  type BrowserStorage,
} from "../../src/lib/browser-storage"

const values = new Map<string, string>()
const storage: BrowserStorage = {
  getItem(key) {
    return values.get(key) ?? null
  },
  setItem(key, value) {
    values.set(key, value)
  },
  removeItem(key) {
    values.delete(key)
  },
}

assert.equal(getBrowserLocalStorage(), null)
assert.equal(writeStorageValue(storage, "dashboard-layout", "saved"), true)
assert.equal(readStorageValue(storage, "dashboard-layout"), "saved")
assert.equal(removeStorageValue(storage, "dashboard-layout"), true)
assert.equal(readStorageValue(storage, "dashboard-layout"), null)

const unavailableStorage: BrowserStorage = {
  getItem() {
    throw new DOMException("Storage access denied", "SecurityError")
  },
  setItem() {
    throw new DOMException("Storage quota exceeded", "QuotaExceededError")
  },
  removeItem() {
    throw new DOMException("Storage access denied", "SecurityError")
  },
}

assert.doesNotThrow(() => readStorageValue(unavailableStorage, "dashboard-layout"))
assert.equal(readStorageValue(unavailableStorage, "dashboard-layout"), null)
assert.equal(writeStorageValue(unavailableStorage, "dashboard-layout", "saved"), false)
assert.equal(removeStorageValue(unavailableStorage, "dashboard-layout"), false)

console.log("Dashboard browser storage logic passed")
