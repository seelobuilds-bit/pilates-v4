import { db } from "@/lib/db"
import { SystemSmsType } from "@prisma/client"
import { DEFAULT_SYSTEM_EMAIL_TEMPLATES } from "@/lib/system-email-templates"
import { TEXT_TEMPLATE_DEFINITIONS } from "@/lib/texts/wording"

/**
 * Default email templates for all studios
 */
const DEFAULT_EMAIL_TEMPLATES = DEFAULT_SYSTEM_EMAIL_TEMPLATES.map(({ type, name, subject, body, htmlBody }) => ({
  type,
  name,
  subject,
  body,
  htmlBody,
}))

/**
 * Default SMS templates for all studios: the automatic texts' wording (src/lib/texts/wording.ts)
 */
const DEFAULT_SMS_TEMPLATES: Array<{
  type: SystemSmsType
  name: string
  body: string
  variables: string[]
}> = TEXT_TEMPLATE_DEFINITIONS.map(({ type, name, body, variables }) => ({ type, name, body, variables }))

/**
 * Create all default email and SMS templates for a studio
 * Should be called when a new studio is created
 */
export async function createDefaultTemplatesForStudio(studioId: string): Promise<void> {
  console.log(`[STUDIO SETUP] Creating default templates for studio ${studioId}`)
  
  try {
    // Create email templates
    for (const template of DEFAULT_EMAIL_TEMPLATES) {
      await db.systemEmailTemplate.upsert({
        where: {
          studioId_type: {
            studioId,
            type: template.type
          }
        },
        create: {
          studioId,
          type: template.type,
          name: template.name,
          subject: template.subject,
          body: template.body,
          htmlBody: template.htmlBody,
          isEnabled: true
        },
        update: {} // Don't update if exists
      })
    }
    console.log(`[STUDIO SETUP] Created ${DEFAULT_EMAIL_TEMPLATES.length} email templates`)

    // Create SMS templates
    for (const template of DEFAULT_SMS_TEMPLATES) {
      await db.systemSmsTemplate.upsert({
        where: {
          studioId_type: {
            studioId,
            type: template.type
          }
        },
        create: {
          studioId,
          type: template.type,
          name: template.name,
          body: template.body,
          variables: template.variables,
          isEnabled: true
        },
        update: {} // Don't update if exists
      })
    }
    console.log(`[STUDIO SETUP] Created ${DEFAULT_SMS_TEMPLATES.length} SMS templates`)
    
    console.log(`[STUDIO SETUP] Successfully created all default templates for studio ${studioId}`)
  } catch (error) {
    console.error(`[STUDIO SETUP] Error creating templates for studio ${studioId}:`, error)
    // Don't throw - we don't want template creation failure to block studio creation
  }
}
