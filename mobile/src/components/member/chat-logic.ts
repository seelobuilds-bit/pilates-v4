// The new-look conversation (members, and the new team look): day lines, a "New" line before
// unread studio messages, and runs of bubbles from the same person. Plain logic, no React, so
// scripts/tests/chat-logic.test.cjs can check it. The iPhone app does the same in LookChatScreen.swift.

export type ChatMessageLike = {
  id: string
  channel: "CHAT" | "EMAIL" | "SMS" | string
  direction: "INBOUND" | "OUTBOUND" | string
  subject?: string | null
  body: string
  fromName?: string | null
  createdAt: string
}

export type ChatPending = {
  id: string
  body: string
  channel: "CHAT" | "EMAIL" | "SMS"
  subject?: string | null
  createdAt: string
  state: "sending" | "sent" | "failed"
}

export type ChatBubbleModel = {
  id: string
  body: string
  subject: string | null
  isMine: boolean
  /** Shown above the first bubble of a run ("Kelly"); null when it adds nothing. */
  sender: string | null
  firstInRun: boolean
  lastInRun: boolean
  time: string
  /** "By email" or "By text" when it didn't go through the in-app chat. */
  channelNote: string | null
  pending: ChatPending | null
  /** The newest message, when it's yours and delivered, says "Sent". */
  showsSent: boolean
}

export type ChatRow =
  | { kind: "day"; key: string; label: string }
  | { kind: "new"; key: string }
  | { kind: "message"; key: string; bubble: ChatBubbleModel }

const RUN_GAP_MS = 10 * 60 * 1000

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "Today", "Yesterday", "Monday", "Tue 1 Dec" or "Tue 1 Dec 2025". */
export function chatDayLabel(date: Date, now: Date = new Date()) {
  if (sameDay(date, now)) return "Today"
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, yesterday)) return "Yesterday"
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
  if (date >= weekAgo && date < startOfToday) return weekdays[date.getDay()]
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  const label = `${weekdays[date.getDay()].slice(0, 3)} ${date.getDate()} ${months[date.getMonth()]}`
  return date.getFullYear() === now.getFullYear() ? label : `${label} ${date.getFullYear()}`
}

/** "09:05", the same 24-hour clock the rest of the member look uses. */
export function chatTime(date: Date) {
  if (Number.isNaN(date.getTime())) return ""
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

export function chatChannelNote(channel: string) {
  if (channel === "EMAIL") return "By email"
  if (channel === "SMS") return "By text"
  return null
}

/**
 * Who wrote it. A member's own messages are INBOUND (to the studio); for staff, OUTBOUND ones are the team's,
 * and each shows the name of the person who wrote it.
 */
export function chatSender(message: ChatMessageLike, isClientView: boolean, currentUserName = "", studioName = "Studio") {
  const name = message.fromName?.trim() || ""
  if (isClientView) return message.direction === "INBOUND" ? "You" : name || studioName
  if (message.direction === "INBOUND") return name || "Client"
  if (!name) return studioName
  return name === currentUserName ? "You" : name
}

export function chatRows({
  messages,
  pending = [],
  isClientView,
  unreadAfter = null,
  currentUserName = "",
  studioName = "Studio",
  now = new Date(),
}: {
  messages: ChatMessageLike[]
  pending?: ChatPending[]
  isClientView: boolean
  unreadAfter?: number | null
  currentUserName?: string
  studioName?: string
  now?: Date
}): ChatRow[] {
  type Item = { id: string; body: string; subject: string | null; isMine: boolean; sender: string; at: Date; channel: string; pending: ChatPending | null }
  const items: Item[] = messages
    .slice()
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map((message) => ({
      id: message.id,
      body: message.body,
      subject: message.subject?.trim() || null,
      isMine: isClientView ? message.direction === "INBOUND" : message.direction === "OUTBOUND",
      sender: chatSender(message, isClientView, currentUserName, studioName),
      at: new Date(message.createdAt),
      channel: message.channel,
      pending: null,
    }))
  for (const entry of pending) {
    items.push({ id: entry.id, body: entry.body, subject: entry.subject?.trim() || null, isMine: true, sender: "You", at: new Date(entry.createdAt), channel: entry.channel, pending: entry })
  }

  const delivered = items.filter((item) => item.isMine && (!item.pending || item.pending.state === "sent"))
  const lastSentMineId = delivered.length > 0 ? delivered[delivered.length - 1].id : null
  const lastId = items.length > 0 ? items[items.length - 1].id : null
  const sameRun = (a: Item, b: Item) =>
    a.isMine === b.isMine && a.sender === b.sender && sameDay(a.at, b.at) && Math.abs(b.at.getTime() - a.at.getTime()) < RUN_GAP_MS

  const rows: ChatRow[] = []
  let lastDay: string | null = null
  let placedNew = false
  items.forEach((item, index) => {
    if (!Number.isNaN(item.at.getTime())) {
      const label = chatDayLabel(item.at, now)
      if (label !== lastDay) {
        rows.push({ kind: "day", key: `day-${label}`, label })
        lastDay = label
      }
    }
    if (!placedNew && !item.isMine && unreadAfter != null && item.at.getTime() > unreadAfter) {
      rows.push({ kind: "new", key: "new-messages" })
      placedNew = true
    }
    const previous = index > 0 ? items[index - 1] : null
    const next = index + 1 < items.length ? items[index + 1] : null
    const firstInRun = !previous || !sameRun(previous, item)
    const lastInRun = !next || !sameRun(item, next)
    // Members see who at the studio wrote; staff see which of the team wrote (the customer is in the header).
    const showSender = firstInRun && (isClientView ? !item.isMine : item.isMine) && item.sender !== "You" && item.sender.length > 0
    rows.push({
      kind: "message",
      key: item.id,
      bubble: {
        id: item.id,
        body: item.body,
        subject: item.subject,
        isMine: item.isMine,
        sender: showSender ? item.sender : null,
        firstInRun,
        lastInRun,
        time: chatTime(item.at),
        channelNote: chatChannelNote(item.channel),
        pending: item.pending,
        showsSent: item.id === lastSentMineId && item.id === lastId,
      },
    })
  })
  return rows
}

/** The newest message the studio wrote to a member, as a time (null when none). */
export function latestStudioMessageAt(messages: ChatMessageLike[]) {
  let latest: number | null = null
  for (const message of messages) {
    if (message.direction !== "OUTBOUND") continue
    const at = new Date(message.createdAt).getTime()
    if (!Number.isNaN(at) && (latest == null || at > latest)) latest = at
  }
  return latest
}

/** Home's dot: the studio wrote after the member last opened Messages. */
export function hasUnreadFromStudio(latestStudioAt: number | null, lastSeenAt: number | null) {
  if (latestStudioAt == null) return false
  return latestStudioAt > (lastSeenAt ?? 0)
}
