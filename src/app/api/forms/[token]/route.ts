import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { buildEmptyAnswers, normalizeFormSchema } from "@/components/clients/client-forms-shared"
import { extractFormAuditRequestMeta, recordClientFormAuditEvent } from "@/lib/client-form-audit"
import { buildSignedFormEvidenceHash, sendSignedCopy } from "@/lib/client-forms"
import { storeSignedFormEvidencePdf } from "@/lib/form-evidence-storage"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { buildPublicRateLimitKey, checkPublicRateLimit, isSameOriginPost } from "@/lib/public-request-security"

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
  template: {
    id: string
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
    typographyConfig: {
      displayFontFamily: string | null
      bodyFontFamily: string | null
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
  const schema = normalizeFormSchema(request.snapshotSchemaJson)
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
      title: request.snapshotTitle,
      description: request.snapshotDescription,
      content: request.snapshotContent,
      contactName: request.snapshotContactName,
      contactEmail: request.snapshotContactEmail,
      contactPhone: request.snapshotContactPhone,
      type: request.snapshotType,
      status: request.snapshotStatus,
      isRequired: request.snapshotIsRequired,
      profileVisible: request.snapshotProfileVisible,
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
    evidence: request.signedEvidenceHash
      ? {
          hash: request.signedEvidenceHash,
          generatedAt: request.signedCopyGeneratedAt?.toISOString() || null,
        }
      : null,
  }
}

