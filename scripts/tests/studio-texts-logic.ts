import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  describeTextNumberSkip,
  formatTextSender,
  maskTextNumber,
  nationalMobileDigits,
  normalizeTextNumber,
  parseTextSender,
  studioUsesUkIrishNumbers,
} from "../../src/lib/texts/phone-numbers"
import {
  GROUPED_TEXT_WORDING,
  TEXT_TEMPLATE_DEFINITIONS,
  TEXT_TEST_WORDING,
  appendTextFooter,
  getTextTemplateDefinition,
  isLegacyTextTemplateBody,
  marketingTextFooter,
  measureText,
  renderTextTemplate,
  resolveTextTemplateBody,
  textDateLabel,
  textDayLabel,
  textLink,
  textTimeLabel,
  toPlainTextCharacters,
} from "../../src/lib/texts/wording"
import {
  COUNTED_TEXT_STATUSES,
  TEXT_KINDS,
  TEXT_KIND_SWITCH,
  TEXT_REPLY_CONSENT_SOURCE,
  buildTextOptOutCode,
  confirmationDedupeKey,
  groupTextsByClient,
  isClassReminderDue,
  previousTextOutcome,
  reminderDedupeKey,
  testTextVerifiesAccount,
  textReplyConsentChange,
  waitlistTextDedupeKey,
  mapTwilioMessageStatus,
  nextTextMonthStart,
  parseTextOptOutCode,
  parseTextReplyKeyword,
  shouldApplyTextStatus,
  textMonthStart,
  verifyTextOptOutCode,
} from "../../src/lib/texts/logic"
import {
  decryptStudioTextToken,
  encryptStudioTextToken,
  isTextCredentialEnvelope,
} from "../../src/lib/texts/credentials"
import { TWILIO_ACCOUNT_SID_PATTERN, getTextTransport, resolveTextTransportMode } from "../../src/lib/texts/transport"
import { appendMarketingOptOut } from "../../src/lib/marketing/opt-out"
import { STUDIO_FEATURES, getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"

const repoRoot = process.cwd()
const readSource = (file: string) => readFileSync(path.join(repoRoot, file), "utf8")

async function main() {
  // ---- Phone numbers: every way UK and Irish customers type a mobile, tidied to one form.
  const uk = "+447700900123"
  const ie = "+353871234567"
  for (const raw of ["+44 7700 900123", "07700 900123", "07700900123", "0044 7700 900123", "447700900123", "+44 (0) 7700 900123", "+4407700900123", "7700 900123", " 07700-900-123 "]) {
    assert.deepEqual(normalizeTextNumber(raw), { ok: true, e164: uk, country: "UK" }, raw)
  }
  for (const raw of ["087 123 4567", "0871234567", "+353 87 123 4567", "+353 087 123 4567", "00353 87 123 4567", "353871234567", "87 123 4567", "(087) 123-4567"]) {
    assert.deepEqual(normalizeTextNumber(raw), { ok: true, e164: ie, country: "IE" }, raw)
  }
  assert.equal(normalizeTextNumber("+353 83 123 4567").ok, true)
  assert.equal(normalizeTextNumber("+353 89 123 4567").ok, true)
  // Landlines and part-numbers are never texted: Donegal (074), Dublin (01), London (020), Enniskillen (028).
  for (const raw of ["074 912 3456", "01 234 5678", "020 7946 0123", "028 6632 1234", "+353 87 123 456", "+44 7700 90012", "0870 123 4567", "+44 1234 567890"]) {
    assert.deepEqual(normalizeTextNumber(raw), { ok: false, reason: "not_a_mobile" }, raw)
  }
  for (const raw of ["+61 412 345 678", "+1 202 555 0123", "+31 6 12345678"]) {
    assert.deepEqual(normalizeTextNumber(raw), { ok: false, reason: "other_country" }, raw)
  }
  assert.deepEqual(normalizeTextNumber(null), { ok: false, reason: "no_number" })
  assert.deepEqual(normalizeTextNumber("   "), { ok: false, reason: "no_number" })
  assert.deepEqual(normalizeTextNumber("call me"), { ok: false, reason: "not_a_number" })
  assert.deepEqual(normalizeTextNumber("someone@example.com"), { ok: false, reason: "not_a_number" })
  assert.deepEqual(normalizeTextNumber("07700+900123"), { ok: false, reason: "not_a_number" })
  // Numbers without a country code are only read as UK/Irish for a UK or Irish studio.
  assert.equal(studioUsesUkIrishNumbers("UK"), true)
  assert.equal(studioUsesUkIrishNumbers("IE"), true)
  assert.equal(studioUsesUkIrishNumbers("US"), false)
  assert.equal(studioUsesUkIrishNumbers(null), false)
  assert.deepEqual(normalizeTextNumber("7700 900123", { nationalFormats: false }), { ok: false, reason: "other_country" })
  assert.deepEqual(normalizeTextNumber("07700 900123", { nationalFormats: false }), { ok: false, reason: "other_country" })
  assert.deepEqual(normalizeTextNumber("+44 7700 900123", { nationalFormats: false }), { ok: true, e164: uk, country: "UK" })
  assert.equal(nationalMobileDigits(uk), "7700900123")
  assert.equal(nationalMobileDigits(ie), "871234567")
  assert.equal(maskTextNumber(uk), "07700 •••123")
  assert.equal(maskTextNumber("087 123 4567"), "087 •••567")
  assert.equal(maskTextNumber("12"), "•••")
  assert.equal(describeTextNumberSkip("not_a_mobile"), "Landline or incomplete number")
  assert.equal(formatTextSender("+447700900100"), "+44 7700 900100")
  assert.equal(formatTextSender("+353871234567"), "+353 87 123 4567")
  assert.equal(formatTextSender("Reformed"), "Reformed")

  // ---- Senders: a Twilio number or a name of up to 11 letters.
  assert.deepEqual(parseTextSender("+44 7700 900123"), { ok: true, kind: "number", value: uk })
  assert.deepEqual(parseTextSender("07700 900123"), { ok: true, kind: "number", value: uk })
  assert.deepEqual(parseTextSender("+1 202 555 0123"), { ok: true, kind: "number", value: "+12025550123" })
  assert.deepEqual(parseTextSender("Reformed"), { ok: true, kind: "name", value: "Reformed" })
  assert.deepEqual(parseTextSender(" River Flow "), { ok: true, kind: "name", value: "River Flow" })
  assert.equal(parseTextSender("Reformed Pilates").ok, false, "12+ characters")
  assert.equal(parseTextSender("Re-formed!").ok, false, "symbols")
  assert.equal(parseTextSender("12345").ok, false, "digits only is neither a number nor a name")
  assert.equal(parseTextSender("").ok, false)
  assert.equal(parseTextSender("Two  spaces").ok, false)

  // ---- Wording: defaults fit in one text with realistic details, and old defaults are replaced.
  const sample = {
    firstName: "Aoife",
    className: "Reformer Flow",
    date: "Tue 30 Sep",
    time: "6:30pm",
    day: "tomorrow",
    locationName: "Donegal Town",
    teacherName: "Emily Byrne",
    studioName: "Reformed",
    claimUrl: textLink("https://www.thecurrent.app/reformed/book?claim=cmf3k2q9x0001ab12cd34ef56"),
    manageUrl: textLink("https://www.thecurrent.app/reformed/account"),
    count: 3,
  }
  assert.equal(TEXT_TEMPLATE_DEFINITIONS.length, 4)
  for (const definition of TEXT_TEMPLATE_DEFINITIONS) {
    const text = renderTextTemplate(definition.body, sample)
    assert.ok(!/\{\{/.test(text), `${definition.type} leaves no variables behind`)
    assert.equal(measureText(text).parts, 1, `${definition.type} default is one text: ${text} (${text.length})`)
    for (const name of definition.body.match(/\{\{(\w+)\}\}/g) || []) {
      assert.ok(definition.variables.includes(name.slice(2, -2)), `${definition.type} lists ${name}`)
    }
  }
  for (const wording of Object.values(GROUPED_TEXT_WORDING)) {
    assert.equal(measureText(renderTextTemplate(wording, sample)).parts, 1)
  }
  assert.equal(
    renderTextTemplate(getTextTemplateDefinition("BOOKING_CONFIRMATION")!.body, sample),
    "Hi Aoife, you are booked into Reformer Flow on Tue 30 Sep at 6:30pm, Donegal Town. See you there! - Reformed"
  )
  // The reminder points to the cancel link. Replying "Cancel" is an opt-out word for Twilio and
  // would stop every text to the customer, so the wording must not invite a reply.
  const reminderDefault = getTextTemplateDefinition("CLASS_REMINDER_24HR")!.body
  assert.equal(
    renderTextTemplate(reminderDefault, sample),
    "Hi Aoife, see you tomorrow at 6:30pm for Reformer Flow, Donegal Town. Can't make it? Cancel online: www.thecurrent.app/reformed/account - Reformed"
  )
  assert.ok(reminderDefault.includes("{{manageUrl}}"))
  assert.doesNotMatch(reminderDefault, /please cancel|reply/i)
  assert.equal(
    resolveTextTemplateBody("CLASS_REMINDER_24HR", "Hi {{firstName}}, a reminder: {{className}} is {{day}} at {{time}}, {{locationName}}. Can't make it? Please cancel so someone else can come. - {{studioName}}"),
    reminderDefault,
    "the first reminder wording is replaced"
  )
  assert.equal(renderTextTemplate("Hi {{firstName}}, see you at {{time}}, {{locationName}}. Bye", { firstName: "Sam", time: "6pm" }), "Hi Sam, see you at 6pm. Bye")
  assert.equal(renderTextTemplate("{{ firstName }} {{unknown}}!", { firstName: "Sam" }), "Sam!")
  assert.equal(renderTextTemplate(TEXT_TEST_WORDING, { studioName: "Reformed" }), "Test text from Current for Reformed. If this arrived, the studio's texts are working.")
  // The wording both studios have today was written by the app and never edited: it moves to the new defaults.
  const reformedWaitlist = "{{firstName}}, a spot opened in {{className}} on {{date}}! Claim it now: {{claimUrl}} (expires in 2hrs) - {{studioName}}"
  const riverflowWaitlist = "{{studioName}}: A spot opened in {{className}} on {{date}}! Claim it within 2 hours: {{claimUrl}}"
  assert.equal(resolveTextTemplateBody("WAITLIST_NOTIFICATION", reformedWaitlist), getTextTemplateDefinition("WAITLIST_NOTIFICATION")!.body)
  assert.equal(resolveTextTemplateBody("WAITLIST_NOTIFICATION", riverflowWaitlist), getTextTemplateDefinition("WAITLIST_NOTIFICATION")!.body)
  assert.equal(isLegacyTextTemplateBody("WAITLIST_NOTIFICATION", ` ${reformedWaitlist} `), true)
  assert.equal(resolveTextTemplateBody("BOOKING_CONFIRMATION", "Booked: {{className}}!"), "Booked: {{className}}!", "a studio's own wording is kept")
  assert.equal(resolveTextTemplateBody("CLASS_REMINDER_24HR", null), getTextTemplateDefinition("CLASS_REMINDER_24HR")!.body)
  assert.equal(resolveTextTemplateBody("CLASS_CANCELLED", "   "), getTextTemplateDefinition("CLASS_CANCELLED")!.body)

  // ---- Measuring: 160 plain characters is one text; symbols and fadas are made plain first.
  assert.deepEqual(measureText("a".repeat(160)), { length: 160, limit: 160, parts: 1, plainCharacters: true })
  assert.equal(measureText("a".repeat(161)).parts, 2)
  assert.equal(measureText("a".repeat(306)).parts, 2)
  assert.equal(measureText("a".repeat(307)).parts, 3)
  assert.equal(measureText("€".repeat(80)).length, 160, "the euro sign counts twice")
  assert.equal(measureText("See you there 🙂").plainCharacters, false)
  assert.equal(measureText("x".repeat(71) + "🙂").limit, 70)
  assert.equal(toPlainTextCharacters("Seán’s class – “Róisín”…"), "Sean's class - \"Roisin\"...")
  assert.equal(measureText(toPlainTextCharacters("Hi Siobhán, it’s on")).plainCharacters, true)
  assert.equal(measureText("Hi Siobhán").plainCharacters, false)

  // ---- Dates and times in the class's own time zone.
  const autumnEvening = new Date("2026-09-30T17:30:00Z")
  assert.equal(textDateLabel(autumnEvening, "Europe/Dublin"), "Wed 30 Sep")
  assert.equal(textTimeLabel(autumnEvening, "Europe/Dublin"), "6:30pm")
  assert.equal(textTimeLabel(autumnEvening, "Europe/London"), "6:30pm")
  assert.equal(textTimeLabel(new Date("2026-12-01T09:00:00Z"), "Europe/London"), "9am")
  assert.equal(textTimeLabel(new Date("2026-12-01T12:00:00Z"), "Europe/London"), "12pm")
  assert.equal(textTimeLabel(new Date("2026-12-01T00:15:00Z"), "Europe/London"), "12:15am")
  assert.equal(textDayLabel(autumnEvening, "Europe/Dublin", new Date("2026-09-29T18:00:00Z")), "tomorrow")
  assert.equal(textDayLabel(autumnEvening, "Europe/Dublin", new Date("2026-09-30T08:00:00Z")), "today")
  assert.equal(textDayLabel(autumnEvening, "Europe/Dublin", new Date("2026-09-27T18:00:00Z")), "on Wed 30 Sep")
  assert.equal(textLink("https://www.thecurrent.app/reformed/book"), "www.thecurrent.app/reformed/book")
  assert.equal(textLink("https://reformed.example.com/book"), "https://reformed.example.com/book", "only www. links lose https://")

  // ---- Marketing: every text ends with a way to stop them.
  assert.equal(marketingTextFooter({ senderKind: "number", wording: "Reply STOP to opt out", optOutLink: null }), "Reply STOP to opt out")
  assert.equal(marketingTextFooter({ senderKind: "number", wording: "  ", optOutLink: null }), "Reply STOP to opt out")
  assert.equal(marketingTextFooter({ senderKind: "number", wording: "Txt STOP to end", optOutLink: null }), "Txt STOP to end")
  assert.equal(
    marketingTextFooter({ senderKind: "name", wording: "Reply STOP to opt out", optOutLink: "https://www.thecurrent.app/t/abc" }),
    "Opt out: www.thecurrent.app/t/abc",
    "nobody can reply to a sender name, so it gets a link"
  )
  assert.equal(marketingTextFooter({ senderKind: "name", wording: "x", optOutLink: null }), "")
  assert.equal(appendTextFooter("Autumn offer!", "Reply STOP to opt out"), "Autumn offer!\nReply STOP to opt out")
  assert.equal(appendTextFooter("Autumn offer!\nReply STOP to opt out", "Reply STOP to opt out"), "Autumn offer!\nReply STOP to opt out")
  const withStudioFooter = appendMarketingOptOut({ body: "Autumn offer!", optOutUrl: "https://x.test/opt-out?token=abc", channel: "SMS", smsFooter: "Reply STOP to opt out" })
  assert.equal(withStudioFooter.body, "Autumn offer!\nReply STOP to opt out", "the long opt-out link is not added to texts any more")
  assert.equal(appendMarketingOptOut({ body: "Hi", optOutUrl: "https://x.test/o", channel: "EMAIL", smsFooter: "Reply STOP" }).body.includes("Reply STOP"), false)

  // ---- Short opt-out links: signed per studio and client.
  const secret = "texts-test-secret"
  const code = buildTextOptOutCode(secret, "studio_2fa9d0ecdf918d1be82b6a", "cmf3k2q9x0001ab12cd34ef56")
  const parsed = parseTextOptOutCode(code)
  assert.ok(parsed)
  assert.equal(parsed.clientId, "cmf3k2q9x0001ab12cd34ef56")
  assert.equal(verifyTextOptOutCode(secret, "studio_2fa9d0ecdf918d1be82b6a", parsed.clientId, parsed.signature), true)
  assert.equal(verifyTextOptOutCode(secret, "another_studio_id_000000", parsed.clientId, parsed.signature), false)
  assert.equal(verifyTextOptOutCode("other-secret", "studio_2fa9d0ecdf918d1be82b6a", parsed.clientId, parsed.signature), false)
  assert.equal(parseTextOptOutCode("not-a-code"), null)
  assert.equal(parseTextOptOutCode(`${parsed.clientId}.short`), null)
  assert.ok(code.length < 40, "short enough for a text")

  // ---- Auth Tokens are sealed per studio with the payment keyring.
  const keyring = { activeKeyId: "k1", keys: { k1: randomBytes(32) } }
  const envelope = encryptStudioTextToken("studio_a_0000000000", "twilio-auth-token", keyring)
  assert.ok(isTextCredentialEnvelope(envelope))
  assert.ok(!envelope.includes("twilio-auth-token"))
  assert.equal(decryptStudioTextToken("studio_a_0000000000", envelope, keyring), "twilio-auth-token")
  assert.equal(decryptStudioTextToken("studio_b_0000000000", envelope, keyring), null, "a token copied to another studio will not open")
  assert.equal(decryptStudioTextToken("studio_a_0000000000", envelope.slice(0, -2) + "AA", keyring), null, "tampering is caught")
  assert.equal(decryptStudioTextToken("studio_a_0000000000", envelope, { activeKeyId: "k2", keys: { k2: randomBytes(32) } }), null)
  assert.equal(decryptStudioTextToken("studio_a_0000000000", "plain-text-token", keyring), null, "an old plain-text token is never used")
  assert.equal(decryptStudioTextToken("studio_a_0000000000", null, keyring), null)
  assert.notEqual(encryptStudioTextToken("studio_a_0000000000", "same", keyring), encryptStudioTextToken("studio_a_0000000000", "same", keyring))
  const previousKeyring = process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING
  process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING = ""
  assert.throws(() => encryptStudioTextToken("studio_a_0000000000", "token"), /Secure storage/)
  assert.equal(decryptStudioTextToken("studio_a_0000000000", envelope), null)
  process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING = JSON.stringify({ activeKeyId: "k1", keys: { k1: Buffer.from(keyring.keys.k1).toString("base64") } })
  assert.equal(decryptStudioTextToken("studio_a_0000000000", envelope), "twilio-auth-token", "the server keyring opens it")
  process.env.PAYMENT_PROVIDER_CREDENTIAL_ENCRYPTION_KEYRING = previousKeyring

  // ---- Only the production site sends real texts.
  assert.equal(resolveTextTransportMode({ VERCEL_ENV: "production" }), "live")
  assert.equal(resolveTextTransportMode({ VERCEL_ENV: "preview" }), "log-only", "staging and previews use the staging database: never text")
  assert.equal(resolveTextTransportMode({}), "log-only")
  assert.equal(resolveTextTransportMode({ NODE_ENV: "production" }), "log-only", "a local production build still only logs")
  assert.equal(resolveTextTransportMode({ VERCEL_ENV: "production", SMS_TRANSPORT: "log" }), "log-only")
  assert.equal(resolveTextTransportMode({ SMS_TRANSPORT: "twilio" }), "live")
  assert.equal(TWILIO_ACCOUNT_SID_PATTERN.test(`AC${"a".repeat(32)}`), true)
  assert.equal(TWILIO_ACCOUNT_SID_PATTERN.test(`SK${"a".repeat(32)}`), false)
  const logOnly = getTextTransport()
  assert.equal(logOnly.mode, "log-only")
  assert.equal((await logOnly.checkAccount({ accountSid: `AC${"b".repeat(32)}`, authToken: "t" })).ok, true)
  assert.equal((await logOnly.checkAccount({ accountSid: "ACnope", authToken: "t" })).ok, false)
  const originalLog = console.log
  const logged: unknown[] = []
  console.log = (...args: unknown[]) => void logged.push(args)
  const sent = await logOnly.send({ accountSid: `AC${"b".repeat(32)}`, authToken: "t" }, { from: uk, to: ie, body: "Hello", statusCallback: null })
  console.log = originalLog
  assert.equal(sent.ok, true)
  assert.ok(sent.ok && sent.sid.startsWith("SMlog"))
  assert.ok(!JSON.stringify(logged).includes("871234567"), "the log never shows a customer's full number")

  // ---- Delivery reports and replies.
  assert.equal(mapTwilioMessageStatus("queued"), "QUEUED")
  assert.equal(mapTwilioMessageStatus("sent"), "SENT")
  assert.equal(mapTwilioMessageStatus("delivered"), "DELIVERED")
  assert.equal(mapTwilioMessageStatus("undelivered"), "UNDELIVERED")
  assert.equal(mapTwilioMessageStatus("failed"), "FAILED")
  assert.equal(mapTwilioMessageStatus("receiving"), null)
  assert.equal(shouldApplyTextStatus("SENDING", "SENT"), true)
  assert.equal(shouldApplyTextStatus("SENT", "DELIVERED"), true)
  assert.equal(shouldApplyTextStatus("DELIVERED", "SENT"), false, "a late 'sent' report never undoes 'delivered'")
  assert.equal(shouldApplyTextStatus("QUEUED", "QUEUED"), false)
  assert.equal(shouldApplyTextStatus("SKIPPED", "DELIVERED"), false)
  assert.equal(shouldApplyTextStatus("SENT", "UNDELIVERED"), true)
  for (const body of ["STOP", "stop", " Stop! ", "UNSUBSCRIBE", "Cancel", "end", "QUIT", "STOPALL", "Stop all"]) {
    assert.equal(parseTextReplyKeyword(body), "STOP", body)
  }
  for (const body of ["START", "start", "Unstop"]) assert.equal(parseTextReplyKeyword(body), "START", body)
  for (const body of ["Stop sending me these please", "Can't make it", "", "Yes", null]) assert.equal(parseTextReplyKeyword(body), null, String(body))

  // ---- A repeat of an earlier attempt reports what that attempt really did (review, 25 Sep).
  for (const status of ["QUEUED", "SENT", "DELIVERED", "UNDELIVERED"]) assert.equal(previousTextOutcome(status), "sent", status)
  assert.equal(previousTextOutcome("FAILED"), "failed", "a failed automation text is never recorded as sent on retry")
  assert.equal(previousTextOutcome("SKIPPED"), "skipped")
  assert.equal(previousTextOutcome("INCLUDED"), "skipped")
  assert.equal(previousTextOutcome("SENDING"), "in_doubt", "an interrupted send is neither retried nor counted as sent")

  // ---- STOP opts out; START only undoes a STOP (it never opts in someone who didn't agree).
  assert.equal(textReplyConsentChange("STOP", { marketingSmsOptIn: true, marketingConsentSource: "CLIENT_SIGNUP" }), false)
  assert.equal(textReplyConsentChange("STOP", { marketingSmsOptIn: false, marketingConsentSource: null }), null, "already out: left alone")
  assert.equal(textReplyConsentChange("START", { marketingSmsOptIn: false, marketingConsentSource: TEXT_REPLY_CONSENT_SOURCE }), true, "a STOP is undone")
  assert.equal(textReplyConsentChange("START", { marketingSmsOptIn: false, marketingConsentSource: null }), null, "never agreed: START does not opt them in")
  assert.equal(textReplyConsentChange("START", { marketingSmsOptIn: false, marketingConsentSource: "CLIENT_PROFILE" }), null, "opted out on their profile: START does not override it")
  assert.equal(textReplyConsentChange("START", { marketingSmsOptIn: true, marketingConsentSource: TEXT_REPLY_CONSENT_SOURCE }), null)

  // ---- Keys: one per booking or per waitlist opening.
  assert.equal(confirmationDedupeKey("bk1"), "confirm:bk1")
  assert.equal(reminderDedupeKey("bk1", new Date("2026-10-01T17:30:00.123Z")), "reminder:bk1:1790875800123")
  const firstOpening = waitlistTextDedupeKey("wl1", new Date("2026-10-01T09:00:00Z"))
  const secondOpening = waitlistTextDedupeKey("wl1", new Date("2026-10-01T09:04:00Z"))
  assert.ok(firstOpening && secondOpening && firstOpening !== secondOpening, "a second opening minutes later is texted too")
  assert.equal(waitlistTextDedupeKey("wl1", new Date("2026-10-01T09:00:00Z")), firstOpening, "the same opening is texted once")
  assert.equal(waitlistTextDedupeKey(null, new Date()), null)
  assert.equal(waitlistTextDedupeKey("wl1", null), null)

  // ---- Only a real Twilio send verifies an account; a log-only copy never does.
  assert.equal(testTextVerifiesAccount({ ok: true, logOnly: false }), true)
  assert.equal(testTextVerifiesAccount({ ok: true, logOnly: true }), false)
  assert.equal(testTextVerifiesAccount({ ok: false, logOnly: false }), false)

  // ---- Reminders: once, at the chosen time, never for a booking made inside the window.
  const classStart = new Date("2026-10-01T17:30:00Z")
  const switchedOn = new Date("2026-09-25T12:00:00Z")
  const due = (now: string, bookedAt: string, hoursBefore = 24, notBefore = switchedOn) =>
    isClassReminderDue({ now: new Date(now), classStart, bookedAt: new Date(bookedAt), hoursBefore, notBefore })
  assert.equal(due("2026-09-30T17:29:00Z", "2026-09-20T10:00:00Z"), false, "not yet")
  assert.equal(due("2026-09-30T17:30:00Z", "2026-09-20T10:00:00Z"), true, "24 hours before")
  assert.equal(due("2026-10-01T09:00:00Z", "2026-09-20T10:00:00Z"), true, "late but still useful")
  assert.equal(due("2026-10-01T17:10:00Z", "2026-09-20T10:00:00Z"), false, "not in the last half hour")
  assert.equal(due("2026-09-30T20:00:00Z", "2026-09-30T19:00:00Z"), false, "booked inside the window: the confirmation is enough")
  assert.equal(due("2026-10-01T15:30:00Z", "2026-09-20T10:00:00Z", 2), true, "two hours before")
  assert.equal(due("2026-10-01T15:29:00Z", "2026-09-20T10:00:00Z", 2), false)
  assert.equal(due("2026-09-30T18:00:00Z", "2026-09-20T10:00:00Z", 24, new Date("2026-09-30T18:00:00Z")), false, "switching on never sends reminders that were already due")
  assert.deepEqual(
    groupTextsByClient([
      { clientId: "a", classStart: new Date("2026-10-03T10:00:00Z"), id: 1 },
      { clientId: "b", classStart: new Date("2026-10-02T10:00:00Z"), id: 2 },
      { clientId: "a", classStart: new Date("2026-10-01T10:00:00Z"), id: 3 },
    ]).map((group) => group.map((item) => item.id)),
    [[3, 1], [2]],
    "one text per customer, earliest class first"
  )
  assert.equal(textMonthStart(new Date("2026-09-25T13:00:00Z")).toISOString(), "2026-09-01T00:00:00.000Z")
  assert.equal(nextTextMonthStart(new Date("2026-12-31T23:59:00Z")).toISOString(), "2027-01-01T00:00:00.000Z")
  assert.deepEqual([...COUNTED_TEXT_STATUSES].sort(), ["DELIVERED", "QUEUED", "SENDING", "SENT", "UNDELIVERED"])

  // ---- Switches: built, registered, and each kind of text has its own.
  const textSwitches = STUDIO_FEATURES.filter((feature) => feature.area === "texts")
  assert.deepEqual(textSwitches.map((feature) => feature.key).sort(), [
    "texts.bookingConfirmations",
    "texts.classCancelled",
    "texts.classReminders",
    "texts.enabled",
    "texts.marketing",
    "texts.optOutWording",
    "texts.reminderHoursBefore",
    "texts.waitlistSpots",
  ])
  for (const feature of textSwitches) assert.equal("planned" in feature ? feature.planned : false, false, `${feature.key} is built`)
  assert.equal(getStudioFeatureDefinition("texts.enabled")?.default, false, "texts start off for every studio")
  assert.equal(getStudioFeatureDefinition("texts.marketing")?.default, false)
  const hours = getStudioFeatureDefinition("texts.reminderHoursBefore")
  assert.ok(hours && hours.type === "number" && hours.default === 24 && hours.min === 1 && hours.max === 72)
  for (const kind of TEXT_KINDS) {
    const key = TEXT_KIND_SWITCH[kind]
    if (key) assert.ok(getStudioFeatureDefinition(key), `${kind} switch ${key} is registered`)
  }

  // ---- Wiring that must not drift.
  const communications = readSource("src/lib/communications.ts")
  assert.match(communications, /if \(studioId\) return sendStudioSMS\(studioId, smsParams, messageBody\)/, "studio texts never fall back to a shared Twilio account")
  const hqCommunications = readSource("src/app/api/hq/studios/[studioId]/communications/route.ts")
  assert.doesNotMatch(hqCommunications, /studioSmsConfig\.(update|create|upsert)/, "the old form can no longer save a plain-text token")
  const vercel = JSON.parse(readSource("vercel.json")) as { crons: { path: string; schedule: string }[] }
  assert.ok(vercel.crons.some((cron) => cron.path === "/api/cron/texts" && cron.schedule === "* * * * *"))
  const sql = readSource("prisma/sql/add_studio_text_messages.sql")
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "StudioTextMessage"/)
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."StudioTextMessage" FROM anon, authenticated/)
  for (const line of sql.split("\n").filter((line) => /^ALTER TABLE "StudioSmsConfig"/.test(line))) {
    assert.match(line, /ADD COLUMN IF NOT EXISTS/, line)
  }
  // Listed among the locked-down tables, wherever other features append theirs.
  assert.match(readSource("scripts/verify-sql-rls-readiness.ts"), /const flaggedGrantTables = \[[^\]]*"StudioTextMessage",/)
  const automationJobs = readSource("src/lib/automation-jobs.ts")
  assert.match(automationJobs, /sendSMS\(job\.studioId, \{[\s\S]{0,200}kind: "MARKETING"/, "automation texts use the studio's account as marketing")
  const campaignRendering = readSource("src/lib/campaign-delivery-rendering.ts")
  assert.match(campaignRendering, /kind: "MARKETING"/)
  assert.match(readSource("src/lib/class-session-cancellation.ts"), /sendClassCancelledTexts\(/)
  assert.match(readSource("src/lib/email.ts"), /sendWaitlistPlaceText\(/)
  // Review fixes (25 Sep): these must not drift back.
  const automationSource = readSource("src/lib/automation-jobs.ts")
  assert.doesNotMatch(automationSource, /throw new Error\(smsResult\.error/, "automation text failures are final, not retried")
  const sendSource = readSource("src/lib/texts/send.ts")
  assert.doesNotMatch(sendSource, /return \{ outcome: "duplicate" \}/, "a duplicate always says what the earlier attempt did")
  assert.match(sendSource, /reserveCoveredBookings\(tx, base, covered\)/, "a group is claimed in the same transaction as its text")
  const communicationsSource = readSource("src/lib/communications.ts")
  assert.match(communicationsSource, /result\.previous === "sent"\) return \{ success: true \}/)
  const sweeps = readSource("src/lib/texts/automatic.ts")
  assert.equal((sweeps.match(/NOT EXISTS/g) || []).length, 2, "both sweeps leave out handled bookings in SQL")
  assert.match(sweeps, /'confirm:' \|\| b\."id"/)
  assert.match(sweeps, /'reminder:' \|\| b\."id" \|\| ':' \|\| \(EXTRACT\(EPOCH FROM cs\."startTime"\) \* 1000\)::bigint/)
  assert.doesNotMatch(sweeps, /markIncludedBookings/)
  assert.match(sweeps, /alsoReserve:/)
  assert.match(readSource("src/lib/texts/inbound.ts"), /textReplyConsentChange\(keyword, client\)/)
  assert.match(readSource("src/lib/texts/admin.ts"), /verifies: testTextVerifiesAccount\(/)

  console.log("Studio texts logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
