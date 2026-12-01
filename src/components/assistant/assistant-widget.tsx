"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { AlertTriangle, ArrowUp, Check, MessagesSquare, Plus, FileDown, FileText, Headphones, HeartPulse, Mail, TrendingUp, Users, Wand2, X, type LucideIcon } from "lucide-react"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
import { parseAssistantMarkdown, type AssistantBlock, type AssistantInline } from "@/lib/assistant/markdown"

// Breeze: the studio owner's own assistant, where the help bubble used to be (switch
// staff.ownerAssistant). There is no permanent "talk to the team" button (Charlie, 30 Nov):
// when an owner needs a person, Breeze offers a button in its reply that opens the support chat.
// Colours are set inline from the studio's own colour, so the dashboard's brand layer can't
// repaint them.

type FileCard = { title: string; subtitle: string; url: string }
/** A change Breeze prepared (any dashboard action). Nothing happens until the owner taps Approve. */
type ChangeCard = {
  id: string
  kind: "studio_action"
  title: string
  summary: string
  risk: "normal" | "sends" | "money" | "destructive" | "connection"
  page: string | null
  steps: Array<{ label: string; name: string; risk: string; details: string[] }>
  state?: "done" | "partly" | "failed" | "dismissed"
  outcomes?: Array<{ label: string; ok: boolean; status: number; message: string | null }>
}
type ActionCard = CampaignDraftCard | ChangeCard
/** Something Breeze prepared for the owner to approve. Nothing exists until they press Approve. */
type CampaignDraftCard = {
  id: string
  kind: "campaign_draft"
  groupName: string
  rules: string[]
  match: "all" | "any"
  matching: number
  canEmail: number
  campaignName: string
  subject: string
  body: string
  state?: "approved" | "dismissed"
  url?: string
}
type ChatMessage = { id: string; role: "owner" | "assistant"; text: string; files: FileCard[]; actions?: ActionCard[]; failed?: boolean; /** Still being answered at the other end. */ pending?: boolean }

const STORE_KEY = "current.assistant.v1"
/** Not a page: a link Breeze writes when the owner needs a person. It opens the support chat. */
const TEAM_LINK = "/studio/talk-to-current"
const SUGGESTIONS: Array<{ text: string; icon: LucideIcon }> = [
  { text: "How did the last 30 days go?", icon: TrendingUp },
  { text: "What's our churn rate, and who's at risk?", icon: HeartPulse },
  { text: "Email my best customers a thank-you", icon: Mail },
  { text: "Make me a report on my instructors", icon: FileText },
]

const BREEZE_STYLES = `
[data-assistant-widget] .bz-float { animation: bz-float 4.5s ease-in-out infinite; }
[data-assistant-widget] .bz-eye { transform-origin: center; transform-box: fill-box; animation: bz-blink 5.5s infinite; }
[data-assistant-widget] .bz-pop { animation: bz-pop 0.22s ease-out both; transform-origin: bottom right; }
[data-assistant-widget] .bz-in { animation: bz-in 0.24s ease-out both; }
[data-assistant-widget] .bz-dot { animation: bz-dot 1.1s ease-in-out infinite; }
[data-assistant-widget] .bz-dot:nth-child(2) { animation-delay: 0.15s; }
[data-assistant-widget] .bz-dot:nth-child(3) { animation-delay: 0.3s; }
[data-assistant-widget] .bz-chip:hover { border-color: var(--as-300); background-color: var(--as-50); }
[data-assistant-widget] .bz-input:focus-within { border-color: var(--as-400); box-shadow: 0 0 0 3px var(--as-100); }
@keyframes bz-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes bz-blink { 0%, 46%, 50%, 100% { transform: scaleY(1); } 48% { transform: scaleY(0.1); } }
@keyframes bz-pop { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: none; } }
@keyframes bz-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes bz-dot { 0%, 60%, 100% { transform: translateY(0); opacity: 0.45; } 30% { transform: translateY(-4px); opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  [data-assistant-widget] .bz-float, [data-assistant-widget] .bz-eye, [data-assistant-widget] .bz-pop,
  [data-assistant-widget] .bz-in, [data-assistant-widget] .bz-dot { animation: none; }
}
`

/**
 * Breeze's face (Charlie's pick, 30 Nov: option C, the orb): a glowing ball in the studio's colour
 * wrapped in a ribbon of wind, with two calm eyes. Drawn here, no image file, so it is sharp at
 * every size and takes each studio's colour.
 */
