import assert from "node:assert/strict"
import { buildTeacherInboxConversation } from "../../src/lib/inbox-conversation-format"

function run() {
  const client = {
    id: "client_1",
    firstName: "Ada",
    lastName: "Lovelace",
    email: "ada@example.com",
    phone: "+15550100",
  }

  const emptyConversation = buildTeacherInboxConversation(client)
  assert.equal(emptyConversation.clientId, "client_1")
  assert.equal(emptyConversation.clientName, "Ada Lovelace")
  assert.equal(emptyConversation.unreadCount, 0)
  assert.equal(emptyConversation.totalMessages, 0)
  assert.equal(emptyConversation.lastMessage, null)

  const unreadConversation = buildTeacherInboxConversation(client, {
    clientId: "client_1",
    clientName: "Ada Lovelace",
    clientEmail: "ada@example.com",
    clientPhone: "+15550100",
    client,
    messageCount: 4,
    unreadCount: 2,
    lastMessage: {
      id: "msg_1",
      direction: "INBOUND",
      channel: "CHAT",
      body: "Can I move to tomorrow?",
      createdAt: "2026-05-12T10:00:00.000Z",
      sentAt: null,
    },
  })
  assert.equal(unreadConversation.unreadCount, 2)
  assert.equal(unreadConversation.totalMessages, 4)
  assert.equal(unreadConversation.lastMessage?.direction, "INBOUND")

  console.log("Inbox conversation logic passed")
}

run()
