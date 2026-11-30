import { NextResponse } from "next/server"
import { friendlyErrorMessage } from "@/lib/plain-words"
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
  deletedAt: Date | null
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
    snapshotTitle: string
    snapshotDescription: string | null
    snapshotContent: string | null
    snapshotContactName: string | null
    snapshotContactEmail: string | null
    snapshotContactPhone: string | null
    snapshotType: FormType
    snapshotStatus: FormStatus
    snapshotIsRequired: boolean
    snapshotProfileVisible: boolean
    snapshotSchemaJson: unknown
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
  const latestRequest = template.requests[0]
  const requestWithSubmission =
    template.requests.find((request) => request.submission?.status === "COMPLETED") ||
    template.requests.find((request) => request.submission) ||
    null
  const snapshotRequest = requestWithSubmission || latestRequest
  const submission = requestWithSubmission?.submission || template.submissions[0]
  const resolvedSchema = normalizeFormSchema(snapshotRequest?.snapshotSchemaJson ?? template.schemaJson)

  return {
    id: template.id,
    title: snapshotRequest?.snapshotTitle ?? template.title,
    description: snapshotRequest?.snapshotDescription ?? template.description,
    content: snapshotRequest?.snapshotContent ?? template.content,
    contactName: snapshotRequest?.snapshotContactName ?? template.contactName,
    contactEmail: snapshotRequest?.snapshotContactEmail ?? template.contactEmail,
    contactPhone: snapshotRequest?.snapshotContactPhone ?? template.contactPhone,
    type: snapshotRequest?.snapshotType ?? template.type,
    status: snapshotRequest?.snapshotStatus ?? template.status,
    isRequired: snapshotRequest?.snapshotIsRequired ?? template.isRequired,
    profileVisible: snapshotRequest?.snapshotProfileVisible ?? template.profileVisible,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
    schema: resolvedSchema,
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
      submission: request.submission
        ? {
            id: request.submission.id,
            status: request.submission.status,
            submittedAt: request.submission.submittedAt?.toISOString() || null,
            signedAt: request.submission.signedAt?.toISOString() || null,
            signatureName: request.submission.signatureName,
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

async function requireOwnerAndClient(clientId: string) {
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

  return { studioId: session.user.studioId, clientId: client.id }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params
    const access = await requireOwnerAndClient(clientId)
    if ("error" in access) return access.error

    const templates = await db.clientFormTemplate.findMany({
      where: {
        studioId: access.studioId,
        OR: [
          { requests: { some: { clientId: access.clientId } } },
          { submissions: { some: { clientId: access.clientId } } },
        ],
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
      orderBy: [{ updatedAt: "desc" }],
    })

    const availableTemplates = await db.clientFormTemplate.findMany({
      where: {
        studioId: access.studioId,
        status: "PUBLISHED",
        deletedAt: null,
      },
      orderBy: [{ updatedAt: "desc" }],
    })

    return NextResponse.json({
      templates: templates.map(serializeTemplate),
      availableTemplates: availableTemplates.map((template) => ({
        id: template.id,
        title: template.title,
        type: template.type,
        description: template.description,
    content: template.content,
        contactName: template.contactName,
        contactEmail: template.contactEmail,
        contactPhone: template.contactPhone,
      })),
    })
  } catch (error) {
    console.error("Failed to load client forms:", error)
    return NextResponse.json({ error: "Failed to load client forms" }, { status: 500 })
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const { clientId } = await params
    const access = await requireOwnerAndClient(clientId)
    if ("error" in access) return access.error

    const body = await request.json()
    const title = typeof body.title === "string" ? body.title.trim() : ""
    const type = FORM_TYPES.has(body.type) ? body.type : "CUSTOM"
    const status = FORM_STATUSES.has(body.status) ? body.status : "PUBLISHED"

    if (!title) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 })
    }

    const template = await db.clientFormTemplate.create({
      data: {
        studioId: access.studioId,
        title,
        description: typeof body.description === "string" ? body.description.trim() || null : null,
        content: typeof body.content === "string" ? body.content.trim() || null : null,
        contactName: typeof body.contactName === "string" ? body.contactName.trim() || null : null,
        contactEmail: typeof body.contactEmail === "string" ? body.contactEmail.trim() || null : null,
        contactPhone: typeof body.contactPhone === "string" ? body.contactPhone.trim() || null : null,
        type,
        status,
        isRequired: Boolean(body.isRequired),
        profileVisible: body.profileVisible !== false,
        schemaJson: normalizeFormSchema(body.schema) as unknown as Prisma.InputJsonValue,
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
        },
      },
    })

    return NextResponse.json(serializeTemplate(template), { status: 201 })
  } catch (error) {
    console.error("Failed to create form template:", error)
    return NextResponse.json(
      { error: friendlyErrorMessage(error, "The form couldn't be created. Nothing was saved. Please try again.") },
      { status: 500 }
    )
  }
}