function BreezeAvatar({ size = 32, className = "" }: { size?: number; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true" className={className} style={{ flexShrink: 0 }}>
      <defs>
        <radialGradient id={`bz-${id}`} cx="0.34" cy="0.28" r="0.85">
          <stop offset="0" stopColor="var(--as-300)" />
          <stop offset="0.6" stopColor="var(--as-600)" />
          <stop offset="1" stopColor="var(--as-800)" />
        </radialGradient>
      </defs>
      {/* The ribbon's far side, behind the ball. */}
      <path d="M10 62c-7 9 4 14 22 10" fill="none" stroke="var(--as-300)" strokeWidth="5" strokeLinecap="round" />
      <circle cx="48" cy="46" r="34" fill={`url(#bz-${id})`} />
      <ellipse cx="36" cy="27" rx="13" ry="7" transform="rotate(-28 36 27)" fill="#ffffff" opacity="0.28" />
      {/* The ribbon's near side, across the front. */}
      <path d="M32 72c20 4 46-7 55-22 4-7 0-11-7-9" fill="none" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" opacity="0.95" />
      <rect className="bz-eye" x="35.5" y="38" width="6.4" height="12.5" rx="3.2" fill="#ffffff" />
      <rect className="bz-eye" x="54" y="38" width="6.4" height="12.5" rx="3.2" fill="#ffffff" />
    </svg>
  )
}

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isReportUrl(url: string) {
  return /^\/api\/studio\/assistant\/reports\/[a-z0-9-]+(\?days=\d{1,3})?$/.test(url)
}

function Inline({ parts }: { parts: AssistantInline[] }) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.type === "bold") return <strong key={index} className="font-semibold">{part.text}</strong>
        if (part.type === "code") return <span key={index} className="rounded bg-black/5 px-1">{part.text}</span>
        if (part.type === "link" && part.href === TEAM_LINK) {
          // Breeze offers a person only when one is needed; this opens the CURRENT team's chat.
          return (
            <button
              key={index}
              type="button"
              onClick={() => window.dispatchEvent(new Event("current:assistant-wants-team"))}
              className="my-1 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}
            >
              <Headphones className="h-3.5 w-3.5" />
              {part.text}
            </button>
          )
        }
        if (part.type === "link") {
          return (
            <Link key={index} href={part.href} className="font-semibold underline decoration-2 underline-offset-2" style={{ color: "var(--as-700)", textDecorationColor: "var(--as-200)" }}>
              {part.text}
            </Link>
          )
        }
        return <span key={index}>{part.text}</span>
      })}
    </>
  )
}

