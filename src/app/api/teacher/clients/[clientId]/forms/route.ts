import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"
type SubmissionStatus = "PENDING" | "COMPLETED" | "REVOKED"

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
    createdAt: Date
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
  const submission = template.submissions[0]
  const latestRequest = template.requests[0]
  const resolvedSchema = normalizeFormSchema(latestRequest?.snapshotSchemaJson ?? template.schemaJson)

  return {
    id: template.id,
    title: latestRequest?.snapshotTitle ?? template.title,
    description: latestRequest?.snapshotDescription ?? template.description,
    content: latestRequest?.snapshotContent ?? template.content,
    contactName: latestRequest?.snapshotContactName ?? template.contactName,
    contactEmail: latestRequest?.snapshotContactEmail ?? template.contactEmail,
    contactPhone: latestRequest?.snapshotContactPhone ?? template.contactPhone,
    type: latestRequest?.snapshotType ?? template.type,
    status: latestRequest?.snapshotStatus ?? template.status,
    isRequired: latestRequest?.snapshotIsRequired ?? template.isRequired,
    profileVisible: latestRequest?.snapshotProfileVisible ?? template.profileVisible,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
    schema: resolvedSchema,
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

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  const session = await getSession()

  if (!session?.user?.teacherId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { clientId } = await params

    const hasBooking = await db.booking.findFirst({
      where: {
        clientId,
        classSession: {
          teacherId: session.user.teacherId,
        },
      },
      select: { id: true },
    })

    if (!hasBooking) {
      return NextResponse.json({ error: "You can only view clients who have booked your classes" }, { status: 403 })
    }

    const client = await db.client.findUnique({
      where: { id: clientId },
      select: { studioId: true },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }

    const templates = await db.clientFormTemplate.findMany({
      where: {
        studioId: client.studioId,
        OR: [
          { requests: { some: { clientId } } },
          { submissions: { some: { clientId } } },
        ],
      },
      include: {
        requests: {
          where: { clientId },
          take: 1,
          orderBy: { createdAt: "desc" },
        },
        submissions: {
          where: { clientId },
          take: 1,
          orderBy: { updatedAt: "desc" },
        },
      },
      orderBy: [{ updatedAt: "desc" }],
    })

    return NextResponse.json({
      templates: templates
        .map(serializeTemplate)
        .filter((template) => template.profileVisible),
    })
  } catch (error) {
    console.error("Failed to load teacher client forms:", error)
    return NextResponse.json({ error: "Failed to load client forms" }, { status: 500 })
  }
}
