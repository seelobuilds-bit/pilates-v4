import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildEmptyAnswers, normalizeFormSchema } from "@/components/clients/client-forms-shared"
import { sendSignedCopy } from "@/lib/client-forms"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"
type RequestStatus = "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"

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
    content: string | null
    contactName: string | null
    contactEmail: string | null
    contactPhone: string | null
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
  studio: {
    id: string
    name: string
    subdomain: string
    primaryColor: string | null
    logoUrl: string | null
    timezone?: string | null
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
    studio: request.studio,
    template: {
      id: request.template.id,
      title: request.template.title,
      description: request.template.description,
      content: request.template.content,
      contactName: request.template.contactName,
      contactEmail: request.template.contactEmail,
      contactPhone: request.template.contactPhone,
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
        studio: {
          select: {
            id: true,
            name: true,
            subdomain: true,
            primaryColor: true,
            logoUrl: true,
            timezone: true,
            owner: {
              select: {
                email: true,
                firstName: true,
                lastName: true,
              },
            },
            appConfig: {
              select: {
                supportEmail: true,
              },
            },
            emailConfig: {
              select: {
                replyToEmail: true,
              },
            },
          },
        },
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
        studio: {
          select: {
            id: true,
            name: true,
            subdomain: true,
            primaryColor: true,
            logoUrl: true,
            timezone: true,
            owner: {
              select: {
                email: true,
                firstName: true,
                lastName: true,
              },
            },
            appConfig: {
              select: {
                supportEmail: true,
              },
            },
            emailConfig: {
              select: {
                replyToEmail: true,
              },
            },
          },
        },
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

    const existingSubmission = await db.clientFormSubmission.findUnique({
      where: {
        clientId_templateId: {
          clientId: formRequest.clientId,
          templateId: formRequest.templateId,
        },
      },
    })
    if (existingSubmission?.status === "COMPLETED") {
      return NextResponse.json({ error: "This form has already been signed and can no longer be changed" }, { status: 400 })
    }

    const body = await request.json().catch(() => ({}))
    const normalizedSchema = normalizeFormSchema(formRequest.template.schemaJson)
    const rawAnswers = typeof body.answers === "object" && body.answers !== null ? (body.answers as Record<string, unknown>) : {}
    const rawSignatureName = typeof body.signatureName === "string" ? body.signatureName.trim() || null : null
    const signatureField = normalizedSchema.fields.find((field) => field.type === "signature")
    const resolvedSignatureName =
      rawSignatureName ||
      (signatureField && typeof rawAnswers[signatureField.id] === "string"
        ? String(rawAnswers[signatureField.id]).trim() || null
        : null)
    const signedDateValue = getSignedDateValue(new Date(), formRequest.studio.timezone)
    const answers = Object.fromEntries(
      normalizedSchema.fields.map((field) => {
        const nextValue = rawAnswers[field.id]
        if (field.type === "checkbox") {
          return [field.id, typeof nextValue === "boolean" ? nextValue : Boolean(nextValue)]
        }
        if (field.type === "signature") {
          return [field.id, resolvedSignatureName || ""]
        }
        if (field.type === "signed_date") {
          return [field.id, signedDateValue]
        }
        return [field.id, typeof nextValue === "string" ? nextValue.trim() : ""]
      })
    )
    const validationError = normalizedSchema.fields.find((field) => {
      if (!field.required) return false
      const value = answers[field.id]
      if (field.type === "checkbox") return value !== true
      return typeof value !== "string" || value.trim().length === 0
    })
    if (validationError) {
      return NextResponse.json({ error: `${validationError.label} is required` }, { status: 400 })
    }

    const signatureName = resolvedSignatureName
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

    await sendSignedCopy({
      studio: formRequest.studio,
      client: {
        id: formRequest.client.id,
        firstName: formRequest.client.firstName,
        lastName: formRequest.client.lastName,
        email: formRequest.client.email,
        phone: formRequest.client.phone,
      },
      template: {
        id: formRequest.template.id,
        title: formRequest.template.title,
        description: formRequest.template.description,
        type: formRequest.template.type,
        contactName: formRequest.template.contactName,
        contactEmail: formRequest.template.contactEmail,
        contactPhone: formRequest.template.contactPhone,
      },
      token: formRequest.token,
      baseUrl: request.url,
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
