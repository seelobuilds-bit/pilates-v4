import * as SecureStore from "expo-secure-store"
import { heldOfferStillWanted, isOfferToken } from "@/src/components/member/special-offer-logic"

// Special offers and discount codes that reached the app (a scanned QR code or an offer link), kept
// here until a screen shows them: the offer screen at once (signed in or not), the Shop's code once
// a member is signed in. "Sign in to buy" keeps the offer through sign-in, even if the app closes.

export type OfferRequest = { token: string; webPage: string }

type State = { offer: OfferRequest | null; discountCode: string | null; purchases: number }
let state: State = { offer: null, discountCode: null, purchases: 0 }
const listeners = new Set<() => void>()
const HELD_KEY = "current.mobile.offer-after-sign-in.v1"

function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

export function subscribeIncomingOffers(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function incomingOffersSnapshot() {
  return state
}

export function showOffer(request: OfferRequest) {
  if (isOfferToken(request.token)) set({ offer: request })
}

export function closeOffer() {
  set({ offer: null })
}

export function queueDiscountCode(code: string) {
  if (code) set({ discountCode: code })
}

/** The Shop takes the code once. */
export function takeDiscountCode() {
  const code = state.discountCode
  if (code) set({ discountCode: null })
  return code
}

/** After an offer is bought, member screens refresh their credits. */
export function offerPurchased() {
  set({ purchases: state.purchases + 1 })
}

export async function holdOfferForSignIn(request: OfferRequest) {
  try {
    await SecureStore.setItemAsync(HELD_KEY, JSON.stringify({ ...request, at: Date.now() }))
  } catch {
    // Without storage the offer simply isn't reopened after sign-in.
  }
}

/** Shows the offer held through sign-in, once. */
export async function showHeldOffer() {
  try {
    const raw = await SecureStore.getItemAsync(HELD_KEY)
    if (!raw) return
    await SecureStore.deleteItemAsync(HELD_KEY)
    const held = JSON.parse(raw) as Partial<OfferRequest> & { at?: number }
    if (held && isOfferToken(held.token) && typeof held.webPage === "string" && heldOfferStillWanted(Number(held.at))) {
      showOffer({ token: held.token, webPage: held.webPage })
    }
  } catch {
    // A broken saved value is dropped.
  }
}
