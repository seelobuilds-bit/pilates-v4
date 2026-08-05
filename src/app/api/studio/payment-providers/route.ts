import { providerAccountApi } from "@/lib/payments/provider-account-route-runtime"

export const dynamic = "force-dynamic"

export async function GET() {
  return providerAccountApi.catalog()
}
