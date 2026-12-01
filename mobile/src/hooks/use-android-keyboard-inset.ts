import { useEffect, useState } from "react"
import { Keyboard, Platform } from "react-native"

/**
 * How much of the screen the keyboard covers on Android (0 elsewhere or when it's closed).
 * The app draws edge to edge, so Android no longer shrinks the screen for the keyboard by itself;
 * the app's root leaves this much room at the bottom instead, and every screen fits above the keyboard.
 */
export function useAndroidKeyboardInset() {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (Platform.OS !== "android") return
    const shown = Keyboard.addListener("keyboardDidShow", (event) => setInset(Math.max(0, Math.round(event.endCoordinates?.height || 0))))
    const hidden = Keyboard.addListener("keyboardDidHide", () => setInset(0))
    return () => { shown.remove(); hidden.remove() }
  }, [])
  return inset
}
