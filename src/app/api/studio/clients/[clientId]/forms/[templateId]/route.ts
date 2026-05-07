import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"
type SubmissionStatus = "PENDING" | "COMPLETED" | "REVOKED"
type RequestStatus = "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"

const FORM_TYPES = new Set<FormType>(["WAIVER", "HEALTH_AND_SAFETY", "ONBOARDING", "COMPLIANCE", "CUSTOM"])
const FORM_STATUSES = new Set<FormStatus>(["DRAFT", "PUBLISHED", "ARCHIVED"])

function serializeTemplate(template: {
  id: string
  title: string
  description: string | null
  content: string | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  type: FormType
  status: FormStatus
  isRequired: boolean
  profileVisible: boolean
  createdAt: Date
  updatedAt: Date
  schemaJson: unknown
  requests: Array<{
    id: string
    status: RequestStatus
    deliveryChannel: "EMAIL" | "SMS" | "MANUAL"
    token: string
    subject: string | null
    message: string | null
    sentAt: Date | null
    openedAt: Date | null
    completedAt: Date | null
    cancelledAt: Date | null
    expiresAt: Date | null
    signedEvidenceHash: string | null
    signedCopyGeneratedAt: Date | null
    createdAt: Date
    updatedAt: Date
    submission: {
      id: string
      status: SubmissionStatus
      answersJson: unknown
      submittedAt: Date | null
      signatureName: string | null
      signedAt: Date | null
      createdAt: Date
      updatedAt: Date
    } | null
  }>
  submissions: Array<{
    id: string
    status: SubmissionStatus
    answersJson: unknown
    submittedAt: Date | null
    signatureName: string | null
    signedAt: Date | null
    createdAt: Date
    updatedAt: Date
  }>
}) {
  const requestWithSubmission =
    template.requests.find((request) => request.submission?.status === "COMPLETED") ||
    template.requests.find((request) => request.submission) ||
    null
  const submission = requestWithSubmission?.submission || template.submissions[0]

  return {
    id: template.id,
    title: template.title,
    description: template.description,
    content: template.content,
    contactName: template.contactName,
    contactEmail: template.contactEmail,
    contactPhone: template.contactPhone,
    type: template.type,
    status: template.status,
    isRequired: template.isRequired,
    profileVisible: template.profileVisible,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
    schema: normalizeFormSchema(template.schemaJson),
    requests: template.requests.map((request) => ({
      id: request.id,
      status: request.status,
      deliveryChannel: request.deliveryChannel,
      token: request.token,
      subject: request.subject,
      message: request.message,
      sentAt: request.sentAt?.toISOString() || null,
      openedAt: request.openedAt?.toISOString() || null,
      completedAt: request.completedAt?.toISOString() || null,
      cancelledAt: request.cancelledAt?.toISOString() || null,
      expiresAt: request.expiresAt?.toISOString() || null,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
      publicUrl: `/forms/${request.token}`,
      evidence: request.signedEvidenceHash
        ? {
            hash: request.signedEvidenceHash,
            generatedAt: request.signedCopyGeneratedAt?.toISOString() || null,
          }
        : null,
    })),
    submission: submission
      ? {
          id: submission.id,
          status: submission.status,
          answers: typeof submission.answersJson === "object" && submission.answersJson !== null ? submission.answersJson : {},
          submittedAt: submission.submittedAt?.toISOString() || null,
          signatureName: submission.signatureName,
          signedAt: submission.signedAt?.toISOString() || null,
          createdAt: submission.createdAt.toISOString(),
          updatedAt: submission.updatedAt.toISOString(),
        }
      : null,
  }
}

async function requireOwnerAndTemplate(clientId: string, templateId: string) {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "formsEnabled", "Forms & Waivers")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  const client = await db.client.findFirst({
    where: {
      id: clientId,
      studioId: session.user.studioId,
    },
    select: { id: true },
  })

  if (!client) {
    return { error: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  }

  const template = await db.clientFormTemplate.findFirst({
    where: {
      id: templateId,
      studioId: session.user.studioId,
      deletedAt: null,
    },
    include: {
      requests: {
        where: { clientId },
        take: 5,
        orderBy: { createdAt: "desc" },
        include: {
          submission: true,
        },
      },
      submissions: {
        where: { clientId, requestId: null },
        take: 1,
        orderBy: { updatedAt: "desc" },
      },
    },
  })

  if (!template) {
    return { error: NextResponse.json({ error: "Form template not found" }, { status: 404 }) }
  }

  return { template, clientId }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string; templateId: string }> }
) {
  try {
    const { clientId, templateId } = await params
    const access = await requireOwnerAndTemplate(clientId, templateId)
    if ("error" in access) return access.error

    const body = await request.json()
    const title = typeof body.title === "string" ? body.title.trim() : access.template.title
    const type = FORM_TYPES.has(body.type) ? body.type : access.template.type
    const status = FORM_STATUSES.has(body.status) ? body.status : access.template.status

    if (!title) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 })
    }

    const template = await db.clientFormTemplate.update({
      where: { id: templateId },
      data: {
        title,
        description:
          typeof body.description === "string" ? body.description.trim() || null : access.template.description,
        content:
          typeof body.content === "string" ? body.content.trim() || null : access.template.content,
        contactName:
          typeof body.contactName === "string" ? body.contactName.trim() || null : access.template.contactName,
        contactEmail:
          typeof body.contactEmail === "string" ? body.contactEmail.trim() || null : access.template.contactEmail,
        contactPhone:
          typeof body.contactPhone === "string" ? body.contactPhone.trim() || null : access.template.contactPhone,
        type,
        status,
        isRequired: typeof body.isRequired === "boolean" ? body.isRequired : access.template.isRequired,
        profileVisible:
          typeof body.profileVisible === "boolean" ? body.profileVisible : access.template.profileVisible,
        schemaJson: normalizeFormSchema(body.schema ?? access.template.schemaJson) as unknown as Prisma.InputJsonValue,
      },
      include: {
        requests: {
          where: { clientId: access.clientId },
          take: 5,
          orderBy: { createdAt: "desc" },
          include: {
            submission: true,
          },
        },
        submissions: {
          where: { clientId: access.clientId, requestId: null },
          take: 1,
          orderBy: { updatedAt: "desc" },
        },
      },
    })

    return NextResponse.json(serializeTemplate(template as Parameters<typeof serializeTemplate>[0]))
  } catch (error) {
    console.error("Failed to update form template:", error)
    return NextResponse.json({ error: "Failed to update form template" }, { status: 500 })
  }
}
