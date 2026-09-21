"use client"

import { useEffect, useState } from "react"
import { getScheduleReturnHref } from "@/lib/schedule-view-memory"

// Link target for "back to the schedule" that lands on the week the owner was
// viewing. Starts as the plain path so server and first client render match.
export function useScheduleReturnHref(basePath: string = "/studio/schedule") {
  const [href, setHref] = useState(basePath)

  useEffect(() => {
    setHref(getScheduleReturnHref(basePath))
  }, [basePath])

  return href
}
