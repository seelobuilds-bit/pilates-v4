import type { NextRequest } from "next/server"
import { providerAccountApi } from "@/lib/payments/provider-account-route-runtime"

export const dynamic = "force-dynamic"

export async function GET() {
  return providerAccountApi.listAccounts()
}

export async function POST(request: NextRequest) {
  return providerAccountApi.createAccount(request)
}