async function loadRequestByToken(token: string) {
  return db.clientFormRequest.findUnique({
    where: { token },
    include: {
    template: {
      select: {
        id: true,
      },
    },
    submission: true,
    client: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
        },
      },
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
          typographyConfig: {
            select: {
              displayFontFamily: true,
              bodyFontFamily: true,
            },
          },
        },
      },
    },
  })
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const formRequest = await loadRequestByToken(token)

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }
    const disabledResponse = await requireStudioFeatureGate(formRequest.studioId, "formsEnabled", "Forms & Waivers")
    if (disabledResponse) return disabledResponse
    if (formRequest.status === "CANCELLED") {
      return NextResponse.json({ error: "This request has been cancelled" }, { status: 400 })
    }
    if (formRequest.status !== "COMPLETED" && formRequest.expiresAt && formRequest.expiresAt.getTime() < Date.now()) {
      return NextResponse.json({ error: "This request has expired" }, { status: 400 })
    }

    const submission =
      formRequest.submission ||
      (await db.clientFormSubmission.findFirst({
        where: {
          clientId: formRequest.clientId,
          templateId: formRequest.templateId,
          requestId: null,
        },
        orderBy: [{ updatedAt: "desc" }],
      }))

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
    if (!isSameOriginPost(request)) {
      return NextResponse.json({ error: "Cross-origin form submissions are not allowed" }, { status: 403 })
    }
    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("form-submit", request),
      limit: 12,
      windowMs: 60_000,
    })
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many form submissions. Try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        }
      )
    }

    const { token } = await params
    const formRequest = await loadRequestByToken(token)

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }
    const disabledResponse = await requireStudioFeatureGate(formRequest.studioId, "formsEnabled", "Forms & Waivers")
    if (disabledResponse) return disabledResponse
    if (formRequest.status === "CANCELLED") {
      return NextResponse.json({ error: "This request has been cancelled" }, { status: 400 })
    }
    if (formRequest.status !== "COMPLETED" && formRequest.expiresAt && formRequest.expiresAt.getTime() < Date.now()) {
      return NextResponse.json({ error: "This request has expired" }, { status: 400 })
    }

    const existingSubmission = formRequest.submission
    if (existingSubmission?.status === "COMPLETED") {
      return NextResponse.json({ error: "This form has already been signed and can no longer be changed" }, { status: 400 })
    }

    const body = await request.json().catch(() => ({}))
    const normalizedSchema = normalizeFormSchema(formRequest.snapshotSchemaJson)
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

    const submission = existingSubmission
      ? await db.clientFormSubmission.update({
          where: { id: existingSubmission.id },
          data: {
            status: "COMPLETED",
            answersJson: answers,
            submittedAt,
            signatureName,
            signedAt,
          },
        })
      : await db.clientFormSubmission.create({
          data: {
            studioId: formRequest.studioId,
            clientId: formRequest.clientId,
            templateId: formRequest.templateId,
            requestId: formRequest.id,
            status: "COMPLETED",
            answersJson: answers,
            submittedAt,
            signatureName,
            signedAt,
          },
        })

    const { ipAddress, userAgent } = extractFormAuditRequestMeta(request)
    const signedEvidenceGeneratedAt = new Date()
    const signedEvidence = {
      version: 1,
      requestId: formRequest.id,
      requestToken: formRequest.token,
      templateId: formRequest.templateId,
      studio: {
        id: formRequest.studio.id,
        name: formRequest.studio.name,
        subdomain: formRequest.studio.subdomain,
      },
      client: {
        id: formRequest.client.id,
        firstName: formRequest.client.firstName,
        lastName: formRequest.client.lastName,
        email: formRequest.client.email,
        phone: formRequest.client.phone,
      },
      templateSnapshot: {
        title: formRequest.snapshotTitle,
        description: formRequest.snapshotDescription,
        content: formRequest.snapshotContent,
        type: formRequest.snapshotType,
        schema: normalizedSchema,
      },
      delivery: {
        channel: formRequest.deliveryChannel,
        sentAt: formRequest.sentAt?.toISOString() || null,
        recipientEmail: formRequest.recipientEmail,
        recipientPhone: formRequest.recipientPhone,
        sentFromEmail: formRequest.sentFromEmail,
        subject: formRequest.subject,
      },
      submission: {
        answers,
        signatureName,
        submittedAt: submittedAt.toISOString(),
        signedAt: signedAt?.toISOString() || null,
        ipAddress,
        userAgent,
      },
      generatedAt: signedEvidenceGeneratedAt.toISOString(),
    }
    const signedEvidenceHash = buildSignedFormEvidenceHash(signedEvidence)
    const updatedRequest = await db.clientFormRequest.update({
      where: { id: formRequest.id },
      data: {
        status: "COMPLETED",
        openedAt: formRequest.openedAt || submittedAt,
        completedAt: submittedAt,
        signedIpAddress: ipAddress,
        signedUserAgent: userAgent,
        signedEvidenceHash,
        signedEvidenceJson: signedEvidence as Prisma.InputJsonValue,
        signedCopyGeneratedAt: signedEvidenceGeneratedAt,
      },
    })

    await recordClientFormAuditEvent({
      type: "REQUEST_SIGNED",
      studioId: formRequest.studioId,
      clientId: formRequest.clientId,
      templateId: formRequest.templateId,
      requestId: formRequest.id,
      ipAddress,
      userAgent,
      metadata: {
        submissionId: submission.id,
        signedEvidenceHash,
        signedAt: signedAt?.toISOString() || null,
        completedAt: submittedAt.toISOString(),
      },
    })

    const pdfArtifact = await storeSignedFormEvidencePdf({
      studioId: formRequest.studioId,
      requestId: formRequest.id,
      evidenceHash: signedEvidenceHash,
      evidence: signedEvidence,
    })
    if (pdfArtifact.stored) {
      await recordClientFormAuditEvent({
        type: "EVIDENCE_PDF_STORED",
        studioId: formRequest.studioId,
        clientId: formRequest.clientId,
        templateId: formRequest.templateId,
        requestId: formRequest.id,
        metadata: {
          bucket: pdfArtifact.bucket,
          path: pdfArtifact.path,
          url: pdfArtifact.url,
          alreadyExisted: pdfArtifact.alreadyExisted,
          signedEvidenceHash,
        },
      })
    } else {
      console.warn("Signed form evidence PDF was not stored durably:", pdfArtifact.error)
    }

    const signedCopyResult = await sendSignedCopy({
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
        title: formRequest.snapshotTitle,
        description: formRequest.snapshotDescription,
        content: formRequest.snapshotContent,
        type: formRequest.snapshotType,
        contactName: formRequest.snapshotContactName,
        contactEmail: formRequest.snapshotContactEmail,
        contactPhone: formRequest.snapshotContactPhone,
      },
      token: formRequest.token,
      baseUrl: request.url,
    })
    if (!signedCopyResult.sent) {
      console.error("Signed form copy delivery failed:", signedCopyResult.errors)
    } else {
      await recordClientFormAuditEvent({
        type: "SIGNED_COPY_SENT",
        studioId: formRequest.studioId,
        clientId: formRequest.clientId,
        templateId: formRequest.templateId,
        requestId: formRequest.id,
        metadata: {
          copyUrl: signedCopyResult.copyUrl,
          pdfUrl: signedCopyResult.pdfUrl,
          automatic: true,
        },
      })
    }

    return NextResponse.json({
      ok: true,
      request: serializeRequest({
        ...formRequest,
        ...updatedRequest,
        submission,
      }),
    })
  } catch (error) {
    console.error("Failed to submit public form:", error)
    return NextResponse.json({ error: "Failed to submit form" }, { status: 500 })
  }
}
