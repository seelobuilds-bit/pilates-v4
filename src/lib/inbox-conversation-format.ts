import type { InboxConversationSummary } from "@/lib/inbox-conversations"

export type TeacherInboxClientSummary = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
}

export function buildTeacherInboxConversation(
  client: TeacherInboxClientSummary,
  summary?: InboxConversationSummary
) {
  return {
    clientId: client.id,
    clientName: `${client.firstName} ${client.lastName}`.trim(),
    clientEmail: client.email,
    clientPhone: client.phone,
    lastMessage: summary?.lastMessage || null,
    unreadCount: summary?.unreadCount || 0,
    totalMessages: summary?.messageCount || 0,
  }
}
