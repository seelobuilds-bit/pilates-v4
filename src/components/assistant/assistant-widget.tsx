"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { FileDown, Headphones, Loader2, RotateCcw, Send, Sparkles, X } from "lucide-react"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
import { parseAssistantMarkdown, type AssistantBlock, type AssistantInline } from "@/lib/assistant/markdown"

// The studio owner's own assistant, where the help bubble used to be (switch staff.ownerAssistant).
// "Talk to the CURRENT team" opens the same support chat as before.

type FileCard = { title: string; subtitle: string; url: string }
type ChatMessage = { id: string; role: "owner" | "assistant"; text: string; files: FileCard[]; failed?: boolean }

const STORE_KEY = "current.assistant.v1"
const SUGGESTIONS = [
  "How did the last 30 days go?",
  "What's our churn rate, and who's at risk?",
  "Which classes are the quietest?",
  "Make me a churn and retention report",
]

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isReportUrl(url: string) {
  return /^\/api\/studio\/assistant\/reports\/[a-z-]+\?days=\d{1,3}$/.test(url)
}

function Inline({ parts }: { parts: AssistantInline[] }) {
  return (
    <>
      {parts.map((part, index) => {
        if (part.type === "bold") return <strong key={index} className="font-semibold">{part.text}</strong>
        if (part.type === "code") return <span key={index} className="rounded bg-black/5 px-1">{part.text}</span>
        if (part.type === "link") {
          return (
            <Link key={index} href={part.href} className="font-medium underline underline-offset-2" style={{ color: "var(--as-700)" }}>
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

export function AssistantWidget({ brandColor, studioName }: { brandColor?: string; studioName?: string | null }) {
  const pathname = usePathname()
  const shades = useMemo(() => buildShades(resolveStudioPrimaryColor(brandColor)), [brandColor])
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState("")
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)
  const [status, setStatus] = useState("")
  const [notice, setNotice] = useState("")
  const endRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Pick the conversation back up after a page reload in the same tab.
  useEffect(() => {
    let saved: { conversationId?: string; messages?: ChatMessage[] } | null = null
    try {
      saved = JSON.parse(window.sessionStorage.getItem(STORE_KEY) || "null")
    } catch {
      saved = null
    }
    setConversationId(saved?.conversationId || newId())
    if (Array.isArray(saved?.messages)) setMessages(saved.messages.slice(-40))
  }, [])

  useEffect(() => {
    if (!conversationId || sending) return
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify({ conversationId, messages: messages.slice(-40) }))
    } catch {
      // Private windows may refuse storage; the chat still works.
    }
  }, [conversationId, messages, sending])

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: "end" })
  }, [open, messages, status])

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

  const openSupport = useCallback(() => {
    setOpen(false)
    window.dispatchEvent(new Event("current:open-support"))
  }, [])

  const toggle = useCallback(() => {
    setOpen((value) => {
      if (!value) window.dispatchEvent(new Event("current:close-support"))
      return !value
    })
  }, [])

  const startOver = useCallback(() => {
    abortRef.current?.abort()
    setMessages([])
    setConversationId(newId())
    setStatus("")
  }, [])

  const ask = useCallback(
    async (raw: string) => {
      const question = raw.trim()
      if (!question || sending || !conversationId) return
      const answerId = newId()
      setInput("")
      setSending(true)
      setStatus("Thinking")
      setMessages((list) => [
        ...list,
        { id: newId(), role: "owner", text: question, files: [] },
        { id: answerId, role: "assistant", text: "", files: [] },
      ])
      const patch = (change: (message: ChatMessage) => ChatMessage) =>
        setMessages((list) => list.map((message) => (message.id === answerId ? change(message) : message)))
      const fail = (text: string) => patch((message) => ({ ...message, text: message.text ? `${message.text}\n\n${text}` : text, failed: true }))

      const controller = new AbortController()
      abortRef.current = controller
      try {
        const response = await fetch("/api/studio/assistant/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, conversationId }),
          signal: controller.signal,
        })
        if (!response.ok || !response.body) {
          const data = await response.json().catch(() => null)
          fail(typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.")
          return
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        const handle = (line: string) => {
          if (!line.trim()) return
          let event: { t?: string; text?: string; file?: FileCard }
          try {
            event = JSON.parse(line)
          } catch {
            return
          }
          if (event.t === "status" && event.text) setStatus(event.text)
          else if (event.t === "delta" && event.text) {
            setStatus("")
            const text = event.text
            patch((message) => ({ ...message, text: message.text + text }))
          } else if (event.t === "file" && event.file && isReportUrl(event.file.url)) {
            const file = event.file
            patch((message) => ({ ...message, files: [...message.files, file] }))
          } else if (event.t === "error") fail(event.text || "Something went wrong. Please try again.")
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
        if (!controller.signal.aborted) fail("I lost the connection. Please try again.")
      } finally {
        setSending(false)
        setStatus("")
      }
    },
    [conversationId, sending]
  )

  // The inbox has its own writing box in that corner (the help bubble hides there too).
  if (pathname?.includes("/inbox")) return null

  const vars = { "--as-50": shades[50], "--as-600": shades[600], "--as-700": shades[700] } as CSSProperties
  const title = studioName ? `${studioName} assistant` : "Your assistant"

  return (
    <div data-assistant-widget="" style={vars}>
      <button
        type="button"
        onClick={toggle}
        aria-label={open ? "Close the assistant" : "Open the assistant"}
        aria-expanded={open}
        className="fixed bottom-4 right-4 z-50 rounded-full p-3.5 text-white shadow-lg transition-all hover:scale-105 hover:shadow-xl sm:bottom-6 sm:right-6 sm:p-4"
        style={{ backgroundColor: "var(--as-600)" }}
      >
        {open ? <X className="h-6 w-6" /> : <Sparkles className="h-6 w-6" />}
      </button>

      {open ? (
        <section
          aria-label={title}
          className="fixed inset-x-3 bottom-20 top-[4.5rem] z-50 flex flex-col overflow-hidden rounded-xl bg-white shadow-2xl sm:inset-x-auto sm:bottom-24 sm:right-6 sm:top-auto sm:h-[600px] sm:max-h-[calc(100dvh-8rem)] sm:w-[420px]"
        >
          <header className="flex flex-col gap-2.5 px-4 py-3 text-white" style={{ backgroundColor: "var(--as-600)" }}>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{title}</p>
                <p className="text-xs text-white/80">Knows your studio&apos;s figures. Can&apos;t change anything.</p>
              </div>
              {messages.length > 0 ? (
                <button type="button" onClick={startOver} aria-label="Start a new chat" title="Start a new chat" className="rounded p-1.5 hover:bg-white/20">
                  <RotateCcw className="h-4 w-4" />
                </button>
              ) : null}
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1.5 hover:bg-white/20">
                <X className="h-5 w-5" />
              </button>
            </div>
            <button
              type="button"
              onClick={openSupport}
              className="flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90"
              style={{ backgroundColor: "#ffffff", color: "var(--as-700)" }}
            >
              <Headphones className="h-3.5 w-3.5" />
              Talk to the CURRENT team
            </button>
          </header>

          <div className="flex-1 overflow-y-auto bg-gray-50 px-3 py-3" aria-live="polite">
            {notice ? <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{notice}</p> : null}
            {messages.length === 0 ? (
              <div className="flex h-full flex-col justify-end gap-3">
                <p className="px-1 text-sm text-gray-600">
                  Ask anything about your studio: bookings, revenue, members, how full classes are. I read the same numbers as your Reports page.
                </p>
                <div className="flex flex-col gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void ask(suggestion)}
                      className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-left text-sm text-gray-800 hover:border-gray-300"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {messages.map((message) =>
                  message.role === "owner" ? (
                    <div key={message.id} className="max-w-[85%] self-end whitespace-pre-wrap rounded-2xl rounded-br-md px-3.5 py-2 text-sm text-white" style={{ backgroundColor: "var(--as-600)" }}>
                      {message.text}
                    </div>
                  ) : message.text || message.files.length ? (
                    <div key={message.id} className="flex max-w-[94%] flex-col gap-2 self-start">
                      {message.text ? (
                        <div className={`rounded-2xl rounded-bl-md border px-3.5 py-2.5 text-sm text-gray-900 ${message.failed ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-white"}`}>
                          <Blocks blocks={parseAssistantMarkdown(message.text)} />
                        </div>
                      ) : null}
                      {message.files.map((file) => (
                        <a
                          key={file.url}
                          href={file.url}
                          target="_blank"
                          rel="noopener"
                          className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 hover:border-gray-300"
                        >
                          <span className="rounded-lg p-2" style={{ backgroundColor: "var(--as-50)", color: "var(--as-700)" }}>
                            <FileDown className="h-5 w-5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-gray-900">{file.title}</span>
                            <span className="block text-xs text-gray-500">{file.subtitle}</span>
                          </span>
                          <span className="text-xs font-semibold" style={{ color: "var(--as-700)" }}>Download</span>
                        </a>
                      ))}
                    </div>
                  ) : null
                )}
                {sending && status ? (
                  <p className="flex items-center gap-2 self-start px-1 text-xs text-gray-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {status}…
                  </p>
                ) : null}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            className="flex items-end gap-2 border-t border-gray-200 bg-white p-3"
            onSubmit={(event) => {
              event.preventDefault()
              void ask(input)
            }}
          >
            <label htmlFor="assistant-question" className="sr-only">Ask your assistant</label>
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
              placeholder="Ask about your studio…"
              className="max-h-28 min-h-[40px] flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send"
              className="rounded-lg p-2.5 text-white disabled:opacity-40"
              style={{ backgroundColor: "var(--as-600)" }}
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </section>
      ) : null}
    </div>
  )
}
