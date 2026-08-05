import { db } from "@/lib/db"
import { getPaymentProviderCredentialVault } from "./provider-account-runtime"
import { ProviderAccountRetirementService } from "./provider-account-retirement-service"

let runtimeService: ProviderAccountRetirementService | null = null

export function getProviderAccountRetirementService() {
  if (!runtimeService) {
    runtimeService = new ProviderAccountRetirementService(
      db,
      getPaymentProviderCredentialVault()
    )
  }
  return runtimeService
}
