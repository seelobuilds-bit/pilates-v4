import type { PrismaClient } from "@prisma/client"

// Supabase's pooler can ignore read-only startup options. Set the mode inside
// every actual transaction instead. This leaves database roles/schema unchanged.
export function withReadOnlyTransactions(client: PrismaClient, enabled: boolean): PrismaClient {
  if (!enabled) return client
  return client.$extends({
    name: "current-qa-read-only",
    query: {
      async $allOperations({ args, query }) {
        const [, result] = await client.$transaction([
          client.$executeRaw`SET TRANSACTION READ ONLY`,
          query(args),
        ])
        return result
      },
    },
  }) as unknown as PrismaClient
}
