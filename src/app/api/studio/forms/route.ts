import { NextResponse } from "next/server"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { getStudioFeatureValue } from "@/lib/studio-features/store"
import { normalizeFormSchema } from "@/components/clients/client-forms-shared"

type FormType = "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
type FormStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED"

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
}) {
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
    submission: null,
  }
}

async function requireOwnerStudio() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "formsEnabled", "Forms & Waivers")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  return { studioId: session.user.studioId }
}

export async function GET() {
  try {
    const access = await requireOwnerStudio()
    if ("error" in access) return access.error

    const templates = await db.clientFormTemplate.findMany({
      where: { studioId: access.studioId, deletedAt: null },
      orderBy: [{ updatedAt: "desc" }],
    })

    // When new customers are asked to agree to the sign-up waiver (off / signup / firstBooking).
    const signupWaiverMode = await getStudioFeatureValue(access.studioId, "booking.waiver")

    return NextResponse.json({
      templates: templates.map(serializeTemplate),
      signupWaiverMode,
    })
  } catch (error) {
    console.error("Failed to load studio forms:", error)
    return NextResponse.json({ error: "Failed to load forms" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const access = await requireOwnerStudio()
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
        deletedAt: null,
        schemaJson: normalizeFormSchema(body.schema) as unknown as Prisma.InputJsonValue,
      },
    })

    return NextResponse.json(serializeTemplate(template), { status: 201 })
  } catch (error) {
    console.error("Failed to create studio form:", error)
    return NextResponse.json(
      { error: friendlyErrorMessage(error, "The form couldn't be created. Nothing was saved. Please try again.") },
      { status: 500 }
    )
  }
}
