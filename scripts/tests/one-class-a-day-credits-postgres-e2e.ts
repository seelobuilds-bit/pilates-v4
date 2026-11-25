import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { ClientCreditGrantKind } from "@prisma/client"
import { db } from "../../src/lib/db"
import { createClientToken } from "../../src/lib/client-auth"
import { signMobileToken } from "../../src/lib/mobile-auth"
import {
  decrementClientCredit,
  decrementClientCredits,
  getClientCreditBalance,
  grantClientCredits,
  listSpendableClientCreditGrants,
} from "../../src/lib/location-scoped-credits"
import {
  arrangeCreditChoicesForClass,
  findFinishedUnlimitedPasses,
  findOneClassADayConflict,
  ONE_CLASS_A_DAY_CODE,
  passTermsForOffer,
} from "../../src/lib/one-class-a-day-credits"
import { expireFinishedUnlimitedPasses } from "../../src/lib/unlimited-pass-expiry"
import { addStaffClassBooking } from "../../src/lib/staff-class-booking"
import { cancelStaffClassBooking } from "../../src/lib/staff-booking-cancellation"
import { POST as webBookRoute } from "../../src/app/api/booking/[subdomain]/book/route"
import { POST as mobileBookRoute } from "../../src/app/api/mobile/schedule/book/route"

// One class a day (Tommy, 25 Nov 2026): a member with Reformed's "Refer a friend" pass (an
// "unlimited for 14 days" special offer, sold as 14 credits) booked a class, then added guests
// on the same pass, three places on one Sunday. The pass now pays for one place per class day,
// on the website, in the apps and when staff book. Writes rows, so it only runs against a local
// throwaway database:
//   DATABASE_URL=postgresql://…@127.0.0.1/… DIRECT_URL=… JWT_SECRET=local pnpm test:offers:one-class-a-day:postgres

const runTag = Date.now().toString(36)
const DAY = 24 * 60 * 60 * 1000

function requireLocalDatabase() {
  const url = new URL(process.env.DATABASE_URL || "postgresql://missing")
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Refusing to run: DATABASE_URL must point at a local throwaway database")
  }
}

/** A UTC instant `days` from today at `hour`:`minute` UTC (Dublin is UTC or UTC+1: same day). */
function at(days: number, hour: number, minute = 0) {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days, hour, minute))
}

