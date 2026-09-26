export const STOP_ON_BOOKING_MARKER = "[[STOP_ON_BOOKING]]"
export const STOP_ON_REPLY_MARKER = "[[STOP_ON_REPLY]]"
// "Joins a group" automations: send again when someone leaves the group and later rejoins.
export const REPEAT_ON_REJOIN_MARKER = "[[REPEAT_ON_REJOIN]]"

type AutomationBodyMarkers = {
  stopOnBooking: boolean
  stopOnReply: boolean
  repeatOnRejoin: boolean
  body: string
}

function parseAutomationBodyMarkers(body: string | null | undefined): AutomationBodyMarkers {
  if (!body) {
    return {
      stopOnBooking: false,
      stopOnReply: false,
      repeatOnRejoin: false,
      body: "",
    }
  }

  const lines = body.split("\n")
  let index = 0
  let stopOnBooking = false
  let stopOnReply = false
  let repeatOnRejoin = false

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
    if (marker === REPEAT_ON_REJOIN_MARKER) {
      repeatOnRejoin = true
      index += 1
      continue
    }
    break
  }

  return {
    stopOnBooking,
    stopOnReply,
    repeatOnRejoin,
    body: lines.slice(index).join("\n").trimStart(),
  }
}

export function hasStopOnBookingMarker(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).stopOnBooking
}

export function hasStopOnReplyMarker(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).stopOnReply
}

export function hasRepeatOnRejoinMarker(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).repeatOnRejoin
}

export function stripAutomationBodyMarkers(body: string | null | undefined) {
  return parseAutomationBodyMarkers(body).body
}

export function withAutomationBodyMarkers(params: {
  body: string
  stopOnBooking: boolean
  stopOnReply?: boolean
  repeatOnRejoin?: boolean
}) {
  const cleaned = stripAutomationBodyMarkers(params.body)
  const markers: string[] = []

  if (params.stopOnBooking) {
    markers.push(STOP_ON_BOOKING_MARKER)
  }
  if (params.stopOnReply) {
    markers.push(STOP_ON_REPLY_MARKER)
  }
  if (params.repeatOnRejoin) {
    markers.push(REPEAT_ON_REJOIN_MARKER)
  }

  if (markers.length === 0) {
    return cleaned
  }

  return `${markers.join("\n")}\n${cleaned}`
}
