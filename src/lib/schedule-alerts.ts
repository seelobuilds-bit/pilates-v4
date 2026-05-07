export type ScheduleAlertClient = {
  healthIssues?: string | null
  classNotes?: string | null
}

export type ScheduleAlertBooking = {
  client: ScheduleAlertClient
}

export function buildScheduleClientAlertCounts(bookings: ScheduleAlertBooking[]) {
  return bookings.reduce(
    (counts, booking) => {
      const hasHealthIssues = Boolean(booking.client.healthIssues?.trim())
      const hasClassNotes = Boolean(booking.client.classNotes?.trim())

      if (hasHealthIssues) counts.healthAlertCount += 1
      if (hasClassNotes) counts.noteAlertCount += 1
      if (hasHealthIssues || hasClassNotes) counts.clientAlertCount += 1

      return counts
    },
    {
      healthAlertCount: 0,
      noteAlertCount: 0,
      clientAlertCount: 0,
    }
  )
}