async function setUp(locationScoped: boolean) {
  const tag = `${runTag}-${locationScoped ? "scoped" : "shared"}`
  const owner = await db.user.create({
    data: { email: `owner-${tag}@ocad.test`, password: "x", firstName: "Owner", lastName: "Studio", role: "OWNER" },
  })
  const studio = await db.studio.create({
    data: {
      name: `One a day ${tag}`,
      subdomain: `ocad-${tag}`,
      ownerId: owner.id,
      locationScopedCreditsEnabled: locationScoped,
      stripeCurrency: "eur",
      timezone: "Europe/Dublin",
    },
  })
  // "Add a person" is a booking page switch (Features & rules), on at Reformed.
  await db.studioFeatureSetting.create({ data: { studioId: studio.id, key: "booking.addPersonLater", value: true } })
  // Members can book 60 days ahead here, so a pass's 14 days can start well after it is bought.
  await db.studioAppConfig.create({ data: { studioId: studio.id, bookingFlowConfig: { normal: { maxAdvanceBookingDays: 60 } } } })
  const location = await db.location.create({
    data: { studioId: studio.id, name: "Donegal Town", address: "1 Main St", city: "Donegal", state: "", zipCode: "", timezone: "Europe/Dublin" },
  })
  const classType = await db.classType.create({ data: { studioId: studio.id, name: "Reformer Beginner", price: 17, capacity: 10 } })
  const teacherUser = await db.user.create({
    data: { email: `teacher-${tag}@ocad.test`, password: "x", firstName: "Eleonora", lastName: "Teacher", role: "TEACHER" },
  })
  const teacher = await db.teacher.create({ data: { userId: teacherUser.id, studioId: studio.id } })
  const makeClass = (startTime: Date) =>
    db.classSession.create({
      data: {
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime,
        endTime: new Date(startTime.getTime() + 60 * 60 * 1000),
        capacity: 10,
      },
    })
  const classes = {
    saturdayMorning: await makeClass(at(3, 11)),
    saturdayEvening: await makeClass(at(3, 18)),
    sunday: await makeClass(at(4, 11, 30)),
    monday: await makeClass(at(5, 7)),
    tuesday: await makeClass(at(6, 9)),
  }
  const studioMode = { locationScopedCreditsEnabled: locationScoped }
  const makeOffer = (name: string, unlimited: boolean, credits: number) =>
    db.specialOffer.create({
      data: {
        studioId: studio.id,
        name,
        linkToken: randomUUID().replace(/-/g, ""),
        credits,
        validityDays: 14,
        unlimited,
        creditsOnly: true,
        prices: [{ locationId: location.id, amountMinor: 4900, currency: "eur" }],
      },
    })
  const referAFriend = await makeOffer("Refer a friend", true, 14)
  const welcomeBack = await makeOffer("Welcome Back: 4 classes", false, 4)

  const makeClient = (name: string) =>
    db.client.create({ data: { studioId: studio.id, email: `${name}-${tag}@ocad.test`, firstName: name, lastName: "Member" } })

  const payForOffer = async (clientId: string, offer: { id: string; name: string; credits: number; unlimited: boolean; validityDays: number | null }, legacy = false) => {
    const payment = await db.payment.create({
      data: { studioId: studio.id, clientId, amount: 4900, amountMinor: 4900, currency: "eur", status: "SUCCEEDED", description: offer.name },
    })
    await db.specialOfferRedemption.create({
      data: {
        studioId: studio.id,
        clientId,
        offerId: offer.id,
        status: "REDEEMED",
        reservationKey: randomUUID(),
        nameSnapshot: offer.name,
        credits: offer.credits,
        amountMinor: 4900,
        currency: "eur",
        locationId: location.id,
        reservationExpiresAt: new Date(Date.now() + DAY),
        redeemedAt: new Date(),
        paymentId: payment.id,
        // As reserveSpecialOfferForCheckout writes it; a sale from before 25 Nov 2026 has no terms.
        metadata: legacy ? { checkout: "credits" } : { checkout: "credits", passTerms: passTermsForOffer(offer) },
      },
    })
    return payment
  }
  // As the checkouts now settle them: an unlimited pass has no end date until its first class.
  const passGrant = (offer: { name: string; unlimited: boolean }) => ({
    kind: ClientCreditGrantKind.PACK,
    title: offer.name,
    startsAt: new Date(Date.now() - 60 * 1000),
    expiresAt: offer.unlimited ? null : new Date(Date.now() + 35 * DAY),
    amountPaid: 49,
    currency: "eur",
  })
  /** A paid offer purchase, as the credits checkout settles it: payment, redemption, grant. */
  const buyOffer = async (clientId: string, offer: { id: string; name: string; credits: number; unlimited: boolean; validityDays: number | null }, legacy = false) => {
    const payment = await payForOffer(clientId, offer, legacy)
    const granted = await db.$transaction((tx) =>
      grantClientCredits(tx, {
        studio: studioMode,
        studioId: studio.id,
        clientId,
        locationId: location.id,
        amount: offer.credits,
        ledger: { reason: "credit_purchase", source: "stripe", paymentId: payment.id },
        grant: passGrant(offer),
      })
    )
    assert.ok(granted.grantId)
    return granted.grantId
  }
  /**
   * An offer bought together with its first class, as the booking checkout settles it: the
   * purchase (+14) is written against that booking, then the class spends one credit (no rule).
   */
  const buyOfferWithClass = async (clientId: string, offer: { id: string; name: string; credits: number; unlimited: boolean; validityDays: number | null }, classSessionId: string) => {
    const payment = await payForOffer(clientId, offer)
    return db.$transaction(async (tx) => {
      const booking = await tx.booking.create({
        data: { studioId: studio.id, clientId, classSessionId, status: "CONFIRMED", paymentId: payment.id },
      })
      const granted = await grantClientCredits(tx, {
        studio: studioMode,
        studioId: studio.id,
        clientId,
        locationId: location.id,
        amount: offer.credits,
        ledger: { reason: "pack_purchase", source: "stripe", bookingId: booking.id, paymentId: payment.id },
        grant: passGrant(offer),
      })
      assert.ok(granted.grantId)
      const spent = await decrementClientCredits(tx, {
        studio: studioMode,
        studioId: studio.id,
        clientId,
        locationId: location.id,
        debits: [{ grantId: granted.grantId, ledger: { reason: "pack_booking", source: "stripe", bookingId: booking.id, paymentId: payment.id } }],
        excludedGrantIds: [granted.grantId],
      })
      assert.equal(spent.ok, true)
      return granted.grantId
    })
  }
  /** A studio's ordinary credit (no payment), for example one added by hand. */
  const giveManualCredit = async (clientId: string, amount: number, expiresInDays = 60) => {
    const granted = await db.$transaction((tx) =>
      grantClientCredits(tx, {
        studio: studioMode,
        studioId: studio.id,
        clientId,
        locationId: location.id,
        amount,
        ledger: { reason: "manual_adjustment", source: "studio_manual_credit_adjustment" },
        grant: { kind: ClientCreditGrantKind.MANUAL, title: "Added by the studio", expiresAt: new Date(Date.now() + expiresInDays * DAY) },
      })
    )
    assert.ok(granted.grantId)
    return granted.grantId
  }

  const balance = (clientId: string) =>
    getClientCreditBalance(db, { studio: studioMode, studioId: studio.id, clientId, locationId: location.id })
  const activeBookings = (clientId: string) =>
    db.booking.findMany({ where: { clientId, status: { not: "CANCELLED" } }, orderBy: { createdAt: "asc" } })
  const debitsFrom = async (grantId: string) =>
    (
      await db.clientCreditLedger.findMany({
        where: { clientCreditGrantId: grantId, delta: { lt: 0 } },
        select: { delta: true },
      })
    ).length

  const webBook = async (clientId: string, email: string, body: Record<string, unknown>) => {
    const token = createClientToken({ clientId, studioId: studio.id, email })
    assert.ok(token, "JWT_SECRET must be set")
    const response = await webBookRoute(
      new NextRequest(`http://localhost/api/booking/${studio.subdomain}/book`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ bookingType: "single", useCredit: true, ...body }),
      }),
      { params: Promise.resolve({ subdomain: studio.subdomain }) }
    )
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  const appBook = async (client: { id: string; email: string; firstName: string; lastName: string }, classSessionId: string) => {
    const token = signMobileToken({
      sub: client.id,
      actorType: "CLIENT",
      role: "CLIENT",
      studioId: studio.id,
      studioSubdomain: studio.subdomain,
      email: client.email,
      firstName: client.firstName,
      lastName: client.lastName,
      clientId: client.id,
    })
    assert.ok(token, "JWT_SECRET must be set")
    const response = await mobileBookRoute(
      new NextRequest("http://localhost/api/mobile/schedule/book", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ classSessionId, useCredit: true }),
      })
    )
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  const classOn = (days: number, hour: number) => makeClass(at(days, hour))

  return {
    studio, owner, location, classes, studioMode, referAFriend, welcomeBack, classOn, makeOffer,
    makeClient, buyOffer, buyOfferWithClass, giveManualCredit, balance, activeBookings, debitsFrom, webBook, appBook,
  }
}

