import type { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"

/** The signed-in owner's studio, when its Vault is switched on. Folder and video changes are owner-only. */
export async function requireVaultOwnerStudio(): Promise<{ studioId: string } | { error: NextResponse }> {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return { error: auth.error }
  const gate = await requireStudioFeatureGate(auth.studioId, "vaultEnabled", "Vault")
  if (gate) return { error: gate }
  return { studioId: auth.studioId }
}
