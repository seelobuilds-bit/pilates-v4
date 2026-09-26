import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { buildSignedFormEvidenceHash } from "@/lib/form-evidence"
import { recordClientFormAuditEvent } from "@/lib/client-form-audit"
import { getStudioFeatures } from "@/lib/studio-features/store"
import { normalizeFormSchema } from "@/components/clients/client-forms-shared"

// The booking-page waiver (switch "booking.waiver"). A studio's booking waiver is its most recently
// created published, required WAIVER form in Forms & Waivers. Editing a form never changes which
// one is used; publishing a new required waiver replaces it. Only agreements to that same form count. Customers agree with a tick box and their typed
// name; the agreement is stored as a completed form request so it shows on the client's profile
// with the exact wording they saw, and it can never be edited.

export type StudioWaiverMode = "off" | "signup" | "firstBooking"

export type StudioWaiverTemplate = {
  id: string
  title: string
  description: string | null
  content: string | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  schemaJson: Prisma.JsonValue
  versionHash: string
}

export type ClientWaiverAcceptance = {
  requestId: string
  acceptedAt: Date
  signatureName: string | null
  versionHash: string
  templateTitle: string
}

export const WAIVER_REQUIRED_CODE = "WAIVER_REQUIRED"
export const WAIVER_REQUIRED_MESSAGE = "Please read and agree to the studio's waiver before booking."
const SIGNATURE_MAX_LENGTH = 120

export function normalizeWaiverMode(value: unknown): StudioWaiverMode {
  return value === "signup" || value === "firstBooking" ? value : "off"
}

/** A version is the wording customers see. Any change to it is a new version. */
export function waiverVersionHash(snapshot: {
  title: string | null | undefined
  description?: string | null
  content: string | null | undefined
  schemaJson?: unknown
}) {
  return buildSignedFormEvidenceHash({
    title: (snapshot.title || "").trim(),
    description: (snapshot.description || "").trim(),
    content: (snapshot.content || "").trim(),
    schema: snapshot.schemaJson ?? null,
  })
}

export function normalizeWaiverSignatureName(value: unknown) {
  if (typeof value !== "string") return null
  const name = value.replace(/\s+/g, " ").trim()
  if (name.length < 2 || name.length > SIGNATURE_MAX_LENGTH) return null
  return name
}

/**
 * Whether a customer must agree before booking (or creating an account).
 * Customers who have booked before are never asked unless they agreed to older wording and the
 * studio asks again when the wording changes.
 */
export function clientNeedsWaiver(input: {
  mode: StudioWaiverMode
  reacceptOnChange: boolean
  waiver: Pick<StudioWaiverTemplate, "versionHash"> | null
  acceptance: Pick<ClientWaiverAcceptance, "versionHash"> | null
  hasPreviousBooking: boolean
}) {
  if (input.mode === "off" || !input.waiver) return false
  if (input.acceptance) {
    if (input.acceptance.versionHash === input.waiver.versionHash) return false
    return input.reacceptOnChange
  }
  return !input.hasPreviousBooking
}

type WaiverDb = Prisma.TransactionClient | typeof db

export async function loadStudioWaiverSettings(studioId: string) {
  const values = await getStudioFeatures(studioId)
  return {
    mode: normalizeWaiverMode(values["booking.waiver"]),
    reacceptOnChange: values["booking.waiverReaccept"] === true,
  }
}

export async function getActiveStudioWaiver(client: WaiverDb, studioId: string): Promise<StudioWaiverTemplate | null> {
  const template = await client.clientFormTemplate.findFirst({
    where: { studioId, type: "WAIVER", status: "PUBLISHED", isRequired: true, deletedAt: null },
    // Creation order, not edit order: editing another waiver must not switch the one enforced.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      title: true,
      description: true,
      content: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
      schemaJson: true,
    },
  })
  if (!template) return null
  return { ...template, versionHash: waiverVersionHash(template) }
}

/**
 * The customer's agreement to the booking waiver's current wording if there is one, otherwise their
 * newest agreement to an earlier wording of that same form. Other waiver forms never count.
 */