function Blocks({ blocks }: { blocks: AssistantBlock[] }) {
  return (
    <div className="flex flex-col gap-2">
      {blocks.map((block, index): ReactNode => {
        if (block.type === "heading") return <p key={index} className="font-semibold"><Inline parts={block.inlines} /></p>
        if (block.type === "list") {
          const Tag = block.ordered ? "ol" : "ul"
          return (
            <Tag key={index} className={`${block.ordered ? "list-decimal" : "list-disc"} flex flex-col gap-1 pl-5`}>
              {block.items.map((item, itemIndex) => <li key={itemIndex}><Inline parts={item} /></li>)}
            </Tag>
          )
        }
        if (block.type === "table") {
          return (
            <div key={index} className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500">
                    {block.head.map((cell, cellIndex) => <th key={cellIndex} className="px-2.5 py-1.5 font-medium"><Inline parts={cell} /></th>)}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-b border-gray-100 last:border-0">
                      {row.map((cell, cellIndex) => <td key={cellIndex} className="px-2.5 py-1.5"><Inline parts={cell} /></td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        return <p key={index}><Inline parts={block.inlines} /></p>
      })}
    </div>
  )
}

const RISK_NOTE: Record<ChangeCard["risk"], string | null> = {
  normal: null,
  sends: "This lets clients know (email, text or app message).",
  destructive: "This can't be undone.",
  connection: "This changes a connected service.",
  money: "This moves money.",
}

function ChangeActionCard({ card, onDecided }: { card: ChangeCard; onDecided: (change: Partial<ChangeCard>) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState<"approve" | "dismiss" | null>(null)
  const [error, setError] = useState("")
  const [open, setOpen] = useState(false)
  const [moneyOk, setMoneyOk] = useState(false)
  const money = card.risk === "money"
  const warn = card.risk === "money" || card.risk === "destructive"
  const decide = async (decision: "approve" | "dismiss") => {
    if (busy) return
    setBusy(decision)
    setError("")
    try {
      const response = await fetch(`/api/studio/assistant/actions/${card.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, moneyConfirmed: money ? moneyOk : undefined }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setError(typeof data?.error === "string" ? data.error : "That didn't work. Please try again.")
        return
      }
      if (decision === "dismiss") onDecided({ state: "dismissed" })
      else {
        onDecided({ state: data?.state, outcomes: Array.isArray(data?.outcomes) ? data.outcomes : [] })
        router.refresh()
      }
    } catch {
      setError("I lost the connection. Please try again.")
    } finally {
      setBusy(null)
    }
  }
  const outcomeFor = (index: number) => card.outcomes?.[index]
  const badge = card.state === "done" ? "Done" : card.state === "partly" ? "Partly done" : card.state === "failed" ? "Didn't work" : card.state === "dismissed" ? "Put aside" : "For your OK"
  const note = RISK_NOTE[card.risk]
  return (
    <div className="overflow-hidden rounded-2xl" style={{ border: `1px solid ${warn && !card.state ? "#fca5a5" : "var(--as-200)"}`, backgroundColor: "#ffffff", boxShadow: "0 8px 20px -12px var(--as-700)" }}>
      <div className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold" style={{ backgroundColor: warn && !card.state ? "#fef2f2" : "var(--as-50)", color: warn && !card.state ? "#991b1b" : "var(--as-800)" }}>
        <Wand2 className="h-4 w-4" />
        <span className="min-w-0 flex-1 truncate">{card.title}</span>
        <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "#ffffff", color: "var(--as-700)" }}>{badge}</span>
      </div>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm" style={{ color: "#111827" }}>
        <p className="text-[13px] leading-relaxed">{card.summary}</p>
        <ul className="flex flex-col gap-1.5">
          {card.steps.map((step, index) => {
            const outcome = outcomeFor(index)
            return (
              <li key={index} className="flex items-start gap-2 text-[13px]">
                <span
                  className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                  style={{ backgroundColor: outcome ? (outcome.ok ? "#dcfce7" : "#fee2e2") : "var(--as-100)", color: outcome ? (outcome.ok ? "#166534" : "#991b1b") : "var(--as-800)" }}
                >
                  {outcome ? (outcome.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />) : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  {step.label}
                  {outcome && !outcome.ok && outcome.message ? <span className="block text-xs" style={{ color: "#b45309" }}>{outcome.message}</span> : null}
                  {open && step.details.length ? (
                    <span className="mt-1 block rounded-lg px-2 py-1 text-[11px]" style={{ backgroundColor: "#f9fafb", color: "#4b5563" }}>
                      {step.name}
                      {step.details.map((line, lineIndex) => <span key={lineIndex} className="block">{line}</span>)}
                    </span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ul>
        {card.steps.some((step) => step.details.length) ? (
          <button type="button" onClick={() => setOpen((value) => !value)} className="self-start text-xs font-semibold underline" style={{ color: "var(--as-700)" }}>
            {open ? "Hide the details" : "Show the details"}
          </button>
        ) : null}
        {note && !card.state ? (
          <p className="flex items-center gap-1.5 text-xs font-medium" style={{ color: warn ? "#b91c1c" : "#92400e" }}>
            <AlertTriangle className="h-3.5 w-3.5" />
            {note}
          </p>
        ) : null}
        {error ? <p className="text-xs" style={{ color: "#b45309" }}>{error}</p> : null}
        {card.state && card.state !== "dismissed" ? (
          card.page && card.page.startsWith("/studio") ? (
            <button
              type="button"
              onClick={() => card.page && router.push(card.page)}
              className="flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold"
              style={{ backgroundColor: "var(--as-50)", color: "var(--as-800)" }}
            >
              <Check className="h-4 w-4" />
              Open the page
            </button>
          ) : null
        ) : card.state === "dismissed" ? (
          <p className="text-xs" style={{ color: "#6b7280" }}>Put aside. Nothing changed.</p>
        ) : (
          <>
            {money ? (
              <label className="flex items-start gap-2 text-xs font-medium" style={{ color: "#991b1b" }}>
                <input type="checkbox" checked={moneyOk} onChange={(event) => setMoneyOk(event.target.checked)} className="mt-0.5" />
                I understand this moves money, and the amounts above are right.
              </label>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void decide("approve")}
                disabled={busy !== null || (money && !moneyOk)}
                className="flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-60"
                style={{ backgroundColor: warn ? "#b91c1c" : "var(--as-600)", color: "#ffffff" }}
              >
                <Check className="h-4 w-4" />
                {busy === "approve" ? "Doing it…" : card.steps.length > 1 ? `Approve all ${card.steps.length}` : "Approve"}
              </button>
              <button
                type="button"
                onClick={() => void decide("dismiss")}
                disabled={busy !== null}
                className="rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60"
                style={{ border: "1px solid #d1d5db", color: "#374151", backgroundColor: "#ffffff" }}
              >
                Not now
              </button>
            </div>
            <p className="text-[11px]" style={{ color: "#9ca3af" }}>Nothing changes until you approve. It runs exactly as if you&apos;d done it in the dashboard.</p>
          </>
        )}
      </div>
    </div>
  )
}

function CampaignCard({ card, onDecided }: { card: CampaignDraftCard; onDecided: (change: Partial<CampaignDraftCard>) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState<"approve" | "dismiss" | null>(null)
  const [error, setError] = useState("")
  const [showAll, setShowAll] = useState(false)
  const decide = async (decision: "approve" | "dismiss") => {
    if (busy) return
    setBusy(decision)
    setError("")
    try {
      const response = await fetch(`/api/studio/assistant/actions/${card.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setError(typeof data?.error === "string" ? data.error : "That didn't work. Please try again.")
        return
      }
      if (decision === "dismiss") onDecided({ state: "dismissed" })
      else {
        onDecided({ state: "approved", url: typeof data?.url === "string" ? data.url : undefined })
        if (typeof data?.url === "string" && data.url.startsWith("/studio/")) router.push(data.url)
      }
    } catch {
      setError("I lost the connection. Please try again.")
    } finally {
      setBusy(null)
    }
  }
  const longBody = card.body.length > 320
  const body = longBody && !showAll ? `${card.body.slice(0, 320).trimEnd()}…` : card.body
  return (
    <div className="overflow-hidden rounded-2xl" style={{ border: "1px solid var(--as-200)", backgroundColor: "#ffffff", boxShadow: "0 8px 20px -12px var(--as-700)" }}>
      <div className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold" style={{ backgroundColor: "var(--as-50)", color: "var(--as-800)" }}>
        <Mail className="h-4 w-4" />
        <span className="min-w-0 flex-1 truncate">{card.campaignName}</span>
        <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "#ffffff", color: "var(--as-700)" }}>
          {card.state === "approved" ? "Draft created" : card.state === "dismissed" ? "Put aside" : "For your OK"}
        </span>
      </div>
      <div className="flex flex-col gap-3 px-4 py-3 text-sm" style={{ color: "#111827" }}>
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: "#6b7280" }}>
            <Users className="h-3.5 w-3.5" />
            Who gets it: {card.groupName}
          </p>
          <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-[13px]">
            {card.rules.map((rule, index) => <li key={index}>{rule}</li>)}
          </ul>
          <p className="mt-1.5 text-[13px]">
            <strong className="font-semibold">{card.matching.toLocaleString()}</strong> {card.matching === 1 ? "client matches" : "clients match"}
            {card.rules.length > 1 ? ` (${card.match === "all" ? "all rules" : "any rule"})` : ""}, and <strong className="font-semibold">{card.canEmail.toLocaleString()}</strong> of them said yes to emails.
          </p>
        </div>
        <div className="rounded-xl px-3 py-2.5" style={{ backgroundColor: "#f9fafb", border: "1px solid #eef0ee" }}>
          <p className="text-[13px] font-semibold">{card.subject}</p>
          <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed" style={{ color: "#374151" }}>{body}</p>
          {longBody ? (
            <button type="button" onClick={() => setShowAll((value) => !value)} className="mt-1 text-xs font-semibold underline" style={{ color: "var(--as-700)" }}>
              {showAll ? "Show less" : "Read the whole email"}
            </button>
          ) : null}
        </div>
        {error ? <p className="text-xs" style={{ color: "#b45309" }}>{error}</p> : null}
        {card.state === "approved" ? (
          <button
            type="button"
            onClick={() => card.url && card.url.startsWith("/studio/") && router.push(card.url)}
            className="flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold"
            style={{ backgroundColor: "var(--as-50)", color: "var(--as-800)" }}
          >
            <Check className="h-4 w-4" />
            Draft created. Open it
          </button>
        ) : card.state === "dismissed" ? (
          <p className="text-xs" style={{ color: "#6b7280" }}>Put aside. Nothing was created.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void decide("approve")}
                disabled={busy !== null}
                className="flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-60"
                style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}
              >
                <Check className="h-4 w-4" />
                {busy === "approve" ? "Creating…" : "Approve and open the draft"}
              </button>
              <button
                type="button"
                onClick={() => void decide("dismiss")}
                disabled={busy !== null}
                className="rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60"
                style={{ border: "1px solid #d1d5db", color: "#374151", backgroundColor: "#ffffff" }}
              >
                Not now
              </button>
            </div>
            <p className="text-[11px]" style={{ color: "#9ca3af" }}>Nothing is sent. Approving makes a draft you can still edit; sending is your own click.</p>
          </>
        )}
      </div>
    </div>
  )
}