type Setup = Awaited<ReturnType<typeof setUp>>

/** Tommy's member: Friday-to-Sunday classes on the pass, then guests on the same days. */
async function websiteKeepsThePassToOnePlaceADay(s: Setup) {
  const member = await s.makeClient("tommys-member")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  assert.equal(await s.balance(member.id), 14)

  const saturday = await s.webBook(member.id, member.email, { classSessionId: s.classes.saturdayMorning.id })
  assert.equal(saturday.status, 200, JSON.stringify(saturday.body))

  // Adding a guest to the same class: refused, nothing booked, no credit spent.
  const guest = await s.webBook(member.id, member.email, {
    classSessionId: s.classes.saturdayMorning.id,
    addPerson: true,
    guestName: "Guest",
  })
  assert.equal(guest.status, 400, JSON.stringify(guest.body))
  assert.match(String(guest.body.error), /^Your Refer a friend pass covers one class a day, so it can't pay for another place on Saturday \d{1,2} \w+\. You can still pay for this place by card\.$/)
  assert.equal(await s.balance(member.id), 13, "the refused guest place spent nothing")
  assert.equal((await s.activeBookings(member.id)).length, 1, "and booked nothing")

  // Two places at once on another day: one would be fine, two are not, and nothing is half-booked.
  const two = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id, quantity: 2 })
  assert.equal(two.status, 400, JSON.stringify(two.body))
  assert.match(String(two.body.error), /Sunday/)
  assert.equal((await s.activeBookings(member.id)).length, 1)
  assert.equal(await s.balance(member.id), 13)

  const sunday = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id })
  assert.equal(sunday.status, 200, JSON.stringify(sunday.body))

  // A second class later the same Saturday: refused too.
  const evening = await s.webBook(member.id, member.email, { classSessionId: s.classes.saturdayEvening.id })
  assert.equal(evening.status, 400, JSON.stringify(evening.body))
  assert.match(String(evening.body.error), /one class a day/)

  // Several days in one go: one place each is fine.
  const twoDays = await s.webBook(member.id, member.email, {
    classSessionId: s.classes.monday.id,
    classSessionIds: [s.classes.monday.id, s.classes.tuesday.id],
  })
  assert.equal(twoDays.status, 200, JSON.stringify(twoDays.body))
  assert.equal(await s.debitsFrom(pass), 4)
  assert.equal(await s.balance(member.id), 10)

  // Cancelling frees the day: the studio removes Saturday morning (credit back), the evening books.
  const saturdayBooking = (await s.activeBookings(member.id)).find((booking) => booking.classSessionId === s.classes.saturdayMorning.id)
  assert.ok(saturdayBooking)
  const cancelled = await cancelStaffClassBooking({
    studioId: s.studio.id,
    actorUserId: s.owner.id,
    classSessionId: s.classes.saturdayMorning.id,
    bookingId: saturdayBooking.id,
    source: "studio_schedule",
  })
  assert.equal(cancelled.kind, "CANCELLED", JSON.stringify(cancelled))
  const eveningAfterCancel = await s.webBook(member.id, member.email, { classSessionId: s.classes.saturdayEvening.id })
  assert.equal(eveningAfterCancel.status, 200, JSON.stringify(eveningAfterCancel.body))
  return { pass }
}

