import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "./feature-gates"
import { getSession } from "./session"
import { isStudioFeatureOn } from "./studio-features/store"

// Staff access to Marketing > Offers > QR codes. Kept apart from qr-codes.ts so the sign-up and
// scan code never loads the studio login.

export async function requireQrCodeStudioAccess() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
  if (disabled) return { response: disabled }
  if (!(await isStudioFeatureOn(studioId, "offers.qrCodes"))) {
    return {
      response: NextResponse.json({ error: "QR codes are not switched on for this studio.", code: "QR_CODES_OFF" }, { status: 404 }),
    }
  }
  return { studioId, userId: session.user.id as string | undefined }
}
