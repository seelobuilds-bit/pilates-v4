"use client"

import { useEffect, useState } from "react"
import {
  getBrowserLocalStorage,
  readStorageValue,
  removeStorageValue,
  writeStorageValue,
} from "@/lib/browser-storage"
import { readStoredClientToken } from "@/lib/client-browser-session"
import {
  isWebsiteVisitorKey,
  readWebsiteVisitorParam,
  WEBSITE_VISITOR_MESSAGE,
  WEBSITE_VISITOR_PARAM,
  WEBSITE_VISITOR_READY_MESSAGE,
} from "./visitor-link"

// A website visit is credited with bookings for up to 30 days of the booking page remembering it.
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000
const RETRY_DELAYS_MS = [4_000, 15_000]

type StoredVisit = { visitorId: string; seenAt: number; linked: string[] }

function storageKey(subdomain: string) {
  return `current_website_visitor:${subdomain.toLowerCase()}`
}

function readVisit(subdomain: string): StoredVisit | null {
  const raw = readStorageValue(getBrowserLocalStorage(), storageKey(subdomain))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredVisit>
    if (!isWebsiteVisitorKey(parsed.visitorId) || typeof parsed.seenAt !== "number") return null
    if (Date.now() - parsed.seenAt > REMEMBER_MS) {
      removeStorageValue(getBrowserLocalStorage(), storageKey(subdomain))
      return null
    }
    return {
      visitorId: parsed.visitorId,
      seenAt: parsed.seenAt,
      linked: Array.isArray(parsed.linked) ? parsed.linked.filter((id) => typeof id === "string").slice(-5) : [],
    }
  } catch {
    return null
  }
}

function rememberVisitor(subdomain: string, visitorId: string, current: StoredVisit | null): StoredVisit {
  const next: StoredVisit = {
    visitorId,
    seenAt: Date.now(),
    linked: current?.visitorId === visitorId ? current.linked : [],
  }
  writeStorageValue(getBrowserLocalStorage(), storageKey(subdomain), JSON.stringify(next))
  return next
}

/**
 * Remembers which studio-website visitor opened the booking page (from the link's cv_vid, or from
 * the studio's site around the booking box) and, once the customer is signed in, links the two so
 * the studio's Website report can count the booking. Never blocks or changes the booking itself.
 */
export function useWebsiteVisitLink(args: {
  subdomain: string
  clientId: string | null | undefined
  authToken?: string | null
}) {
  const { subdomain, clientId, authToken } = args
  const [visit, setVisit] = useState<StoredVisit | null>(null)

  useEffect(() => {
    if (typeof window === "undefined" || !subdomain) return
    let current = readVisit(subdomain)

    const fromUrl = readWebsiteVisitorParam(new URLSearchParams(window.location.search))
    if (fromUrl) {
      current = rememberVisitor(subdomain, fromUrl, current)
      // Keep the id out of addresses customers copy or share.
      try {
        const url = new URL(window.location.href)
        url.searchParams.delete(WEBSITE_VISITOR_PARAM)
        // A plain state object (not Next's own) makes Next's router adopt the cleaned address too.
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`)
      } catch {}
    }
    setVisit(current)

    if (window.parent === window) return
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return
      const data = event.data as { type?: unknown; visitorId?: unknown } | null
      if (!data || data.type !== WEBSITE_VISITOR_MESSAGE || !isWebsiteVisitorKey(data.visitorId)) return
      const visitorId = data.visitorId
      setVisit((existing) =>
        existing?.visitorId === visitorId ? existing : rememberVisitor(subdomain, visitorId, readVisit(subdomain))
      )
    }
    window.addEventListener("message", onMessage)
    // Ask the studio's site for its visitor id, in case its script loaded before this page.
    try {
      window.parent.postMessage({ type: WEBSITE_VISITOR_READY_MESSAGE }, "*")
    } catch {}
    return () => window.removeEventListener("message", onMessage)
  }, [subdomain])

  const visitorId = visit?.visitorId ?? null
  const alreadyLinked = Boolean(clientId && visit?.linked.includes(clientId))

  useEffect(() => {
    if (!subdomain || !clientId || !visitorId || alreadyLinked) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const attempt = async (tryIndex: number) => {
      const token = authToken || readStoredClientToken(subdomain)
      try {
        const response = await fetch(`/api/booking/${subdomain}/website-visit`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ visitorId }),
          cache: "no-store",
        })
        if (cancelled) return
        const body = (await response.json().catch(() => null)) as { linked?: boolean; known?: boolean } | null
        // Done once linked, or once the visitor is known but belongs to someone else.
        if (response.ok && (body?.linked || body?.known)) {
          const stored = readVisit(subdomain)
          if (stored?.visitorId === visitorId) {
            const next = { ...stored, linked: [...stored.linked.filter((id) => id !== clientId), clientId].slice(-5) }
            writeStorageValue(getBrowserLocalStorage(), storageKey(subdomain), JSON.stringify(next))
            setVisit(next)
          }
          return
        }
        // The website's own page view can reach us a moment after the customer signs in.
        if (response.ok && tryIndex < RETRY_DELAYS_MS.length) {
          timer = setTimeout(() => void attempt(tryIndex + 1), RETRY_DELAYS_MS[tryIndex])
        }
      } catch {}
    }

    void attempt(0)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [subdomain, clientId, visitorId, alreadyLinked, authToken])
}
