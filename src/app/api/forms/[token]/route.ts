import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildEmptyAnswers, normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"
type RequestStatus = "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"

function serializeRequest(request: {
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
  createdAt: Date
  updatedAt: Date
  template: {
    id: string
    title: string
    description: string | null
    type: FormType
    status: FormStatus
    isRequired: boolean
    profileVisible: boolean
    schemaJson: unknown
  }
  client: {
    id: string
    firstName: string
    lastName: string
    email: string | null
  }
  submission: {
    id: string
    status: string
    answersJson: unknown
    submittedAt: Date | null
    signatureName: string | null
    signedAt: Date | null
    createdAt: Date
    updatedAt: Date
  } | null
}) {
  const schema = normalizeFormSchema(request.template.schemaJson)
  const answers =
    request.submission && typeof request.submission.answersJson === "object" && request.submission.answersJson !== null
      ? (request.submission.answersJson as Record<string, unknown>)
      : null

  return {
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
    client: request.client,
    template: {
      id: request.template.id,
      title: request.template.title,
      description: request.template.description,
      type: request.template.type,
      status: request.template.status,
      isRequired: request.template.isRequired,
      profileVisible: request.template.profileVisible,
      schema,
    },
    submission: request.submission
      ? {
          id: request.submission.id,
          status: request.submission.status,
          answers: answers ?? buildEmptyAnswers(schema),
          submittedAt: request.submission.submittedAt?.toISOString() || null,
          signatureName: request.submission.signatureName,
          signedAt: request.submission.signedAt?.toISOString() || null,
          createdAt: request.submission.createdAt.toISOString(),
          updatedAt: request.submission.updatedAt.toISOString(),
        }
      : null,
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const formRequest = await db.clientFormRequest.findUnique({
      where: { token },
      include: {
        template: true,
        client: true,
        studio: { select: { id: true, name: true, subdomain: true } },
      },
    })

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }

    const submission = await db.clientFormSubmission.findUnique({
      where: {
        clientId_templateId: {
          clientId: formRequest.clientId,
          templateId: formRequest.templateId,
        },
      },
    })

    return NextResponse.json({
      request: serializeRequest({
        ...formRequest,
        submission,
      }),
    })
  } catch (error) {
    console.error("Failed to load public form request:", error)
    return NextResponse.json({ error: "Failed to load form request" }, { status: 500 })
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const formRequest = await db.clientFormRequest.findUnique({
      where: { token },
      include: {
        template: true,
        client: true,
      },
    })

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }
    if (formRequest.status === "CANCELLED") {
      return NextResponse.json({ error: "This request has been cancelled" }, { status: 400 })
    }
    if (formRequest.expiresAt && formRequest.expiresAt.getTime() < Date.now()) {
      return NextResponse.json({ error: "This request has expired" }, { status: 400 })
    }

    const body = await request.json().catch(() => ({}))
    const normalizedSchema = normalizeFormSchema(formRequest.template.schemaJson)
    const rawAnswers = typeof body.answers === "object" && body.answers !== null ? (body.answers as Record<string, unknown>) : {}
    const answers = Object.fromEntries(
      normalizedSchema.fields.map((field) => {
        const nextValue = rawAnswers[field.id]
        if (field.type === "checkbox") {
          return [field.id, typeof nextValue === "boolean" ? nextValue : Boolean(nextValue)]
        }
        return [field.id, typeof nextValue === "string" ? nextValue.trim() : ""]
      })
    )
    const signatureName = typeof body.signatureName === "string" ? body.signatureName.trim() || null : null
    const submittedAt = new Date()
    const signedAt = signatureName ? submittedAt : null

    const submission = await db.clientFormSubmission.upsert({
      where: {
        clientId_templateId: {
          clientId: formRequest.clientId,
          templateId: formRequest.templateId,
        },
      },
      update: {
        status: "COMPLETED",
        answersJson: answers,
        submittedAt,
        signatureName,
        signedAt,
      },
      create: {
        studioId: formRequest.studioId,
        clientId: formRequest.clientId,
        templateId: formRequest.templateId,
        status: "COMPLETED",
        answersJson: answers,
        submittedAt,
        signatureName,
        signedAt,
      },
    })

    await db.clientFormRequest.update({
      where: { id: formRequest.id },
      data: {
        status: "COMPLETED",
        openedAt: formRequest.openedAt || submittedAt,
        completedAt: submittedAt,
      },
    })

    return NextResponse.json({
      ok: true,
      request: serializeRequest({
        ...formRequest,
        status: "COMPLETED",
        openedAt: formRequest.openedAt || submittedAt,
        completedAt: submittedAt,
        submission,
      }),
    })
  } catch (error) {
    console.error("Failed to submit public form:", error)
    return NextResponse.json({ error: "Failed to submit form" }, { status: 500 })
  }
}