/** Bought together with its first class: that class's day counts like any other. */
async function passBoughtWithAClassCountsThatDay(s: Setup) {
  const member = await s.makeClient("bought-with-class")
  const pass = await s.buyOfferWithClass(member.id, s.referAFriend, s.classes.saturdayMorning.id)
  assert.equal(await s.balance(member.id), 13)
  const guest = await s.webBook(member.id, member.email, {
    classSessionId: s.classes.saturdayMorning.id,
    addPerson: true,
    guestName: "Guest",
  })
  assert.equal(guest.status, 400, JSON.stringify(guest.body))
  assert.match(String(guest.body.error), /one class a day, so it can't pay for another place on Saturday/)
  const evening = await s.appBook(member, s.classes.saturdayEvening.id)
  assert.equal(evening.status, 400, JSON.stringify(evening.body))
  assert.equal(evening.body.code, ONE_CLASS_A_DAY_CODE)
  assert.ok(await findOneClassADayConflict(db, [{ classSessionId: s.classes.saturdayEvening.id, grantId: pass }]))
  const sunday = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id })
  assert.equal(sunday.status, 200, JSON.stringify(sunday.body))
  assert.equal(await s.debitsFrom(pass), 2)
}

/** A pass bought with no end date is still spent before credits that end later, after ones that end sooner. */
async function passIsSpentInTheRightOrder(s: Setup) {
  const member = await s.makeClient("spend-order")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const later = await s.giveManualCredit(member.id, 2, 60)
  const web = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id })
  assert.equal(web.status, 200, JSON.stringify(web.body))
  assert.equal(await s.debitsFrom(pass), 1, "the pass ends 14 days after Sunday, before a credit with 60 days left")
  const app = await s.appBook(member, s.classes.monday.id)
  assert.equal(app.status, 200, JSON.stringify(app.body))
  assert.equal(await s.debitsFrom(pass), 2, "the app spends in the same order")
  assert.equal(await s.debitsFrom(later), 0)
  const soon = await s.giveManualCredit(member.id, 1, 2)
  const tuesday = await s.webBook(member.id, member.email, { classSessionId: s.classes.tuesday.id })
  assert.equal(tuesday.status, 200, JSON.stringify(tuesday.body))
  assert.equal(await s.debitsFrom(soon), 1, "a credit ending in 2 days goes before the pass")
  assert.equal(await s.debitsFrom(pass), 2)
}

/** Editing the offer later never changes passes already sold; sales from before keep following it. */
async function soldPassesKeepTheirTerms(s: Setup) {
  const offer = await s.makeOffer("Edited pass", true, 14)
  const sold = await s.makeClient("sold-terms")
  const soldPass = await s.buyOffer(sold.id, offer)
  const older = await s.makeClient("older-sale")
  const olderPass = await s.buyOffer(older.id, offer, true)
  const morning = await s.classOn(12, 9)
  const evening = await s.classOn(12, 18)
  const tenDaysOn = await s.classOn(22, 9)
  for (const member of [sold, older]) {
    const first = await s.webBook(member.id, member.email, { classSessionId: morning.id })
    assert.equal(first.status, 200, JSON.stringify(first.body))
  }
  // The owner unticks Unlimited and shortens it to 7 days.
  await db.specialOffer.update({ where: { id: offer.id }, data: { unlimited: false, validityDays: 7, credits: 7 } })
  const soldEvening = await s.webBook(sold.id, sold.email, { classSessionId: evening.id })
  assert.equal(soldEvening.status, 400, "sold as one class a day, still one class a day")
  const soldLater = await s.webBook(sold.id, sold.email, { classSessionId: tenDaysOn.id })
  assert.equal(soldLater.status, 200, "sold as 14 days, still 14 days")
  const olderEvening = await s.webBook(older.id, older.email, { classSessionId: evening.id })
  assert.equal(olderEvening.status, 200, "a sale from before follows the offer as it is now")
  assert.equal(await s.debitsFrom(soldPass), 2)
  assert.equal(await s.debitsFrom(olderPass), 2)
}