export async function getClientWaiverAcceptance(
  client: WaiverDb,
  input: { studioId: string; clientId: string; templateId: string; currentVersionHash: string }
): Promise<ClientWaiverAcceptance | null> {
  const requests = await client.clientFormRequest.findMany({
    where: {
      studioId: input.studioId,
      clientId: input.clientId,
      templateId: input.templateId,
      snapshotType: "WAIVER",
      status: "COMPLETED",
      submission: { is: { status: "COMPLETED" } },
    },
    orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }],
    take: 20,
    select: {
      id: true,
      completedAt: true,
      createdAt: true,
      snapshotTitle: true,
      snapshotDescription: true,
      snapshotContent: true,
      snapshotSchemaJson: true,
      submission: { select: { signatureName: true, signedAt: true } },
    },
  })
  const acceptances = requests.map((request) => ({
    requestId: request.id,
    acceptedAt: request.submission?.signedAt || request.completedAt || request.createdAt,
    signatureName: request.submission?.signatureName || null,
    templateTitle: request.snapshotTitle,
    versionHash: waiverVersionHash({
      title: request.snapshotTitle,
      description: request.snapshotDescription,
      content: request.snapshotContent,
      schemaJson: request.snapshotSchemaJson,
    }),
  }))
  return acceptances.find((entry) => entry.versionHash === input.currentVersionHash) || acceptances[0] || null
}

async function clientHasPreviousBooking(client: WaiverDb, studioId: string, clientId: string) {
  const booking = await client.booking.findFirst({
    where: { studioId, clientId, status: { not: "CANCELLED" } },
    select: { id: true },
  })
  return Boolean(booking)
}

export type ClientWaiverState = {
  mode: StudioWaiverMode
  waiver: StudioWaiverTemplate | null
  acceptance: ClientWaiverAcceptance | null
  needsAcceptance: boolean
}

export async function loadClientWaiverState(input: { studioId: string; clientId: string }): Promise<ClientWaiverState> {
  const settings = await loadStudioWaiverSettings(input.studioId)
  if (settings.mode === "off") return { mode: "off", waiver: null, acceptance: null, needsAcceptance: false }
  const waiver = await getActiveStudioWaiver(db, input.studioId)
  if (!waiver) return { mode: settings.mode, waiver: null, acceptance: null, needsAcceptance: false }
  const [acceptance, hasPreviousBooking] = await Promise.all([
    getClientWaiverAcceptance(db, {
      studioId: input.studioId,
      clientId: input.clientId,
      templateId: waiver.id,
      currentVersionHash: waiver.versionHash,
    }),
    clientHasPreviousBooking(db, input.studioId, input.clientId),
  ])
  return {
    mode: settings.mode,
    waiver,
    acceptance,
    needsAcceptance: clientNeedsWaiver({ ...settings, waiver, acceptance, hasPreviousBooking }),
  }
}

/** Server-side guard for every customer booking route. Returns null when the customer may book. */
export async function waiverBlockForBooking(input: { studioId: string; clientId: string }) {
  const state = await loadClientWaiverState(input)
  return state.needsAcceptance ? { error: WAIVER_REQUIRED_MESSAGE, code: WAIVER_REQUIRED_CODE } : null
}

/** The waiver text sent to the public booking page, only when the studio asks for it. */
export function publicWaiverPayload(waiver: StudioWaiverTemplate | null) {
  if (!waiver) return null
  return {
    templateId: waiver.id,
    title: waiver.title,
    description: waiver.description,
    content: waiver.content,
    versionHash: waiver.versionHash,
  }
}

/**
 * Answers stored with a booking-page agreement: tick boxes are ticked, signature questions carry the
 * typed name and signed-date questions the date. Other questions are left for staff to follow up.
 */
export function buildWaiverAgreementAnswers(schemaJson: unknown, signatureName: string, acceptedAt: Date) {
  const answers: Record<string, unknown> = { accepted: true }
  for (const field of normalizeFormSchema(schemaJson).fields) {
    if (field.type === "checkbox") answers[field.id] = true
    if (field.type === "signature") answers[field.id] = signatureName
    if (field.type === "signed_date") answers[field.id] = acceptedAt.toISOString().slice(0, 10)
  }
  return answers
}

export function parseWaiverAcceptanceInput(value: unknown) {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (record.accepted !== true) return null
  const templateId = typeof record.templateId === "string" ? record.templateId.trim() : ""
  const versionHash = typeof record.versionHash === "string" ? record.versionHash.trim() : ""
  if (!templateId || !versionHash) return null
  return { templateId, versionHash }
}

/** How booking-page agreements are signed, kept inside the hashed evidence. */
export const WAIVER_SIGNATURE_METHOD = "ACCOUNT_NAME_TICK"

/** Agreements are signed with the customer's account name (no typed name since 26 Sep). */
export function waiverSignatureFromAccount(input: { firstName?: string | null; lastName?: string | null; email?: string | null }) {
  return (
    normalizeWaiverSignatureName([input.firstName, input.lastName].filter(Boolean).join(" ")) ||
    normalizeWaiverSignatureName(input.email || "") ||
    "Customer"
  )
}

/**
 * Stores one agreement as a completed form request (with a frozen copy of the wording and a
 * tamper-evident hash) plus its completed submission. Nothing here is ever updated afterwards.
 */
