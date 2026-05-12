import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import {
  buildSignedFormEvidenceHeaders,
  buildSignedFormEvidencePdf,
  buildSignedFormPdfHeaders,
  verifySignedFormEvidenceHash,
} from "@/lib/form-evidence"
import { requireStudioFeatureGate } from "@/lib/feature-gates"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params
    const formRequest = await db.clientFormRequest.findUnique({
      where: { token },
      select: {
        id: true,
        status: true,
        completedAt: true,
        signedEvidenceHash: true,
        signedEvidenceJson: true,
        signedCopyGeneratedAt: true,
        studioId: true,
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    })

    if (!formRequest) {
      return NextResponse.json({ error: "Form request not found" }, { status: 404 })
    }

    const disabledResponse = await requireStudioFeatureGate(formRequest.studioId, "formsEnabled", "Forms & Waivers")
    if (disabledResponse) return disabledResponse

    if (formRequest.status !== "COMPLETED" || !formRequest.signedEvidenceJson || !formRequest.signedEvidenceHash) {
      return NextResponse.json({ error: "Signed evidence is not available for this request" }, { status: 400 })
    }

    const verification = verifySignedFormEvidenceHash(
      formRequest.signedEvidenceJson,
      formRequest.signedEvidenceHash
    )

    const format = new URL(request.url).searchParams.get("format")
    if (format === "pdf") {
      const pdf = buildSignedFormEvidencePdf(formRequest.signedEvidenceJson, formRequest.signedEvidenceHash)
      return new NextResponse(
        new Uint8Array(pdf),
        {
          headers: buildSignedFormPdfHeaders(formRequest.signedEvidenceHash),
        }
      )
    }

    return NextResponse.json(
      {
        requestId: formRequest.id,
        status: formRequest.status,
        completedAt: formRequest.completedAt?.toISOString() || null,
        generatedAt: formRequest.signedCopyGeneratedAt?.toISOString() || null,
        client: formRequest.client,
        verification,
        evidence: formRequest.signedEvidenceJson,
      },
      {
        headers: buildSignedFormEvidenceHeaders(),
      }
    )
  } catch (error) {
    console.error("Failed to export signed form evidence:", error)
    return NextResponse.json({ error: "Failed to export signed evidence" }, { status: 500 })
  }
}