/** A late cancellation keeps the credit, so its day still counts; one that gives the credit back frees it. */
async function lateCancelStillCountsTheDay(s: Setup) {
  const member = await s.makeClient("late-cancel")
  await s.buyOffer(member.id, s.referAFriend)
  const morning = await s.classOn(13, 9)
  const evening = await s.classOn(13, 18)
  const first = await s.webBook(member.id, member.email, { classSessionId: morning.id })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  const booking = (await s.activeBookings(member.id))[0]
  // Cancelled inside the studio's cancellation window: the booking ends, the credit isn't given back.
  await db.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED", cancelledAt: new Date() } })
  const second = await s.webBook(member.id, member.email, { classSessionId: evening.id })
  assert.equal(second.status, 400, "the late-cancelled class used that day's credit")
  assert.match(String(second.body.error), /one class a day/)
}

/** The booking page's credit chooser offers the pass in spend order, and not for a day it can't pay for. */
async function chooserListsThePassInOrder(s: Setup) {
  const member = await s.makeClient("chooser")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const pack = await s.giveManualCredit(member.id, 3, 60)
  const morning = await s.classOn(14, 9)
  const evening = await s.classOn(14, 18)
  const choices = async (classSessionId: string) =>
    (
      await arrangeCreditChoicesForClass(
        db,
        await listSpendableClientCreditGrants(db, { studio: s.studioMode, studioId: s.studio.id, clientId: member.id, locationId: s.location.id }),
        classSessionId
      )
    ).map((grant) => grant.id)
  assert.deepEqual(await choices(morning.id), [pass, pack], "the pass would end in 14 days, before the pack")
  const booked = await s.webBook(member.id, member.email, { classSessionId: morning.id, creditGrantId: pass })
  assert.equal(booked.status, 200, JSON.stringify(booked.body))
  assert.deepEqual(await choices(evening.id), [pack], "the pass already pays for that day")
}

/** A member with other credits too: the second place that day comes from them, not refused. */
async function otherCreditsPayForTheSecondPlace(s: Setup) {
  const member = await s.makeClient("pass-and-pack")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const manual = await s.giveManualCredit(member.id, 1)
  const two = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id, quantity: 2 })
  assert.equal(two.status, 200, JSON.stringify(two.body))
  assert.equal(await s.debitsFrom(pass), 1, "one place from the pass")
  assert.equal(await s.debitsFrom(manual), 1, "the friend's place from the other credit")
}

/** An ordinary offer (a 4-class pack) is not limited: two places on one day are fine. */
async function ordinaryPacksAreUnchanged(s: Setup) {
  const member = await s.makeClient("welcome-back")
  const pack = await s.buyOffer(member.id, s.welcomeBack)
  const two = await s.webBook(member.id, member.email, { classSessionId: s.classes.sunday.id, quantity: 2 })
  assert.equal(two.status, 200, JSON.stringify(two.body))
  assert.equal(await s.debitsFrom(pack), 2)
}

