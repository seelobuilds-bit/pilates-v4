export const STOP_ON_BOOKING_MARKER = "[[STOP_ON_BOOKING]]"
export const STOP_ON_REPLY_MARKER = "[[STOP_ON_REPLY]]"

type AutomationBodyMarkers = {
  stopOnBooking: boolean
  stopOnReply: boolean
  body: string
}

function parseAutomationBodyMarkers(body: string | null | undefined): AutomationBodyMarkers {
  if (!body) {
    return {
      stopOnBooking: false,
      stopOnReply: false,
      body: "",
    }
  }

  const lines = body.split("\n")
  let index = 0
  let stopOnBooking = false
  let stopOnReply = false

  while (index < lines.length) {
    const marker = lines[index]?.trim()
    if (marker === STOP_ON_BOOKING_MARKER) {
      stopOnBooking = true
      index += 1
      continue
    }
    if (marker === STOP_ON_REPLY_MARKER) {
      stopOnReply = true
      index += 1
      continue
    }
    break
  }

  return {
    stopOnBooking,
    stopOnReply,
    body: lines.slice(index).join("\n").trimStart(),
  }
}

export function hasStopOnBookingMarker(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).stopOnBooking
}

export function hasStopOnReplyMarker(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).stopOnReply
}

export function stripAutomationBodyMarkers(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).body
}

export function withAutomationBodyMarkers(params: {
  body: string
  stopOnBooking: boolean
  stopOnReply?: boolean
}) {
  const cleaned = stripAutomationBodyMarkers(params.body)
  const markers: string[] = []

  if (params.stopOnBooking) {
    markers.push(STOP_ON_BOOKING_MARKER)
  }
  if (params.stopOnReply) {
    markers.push(STOP_ON_REPLY_MARKER)
  }

  if (markers.length === 0) {
    return cleaned
  }

  return `${markers.join("\n")}\n${cleaned}`
}
