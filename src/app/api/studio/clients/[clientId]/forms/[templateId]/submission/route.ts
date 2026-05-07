import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { buildEmptyAnswers, normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"
type SubmissionStatus = "PENDING" | "COMPLETED" | "REVOKED"

const SUBMISSION_STATUSES = new Set<SubmissionStatus>(["PENDING", "COMPLETED", "REVOKED"])

function getSignedDateValue(date: Date, timezone?: string | null) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date)
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date)
  }
}

function serializeTemplate(template: {
  id: string
  title: string
  description: string | null
  type: FormType
  status: FormStatus
  isRequired: boolean
  profileVisible: boolean
  createdAt: Date
  updatedAt: Date
  schemaJson: unknown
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

  return {
    id: template.id,
    title: template.title,
    description: template.description,
    type: template.type,
    status: template.status,
    isRequired: template.isRequired,
    profileVisible: template.profileVisible,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
    schema: normalizeFormSchema(template.schemaJson),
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
    },
    include: {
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

  const studio = await db.studio.findUnique({
    where: { id: session.user.studioId },
    select: { id: true, timezone: true },
  })

  if (!studio) {
    return { error: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  }

  return { studioId: session.user.studioId, clientId, template, studio }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ clientId: string; templateId: string }> }
) {
  try {
    const { clientId, templateId } = await params
    const access = await requireOwnerAndTemplate(clientId, templateId)
    if ("error" in access) return access.error

    if (access.template.type === "WAIVER") {
      return NextResponse.json(
        { error: "Waivers must be completed by the client through a secure signing link." },
        { status: 400 }
      )
    }

    const existingSubmission = access.template.submissions[0]
    if (existingSubmission?.status === "COMPLETED" && existingSubmission.signedAt) {
      return NextResponse.json(
        { error: "This form has already been signed by the client and can no longer be changed from the admin side." },
        { status: 400 }
      )
    }

    const body = await request.json()
    const normalizedSchema = normalizeFormSchema(access.template.schemaJson)
    const existingAnswers =
      typeof access.template.submissions[0]?.answersJson === "object" && access.template.submissions[0]?.answersJson !== null
        ? (access.template.submissions[0]?.answersJson as Record<string, unknown>)
        : null
    const baseAnswers = buildEmptyAnswers(normalizedSchema, existingAnswers)
    const providedAnswers =
      typeof body.answers === "object" && body.answers !== null ? (body.answers as Record<string, unknown>) : {}
    const status = SUBMISSION_STATUSES.has(body.status) ? body.status : "COMPLETED"
    const signatureField = normalizedSchema.fields.find((field) => field.type === "signature")
    const resolvedSignatureName =
      (typeof body.signatureName === "string" ? body.signatureName.trim() : "") ||
      (signatureField && typeof providedAnswers[signatureField.id] === "string"
        ? String(providedAnswers[signatureField.id]).trim()
        : "")
    const signedDateValue = getSignedDateValue(new Date(), access.studio.timezone)

    const answers = Object.fromEntries(
      normalizedSchema.fields.map((field) => {
        const nextValue = providedAnswers[field.id]
        if (field.type === "checkbox") {
          return [field.id, typeof nextValue === "boolean" ? nextValue : Boolean(baseAnswers[field.id])]
        }
        if (field.type === "signature") {
          return [field.id, resolvedSignatureName]
        }
        if (field.type === "signed_date") {
          return [field.id, signedDateValue]
        }
        return [field.id, typeof nextValue === "string" ? nextValue.trim() : String(baseAnswers[field.id] ?? "")]
      })
    )

    const signatureName = resolvedSignatureName || null
    const submittedAt = status === "COMPLETED" ? new Date() : null
    const signedAt = status === "COMPLETED" && signatureName ? new Date() : null

    const submission = existingSubmission
      ? await db.clientFormSubmission.update({
          where: { id: existingSubmission.id },
          data: {
            status,
            answersJson: answers,
            submittedAt,
            signatureName,
            signedAt,
          },
        })
      : await db.clientFormSubmission.create({
          data: {
            studioId: access.studioId,
            clientId,
            templateId,
            status,
            answersJson: answers,
            submittedAt,
            signatureName,
            signedAt,
          },
        })

    return NextResponse.json(
      serializeTemplate({
        ...access.template,
        submissions: [submission],
      })
    )
  } catch (error) {
    console.error("Failed to save form submission:", error)
    return NextResponse.json({ error: "Failed to save form submission" }, { status: 500 })
  }
}
