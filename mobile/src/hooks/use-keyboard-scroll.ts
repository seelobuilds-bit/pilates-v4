import { useCallback, useEffect, useRef } from "react"
import { Keyboard, Platform, TextInput, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from "react-native"

const GAP = 24

/**
 * For a scrolling form: when the keyboard opens (or another box gets the focus while it is open), the box being
 * typed in is scrolled fully into view above the keyboard, with a little room under it. Spread the result on the
 * ScrollView: `<ScrollView ref={ref} onScroll={onScroll} scrollEventThrottle={16} ...>`.
 */
export function useKeyboardScroll() {
  const ref = useRef<ScrollView>(null)
  const offset = useRef(0)
  const keyboardTop = useRef<number | null>(null)

  const reveal = useCallback(() => {
    const top = keyboardTop.current
    const input = TextInput.State.currentlyFocusedInput?.()
    const scroller = ref.current
    const host = scroller?.getNativeScrollRef?.() as unknown as { measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void } | null
    if (top === null || !input || !scroller || !host?.measureInWindow) return
    input.measureInWindow((_x, inputY, _width, inputHeight) => {
      host.measureInWindow?.((_sx, scrollY, _sw, scrollHeight) => {
        if (![inputY, inputHeight, scrollY, scrollHeight].every(Number.isFinite)) return
        const visibleBottom = Math.min(scrollY + scrollHeight, top) - GAP
        const visibleTop = scrollY + 8
        let delta = 0
        if (inputY + inputHeight > visibleBottom) delta = inputY + inputHeight - visibleBottom
        else if (inputY < visibleTop) delta = inputY - visibleTop
        if (Math.abs(delta) < 2) return
        scroller.scrollTo({ y: Math.max(0, offset.current + delta), animated: true })
      })
    })
  }, [])

  // Measured twice: once the screen has made room for the keyboard, and again after any scrolling Android did itself.
  const revealSoon = useCallback(() => {
    setTimeout(reveal, Platform.OS === "android" ? 260 : 300)
    setTimeout(reveal, 650)
  }, [reveal])

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow"
    const shown = Keyboard.addListener(showEvent, (event) => {
      keyboardTop.current = event.endCoordinates?.screenY ?? null
      revealSoon()
    })
    const hidden = Keyboard.addListener("keyboardDidHide", () => { keyboardTop.current = null })
    return () => { shown.remove(); hidden.remove() }
  }, [revealSoon])

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
  }, [])

  /** Call from a box's onFocus, for a box focused while the keyboard is already open. */
  const onFocusField = useCallback(() => { if (keyboardTop.current !== null) revealSoon() }, [revealSoon])

  return { ref, onScroll, onFocusField }
}
