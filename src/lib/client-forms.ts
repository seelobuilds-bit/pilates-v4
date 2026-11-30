import { randomUUID } from "crypto"
import { sendSMS } from "@/lib/communications"
import { getStudioFromAddress, sendPlatformEmail, sendStudioEmail } from "@/lib/email"
import { db } from "@/lib/db"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
import {
  emailButton,
  emailHeading,
  emailLinkFallback,
  emailParagraph,
  emailParagraphHtml,
  emailTextBlock,
  escapeEmailHtml,
  resolveEmailTheme,
} from "@/lib/email-layout"
import { recordClientFormAuditEvent } from "@/lib/client-form-audit"
export { buildSignedFormEvidenceHash } from "@/lib/form-evidence"

export type FormDeliveryChannel = "EMAIL" | "SMS" | "MANUAL"

export type FormTemplateDeliveryRecord = {
  id: string
  title: string
  description: string | null
  content?: string | null
  type: string
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  status?: string | null
  isRequired?: boolean
  profileVisible?: boolean
  schemaJson?: unknown
}

export type FormClientDeliveryRecord = {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
}

export type FormStudioDeliveryRecord = {
  id: string
  name: string
  subdomain: string
  primaryColor: string | null
  logoUrl: string | null
  owner: {
    email: string
    firstName: string
    lastName: string
  } | null
  appConfig: {
    supportEmail: string | null
  } | null
  emailConfig: {
    replyToEmail: string | null
  } | null
}

export function buildPublicFormUrl(baseUrl: string, token: string) {
  return new URL(`/forms/${token}`, baseUrl).toString()
}

export function resolveFormContact(studio: FormStudioDeliveryRecord, template: FormTemplateDeliveryRecord) {
  return {
    name: template.contactName || studio.name,
    email: template.contactEmail || studio.appConfig?.supportEmail || studio.emailConfig?.replyToEmail || studio.owner?.email || null,
    phone: template.contactPhone || null,
  }
}

function buildFormRequestSubject(template: FormTemplateDeliveryRecord) {
  // "Complete Liability Waiver", never "Complete Liability Waiver waiver".
  const addWaiver = template.type === "WAIVER" && !/waiver/i.test(template.title)
  return `Complete ${template.title}${addWaiver ? " waiver" : ""}`
}

function buildFormRequestBody(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  publicUrl: string
  studio: FormStudioDeliveryRecord
  customMessage?: string | null
}) {
  const { client, template, publicUrl, studio, customMessage } = params
  const opener = customMessage?.trim() || `Hi ${client.firstName}, please complete ${template.title}.`
  return `${opener}\n\nOpen and sign here: ${publicUrl}\n\n${studio.name}`
}

// Content only: the studio's branded card (logo, colours, footer) is added when
// the email is sent, the same as every other email.
function formEmailTheme(studio: FormStudioDeliveryRecord) {
  return resolveEmailTheme({ studioName: studio.name, primaryColor: resolveStudioPrimaryColor(studio.primaryColor) })
}

function buildFormRequestHtml(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  publicUrl: string
  studio: FormStudioDeliveryRecord
  customMessage?: string | null
}) {
  const { client, template, publicUrl, studio, customMessage } = params
  const theme = formEmailTheme(studio)
  const opener = customMessage?.trim() || `Please take a minute to complete ${template.title}. It attaches to your profile so you only need to do it once.`
  return [
    emailHeading(template.title, theme),
    emailParagraph(`Hi ${client.firstName},`, theme),
    emailTextBlock(opener, theme),
    emailButton("Open and sign form", publicUrl, theme),
    emailLinkFallback(publicUrl, theme),
    emailParagraph(studio.name, theme),
  ].join("")
}

function buildSignedCopySubject(template: FormTemplateDeliveryRecord) {
  return `Signed copy: ${template.title}`
}

function buildSignedCopyBody(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  copyUrl: string
  pdfUrl: string
  studio: FormStudioDeliveryRecord
}) {
  const { client, template, copyUrl, pdfUrl, studio } = params
  return `A signed copy of ${template.title} is ready for ${client.firstName} ${client.lastName}.\n\nView signed copy: ${copyUrl}\nDownload evidence PDF: ${pdfUrl}\n\n${studio.name}`
}

function buildSignedCopyHtml(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  copyUrl: string
  pdfUrl: string
  studio: FormStudioDeliveryRecord
}) {
  const { client, template, copyUrl, pdfUrl, studio } = params
  const theme = formEmailTheme(studio)
  return [
    emailHeading("Your signed copy is ready", theme),
    emailParagraph(`A signed copy of ${template.title} for ${client.firstName} ${client.lastName} is now available.`, theme),
    emailButton("Open signed copy", copyUrl, theme),
    emailParagraphHtml(`<a href="${escapeEmailHtml(pdfUrl)}" style="color:${theme.primary};font-weight:600;">Download the evidence PDF</a>`, theme),
    emailParagraph(studio.name, theme),
  ].join("")
}

