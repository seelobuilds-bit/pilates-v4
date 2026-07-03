export type EmbedResizeMessage = {
  type: "sf-booking-embed-resize"
  height: number
}

const EMBED_RESIZE_BOTTOM_PADDING = 48

function getDocumentHeight() {
  if (typeof document === "undefined") return 0
  const body = document.body
  if (!body) return 0

  const bodyTop = body.getBoundingClientRect().top
  const contentBottom = Array.from(body.children).reduce((bottom, child) => {
    if (child instanceof HTMLScriptElement || child instanceof HTMLStyleElement || child instanceof HTMLLinkElement) {
      return bottom
    }
    const rect = child.getBoundingClientRect()
    return Math.max(bottom, rect.bottom - bodyTop)
  }, 0)

  const viewportHeight = Math.ceil(window.visualViewport?.height || window.innerHeight || 0)
  const contentHeight = Math.ceil(contentBottom)
  const contentOverflowsViewport = contentHeight > viewportHeight + 8

  return contentOverflowsViewport ? contentHeight + EMBED_RESIZE_BOTTOM_PADDING : contentHeight
}

export function startEmbedAutoResize() {
  if (typeof window === "undefined" || window.parent === window) {
    return () => {}
  }

  let frame: number | null = null
  const postHeight = () => {
    if (frame !== null) return
    frame = window.requestAnimationFrame(() => {
      frame = null
      const payload: EmbedResizeMessage = {
        type: "sf-booking-embed-resize",
        height: getDocumentHeight(),
      }
      window.parent.postMessage(payload, "*")
    })
  }

  postHeight()
  window.addEventListener("resize", postHeight)
  window.addEventListener("load", postHeight)
  window.addEventListener("click", postHeight)
  window.addEventListener("input", postHeight)
  window.addEventListener("change", postHeight)
  window.addEventListener("transitionend", postHeight)
  window.addEventListener("animationend", postHeight)
  window.visualViewport?.addEventListener("resize", postHeight)

  const observer =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          postHeight()
        })
      : null

  if (observer) {
    if (document.body) observer.observe(document.body)
    if (document.documentElement) observer.observe(document.documentElement)
  }

  const mutationObserver =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => {
          postHeight()
        })
      : null

  mutationObserver?.observe(document.documentElement, {
    attributes: true,
    childList: true,
    subtree: true,
  })

  const warmupTimers = [150, 350, 750, 1500].map((delay) => window.setTimeout(postHeight, delay))
  const interval = window.setInterval(postHeight, 750)

  return () => {
    if (frame !== null) {
      window.cancelAnimationFrame(frame)
    }
    window.removeEventListener("resize", postHeight)
    window.removeEventListener("load", postHeight)
    window.removeEventListener("click", postHeight)
    window.removeEventListener("input", postHeight)
    window.removeEventListener("change", postHeight)
    window.removeEventListener("transitionend", postHeight)
    window.removeEventListener("animationend", postHeight)
    window.visualViewport?.removeEventListener("resize", postHeight)
    warmupTimers.forEach((timer) => window.clearTimeout(timer))
    window.clearInterval(interval)
    observer?.disconnect()
    mutationObserver?.disconnect()
  }
}
