import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { SystemEmailType } from "@prisma/client"
import {
  DEFAULT_SYSTEM_EMAIL_TEMPLATES,
  getDefaultSystemEmailTemplate,
  upgradeLegacySystemEmailTemplate,
} from "@/lib/system-email-templates"

// One shared list: the settings screen, new-studio setup and the sender all use it.
const defaultTemplates = DEFAULT_SYSTEM_EMAIL_TEMPLATES

// GET - Fetch all system email templates for studio
// Template types that are valid (handled in this settings area, not marketing)
const validTemplateTypes: SystemEmailType[] = defaultTemplates.map(t => t.type)

// Template types that should be removed (now handled in marketing section)
const deprecatedTypes: SystemEmailType[] = ["CLASS_REMINDER_24HR", "CLASS_REMINDER_1HR", "WELCOME"]

export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    // Clean up deprecated template types (handled in marketing section now)
    await db.systemEmailTemplate.deleteMany({
      where: {
        studioId: session.user.studioId,
        type: { in: deprecatedTypes }
      }
    })

    // Check if templates exist for this studio
    let templates = await db.systemEmailTemplate.findMany({
      where: { 
        studioId: session.user.studioId,
        type: { in: validTemplateTypes }
      },
      orderBy: { type: "asc" }
    })

    // If no templates exist, create all defaults
    if (templates.length === 0) {
      await db.systemEmailTemplate.createMany({
        data: defaultTemplates.map(t => ({
          ...t,
          studioId: session.user.studioId!
        }))
      })

      templates = await db.systemEmailTemplate.findMany({
        where: { studioId: session.user.studioId },
        orderBy: { type: "asc" }
      })
    } else {
      // Check for any missing templates and add them
      const existingTypes = templates.map(t => t.type)
      const missingTemplates = defaultTemplates.filter(dt => !existingTypes.includes(dt.type))
      
      if (missingTemplates.length > 0) {
        await db.systemEmailTemplate.createMany({
          data: missingTemplates.map(t => ({
            ...t,
            studioId: session.user.studioId!
          }))
        })

        // Re-fetch all templates
        templates = await db.systemEmailTemplate.findMany({
          where: { studioId: session.user.studioId },
          orderBy: { type: "asc" }
        })
      }
    }

    // A template still in its original, untouched design moves to the shared
    // branded look, so what the owner sees here is exactly what gets sent.
    // Anything the studio has edited is left alone.
    let upgradedAny = false
    for (const stored of templates) {
      const { template: upgraded, changed } = upgradeLegacySystemEmailTemplate(stored)
      if (!changed) continue
      await db.systemEmailTemplate.update({
        where: { id: stored.id },
        data: {
          subject: upgraded.subject,
          body: upgraded.body,
          htmlBody: upgraded.htmlBody,
          variables: getDefaultSystemEmailTemplate(stored.type)?.variables ?? stored.variables,
        },
      })
      upgradedAny = true
    }
    if (upgradedAny) {
      templates = await db.systemEmailTemplate.findMany({
        where: { studioId: session.user.studioId, type: { in: validTemplateTypes } },
        orderBy: { type: "asc" },
      })
    }

    return NextResponse.json(templates)
  } catch (error) {
    console.error("Failed to fetch email templates:", error)
    return NextResponse.json({ error: "Failed to fetch email templates" }, { status: 500 })
  }
}


