export async function createClientFormRequest(params: {
  studio: FormStudioDeliveryRecord
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  initiatedByUserId?: string | null
  deliveryChannel: FormDeliveryChannel
  subject?: string | null
  message?: string | null
  expiresInDays?: number | null
  baseUrl: string
  sendNotification?: boolean
}) {
  const {
    studio,
    client,
    template,
    initiatedByUserId,
    deliveryChannel,
    subject,
    message,
    expiresInDays,
    baseUrl,
    sendNotification = true,
  } = params

  if (template.type === "WAIVER" && deliveryChannel !== "EMAIL") {
    throw new Error("Waivers must be sent by email so the delivery trail is recorded.")
  }

  if (deliveryChannel === "EMAIL" && !client.email) {
    throw new Error("Client does not have an email address")
  }
  if (deliveryChannel === "SMS" && !client.phone) {
    throw new Error("Client does not have a mobile number")
  }

  const token = randomUUID()
  const fromAddress = await getStudioFromAddress(studio.id)
  const expiresAt = typeof expiresInDays === "number" && Number.isFinite(expiresInDays) && expiresInDays > 0
    ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
    : null

  await db.clientFormRequest.updateMany({
    where: {
      studioId: studio.id,
      clientId: client.id,
      templateId: template.id,
      status: {
        in: ["DRAFT", "SENT", "OPENED"],
      },
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
    },
  })

  const created = await db.clientFormRequest.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      templateId: template.id,
      initiatedByUserId: initiatedByUserId || undefined,
      status: "SENT",
      deliveryChannel,
      token,
      snapshotTitle: template.title,
      snapshotDescription: template.description,
      snapshotContent: template.content || null,
      snapshotContactName: template.contactName,
      snapshotContactEmail: template.contactEmail,
      snapshotContactPhone: template.contactPhone,
      snapshotType: template.type as "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM",
      snapshotStatus: (template.status as "DRAFT" | "PUBLISHED" | "ARCHIVED" | null) || "PUBLISHED",
      snapshotIsRequired: template.isRequired === true,
      snapshotProfileVisible: template.profileVisible !== false,
      snapshotSchemaJson: (template.schemaJson ?? { version: 1, fields: [] }) as never,
      recipientEmail: client.email || null,
      recipientPhone: client.phone || null,
      sentFromEmail: fromAddress.from,
      subject: subject?.trim() || buildFormRequestSubject(template),
      message: message?.trim() || null,
      sentAt: new Date(),
      expiresAt,
    },
  })

  const publicUrl = buildPublicFormUrl(baseUrl, created.token)
  const body = buildFormRequestBody({ client, template, publicUrl, studio, customMessage: created.message })
  const html = buildFormRequestHtml({ client, template, publicUrl, studio, customMessage: created.message })

  if (sendNotification && deliveryChannel === "EMAIL" && client.email) {
    const emailResult = await sendStudioEmail(studio.id, {
      to: client.email,
      subject: created.subject || buildFormRequestSubject(template),
      html,
      text: body,
    })
    if (!emailResult.success) {
      await db.clientFormRequest.delete({ where: { id: created.id } }).catch(() => null)
      throw new Error(emailResult.error || "Failed to send form email")
    }
  }

  if (sendNotification && deliveryChannel === "SMS" && client.phone) {
    const smsResult = await sendSMS(studio.id, {
      to: client.phone,
      toName: `${client.firstName} ${client.lastName}`.trim(),
      body,
      clientId: client.id,
    })
    if (!smsResult.success) {
      await db.clientFormRequest.delete({ where: { id: created.id } }).catch(() => null)
      throw new Error(smsResult.error || "Failed to send form SMS")
    }
  }

  await recordClientFormAuditEvent({
    type: "REQUEST_SENT",
    studioId: studio.id,
    clientId: client.id,
    templateId: template.id,
    requestId: created.id,
    actorUserId: initiatedByUserId || null,
    metadata: {
      deliveryChannel,
      notificationSent: sendNotification,
      subject: created.subject,
      sentFromEmail: created.sentFromEmail,
      recipientEmail: created.recipientEmail,
      recipientPhone: created.recipientPhone,
      expiresAt: created.expiresAt?.toISOString() || null,
    },
  })

  return { created, publicUrl }
}

export async function sendSignedCopy(params: {
  studio: FormStudioDeliveryRecord
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  token: string
  baseUrl: string
}) {
  const { studio, client, template, token, baseUrl } = params
  const copyUrl = buildPublicFormUrl(baseUrl, token)
  const pdfUrl = new URL(`/api/forms/${token}/evidence?format=pdf`, baseUrl).toString()
  const body = buildSignedCopyBody({ client, template, copyUrl, pdfUrl, studio })
  const html = buildSignedCopyHtml({ client, template, copyUrl, pdfUrl, studio })
  const contact = resolveFormContact(studio, template)

  const results = await Promise.all([
    client.email
      ? sendStudioEmail(studio.id, {
          to: client.email,
          subject: buildSignedCopySubject(template),
          html,
          text: body,
        })
      : Promise.resolve(),
    contact.email && contact.email !== client.email
      ? sendPlatformEmail({
          to: contact.email,
          subject: buildSignedCopySubject(template),
          html,
          text: body,
        })
      : Promise.resolve(),
  ])
  const errors = results
    .flatMap((result) => {
      if (!result || result.success) return []
      return [result.error || "Failed to send signed form copy"]
    })

  return { copyUrl, pdfUrl, sent: errors.length === 0, errors }
}