export async function recordWaiverAcceptance(input: {
  studio: { id: string; name: string; subdomain: string }
  client: { id: string; firstName: string; lastName: string; email: string; phone: string | null }
  waiver: StudioWaiverTemplate
  signatureName: string
  source: "booking_signup" | "booking_checkout"
  ipAddress: string | null
  userAgent: string | null
}) {
  const acceptedAt = new Date()
  const answers = buildWaiverAgreementAnswers(input.waiver.schemaJson, input.signatureName, acceptedAt)
  const token = randomUUID()
  const evidenceBase = {
    // Version 2 (26 Sep 2026): one tick box, signed with the account name (nothing typed).
    version: 2,
    source: input.source,
    templateId: input.waiver.id,
    studio: { id: input.studio.id, name: input.studio.name, subdomain: input.studio.subdomain },
    client: {
      id: input.client.id,
      firstName: input.client.firstName,
      lastName: input.client.lastName,
      email: input.client.email,
      phone: input.client.phone,
    },
    templateSnapshot: {
      title: input.waiver.title,
      description: input.waiver.description,
      content: input.waiver.content,
      type: "WAIVER",
      schema: input.waiver.schemaJson,
      versionHash: input.waiver.versionHash,
    },
    delivery: { channel: "MANUAL", sentAt: null, recipientEmail: input.client.email },
    submission: {
      answers,
      signatureName: input.signatureName,
      signatureMethod: WAIVER_SIGNATURE_METHOD,
      submittedAt: acceptedAt.toISOString(),
      signedAt: acceptedAt.toISOString(),
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    },
    generatedAt: acceptedAt.toISOString(),
  }

  const created = await db.$transaction(async (tx) => {
    const request = await tx.clientFormRequest.create({
      data: {
        studioId: input.studio.id,
        clientId: input.client.id,
        templateId: input.waiver.id,
        status: "COMPLETED",
        deliveryChannel: "MANUAL",
        token,
        snapshotTitle: input.waiver.title,
        snapshotDescription: input.waiver.description,
        snapshotContent: input.waiver.content,
        snapshotContactName: input.waiver.contactName,
        snapshotContactEmail: input.waiver.contactEmail,
        snapshotContactPhone: input.waiver.contactPhone,
        snapshotType: "WAIVER",
        snapshotStatus: "PUBLISHED",
        snapshotIsRequired: true,
        snapshotProfileVisible: true,
        snapshotSchemaJson: (input.waiver.schemaJson ?? {}) as Prisma.InputJsonValue,
        recipientEmail: input.client.email,
        openedAt: acceptedAt,
        completedAt: acceptedAt,
        signedIpAddress: input.ipAddress,
        signedUserAgent: input.userAgent,
      },
      select: { id: true },
    })
    const evidence = { ...evidenceBase, requestId: request.id, requestToken: token }
    await tx.clientFormRequest.update({
      where: { id: request.id },
      data: {
        signedEvidenceHash: buildSignedFormEvidenceHash(evidence),
        signedEvidenceJson: evidence as Prisma.InputJsonValue,
        signedCopyGeneratedAt: acceptedAt,
      },
    })
    await tx.clientFormSubmission.create({
      data: {
        studioId: input.studio.id,
        clientId: input.client.id,
        templateId: input.waiver.id,
        requestId: request.id,
        status: "COMPLETED",
        answersJson: answers as Prisma.InputJsonValue,
        submittedAt: acceptedAt,
        signatureName: input.signatureName,
        signedAt: acceptedAt,
      },
    })
    return request
  })

  await recordClientFormAuditEvent({
    type: "REQUEST_SIGNED",
    studioId: input.studio.id,
    clientId: input.client.id,
    templateId: input.waiver.id,
    requestId: created.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: { source: input.source, versionHash: input.waiver.versionHash },
  })

  return { requestId: created.id, acceptedAt }
}

/** Staff view on the client profile: accepted or not yet. Hidden while the switch is off. */
export async function loadStaffClientWaiverStatus(input: { studioId: string; clientId: string }) {
  const settings = await loadStudioWaiverSettings(input.studioId)
  if (settings.mode === "off") return null
  const waiver = await getActiveStudioWaiver(db, input.studioId)
  if (!waiver) return null
  const acceptance = await getClientWaiverAcceptance(db, {
    studioId: input.studioId,
    clientId: input.clientId,
    templateId: waiver.id,
    currentVersionHash: waiver.versionHash,
  })
  return {
    mode: settings.mode,
    title: waiver.title,
    accepted: Boolean(acceptance),
    acceptedAt: acceptance?.acceptedAt.toISOString() || null,
    signatureName: acceptance?.signatureName || null,
    acceptedCurrentWording: acceptance ? acceptance.versionHash === waiver.versionHash : false,
  }
}
