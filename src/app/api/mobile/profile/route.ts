import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { parseClientPersonalNotes } from "@/lib/client-personal-notes"
import { privateJson } from "@/lib/private-api-response"

async function clientScope(request: NextRequest) {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) return null
  if (auth.decoded.actorType !== "CLIENT" || auth.decoded.role !== "CLIENT") return false
  return { id: auth.decoded.clientId || auth.decoded.sub, studioId: auth.studio.id, isActive: true }
}

const select = { healthIssues: true, classNotes: true } as const

export async function GET(request: NextRequest) {
  try {
    const scope = await clientScope(request)
    if (!scope) return privateJson({ error: "Client sign-in required" }, { status: scope === false ? 403 : 401 })
    const client = await db.client.findFirst({ where: scope, select })
    if (!client) return privateJson({ error: "Client not found" }, { status: 401 })
    return privateJson(client)
  } catch (error) {
    console.error("Failed to load personal notes:", error)
    return privateJson({ error: "Could not load your notes. Please try again." }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const scope = await clientScope(request)
    if (!scope) return privateJson({ error: "Client sign-in required" }, { status: scope === false ? 403 : 401 })
    let patch
    try {
      patch = parseClientPersonalNotes(await request.json())
      if (!Object.keys(patch).length) throw new Error("Choose a note to update.")
    } catch (error) {
      return privateJson({ error: error instanceof Error ? error.message : "Enter valid notes." }, { status: 400 })
    }
    const client = await db.client.findFirst({ where: scope, select: { id: true } })
    if (!client) return privateJson({ error: "Client not found" }, { status: 401 })
    return privateJson(await db.client.update({ where: scope, data: patch, select }))
  } catch (error) {
    console.error("Failed to update personal notes:", error)
    return privateJson({ error: "Could not save your notes. Please try again." }, { status: 500 })
  }
}
