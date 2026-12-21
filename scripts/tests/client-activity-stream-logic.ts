import assert from "node:assert/strict"
import {
  buildClientActivityStream,
  formatIrishClassTime,
  formatIrishTime,
  resolveCancellationActor,
  type ActivityBooking,
  type ActivityLedgerRow,
  type BuildClientActivityStreamInput,
} from "../../src/lib/client-activity-stream"
import { resolveBookingCancellationRefund } from "../../src/lib/booking-cancellation-summary"
import { ABANDONED_CHECKOUT_FAILURE_MESSAGE } from "../../src/lib/abandoned-checkout-payments"

const DUBLIN = "Europe/Dublin"

const reformerClass = {
  id: "cls_1",
  startTime: new Date("2026-09-24T08:00:00.000Z"), // 09:00 Irish summer time
  timeZone: DUBLIN,
  className: "Reformer Flow",
  teacherName: "Tomas Byrne",
  locationName: "Donegal Town",
}

function booking(overrides: Partial<ActivityBooking>): ActivityBooking {
  return {
    id: "bk_1",
    status: "CONFIRMED",
    createdAt: new Date("2026-09-20T13:03:27.000Z"),
    updatedAt: new Date("2026-09-20T13:03:27.000Z"),
    cancelledAt: null,
    cancellationReason: null,
    notes: null,
    paidAmount: 0,
    cashPaidAmountMinor: 0,
    membershipCreditStatus: null,
    paymentId: null,
    attendeeName: null,
    isPrimarySeat: true,
    classSession: reformerClass,
    payment: null,
    ...overrides,
  }
}

function ledgerRow(overrides: Partial<ActivityLedgerRow>): ActivityLedgerRow {
  return {
    id: "led_1",
    delta: -1,
    reason: "booking",
    source: "client_booking",
    createdAt: new Date("2026-09-20T13:03:27.000Z"),
    metadata: null,
    bookingId: "bk_1",
    paymentId: null,
    locationName: "Donegal Town",
    grant: { title: "Reformed 10 Class Pass", kind: "PACK", expiresAt: new Date("2026-12-20T00:00:00.000Z") },
    plan: null,
    ...overrides,
  }
}

function input(overrides: Partial<BuildClientActivityStreamInput>): BuildClientActivityStreamInput {
  return {
    timeZone: DUBLIN,
    cancellationWindowHours: 15,
    bookings: [],
    ledger: [],
    payments: [],
    refunds: [],
    plans: [],
    waitlist: [],
    ...overrides,
  }
}

