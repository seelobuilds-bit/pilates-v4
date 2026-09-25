// "Bring the Confirm button into view" (switch booking.scrollToConfirm, RF-CALL-02).
// On a phone, after a class is picked, the page glides once until the next button is on screen.
// Touching, scrolling or pressing a key stops it at once; reduced-motion settings get a jump.
// scrollIntoView also moves the studio's own page when the booking page is embedded in it.

export const GLIDE_MAX_VIEWPORT_WIDTH = 767

export function shouldGlideToElement(input: {
  viewportWidth: number
  viewportHeight: number
  elementTop: number
  elementBottom: number
}) {
  if (input.viewportWidth > GLIDE_MAX_VIEWPORT_WIDTH) return false
  const fullyVisible = input.elementTop >= 0 && input.elementBottom <= input.viewportHeight
  return !fullyVisible
}

const STOP_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const

export function glideElementIntoView(element: HTMLElement | null, block: ScrollLogicalPosition = "end") {
  if (typeof window === "undefined" || !element) return false
  // Inside a studio's website the booking box is as tall as its content, so this page cannot see
  // the visitor's screen. "nearest" lets the browser move the website only as far as needed.
  const embedded = window.parent !== window
  if (embedded) {
    if (window.innerWidth > GLIDE_MAX_VIEWPORT_WIDTH) return false
  } else {
    const rect = element.getBoundingClientRect()
    if (
      !shouldGlideToElement({
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        elementTop: rect.top,
        elementBottom: rect.bottom,
      })
    ) {
      return false
    }
  }
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  let timer = 0
  const cleanup = () => {
    window.clearTimeout(timer)
    for (const type of STOP_EVENTS) window.removeEventListener(type, stop)
  }
  const stop = () => {
    // Never fight the customer: an instant scroll to where they are cancels the glide.
    window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: "auto" })
    cleanup()
  }
  element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: embedded ? "nearest" : block })
  if (!reduceMotion) {
    for (const type of STOP_EVENTS) window.addEventListener(type, stop, { passive: true, once: true })
    timer = window.setTimeout(cleanup, 1500)
  }
  return true
}
