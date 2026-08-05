import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { createProviderAccountApi } from "./provider-account-api"
import { getPaymentProviderAccountService } from "./provider-account-runtime"

export const providerAccountApi = createProviderAccountApi({
  authorize: requireOwnerStudioAccess,
  service: getPaymentProviderAccountService,
  logSafeError: ({ operation, code }) => {
    // Never pass the request body, provider error, credentials, or credential reference here.
    console.warn("Payment provider account operation failed", { operation, code })
  },
})
