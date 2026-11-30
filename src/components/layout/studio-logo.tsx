"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

/**
 * The studio's logo in the dashboard menu, sized so any logo sits right: wide, square, or saved
 * with empty see-through space around it.
 *
 * - It is as tall as the studio's logo-size setting allows, unless that would make it wider than
 *   the space it has; then it is as wide as the space and shorter. The box is always exactly the
 *   size of the picture, so there are no empty bands above and below a wide logo.
 * - It sits at the left, in line with the menu below it (Charlie, 29 Nov: centred "looks off").
 *   A square or stacked logo (a symbol over a name) would otherwise be a small mark beside empty
 *   space, so those are allowed to be half as tall again; a wide logo already fills the width.
 * - See-through padding around the artwork is trimmed off first, when the browser is allowed to
 *   read the picture (logos uploaded to CURRENT are; a logo linked from another website may not
 *   be, and is then shown as it is).
 */

/** Narrower than this (width / height) counts as a square or stacked logo. */
export const STACKED_LOGO_MAX_RATIO = 1.6
/** How much taller a square or stacked logo may be, and the most that can ever come to. */
export const STACKED_LOGO_BOOST = 1.5
export const STACKED_LOGO_MAX_HEIGHT = 84

/** The size to draw a logo at: as tall as allowed, never wider than the space it has. */
export function fitStudioLogo(picture: { width: number; height: number }, maxHeight: number, spaceWidth: number) {
  if (!(picture.width > 0) || !(picture.height > 0)) return null
  const ratio = picture.width / picture.height
  let height =
    ratio < STACKED_LOGO_MAX_RATIO ? Math.min(Math.round(maxHeight * STACKED_LOGO_BOOST), STACKED_LOGO_MAX_HEIGHT) : maxHeight
  let width = height * ratio
  if (spaceWidth > 0 && width > spaceWidth) {
    width = spaceWidth
    height = width / ratio
  }
  return { width: Math.round(width), height: Math.round(height) }
}

const MIN_PADDING_TO_TRIM = 0.03 // ignore slivers: only trim when at least 3% of a side is empty
const ALPHA_VISIBLE = 12

type Trimmed = { src: string; width: number; height: number }

function trimTransparentPadding(image: HTMLImageElement): Trimmed | null {
  const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return null
  context.drawImage(image, 0, 0, width, height)
  const { data } = context.getImageData(0, 0, width, height) // throws if the picture may not be read

  let top = height
  let left = width
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > ALPHA_VISIBLE) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < left || bottom < top) return null // nothing visible at all

  const emptyX = (left + (width - 1 - right)) / width
  const emptyY = (top + (height - 1 - bottom)) / height
  if (emptyX < MIN_PADDING_TO_TRIM && emptyY < MIN_PADDING_TO_TRIM) return null

  const cropWidth = right - left + 1
  const cropHeight = bottom - top + 1
  const output = document.createElement("canvas")
  output.width = cropWidth
  output.height = cropHeight
  output.getContext("2d")?.drawImage(canvas, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight)
  return { src: output.toDataURL("image/png"), width: cropWidth, height: cropHeight }
}

export function StudioLogo({
  src,
  alt,
  maxHeight,
  className,
}: {
  src: string
  alt: string
  /** The tallest the logo may be, in pixels (from the studio's logo-size setting). */
  maxHeight: number
  className?: string
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [picture, setPicture] = useState<{ src: string; width: number; height: number } | null>(null)
  const [boxWidth, setBoxWidth] = useState(0)

  useEffect(() => {
    let cancelled = false
    setPicture(null)

    const show = (image: HTMLImageElement, trimmed: Trimmed | null) => {
      if (cancelled) return
      setPicture(trimmed ?? { src, width: image.naturalWidth, height: image.naturalHeight })
    }
    // First try in a way that lets the picture be read, so padding can be trimmed.
    const readable = new Image()
    readable.crossOrigin = "anonymous"
    readable.onload = () => {
      let trimmed: Trimmed | null = null
      try {
        trimmed = trimTransparentPadding(readable)
      } catch {
        trimmed = null
      }
      show(readable, trimmed)
    }
    readable.onerror = () => {
      // The site it is linked from does not allow reading it: show it as it is.
      const plain = new Image()
      plain.onload = () => show(plain, null)
      plain.src = src
    }
    readable.src = src

    return () => {
      cancelled = true
    }
  }, [src])

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setBoxWidth(box.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const size = picture ? fitStudioLogo(picture, maxHeight, boxWidth) : null

  return (
    // The outer box takes the caller's spacing; the inner one is measured, so padding never counts
    // as room for the picture.
    <div className={cn("min-w-0", className)}>
      <div ref={boxRef} className="flex w-full justify-start" style={{ minHeight: picture ? undefined : Math.min(maxHeight, 40) }}>
        {picture ? (
          <img
            src={picture.src}
            alt={alt}
            className="block"
            style={{ width: size ? `${size.width}px` : undefined, height: size ? `${size.height}px` : undefined }}
          />
        ) : null}
      </div>
    </div>
  )
}
