"use client"

import { useEffect } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

export function DemoEntryScrollReset() {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()

  useEffect(() => {
    if (searchParams.get("demo") !== "1") return

    const main = document.querySelector("main")
    window.scrollTo({ top: 0, left: 0, behavior: "auto" })

    if (main instanceof HTMLElement) {
      main.scrollTo({ top: 0, left: 0, behavior: "auto" })
    }

    const nextParams = new URLSearchParams(searchParams.toString())
    nextParams.delete("demo")
    const nextQuery = nextParams.toString()
    const nextUrl = nextQuery ? `${pathname}?${nextQuery}` : pathname

    requestAnimationFrame(() => {
      router.replace(nextUrl, { scroll: false })
    })
  }, [pathname, router, searchParams])

  return null
}
