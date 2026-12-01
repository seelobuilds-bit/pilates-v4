import { useCallback, useRef, useState } from "react"
import { useFocusEffect } from "expo-router"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import type { MobileScheduleItem } from "@/src/types/mobile"

function startOfToday() {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return today
}

/** The studio's classes from the start of today for `days` days (the same call the Schedule screen makes). Reloads each time the screen opens. */
export function useStaffSchedule(days: number) {
  const { token } = useAuth()
  const [items, setItems] = useState<MobileScheduleItem[] | null>(null)
  const [currency, setCurrency] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const refresh = useCallback(async () => {
    if (!token) return
    const requestId = latest.current + 1
    latest.current = requestId
    setLoading(true)
    setError(null)
    const from = startOfToday()
    const to = new Date(from)
    to.setDate(to.getDate() + days)
    try {
      const response = await mobileApi.schedule(token, { from: from.toISOString(), to: to.toISOString() })
      if (requestId !== latest.current) return
      setItems([...response.items].sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()))
      setCurrency(response.studio?.currency || null)
    } catch (err) {
      if (requestId !== latest.current) return
      setError(err instanceof Error ? err.message : "We couldn't load your classes. Pull down to try again.")
    } finally {
      if (requestId === latest.current) setLoading(false)
    }
  }, [days, token])

  useFocusEffect(useCallback(() => { void refresh() }, [refresh]))

  return { items, currency, loading, error, refresh }
}