function run() {
  // --- Irish time formatting: day first, 24-hour clock, studio timezone ------------
  assert.equal(formatIrishTime(new Date("2026-09-20T13:03:27.000Z"), DUBLIN), "14:03:27")
  assert.equal(formatIrishTime(new Date("2026-12-20T13:03:27.000Z"), DUBLIN), "13:03:27")
  assert.equal(formatIrishTime(new Date("2026-09-20T23:30:00.000Z"), DUBLIN), "00:30:00")
  assert.equal(formatIrishClassTime(reformerClass.startTime, DUBLIN), "Thu 24/09/2026 at 09:00")

  // --- Booked with a credit: shows which pack it came from ---------------------------
  const creditBooking = buildClientActivityStream(input({ bookings: [booking({})], ledger: [ledgerRow({})] }))
  assert.equal(creditBooking.length, 1)
  assert.equal(creditBooking[0].title, "Booked Reformer Flow")
  assert.equal(creditBooking[0].headline, "Used 1 credit · Class pack: Reformed 10 Class Pass")
  assert.equal(creditBooking[0].creditDelta, -1)
  assert.equal(creditBooking[0].timeLabel, "14:03:27")
  assert.equal(creditBooking[0].dayLabel, "Sunday 20 September 2026")
  assert.deepEqual(creditBooking[0].details, ["Class: Thu 24/09/2026 at 09:00 · Donegal Town · with Tomas Byrne"])

  // Membership credits name the membership.
  const membershipBooking = buildClientActivityStream(
    input({
      bookings: [booking({})],
      ledger: [ledgerRow({ grant: { title: "September credits", kind: "MEMBERSHIP" }, plan: { title: "Reformed Membership- 8 Classes", kind: "MEMBERSHIP" } })],
    })
  )
  assert.equal(membershipBooking[0].headline, "Used 1 credit · Membership: Reformed Membership- 8 Classes")

  // --- Booked with a single card purchase: one line, not a separate payment line ------
  const cardBooking = buildClientActivityStream(
    input({
      bookings: [booking({ paidAmount: 18, cashPaidAmountMinor: 1800, paymentId: "pay_1", payment: { amountMinor: 1800, currency: "eur", status: "SUCCEEDED" } })],
      payments: [
        {
          id: "pay_1",
          amountMinor: 1800,
          currency: "eur",
          status: "SUCCEEDED",
          origin: "BOOKING",
          collectionMethod: "ONLINE",
          description: "Reformer Flow",
          failureMessage: null,
          createdAt: new Date("2026-09-20T13:03:20.000Z"),
          settledAt: new Date("2026-09-20T13:03:26.000Z"),
          initiatedByName: null,
          bookingIds: ["bk_1"],
        },
      ],
    })
  )
  assert.equal(cardBooking.length, 1)
  assert.equal(cardBooking[0].headline, "Single class purchase · paid €18.00 by card")
  assert.equal(cardBooking[0].creditDelta, null)

  // --- On-time cancel: credit returned to the pack it came from ----------------------
  const onTimeCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-23T14:54:00.000Z"),
          cancellationReason:
            "Client cancelled (FREE); hoursUntilClass=17.1; nonRefundableWindowHours=15; refundStatus=CREDIT_RESTORED; refundAmount=0.00; creditBooking=true",
        }),
      ],
      ledger: [
        ledgerRow({}),
        ledgerRow({ id: "led_2", delta: 1, reason: "booking_credit_debit_reversal", source: "client_cancellation", createdAt: new Date("2026-09-23T14:54:00.000Z") }),
      ],
    })
  )
  assert.equal(onTimeCancel.length, 2)
  assert.equal(onTimeCancel[0].title, "Cancelled Reformer Flow")
  assert.equal(onTimeCancel[0].headline, "1 credit returned · Class pack: Reformed 10 Class Pass")
  assert.equal(onTimeCancel[0].creditDelta, 1)
  assert.equal(onTimeCancel[0].tone, "emerald")
  assert.ok(onTimeCancel[0].details.includes("Cancelled by the customer"))
  assert.ok(onTimeCancel[0].details.includes("17 h 6 min before the class · outside the 15-hour cancellation window (on time)"))
  assert.equal(onTimeCancel[1].title, "Booked Reformer Flow")

  // --- Late cancel: credit kept by the studio, and said plainly ----------------------
  const lateCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-23T23:00:00.000Z"),
          cancellationReason:
            "Client cancelled (NO_REFUND); hoursUntilClass=9; nonRefundableWindowHours=15; refundStatus=CREDIT_FORFEITED; refundAmount=0.00; creditBooking=true",
        }),
      ],
      ledger: [ledgerRow({})],
    })
  )
  assert.equal(lateCancel[0].headline, "Credit NOT returned: late cancellation")
  assert.equal(lateCancel[0].creditDelta, null)
  assert.equal(lateCancel[0].tone, "red")
  assert.ok(lateCancel[0].details.includes("9 h 0 min before the class · inside the 15-hour cancellation window (late)"))

  // The window recorded at the time wins over today's setting.
  const windowChangedSince = buildClientActivityStream(
    input({
      cancellationWindowHours: 6,
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-23T23:00:00.000Z"),
          cancellationReason: "Client cancelled (NO_REFUND); hoursUntilClass=9; nonRefundableWindowHours=15",
        }),
      ],
      ledger: [ledgerRow({})],
    })
  )
  assert.equal(windowChangedSince[0].headline, "Credit NOT returned: late cancellation")

  // --- Studio cancels the class: credit comes back whatever the timing ------------------
  const studioCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-24T06:00:00.000Z"),
          cancellationReason: "Class cancelled by studio; actorUserId=user_1",
        }),
      ],
      ledger: [
        ledgerRow({}),
        ledgerRow({ id: "led_2", delta: 1, reason: "booking_credit_debit_reversal", source: "owner_class_cancellation", createdAt: new Date("2026-09-24T06:00:00.000Z") }),
      ],
    })
  )
  assert.equal(studioCancel[0].headline, "1 credit returned · Class pack: Reformed 10 Class Pass")
  assert.ok(studioCancel[0].details.includes("The studio cancelled this class"))
  assert.ok(studioCancel[0].details.includes("2 h 0 min before the class"))

  // Studio cancels after the pack expired: a replacement credit, said plainly.
  const expiredPackStudioCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-24T06:00:00.000Z"),
          cancellationReason: "Class cancelled by studio; actorUserId=user_1",
        }),
      ],
      ledger: [
        ledgerRow({}),
        ledgerRow({ id: "led_2", delta: 0, reason: "booking_credit_debit_reversal", metadata: { creditNotRestoredReason: "GRANT_EXPIRED" } }),
        ledgerRow({ id: "led_3", delta: 1, reason: "studio_class_cancellation_restore", source: "owner_class_cancellation", grant: { title: "Class cancelled credit", kind: "REFUND" } }),
      ],
    })
  )
  assert.equal(
    expiredPackStudioCancel[0].headline,
    "1 credit given as a replacement (it could not go back to the original pack or membership)"
  )
  assert.equal(expiredPackStudioCancel[0].creditDelta, 1)
  assert.equal(expiredPackStudioCancel.filter((event) => event.category === "credit").length, 0)

  // Customer cancels on time after the pack expired: 30-day replacement, expiry shown.
  const expiredPackOnTimeCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-22T10:00:00.000Z"),
          cancellationReason: "Client cancelled (FREE); hoursUntilClass=46; nonRefundableWindowHours=15",
        }),
      ],
      ledger: [
        ledgerRow({}),
        ledgerRow({ id: "led_2", delta: 0, reason: "booking_credit_debit_reversal", metadata: { creditNotRestoredReason: "GRANT_EXPIRED" } }),
        ledgerRow({
          id: "led_3",
          delta: 1,
          reason: "expired_credit_cancellation_replacement",
          source: "client_cancellation",
          grant: { title: "Replacement credit (valid 30 days)", kind: "REFUND", expiresAt: new Date("2026-10-22T10:00:00.000Z") },
        }),
      ],
    })
  )
  assert.equal(
    expiredPackOnTimeCancel[0].headline,
    "1 credit given as a replacement (it could not go back to the original pack or membership)"
  )
  assert.ok(expiredPackOnTimeCancel[0].details.includes("Replacement credit expires 22/10/2026"))
  assert.equal(expiredPackOnTimeCancel[0].tone, "emerald")
  assert.equal(expiredPackOnTimeCancel.filter((event) => event.category === "credit").length, 0)
  // Staff screens count the replacement as a returned credit too.
  assert.equal(
    resolveBookingCancellationRefund({
      creditLedger: [
        { delta: -1, reason: "booking" },
        { delta: 0, reason: "booking_credit_debit_reversal" },
        { delta: 1, reason: "expired_credit_cancellation_replacement" },
      ],
    }).status,
    "CREDIT_RESTORED"
  )

  // --- A return that was blocked is flagged, not hidden ---------------------------------
  const blockedReturn = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          cancelledAt: new Date("2026-09-22T10:00:00.000Z"),
          cancellationReason: "Client cancelled (FREE); hoursUntilClass=46; nonRefundableWindowHours=15",
        }),
      ],
      ledger: [
        ledgerRow({}),
        ledgerRow({ id: "led_2", delta: 0, reason: "booking_credit_debit_reversal", metadata: { creditNotRestoredReason: "GRANT_EXPIRED" } }),
      ],
    })
  )
  assert.equal(blockedReturn[0].headline, "Credit NOT returned: the pack or membership it came from has already expired")
  assert.equal(blockedReturn[0].tone, "amber")

  // --- Card booking cancelled on time: a credit instead of a cash refund ---------------
  const cardCancel = buildClientActivityStream(
    input({
      bookings: [
        booking({
          status: "CANCELLED",
          paidAmount: 18,
          cashPaidAmountMinor: 1800,
          cancelledAt: new Date("2026-09-22T10:00:00.000Z"),
          cancellationReason: "Client cancelled (FREE); hoursUntilClass=46; nonRefundableWindowHours=15",
        }),
      ],
      ledger: [
        ledgerRow({ id: "led_2", delta: 1, reason: "direct_payment_cancellation_credit", source: "client_cancellation", grant: { title: "Cancellation credit", kind: "REFUND" } }),
      ],
    })
  )
  assert.equal(cardCancel[0].headline, "1 credit given instead of a card refund")

  // --- Buying a pack: money and credits on one line --------------------------------------
  const purchase = buildClientActivityStream(
    input({
      payments: [
        {
          id: "pay_2",
          amountMinor: 15000,
          currency: "eur",
          status: "SUCCEEDED",
          origin: "CREDIT_PURCHASE",
          collectionMethod: "ONLINE",
          description: "Reformed 10 Class Pass",
          failureMessage: null,
          createdAt: new Date("2026-09-01T09:00:00.000Z"),
          settledAt: new Date("2026-09-01T09:00:05.000Z"),
          initiatedByName: null,
          bookingIds: [],
        },
      ],
      ledger: [
        ledgerRow({ id: "led_3", delta: 10, reason: "credit_purchase", source: "stripe", bookingId: null, paymentId: "pay_2", createdAt: new Date("2026-09-01T09:00:05.000Z") }),
      ],
    })
  )
  assert.equal(purchase.length, 1)
  assert.equal(purchase[0].title, "Bought Reformed 10 Class Pass")
  assert.equal(purchase[0].headline, "Paid €150.00 · 10 credits added · expire 20/12/2026")
  assert.equal(purchase[0].creditDelta, 10)
  assert.equal(purchase[0].timeLabel, "10:00:05")

  // A failed payment is shown as failed, never as a purchase.
  const failed = buildClientActivityStream(
    input({
      payments: [
        {
          id: "pay_3",
          amountMinor: 9900,
          currency: "eur",
          status: "FAILED",
          origin: "MEMBERSHIP",
          collectionMethod: "CARD_ON_FILE",
          description: "Reformed Membership- 8 Classes",
          failureMessage: "Your card has insufficient funds.",
          createdAt: new Date("2026-09-01T09:00:00.000Z"),
          settledAt: null,
          initiatedByName: null,
          bookingIds: [],
        },
      ],
    })
  )
  assert.equal(failed[0].title, "Payment failed: Reformed Membership- 8 Classes")
  assert.equal(failed[0].headline, "€99.00 was not taken · Your card has insufficient funds.")

  // A checkout the customer abandoned (closed by the clean-up script) is not an event.
  const abandoned = buildClientActivityStream(
    input({
      payments: [
        {
          id: "pay_4",
          amountMinor: 6000,
          currency: "eur",
          status: "FAILED",
          origin: "BOOKING",
          collectionMethod: "ONLINE",
          description: "Reformer Beginner - Intro Offer",
          failureMessage: ABANDONED_CHECKOUT_FAILURE_MESSAGE,
          createdAt: new Date("2026-07-17T22:40:33.000Z"),
          settledAt: null,
          initiatedByName: null,
          bookingIds: [],
        },
      ],
    })
  )
  assert.equal(abandoned.length, 0)

  // --- Studio adjustments, expiry and LegitFit history each read plainly ------------------
  const credits = buildClientActivityStream(
    input({
      ledger: [
        ledgerRow({ id: "led_4", delta: 2, reason: "Manual credit adjustment: +2 Donegal Town", source: "studio_manual_credit_adjustment", bookingId: null, grant: { title: "Manual", kind: "MANUAL" }, createdAt: new Date("2026-09-03T10:00:00.000Z") }),
        ledgerRow({ id: "led_5", delta: -3, reason: "credit_expiry", source: "system", bookingId: null, grant: { title: "September credits", kind: "MEMBERSHIP" }, plan: { title: "Reformed Membership- 8 Classes", kind: "MEMBERSHIP" }, createdAt: new Date("2026-09-02T10:00:00.000Z") }),
        ledgerRow({ id: "led_6", delta: 7, reason: "migration_import_pack", source: "legitfit", bookingId: null, createdAt: new Date("2026-09-01T10:00:00.000Z") }),
      ],
    })
  )
  assert.deepEqual(
    credits.map((event) => [event.title, event.headline]),
    [
      ["Studio added 2 credits", "Manual adjustment · Donegal Town"],
      ["3 credits expired", "Membership: Reformed Membership- 8 Classes"],
      ["7 credits brought over from LegitFit", "Class pack: Reformed 10 Class Pass"],
    ]
  )

  // --- An expiry written days after the pass ended says when it really ended (Niamh, Dec 2026) ---
  const late = buildClientActivityStream(
    input({
      ledger: [
        ledgerRow({ id: "led_7", delta: -4, reason: "credit_expiry", source: "system", bookingId: null, grant: { title: "Refer a friend", kind: "PACK", expiresAt: new Date("2026-12-02T20:16:27.000Z") }, createdAt: new Date("2026-12-09T00:20:17.000Z") }),
        ledgerRow({ id: "led_8", delta: -2, reason: "credit_expiry", source: "system", bookingId: null, metadata: { rule: "unlimited_pass_days_over", lastDay: "2026-12-08" }, grant: { title: "Refer a friend", kind: "PACK", expiresAt: null }, createdAt: new Date("2026-12-09T00:20:17.000Z") }),
      ],
    })
  )
  const lateDetails = new Map(late.map((event) => [event.id, event.details]))
  assert.ok(lateDetails.get("ledger:led_7")?.some((line) => line.startsWith("Pass ended") && line.includes("2")), String(lateDetails.get("ledger:led_7")))
  assert.ok(lateDetails.get("ledger:led_8")?.some((line) => line.startsWith("Last day to use it was")), String(lateDetails.get("ledger:led_8")))

  // --- Bookings made in LegitFit keep the pass they were booked with --------------------
  const imported = buildClientActivityStream(
    input({ bookings: [booking({ status: "COMPLETED", cashPaidAmountMinor: null, paidAmount: 15, notes: "LegitFit service used: Reformed 5 Class Pass" })] })
  )
  assert.equal(imported.find((event) => event.category === "booking")?.headline, "Booked in LegitFit using: Reformed 5 Class Pass")
  assert.equal(imported.find((event) => event.category === "attendance")?.title, "Attended Reformer Flow")

  // --- Newest first ---------------------------------------------------------------------
  const ordered = buildClientActivityStream(
    input({
      bookings: [booking({}), booking({ id: "bk_2", createdAt: new Date("2026-09-21T08:00:00.000Z") })],
      ledger: [ledgerRow({}), ledgerRow({ id: "led_9", bookingId: "bk_2" })],
    })
  )
  assert.deepEqual(ordered.map((event) => event.id), ["booking:bk_2", "booking:bk_1"])

  // --- Who cancelled ----------------------------------------------------------------------
  assert.equal(resolveCancellationActor("Client cancelled (FREE); hoursUntilClass=20"), "client")
  assert.equal(resolveCancellationActor("Class cancelled by studio; actorUserId=user_1"), "studio_class")
  assert.equal(resolveCancellationActor("Staff removed client from class; source=teacher_schedule; actorUserId=u"), "teacher")
  assert.equal(resolveCancellationActor("Staff removed client from class; source=studio_schedule; actorUserId=u"), "studio")
  assert.equal(resolveCancellationActor("Membership renewal did not complete; future membership booking released."), "system")
  assert.equal(resolveCancellationActor(null), "unknown")

  // --- Staff label regression: a returned credit must never read "Not refunded" ----------
  const staffLabel = resolveBookingCancellationRefund({
    creditLedger: [
      { delta: -1, reason: "booking" },
      { delta: 1, reason: "booking_credit_debit_reversal", createdAt: new Date("2026-09-23T14:54:00.000Z") },
    ],
  })
  assert.equal(staffLabel.status, "CREDIT_RESTORED")
  assert.equal(staffLabel.label, "Credit returned")
  // A blocked return (delta 0) and a pack bought while booking are not returns.
  assert.equal(
    resolveBookingCancellationRefund({
      creditLedger: [
        { delta: 10, reason: "pack_purchase" },
        { delta: -1, reason: "pack_booking" },
        { delta: 0, reason: "booking_credit_debit_reversal" },
      ],
    }).status,
    "NOT_REFUNDED"
  )

  console.log("client activity stream logic: ok")
}

run()
