import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { SystemSmsType } from "@prisma/client"
import { TEXT_TEMPLATE_DEFINITIONS, getTextTemplateDefinition, isLegacyTextTemplateBody } from "@/lib/texts/wording"

// Default SMS templates: the wording of the automatic texts (src/lib/texts/wording.ts).
const defaultSmsTemplates: Array<{
  type: SystemSmsType
  name: string
  body: string
  variables: string[]
}> = TEXT_TEMPLATE_DEFINITIONS.map(({ type, name, body, variables }) => ({ type, name, body, variables }))

// Template types that are valid (handled in this settings area, not marketing)
const validSmsTypes: SystemSmsType[] = defaultSmsTemplates.map(t => t.type)

// Template types that should be removed. The class reminder (CLASS_REMINDER_24HR) is back as an
// automatic text; its timing is a setting, so the one-hour version stays retired.
const deprecatedSmsTypes: SystemSmsType[] = ["CLASS_REMINDER_1HR"]

// Wording the app wrote itself and nobody changed moves to today's defaults, so studios see the
// texts that will actually go out (for example, no "expires in 2hrs" on waitlist texts).
async function upgradeUneditedTemplates(studioId: string, templates: { id: string; type: SystemSmsType; body: string; name: string; variables: string[] }[]) {
  const stale = templates.filter((template) => {
    const definition = getTextTemplateDefinition(template.type)
    if (!definition) return false
    return (
      isLegacyTextTemplateBody(template.type, template.body) ||
      (template.body === definition.body && (template.name !== definition.name || template.variables.join() !== definition.variables.join()))
    )
  })
  for (const template of stale) {
    const definition = getTextTemplateDefinition(template.type)!
    await db.systemSmsTemplate.update({
      where: { id: template.id },
      data: { body: definition.body, name: definition.name, variables: definition.variables },
    })
  }
  return stale.length
}

// GET - Fetch all SMS templates for studio
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    // Clean up deprecated template types (handled in marketing section now)
    await db.systemSmsTemplate.deleteMany({
      where: {
        studioId: session.user.studioId,
        type: { in: deprecatedSmsTypes }
      }
    })

    // Check if templates exist for this studio
    let templates = await db.systemSmsTemplate.findMany({
      where: { 
        studioId: session.user.studioId,
        type: { in: validSmsTypes }
      },
      orderBy: { type: "asc" }
    })

    // If no templates exist, create all defaults
    if (templates.length === 0) {
      await db.systemSmsTemplate.createMany({
        data: defaultSmsTemplates.map(t => ({
          ...t,
          studioId: session.user.studioId!
        }))
      })

      templates = await db.systemSmsTemplate.findMany({
        where: { studioId: session.user.studioId, type: { in: validSmsTypes } },
        orderBy: { type: "asc" }
      })
    } else {
      // Check for any missing templates and add them
      const existingTypes = templates.map(t => t.type)
      const missingTemplates = defaultSmsTemplates.filter(dt => !existingTypes.includes(dt.type))
      
      if (missingTemplates.length > 0) {
        await db.systemSmsTemplate.createMany({
          data: missingTemplates.map(t => ({
            ...t,
            studioId: session.user.studioId!
          }))
        })

        // Re-fetch all templates
        templates = await db.systemSmsTemplate.findMany({
          where: { studioId: session.user.studioId, type: { in: validSmsTypes } },
          orderBy: { type: "asc" }
        })
      }
    }

    if (await upgradeUneditedTemplates(session.user.studioId, templates)) {
      templates = await db.systemSmsTemplate.findMany({
        where: { studioId: session.user.studioId, type: { in: validSmsTypes } },
        orderBy: { type: "asc" },
      })
    }

    const order = new Map(validSmsTypes.map((type, index) => [type, index]))
    return NextResponse.json([...templates].sort((a, b) => (order.get(a.type) ?? 99) - (order.get(b.type) ?? 99)))
  } catch (error) {
    console.error("Failed to fetch SMS templates:", error)
    return NextResponse.json({ error: "Failed to fetch SMS templates" }, { status: 500 })
  }
}
