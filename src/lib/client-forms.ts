import { randomUUID } from "crypto"
import { sendSMS } from "@/lib/communications"
import { getStudioFromAddress, sendPlatformEmail, sendStudioEmail } from "@/lib/email"
import { db } from "@/lib/db"
import { resolveStudioPrimaryColor } from "@/lib/brand-color"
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
  return `Complete ${template.title}${template.type === "WAIVER" ? " waiver" : ""}`
}

function escapeHtml(value: string | null | undefined) {
  return (value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function buildFormRequestBody(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  publicUrl: string
  studio: FormStudioDeliveryRecord
  customMessage?: string | null
}) {
  const { client, template, publicUrl, studio, customMessage } = params
  const opener = customMessage?.trim() || `Please complete ${template.title} for ${client.firstName} ${client.lastName}.`
  return `${opener}\n\nOpen and sign here: ${publicUrl}\n\n${studio.name}`
}

function buildFormRequestHtml(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  publicUrl: string
  studio: FormStudioDeliveryRecord
  customMessage?: string | null
}) {
  const { template, publicUrl, studio, customMessage } = params
  const opener = customMessage?.trim() || `Please complete ${template.title}.`
  const safeTitle = escapeHtml(template.title)
  const safeOpener = escapeHtml(opener)
  const safeStudioName = escapeHtml(studio.name)
  const brandColor = resolveStudioPrimaryColor(studio.primaryColor)
  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a">
      <h2 style="margin:0 0 12px">${safeTitle}</h2>
      <p style="margin:0 0 16px">${safeOpener}</p>
      <p style="margin:0 0 20px">
        <a href="${publicUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:${brandColor};color:#fff;text-decoration:none;font-weight:600">Open and sign form</a>
      </p>
      <p style="margin:0;color:#475569">${safeStudioName}</p>
    </div>
  `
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
  const { template, copyUrl, pdfUrl, studio } = params
  const safeTitle = escapeHtml(template.title)
  const safeStudioName = escapeHtml(studio.name)
  const brandColor = resolveStudioPrimaryColor(studio.primaryColor)
  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a">
      <h2 style="margin:0 0 12px">Signed copy ready</h2>
      <p style="margin:0 0 16px">A signed copy of ${safeTitle} is now available.</p>
      <p style="margin:0 0 20px">
        <a href="${copyUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:${brandColor};color:#fff;text-decoration:none;font-weight:600">Open signed copy</a>
      </p>
      <p style="margin:0 0 20px">
        <a href="${pdfUrl}" style="color:${brandColor};font-weight:600">Download evidence PDF</a>
      </p>
      <p style="margin:0;color:#475569">${safeStudioName}</p>
    </div>
  `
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