/** The phone apps book one place at a time: a second class on a used day is refused with the reason. */
async function appKeepsThePassToOnePlaceADay(s: Setup) {
  const member = await s.makeClient("app-member")
  await s.buyOffer(member.id, s.referAFriend)
  const first = await s.appBook(member, s.classes.saturdayMorning.id)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  const second = await s.appBook(member, s.classes.saturdayEvening.id)
  assert.equal(second.status, 400, JSON.stringify(second.body))
  assert.equal(second.body.code, ONE_CLASS_A_DAY_CODE)
  assert.match(String(second.body.error), /^Your Refer a friend pass covers one class a day, so it can't pay for another place on Saturday/)
  assert.equal((await s.activeBookings(member.id)).length, 1, "the refused app booking was rolled back")
  assert.equal(await s.balance(member.id), 13)

  // With another credit, the app books the second class from it.
  const manual = await s.giveManualCredit(member.id, 1)
  const withOther = await s.appBook(member, s.classes.saturdayEvening.id)
  assert.equal(withOther.status, 200, JSON.stringify(withOther.body))
  assert.equal(await s.debitsFrom(manual), 1)
}

/** Staff booking a member in with their credit get the reason; putting a refused move back is allowed. */
async function staffSeeTheReason(s: Setup) {
  const member = await s.makeClient("staff-member")
  await s.buyOffer(member.id, s.referAFriend)
  const first = await addStaffClassBooking({
    studioId: s.studio.id,
    actorUserId: s.owner.id,
    classSessionId: s.classes.sunday.id,
    body: { mode: "existing_credit", clientId: member.id, quantity: 1 },
    allowedModes: ["existing_credit"],
    source: "studio_schedule",
  })
  assert.equal(first.kind, "BOOKED", JSON.stringify(first))
  // Another class later that Sunday.
  const sameDayOtherClass = await db.classSession.create({
    data: {
      studioId: s.studio.id,
      classTypeId: s.classes.sunday.classTypeId,
      teacherId: s.classes.sunday.teacherId,
      locationId: s.location.id,
      startTime: new Date(s.classes.sunday.startTime.getTime() + 4 * 60 * 60 * 1000),
      endTime: new Date(s.classes.sunday.startTime.getTime() + 5 * 60 * 60 * 1000),
      capacity: 10,
    },
  })
  const refused = await addStaffClassBooking({
    studioId: s.studio.id,
    actorUserId: s.owner.id,
    classSessionId: sameDayOtherClass.id,
    body: { mode: "existing_credit", clientId: member.id, quantity: 1 },
    allowedModes: ["existing_credit"],
    source: "studio_schedule",
  })
  assert.equal(refused.kind, "ONE_CLASS_A_DAY", JSON.stringify(refused))
  assert.match(String("message" in refused ? refused.message : ""), /^This client's Refer a friend pass covers one class a day, so it can't pay for another place on Sunday/)
  const putBack = await addStaffClassBooking({
    studioId: s.studio.id,
    actorUserId: s.owner.id,
    classSessionId: sameDayOtherClass.id,
    body: { mode: "existing_credit", clientId: member.id, quantity: 1 },
    allowedModes: ["existing_credit"],
    source: "studio_schedule",
    skipOneClassADay: true,
  })
  assert.equal(putBack.kind, "BOOKED", "a move that is put back restores its place")
}

/** Payments that went through are never refused: settlement spends without the rule. */
async function settlementsAreUnchanged(s: Setup) {
  const member = await s.makeClient("settlement")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const result = await db.$transaction(async (tx) => {
    const bookings = []
    for (let seat = 1; seat <= 2; seat += 1) {
      bookings.push(await tx.booking.create({
        data: { studioId: s.studio.id, clientId: member.id, classSessionId: s.classes.tuesday.id, status: "CONFIRMED", seatNumber: seat, isPrimarySeat: seat === 1 },
      }))
    }
    return decrementClientCredits(tx, {
      studio: s.studioMode,
      studioId: s.studio.id,
      clientId: member.id,
      locationId: s.location.id,
      debits: bookings.map((booking) => ({ ledger: { reason: "booking", source: "existing_credit", bookingId: booking.id } })),
    })
  })
  assert.equal(result.ok, true)
  assert.equal(await s.debitsFrom(pass), 2)
}

/** The card checkout check, before any payment starts. */
async function checkoutCheckRefusesBeforePaying(s: Setup, pass: string) {
  // Sunday and Monday are already booked on the pass in the website test.
  const usedDay = await findOneClassADayConflict(db, [{ classSessionId: s.classes.sunday.id, grantId: pass }])
  assert.ok(usedDay)
  assert.equal(usedDay.title, "Refer a friend")
  assert.match(usedDay.dayLabel, /^Sunday \d{1,2} \w+$/)
  const fresh = await db.classSession.create({
    data: {
      studioId: s.studio.id,
      classTypeId: s.classes.sunday.classTypeId,
      teacherId: s.classes.sunday.teacherId,
      locationId: s.location.id,
      startTime: at(8, 10),
      endTime: at(8, 11),
      capacity: 10,
    },
  })
  assert.equal(await findOneClassADayConflict(db, [{ classSessionId: fresh.id, grantId: pass }]), null, "a free day is fine")
  assert.ok(
    await findOneClassADayConflict(db, [
      { classSessionId: fresh.id, grantId: pass },
      { classSessionId: fresh.id, grantId: pass },
    ]),
    "two places on one day from the pass are not"
  )
  assert.equal(
    await findOneClassADayConflict(db, [{ classSessionId: s.classes.sunday.id, grantId: null }]),
    null,
    "places paid by card are never limited"
  )
}

/** Two bookings racing for the same day on one pass: exactly one wins. */
async function racingBookingsCannotBothUseTheDay(s: Setup) {
  const member = await s.makeClient("racer")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const race = await db.classSession.create({
    data: {
      studioId: s.studio.id,
      classTypeId: s.classes.sunday.classTypeId,
      teacherId: s.classes.sunday.teacherId,
      locationId: s.location.id,
      startTime: at(9, 8),
      endTime: at(9, 9),
      capacity: 10,
    },
  })
  const raceLater = await db.classSession.create({
    data: {
      studioId: s.studio.id,
      classTypeId: s.classes.sunday.classTypeId,
      teacherId: s.classes.sunday.teacherId,
      locationId: s.location.id,
      startTime: at(9, 17),
      endTime: at(9, 18),
      capacity: 10,
    },
  })
  const attempt = (classSessionId: string, useSingle: boolean) =>
    db.$transaction(async (tx) => {
      const booking = await tx.booking.create({
        data: { studioId: s.studio.id, clientId: member.id, classSessionId, status: "CONFIRMED" },
      })
      const input = {
        studio: s.studioMode,
        studioId: s.studio.id,
        clientId: member.id,
        locationId: s.location.id,
        enforceOneClassADay: true,
      }
      const result = useSingle
        ? await decrementClientCredit(tx, { ...input, ledger: { reason: "booking", source: "mobile_client_booking", bookingId: booking.id } })
        : await decrementClientCredits(tx, { ...input, debits: [{ ledger: { reason: "booking", source: "client_booking", bookingId: booking.id } }] })
      if (!result.ok) throw new Error(result.oneClassADay ? "ONE_CLASS_A_DAY" : "NO_CREDIT")
      return result
    }, { maxWait: 10_000, timeout: 30_000 })
  const outcomes = await Promise.allSettled([attempt(race.id, false), attempt(raceLater.id, true)])
  const won = outcomes.filter((outcome) => outcome.status === "fulfilled").length
  const refused = outcomes.filter(
    (outcome) => outcome.status === "rejected" && String((outcome.reason as Error).message) === "ONE_CLASS_A_DAY"
  ).length
  assert.equal(won, 1, JSON.stringify(outcomes.map((outcome) => outcome.status === "rejected" ? String(outcome.reason) : "ok")))
  assert.equal(refused, 1)
  assert.equal(await s.debitsFrom(pass), 1)
}

/**
 * The re-check under the lock, made certain: one booking holds the pass's locks and commits a
 * second later, after the other booking has already planned to use the same day. With no other
 * credits the waiting booking is refused; with another credit it plans again and uses that.
 */
async function aBookingThatCommitsWhileWaitingIsSeen(s: Setup, withOtherCredit: boolean, dayOffset: number) {
  const member = await s.makeClient(withOtherCredit ? "waiter-with-credit" : "waiter")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const other = withOtherCredit ? await s.giveManualCredit(member.id, 1) : null
  const { paymentId } = await db.clientCreditGrant.findUniqueOrThrow({ where: { id: pass }, select: { paymentId: true } })
  assert.ok(paymentId)
  const makeClassOnDay = (hour: number) =>
    db.classSession.create({
      data: {
        studioId: s.studio.id,
        classTypeId: s.classes.sunday.classTypeId,
        teacherId: s.classes.sunday.teacherId,
        locationId: s.location.id,
        startTime: at(dayOffset, hour),
        endTime: at(dayOffset, hour + 1),
        capacity: 10,
      },
    })
  const morning = await makeClassOnDay(8)
  const evening = await makeClassOnDay(17)
  const spend = (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], bookingId: string) =>
    decrementClientCredits(tx, {
      studio: s.studioMode,
      studioId: s.studio.id,
      clientId: member.id,
      locationId: s.location.id,
      debits: [{ ledger: { reason: "booking", source: "client_booking", bookingId } }],
      enforceOneClassADay: true,
    })
  let holderHasLock!: () => void
  const lockHeld = new Promise<void>((resolve) => { holderHasLock = resolve })
  const holder = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`
    const booking = await tx.booking.create({ data: { studioId: s.studio.id, clientId: member.id, classSessionId: morning.id, status: "CONFIRMED" } })
    const result = await spend(tx, booking.id)
    holderHasLock()
    await tx.$queryRaw`SELECT pg_sleep(1.5)::text`
    return result
  }, { maxWait: 10_000, timeout: 30_000 })
  await lockHeld
  const waiter = db.$transaction(async (tx) => {
    const booking = await tx.booking.create({ data: { studioId: s.studio.id, clientId: member.id, classSessionId: evening.id, status: "CONFIRMED" } })
    return spend(tx, booking.id)
  }, { maxWait: 10_000, timeout: 30_000 })
  const [held, waited] = await Promise.all([holder, waiter])
  assert.equal(held.ok, true)
  if (other) {
    assert.equal(waited.ok, true, "after losing the day it plans again and pays from the other credit")
    assert.equal(await s.debitsFrom(other), 1)
    assert.equal(await s.debitsFrom(pass), 1)
  } else {
    assert.equal(waited.ok, false, "the waiting booking must see the day the other one just used")
    assert.equal(waited.ok === false && waited.oneClassADay?.title, "Refer a friend")
    assert.equal(await s.debitsFrom(pass), 1)
  }
}

/**
 * The 14 days start with the first booked class (Charlie, 25 Nov 2026), every class paid with the
 * pass must fall inside them, and the nightly job expires what's left the day after the last one.
 */
async function daysStartWithTheFirstClass(s: Setup) {
  const member = await s.makeClient("first-class-days")
  const pass = await s.buyOffer(member.id, s.referAFriend)
  const idle = await s.buyOffer((await s.makeClient("never-booked")).id, s.referAFriend)
  const first = await s.classOn(20, 10)
  const inside = await s.classOn(25, 10)
  const lastDay = await s.classOn(33, 10)
  const dayAfter = await s.classOn(34, 10)
  const dayBefore = await s.classOn(19, 10)

  const booked = await s.webBook(member.id, member.email, { classSessionId: first.id })
  assert.equal(booked.status, 200, JSON.stringify(booked.body))
  const { expiresAt } = await db.clientCreditGrant.findUniqueOrThrow({ where: { id: pass }, select: { expiresAt: true } })
  assert.equal(expiresAt, null, "the end date is never written: the days are worked out from the first class")
  assert.equal((await s.webBook(member.id, member.email, { classSessionId: inside.id })).status, 200)
  const fourteenth = await s.webBook(member.id, member.email, { classSessionId: lastDay.id })
  assert.equal(fourteenth.status, 200, JSON.stringify(fourteenth.body))

  const tooLate = await s.webBook(member.id, member.email, { classSessionId: dayAfter.id })
  assert.equal(tooLate.status, 400, JSON.stringify(tooLate.body))
  assert.match(
    String(tooLate.body.error),
    /^Your Refer a friend pass covers 14 days from your first class \(\d{1,2} \w+ to \d{1,2} \w+\), so it can't pay for a class on \w+ \d{1,2} \w+\. You can still pay for this place by card\.$/
  )
  const tooEarly = await s.webBook(member.id, member.email, { classSessionId: dayBefore.id })
  assert.equal(tooEarly.status, 400, "a class the day before would make it 15 days")
  const app = await s.appBook(member, dayAfter.id)
  assert.equal(app.status, 400, JSON.stringify(app.body))
  assert.equal(app.body.code, ONE_CLASS_A_DAY_CODE)
  assert.match(String(app.body.error), /covers 14 days from your first class/)
  assert.equal((await findOneClassADayConflict(db, [{ classSessionId: dayAfter.id, grantId: pass }]))?.reason, "OUTSIDE_DAYS")
  assert.equal(await s.debitsFrom(pass), 3)

  // Another credit pays for a class after the 14 days.
  const manual = await s.giveManualCredit(member.id, 1)
  const fromOther = await s.webBook(member.id, member.email, { classSessionId: dayAfter.id })
  assert.equal(fromOther.status, 200, JSON.stringify(fromOther.body))
  assert.equal(await s.debitsFrom(manual), 1)
  assert.equal(await s.debitsFrom(pass), 3)

  // Nightly: nothing goes while the days run (the job may expire other finished passes here).
  await expireFinishedUnlimitedPasses(at(33, 12))
  assert.deepEqual(
    await db.clientCreditGrant.findUniqueOrThrow({ where: { id: pass }, select: { status: true, remainingCredits: true } }),
    { status: "ACTIVE", remainingCredits: 11 }
  )
  assert.equal((await findFinishedUnlimitedPasses(db, at(34, 1), [pass])).length, 1, "over the day after the 14th")
  await expireFinishedUnlimitedPasses(at(34, 1))
  assert.deepEqual(
    await db.clientCreditGrant.findUniqueOrThrow({ where: { id: pass }, select: { status: true, remainingCredits: true, expiresAt: true } }),
    { status: "EXPIRED", remainingCredits: 0, expiresAt: null }
  )
  const expiry = await db.clientCreditLedger.findFirstOrThrow({ where: { clientCreditGrantId: pass, reason: "credit_expiry" } })
  assert.equal(expiry.delta, -11)
  assert.equal(await s.balance(member.id), 0)
  assert.equal((await findFinishedUnlimitedPasses(db, at(40, 1), [pass])).length, 0, "an expired pass is not picked up again")
  // A pass with no class booked hasn't started: it never runs down.
  await expireFinishedUnlimitedPasses(at(200, 1))
  assert.deepEqual(
    await db.clientCreditGrant.findUniqueOrThrow({ where: { id: idle }, select: { status: true, remainingCredits: true } }),
    { status: "ACTIVE", remainingCredits: 14 }
  )
}

async function main() {
  requireLocalDatabase()
  for (const locationScoped of [false, true]) {
    const s = await setUp(locationScoped)
    const { pass } = await websiteKeepsThePassToOnePlaceADay(s)
    await passBoughtWithAClassCountsThatDay(s)
    await otherCreditsPayForTheSecondPlace(s)
    await passIsSpentInTheRightOrder(s)
    await soldPassesKeepTheirTerms(s)
    await lateCancelStillCountsTheDay(s)
    await chooserListsThePassInOrder(s)
    await ordinaryPacksAreUnchanged(s)
    await appKeepsThePassToOnePlaceADay(s)
    await staffSeeTheReason(s)
    await settlementsAreUnchanged(s)
    await checkoutCheckRefusesBeforePaying(s, pass)
    await racingBookingsCannotBothUseTheDay(s)
    await aBookingThatCommitsWhileWaitingIsSeen(s, false, 10)
    await aBookingThatCommitsWhileWaitingIsSeen(s, true, 11)
    // Last: its nightly job runs as if weeks had passed.
    await daysStartWithTheFirstClass(s)
    console.log(`one class a day (${locationScoped ? "location credits" : "shared credits"}): ok`)
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
