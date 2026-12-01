import * as SecureStore from "expo-secure-store"
import { breezeConsentKey } from "@/src/components/staff/breeze-logic"

// The owner's "Allow and continue" for Breeze, remembered on this phone per studio and owner.
// Nothing is sent to Breeze's chat before it is given.

export async function hasBreezeConsent(studioSubdomain: string | null | undefined, userId: string | null | undefined) {
  try {
    return (await SecureStore.getItemAsync(breezeConsentKey(studioSubdomain, userId))) === "1"
  } catch {
    return false
  }
}

export async function giveBreezeConsent(studioSubdomain: string | null | undefined, userId: string | null | undefined) {
  try {
    await SecureStore.setItemAsync(breezeConsentKey(studioSubdomain, userId), "1")
  } catch {
    // Not saved: Breeze asks again next time.
  }
}

export async function clearBreezeConsent(studioSubdomain: string | null | undefined, userId: string | null | undefined) {
  try {
    await SecureStore.deleteItemAsync(breezeConsentKey(studioSubdomain, userId))
  } catch {
    // Nothing saved.
  }
}