type ChatState = { messages: ChatMessage[]; sending: boolean; status: string; loaded: boolean }
type ChatSummary = { id: string; title: string; updatedAt: string; questions: number; running: boolean }
type ServerTurn = { id: string; question: string; answer: string; status: string; files: FileCard[]; actions: ActionCard[] }

const EMPTY_CHAT: ChatState = { messages: [], sending: false, status: "", loaded: false }

function messagesFromTurns(turns: ServerTurn[]): ChatMessage[] {
  return turns.flatMap((turn) => [
    { id: `${turn.id}-q`, role: "owner" as const, text: turn.question, files: [] },
    {
      id: `${turn.id}-a`,
      role: "assistant" as const,
      text: turn.answer || (turn.status === "FAILED" ? "That one didn't finish, sorry. Ask me again?" : ""),
      files: (turn.files ?? []).filter((file) => isReportUrl(file.url)),
      actions: turn.actions ?? [],
      failed: turn.status === "FAILED",
      pending: turn.status === "RUNNING",
    },
  ])
}

function timeAgo(iso: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`
  return `${Math.round(minutes / (60 * 24))} d ago`
}

export function AssistantWidget({ brandColor, studioName, firstName }: { brandColor?: string; studioName?: string | null; firstName?: string | null }) {
  const pathname = usePathname()
  const shades = useMemo(() => buildShades(resolveStudioPrimaryColor(brandColor)), [brandColor])
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<"chat" | "list">("chat")
  const [chats, setChats] = useState<Record<string, ChatState>>({})
  const [chatList, setChatList] = useState<ChatSummary[]>([])
  const [activeId, setActiveId] = useState("")
  const [unread, setUnread] = useState<string[]>([])
  const [input, setInput] = useState("")
  const [notice, setNotice] = useState("")
  const endRef = useRef<HTMLDivElement>(null)
  // What the owner is looking at right now, for jobs that finish while they are elsewhere.
  const viewing = useRef({ open: false, activeId: "", view: "chat" as "chat" | "list" })
  viewing.current = { open, activeId, view }

  const chat = chats[activeId] ?? EMPTY_CHAT
  const { messages, sending, status } = chat
  const stillWorking = messages.some((message) => message.pending)

  const updateChat = useCallback((id: string, change: (chat: ChatState) => ChatState) => {
    setChats((all) => ({ ...all, [id]: change(all[id] ?? EMPTY_CHAT) }))
  }, [])
  const setMessages = useCallback(
    (change: (list: ChatMessage[]) => ChatMessage[]) => updateChat(activeId, (current) => ({ ...current, messages: change(current.messages) })),
    [activeId, updateChat]
  )

  // Pick the same chat back up after a page reload in this tab.
  useEffect(() => {
    let saved: { activeId?: string } | null = null
    try {
      saved = JSON.parse(window.sessionStorage.getItem(STORE_KEY) || "null")
    } catch {
      saved = null
    }
    setActiveId(typeof saved?.activeId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(saved.activeId) ? saved.activeId : newId())
  }, [])

  useEffect(() => {
    if (!activeId) return
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ activeId }))
    } catch {
      // Private windows may refuse storage; the chat still works.
    }
  }, [activeId])

  const loadChat = useCallback(
    async (id: string) => {
      try {
        const response = await fetch(`/api/studio/assistant/conversations/${id}`)
        if (!response.ok) return
        const data = (await response.json()) as { turns?: ServerTurn[] }
        const fromServer = messagesFromTurns(Array.isArray(data.turns) ? data.turns : [])
        let finishedElsewhere = false
        setChats((all) => {
          const current = all[id] ?? EMPTY_CHAT
          // An answer being written on this screen right now is fresher than the saved copy.
          if (current.sending) return all
          finishedElsewhere = current.messages.some((message) => message.pending) && !fromServer.some((message) => message.pending)
          return { ...all, [id]: { ...current, messages: fromServer, loaded: true } }
        })
        const now = viewing.current
        if (finishedElsewhere && !(now.open && now.view === "chat" && now.activeId === id)) setUnread((list) => (list.includes(id) ? list : [...list, id]))
      } catch {
        // Offline for a moment: the next look will catch up.
      }
    },
    []
  )

  const loadList = useCallback(async () => {
    try {
      const response = await fetch("/api/studio/assistant/conversations")
      if (!response.ok) return
      const data = (await response.json()) as { conversations?: ChatSummary[] }
      setChatList(Array.isArray(data.conversations) ? data.conversations : [])
    } catch {
      // Not vital.
    }
  }, [])

  // Open a chat: fetch what was said in it (it may have been finished in the background).
  useEffect(() => {
    if (open && activeId && !chat.loaded && !chat.sending) void loadChat(activeId)
  }, [open, activeId, chat.loaded, chat.sending, loadChat])

  // A job that was still running when the chat was loaded: look again every few seconds.
  useEffect(() => {
    if (!activeId || !stillWorking || sending) return
    const timer = window.setInterval(() => void loadChat(activeId), 5000)
    return () => window.clearInterval(timer)
  }, [activeId, stillWorking, sending, loadChat])

  useEffect(() => {
    if (open && view === "list") void loadList()
  }, [open, view, loadList])

  useEffect(() => {
    if (open && view === "chat" && activeId) setUnread((list) => (list.includes(activeId) ? list.filter((id) => id !== activeId) : list))
  }, [open, view, activeId, messages])

  useEffect(() => {
    // Only a conversation follows its newest line; the welcome screen stays at its top.
    if (open && view === "chat" && messages.length > 0) endRef.current?.scrollIntoView({ block: "end" })
  }, [open, view, messages, status])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetch("/api/studio/assistant")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data) return
        if (data.schemaReady === false || data.ready === false) setNotice("The assistant isn't fully set up yet. Ask CURRENT to finish the set-up.")
        else if (data.limitReached) setNotice("This studio has reached its assistant limit for the month. It starts again on the 1st.")
        else setNotice("")
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    const openSupport = () => {
      setOpen(false)
      window.dispatchEvent(new Event("current:open-support"))
    }
    window.addEventListener("current:assistant-wants-team", openSupport)
    return () => window.removeEventListener("current:assistant-wants-team", openSupport)
  }, [])

  const toggle = useCallback(() => {
    setOpen((value) => {
      if (!value) window.dispatchEvent(new Event("current:close-support"))
      return !value
    })
  }, [])

  const startNewChat = useCallback(() => {
    setActiveId(newId())
    setView("chat")
    setInput("")
  }, [])

  const openChat = useCallback((id: string) => {
    setActiveId(id)
    setView("chat")
  }, [])

  const ask = useCallback(
    async (raw: string) => {
      const question = raw.trim()
      // The chat this question belongs to, wherever the owner goes next.
      const id = activeId
      if (!question || !id || (chats[id]?.sending ?? false)) return
      const answerId = newId()
      setInput("")
      updateChat(id, (current) => ({
        ...current,
        loaded: true,
        sending: true,
        status: "",
        messages: [...current.messages, { id: newId(), role: "owner", text: question, files: [] }, { id: answerId, role: "assistant", text: "", files: [] }],
      }))
      const patch = (change: (message: ChatMessage) => ChatMessage) =>
        updateChat(id, (current) => ({ ...current, messages: current.messages.map((message) => (message.id === answerId ? change(message) : message)) }))
      const setStatus = (text: string) => updateChat(id, (current) => ({ ...current, status: text }))
      const fail = (text: string) => patch((message) => ({ ...message, text: message.text ? `${message.text}\n\n${text}` : text, failed: true }))
      let finished = false

      try {
        const response = await fetch("/api/studio/assistant/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, conversationId: id }),
        })
        if (!response.ok || !response.body) {
          const data = await response.json().catch(() => null)
          fail(typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.")
          finished = true
          return
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        const handle = (line: string) => {
          if (!line.trim()) return
          let event: { t?: string; text?: string; file?: FileCard; action?: ActionCard }
          try {
            event = JSON.parse(line)
          } catch {
            return
          }
          if (event.t === "status" && event.text) setStatus(event.text)
          else if (event.t === "delta" && event.text) {
            const text = event.text
            updateChat(id, (current) => ({ ...current, status: "", messages: current.messages.map((message) => (message.id === answerId ? { ...message, text: message.text + text } : message)) }))
          } else if (event.t === "file" && event.file && isReportUrl(event.file.url)) {
            const file = event.file
            patch((message) => ({ ...message, files: [...message.files, file] }))
          } else if (event.t === "action" && event.action?.kind === "campaign_draft") {
            const action = event.action
            // A newer version replaces the campaign card before it in this answer.
            patch((message) => ({ ...message, actions: [...(message.actions ?? []).filter((card) => card.kind !== "campaign_draft"), action] }))
          } else if (event.t === "action" && event.action?.kind === "studio_action") {
            const action = event.action
            patch((message) => ({ ...message, actions: [...(message.actions ?? []), action] }))
          } else if (event.t === "done") finished = true
          else if (event.t === "error") {
            fail(event.text || "Something went wrong. Please try again.")
            finished = true
          }
        }
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split("\n")
          buffer = lines.pop() ?? ""
          lines.forEach(handle)
        }
        handle(buffer)
      } catch {
        // The line dropped, but the job carries on at the other end: mark it and check back for the result.
      } finally {
        if (finished) {
          updateChat(id, (current) => ({ ...current, sending: false, status: "" }))
          const now = viewing.current
          if (!(now.open && now.view === "chat" && now.activeId === id)) setUnread((list) => (list.includes(id) ? list : [...list, id]))
        } else {
          updateChat(id, (current) => ({
            ...current,
            sending: false,
            status: "",
            messages: current.messages.map((message) => (message.id === answerId ? { ...message, pending: true } : message)),
          }))
        }
      }
    },
    [activeId, chats, updateChat]
  )

  // The inbox has its own writing box in that corner (the help bubble hides there too).
  if (pathname?.includes("/inbox")) return null

  const vars = Object.fromEntries(Object.entries(shades).map(([step, value]) => [`--as-${step}`, value])) as CSSProperties
  const working = !sending && stillWorking ? "Breeze is still working on this. I'll pop up when it's done" : status ? `Breeze is ${status[0].toLowerCase()}${status.slice(1)}` : "Breeze is thinking"

  return (
    <div data-assistant-widget="" style={vars}>
      <style>{BREEZE_STYLES}</style>
      <button
        type="button"
        onClick={toggle}
        aria-label={open ? "Close Breeze" : "Ask Breeze, your studio assistant"}
        aria-expanded={open}
        title={open ? "Close" : "Ask Breeze"}
        className={`fixed bottom-4 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full transition-transform hover:scale-105 sm:bottom-6 sm:right-6`}
        style={{ backgroundColor: open ? "var(--as-600)" : "#ffffff", color: "#ffffff", boxShadow: "0 10px 30px -8px var(--as-700), 0 0 0 1px var(--as-100)" }}
      >
        {/* The face bobs, the button stays still, so it is always easy to tap. */}
        {open ? <X className="h-6 w-6" /> : <BreezeAvatar size={44} className="bz-float" />}
        {!open && unread.length > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold" style={{ backgroundColor: "#dc2626", color: "#ffffff", border: "2px solid #ffffff" }}>
            {unread.length}
          </span>
        ) : null}
      </button>
      {!open && unread.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            openChat(unread[0])
            setOpen(true)
          }}
          className="bz-in fixed bottom-[1.6rem] right-[5rem] z-50 rounded-full px-3.5 py-2 text-xs font-semibold sm:bottom-[2.1rem] sm:right-[5.75rem]"
          style={{ backgroundColor: "#ffffff", color: "var(--as-800)", boxShadow: "0 10px 24px -10px var(--as-700), 0 0 0 1px var(--as-100)" }}
        >
          Breeze has finished. Have a look
        </button>
      ) : null}

      {open ? (
        <section
          aria-label="Breeze, your studio assistant"
          className="bz-pop fixed inset-x-3 bottom-[5.25rem] top-[4.5rem] z-50 flex flex-col overflow-hidden rounded-3xl sm:inset-x-auto sm:bottom-[6.25rem] sm:right-6 sm:top-auto sm:h-[620px] sm:max-h-[calc(100dvh-8.5rem)] sm:w-[420px]"
          style={{ backgroundColor: "#ffffff", boxShadow: "0 30px 70px -20px rgba(15, 23, 20, 0.45), 0 0 0 1px var(--as-100)" }}
        >
          <header className="relative overflow-hidden px-4 pb-3.5 pt-4" style={{ background: "linear-gradient(135deg, var(--as-600), var(--as-800))", color: "#ffffff" }}>
            {/* Wind lines behind the title. */}
            <svg aria-hidden="true" viewBox="0 0 420 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" style={{ opacity: 0.16 }}>
              <path d="M-10 38c70-26 120 22 190 2s110-34 250-6" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
              <path d="M-10 74c90-20 140 26 220 6s120-30 220-10" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
              <path d="M150 104c60-14 110 10 160 0s70-18 120-12" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div className="relative flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-full" style={{ backgroundColor: "#ffffff", boxShadow: "0 4px 14px -4px rgba(0,0,0,0.35)" }}>
                <BreezeAvatar size={40} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-lg font-semibold leading-tight" style={{ color: "#ffffff" }}>Breeze</p>
                <p className="truncate text-xs" style={{ color: "rgba(255,255,255,0.85)" }}>{studioName ? `${studioName}'s numbers, made easy` : "Your numbers, made easy"}</p>
              </div>
              <button
                type="button"
                onClick={() => setView(view === "list" ? "chat" : "list")}
                aria-label="Your chats"
                title="Your chats"
                className="relative rounded-full p-2"
                style={{ backgroundColor: view === "list" ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.16)", color: "#ffffff" }}
              >
                <MessagesSquare className="h-4 w-4" />
                {unread.length > 0 ? <span className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "#f87171", border: "1.5px solid #ffffff" }} /> : null}
              </button>
              <button type="button" onClick={startNewChat} aria-label="Start a new chat" title="Start a new chat" className="rounded-full p-2" style={{ backgroundColor: "rgba(255,255,255,0.16)", color: "#ffffff" }}>
                <Plus className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-full p-2" style={{ backgroundColor: "rgba(255,255,255,0.16)", color: "#ffffff" }}>
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto px-3.5 py-4" aria-live="polite" style={{ background: "linear-gradient(180deg, var(--as-50), #ffffff 45%)" }}>
            {notice ? <p className="mb-3 rounded-2xl px-3.5 py-2 text-xs" style={{ backgroundColor: "#fffbeb", color: "#78350f" }}>{notice}</p> : null}
            {view === "list" ? (
              <div className="bz-in flex flex-col gap-2">
                <p className="px-1 text-xs font-semibold uppercase tracking-wide" style={{ color: "#6b7280" }}>Your chats</p>
                <button
                  type="button"
                  onClick={startNewChat}
                  className="flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-sm font-semibold"
                  style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}
                >
                  <Plus className="h-4 w-4" />
                  Start a new chat
                </button>
                {chatList.length === 0 ? <p className="px-1 pt-2 text-sm" style={{ color: "#6b7280" }}>Nothing here yet. Your chats will show up as you go.</p> : null}
                {chatList.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openChat(item.id)}
                    className="bz-chip flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors"
                    style={{ border: `1px solid ${item.id === activeId ? "var(--as-300)" : "#e5e7eb"}`, backgroundColor: "#ffffff" }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium" style={{ color: "#111827" }}>{item.title}</span>
                      <span className="block text-xs" style={{ color: "#6b7280" }}>
                        {item.running || chats[item.id]?.sending ? "Breeze is working on this…" : `${item.questions} ${item.questions === 1 ? "question" : "questions"} · ${timeAgo(item.updatedAt)}`}
                      </span>
                    </span>
                    {item.running || chats[item.id]?.sending ? (
                      <span className="flex items-center gap-1" aria-hidden="true">
                        {[0, 1, 2].map((dot) => <span key={dot} className="bz-dot h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--as-500)" }} />)}
                      </span>
                    ) : unread.includes(item.id) ? (
                      <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}>New</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="bz-in flex min-h-full flex-col justify-end gap-3">
                <div className="flex flex-col items-center gap-1.5 px-4 pt-1 text-center">
                  <BreezeAvatar size={60} className="bz-float" />
                  <p className="text-lg font-semibold" style={{ color: "#111827" }}>{firstName ? `Hi ${firstName}, I'm Breeze` : "Hi, I'm Breeze"}</p>
                  <p className="text-sm" style={{ color: "#4b5563" }}>
                    Ask me anything about your studio. I read the same numbers as your Reports page, so we&apos;ll always agree.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion.text}
                      type="button"
                      onClick={() => void ask(suggestion.text)}
                      className="bz-chip flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-sm transition-colors"
                      style={{ border: "1px solid #e5e7eb", backgroundColor: "#ffffff", color: "#1f2937" }}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: "var(--as-50)", color: "var(--as-700)" }}>
                        <suggestion.icon className="h-4 w-4" />
                      </span>
                      {suggestion.text}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5">
                {messages.map((message) =>
                  message.role === "owner" ? (
                    <div
                      key={message.id}
                      className="bz-in max-w-[85%] self-end whitespace-pre-wrap rounded-3xl rounded-br-lg px-4 py-2.5 text-sm"
                      style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}
                    >
                      {message.text}
                    </div>
                  ) : message.text || message.files.length || message.actions?.length ? (
                    <div key={message.id} className="bz-in flex max-w-[96%] items-start gap-2 self-start">
                      <BreezeAvatar size={28} className="mt-1" />
                      <div className="flex min-w-0 flex-col gap-2">
                        {message.text ? (
                          <div
                            className="rounded-3xl rounded-tl-lg px-4 py-3 text-sm leading-relaxed"
                            style={{
                              backgroundColor: message.failed ? "#fffbeb" : "#ffffff",
                              color: "#111827",
                              border: `1px solid ${message.failed ? "#fde68a" : "#eef0ee"}`,
                              boxShadow: "0 2px 10px -6px rgba(15, 23, 20, 0.25)",
                            }}
                          >
                            <Blocks blocks={parseAssistantMarkdown(message.text)} />
                          </div>
                        ) : null}
                        {(message.actions ?? []).map((card) => {
                          const onDecided = (change: Partial<ActionCard>) =>
                            setMessages((list) =>
                              list.map((item) =>
                                item.id === message.id
                                  ? { ...item, actions: (item.actions ?? []).map((existing) => (existing.id === card.id ? ({ ...existing, ...change } as ActionCard) : existing)) }
                                  : item
                              )
                            )
                          return card.kind === "studio_action" ? (
                            <ChangeActionCard key={card.id} card={card} onDecided={onDecided} />
                          ) : (
                            <CampaignCard key={card.id} card={card} onDecided={onDecided} />
                          )
                        })}
                        {message.files.map((file) => (
                          <a
                            key={file.url}
                            href={file.url}
                            target="_blank"
                            rel="noopener"
                            className="flex items-center gap-3 rounded-2xl px-3.5 py-3 transition-transform hover:-translate-y-0.5"
                            style={{ background: "linear-gradient(135deg, var(--as-50), #ffffff)", border: "1px solid var(--as-200)", boxShadow: "0 6px 16px -10px var(--as-700)" }}
                          >
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}>
                              <FileDown className="h-5 w-5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold" style={{ color: "#111827" }}>{file.title}</span>
                              <span className="block text-xs" style={{ color: "#6b7280" }}>{file.subtitle}</span>
                            </span>
                            <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}>Download</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  ) : null
                )}
                {(sending && (status || !messages[messages.length - 1]?.text)) || (!sending && stillWorking) ? (
                  <div className="bz-in flex items-center gap-2 self-start">
                    <BreezeAvatar size={28} className="bz-float" />
                    <div className="flex items-center gap-2 rounded-full px-3.5 py-2 text-xs" style={{ backgroundColor: "#ffffff", color: "#4b5563", border: "1px solid #eef0ee" }}>
                      <span className="flex items-center gap-1" aria-hidden="true">
                        {[0, 1, 2].map((dot) => <span key={dot} className="bz-dot h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--as-500)" }} />)}
                      </span>
                      {working}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            hidden={view === "list"}
            className="px-3.5 pb-3 pt-2"
            style={{ backgroundColor: "#ffffff" }}
            onSubmit={(event) => {
              event.preventDefault()
              void ask(input)
            }}
          >
            <div className="bz-input flex items-end gap-2 rounded-3xl py-1.5 pl-4 pr-1.5 transition-shadow" style={{ border: "1px solid #d1d5db", backgroundColor: "#ffffff" }}>
              <label htmlFor="assistant-question" className="sr-only">Ask Breeze</label>
              <textarea
                id="assistant-question"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault()
                    void ask(input)
                  }
                }}
                rows={1}
                maxLength={2000}
                placeholder="Ask Breeze anything…"
                className="max-h-28 min-h-[36px] flex-1 resize-none border-0 bg-transparent py-2 text-sm outline-none focus:ring-0"
                style={{ color: "#111827", boxShadow: "none" }}
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Send"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity disabled:opacity-35"
                style={{ backgroundColor: "var(--as-600)", color: "#ffffff" }}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </div>
            <p className="pt-1.5 text-center text-[11px]" style={{ color: "#9ca3af" }}>Breeze reads your numbers. It can&apos;t change anything.</p>
          </form>
        </section>
      ) : null}
    </div>
  )
}
