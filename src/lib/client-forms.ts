import { randomUUID } from "crypto"
import { sendSMS } from "@/lib/communications"
import { sendPlatformEmail, sendStudioEmail } from "@/lib/email"
import { db } from "@/lib/db"

export type FormDeliveryChannel = "EMAIL" | "SMS" | "MANUAL"

export type FormTemplateDeliveryRecord = {
  id: string
  title: string
  description: string | null
  type: string
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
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
  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a">
      <h2 style="margin:0 0 12px">${template.title}</h2>
      <p style="margin:0 0 16px">${opener}</p>
      <p style="margin:0 0 20px">
        <a href="${publicUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:#e3120b;color:#fff;text-decoration:none;font-weight:600">Open and sign form</a>
      </p>
      <p style="margin:0;color:#475569">${studio.name}</p>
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
  studio: FormStudioDeliveryRecord
}) {
  const { client, template, copyUrl, studio } = params
  return `A signed copy of ${template.title} is ready for ${client.firstName} ${client.lastName}.\n\nView signed copy: ${copyUrl}\n\n${studio.name}`
}

function buildSignedCopyHtml(params: {
  client: FormClientDeliveryRecord
  template: FormTemplateDeliveryRecord
  copyUrl: string
  studio: FormStudioDeliveryRecord
}) {
  const { template, copyUrl, studio } = params
  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a">
      <h2 style="margin:0 0 12px">Signed copy ready</h2>
      <p style="margin:0 0 16px">A signed copy of ${template.title} is now available.</p>
      <p style="margin:0 0 20px">
        <a href="${copyUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:#e3120b;color:#fff;text-decoration:none;font-weight:600">Open signed copy</a>
      </p>
      <p style="margin:0;color:#475569">${studio.name}</p>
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
}) {
  const { studio, client, template, initiatedByUserId, deliveryChannel, subject, message, expiresInDays, baseUrl } = params

  if (deliveryChannel === "EMAIL" && !client.email) {
    throw new Error("Client does not have an email address")
  }
  if (deliveryChannel === "SMS" && !client.phone) {
    throw new Error("Client does not have a mobile number")
  }

  const token = randomUUID()
  const expiresAt = typeof expiresInDays === "number" && Number.isFinite(expiresInDays) && expiresInDays > 0
    ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
    : null

  const created = await db.clientFormRequest.create({
    data: {
      studioId: studio.id,
      clientId: client.id,
      templateId: template.id,
      initiatedByUserId: initiatedByUserId || undefined,
      status: "SENT",
      deliveryChannel,
      token,
      subject: subject?.trim() || buildFormRequestSubject(template),
      message: message?.trim() || null,
      sentAt: new Date(),
      expiresAt,
    },
  })

  const publicUrl = buildPublicFormUrl(baseUrl, created.token)
  const body = buildFormRequestBody({ client, template, publicUrl, studio, customMessage: created.message })
  const html = buildFormRequestHtml({ client, template, publicUrl, studio, customMessage: created.message })

  if (deliveryChannel === "EMAIL" && client.email) {
    await sendStudioEmail(studio.id, {
      to: client.email,
      subject: created.subject || buildFormRequestSubject(template),
      html,
      text: body,
    })
  }

  if (deliveryChannel === "SMS" && client.phone) {
    await sendSMS(studio.id, {
      to: client.phone,
      toName: `${client.firstName} ${client.lastName}`.trim(),
      body,
      clientId: client.id,
    })
  }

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
  const body = buildSignedCopyBody({ client, template, copyUrl, studio })
  const html = buildSignedCopyHtml({ client, template, copyUrl, studio })
  const contact = resolveFormContact(studio, template)

  await Promise.all([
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

  return { copyUrl }
}
