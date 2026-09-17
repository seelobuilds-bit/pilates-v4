import { db } from "@/lib/db"
import { SystemSmsType } from "@prisma/client"
import { DEFAULT_SYSTEM_EMAIL_TEMPLATES } from "@/lib/system-email-templates"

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
 * Default SMS templates for all studios
 */
const DEFAULT_SMS_TEMPLATES: Array<{
  type: SystemSmsType
  name: string
  body: string
}> = [
  {
    type: "BOOKING_CONFIRMATION",
    name: "Booking Confirmation",
    body: "Booking confirmed! {{className}} on {{date}} at {{time}}. See you there! - {{studioName}}"
  },
  {
    type: "CLASS_CANCELLED",
    name: "Class Cancelled",
    body: "{{studioName}}: Your {{className}} class on {{date}} has been cancelled. We apologize for the inconvenience."
  },
  {
    type: "WAITLIST_NOTIFICATION",
    name: "Waitlist Notification", 
    body: "{{studioName}}: A spot opened in {{className}} on {{date}}! Claim it within 2 hours: {{claimUrl}}"
  }
]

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
