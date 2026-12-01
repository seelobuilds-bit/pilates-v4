import { useCallback, useMemo, useRef, useState } from "react"
import { AppState, Pressable, Text, View } from "react-native"
import { useFocusEffect, useRouter } from "expo-router"
import * as SecureStore from "expo-secure-store"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName } from "@/src/lib/theme"
import type { MobileInboxMessage } from "@/src/types/mobile"
import { chatRows, hasUnreadFromStudio, latestStudioMessageAt, type ChatPending } from "./chat-logic"
import { ChatComposer, ChatError, ChatHeader, ChatList, ChatSkeleton, StudioMark } from "./chat-ui"
import { haptic, memberType, useMemberTheme } from "./member-theme"

// The new member look's Messages: one conversation with the studio, opened from Home's message
// button. The same calls as today's inbox: read the conversation, send a chat message.

const SEEN_KEY = "member_inbox_last_seen"
const POLL_MS = 30_000
const SUGGESTIONS = ["Hi! I have a question about a class", "Can you help me with my plan?", "Hello!"]

/** When the member last opened Messages (the server keeps no "read" for members, so the phone remembers). */
export async function readMemberInboxSeen() {
  try {
    const value = Number(await SecureStore.getItemAsync(SEEN_KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

async function markMemberInboxSeen(at: number) {
  try {
    const current = await readMemberInboxSeen()
    if (current != null && current >= at) return
    await SecureStore.setItemAsync(SEEN_KEY, String(at))
  } catch {
    // Nothing to do: the dot on Home just stays a little longer.
  }
}

export function MemberMessages() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const { token, user, bootstrap } = useAuth()
  const studioName = getStudioAppDisplayName(bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName)
  const logoUrl = bootstrap?.brandingFoundation?.branding?.logoUrl || null
  const [logoFailed, setLogoFailed] = useState(false)

  const [messages, setMessages] = useState<MobileInboxMessage[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [outbox, setOutbox] = useState<ChatPending[]>([])
  const [unreadAfter, setUnreadAfter] = useState<number | null>(null)
  const seenReadRef = useRef(false)
  const loadIdRef = useRef(0)
  // Bubbles already there when the conversation opened stay still; new ones slide in.
  const initialIdsRef = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    if (!token) return false
    const requestId = ++loadIdRef.current
    try {
      const response = await mobileApi.inbox(token)
      if (requestId !== loadIdRef.current) return true
      const next = response.messages || []
      if (!initialIdsRef.current) initialIdsRef.current = new Set(next.map((message) => message.id))
      if (!seenReadRef.current) {
        seenReadRef.current = true
        setUnreadAfter(await readMemberInboxSeen())
      }
      setMessages(next)
      setError(null)
      const latest = next.reduce<number | null>((max, message) => {
        const at = new Date(message.createdAt).getTime()
        return Number.isNaN(at) ? max : Math.max(max ?? 0, at)
      }, null)
      if (latest != null) void markMemberInboxSeen(latest)
      return true
    } catch (err) {
      if (requestId !== loadIdRef.current) return false
      setError(err instanceof Error ? err.message : "Couldn't load your messages")
      return false
    }
  }, [token])

  // The app's root lifts everything above the keyboard, less the phone's own bottom bar (that's how
  // React Native measures it), so the box always keeps the bottom bar's height under it.
  // On open, and quietly every so often while it stays open and the app is in front.
  useFocusEffect(useCallback(() => {
    // The screen stays alive between visits: each visit marks as "New" what came since the last one.
    seenReadRef.current = false
    void load()
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void load(), POLL_MS)
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void load()
        if (!timer) timer = setInterval(() => void load(), POLL_MS)
      } else if (timer) {
        clearInterval(timer)
        timer = null
      }
    })
    return () => {
      if (timer) clearInterval(timer)
      subscription.remove()
    }
  }, [load]))

  const deliver = useCallback(async (pending: ChatPending) => {
    if (!token) return
    try {
      await mobileApi.sendInboxMessage(token, { channel: "CHAT", message: pending.body })
      const reloaded = await load()
      // Re-read: the conversation now holds the message itself. If that read failed, keep it as "Sent".
      setOutbox((current) => reloaded
        ? current.filter((entry) => entry.id !== pending.id)
        : current.map((entry) => entry.id === pending.id ? { ...entry, state: "sent" } : entry))
    } catch {
      haptic.warning()
      setOutbox((current) => current.map((entry) => entry.id === pending.id ? { ...entry, state: "failed" } : entry))
    }
  }, [load, token])

  const send = useCallback(() => {
    const body = draft.trim()
    if (!body) return
    haptic.tap()
    const pending: ChatPending = { id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, body, channel: "CHAT", createdAt: new Date().toISOString(), state: "sending" }
    setDraft("")
    // Writing back means the member has read what came before.
    setUnreadAfter(null)
    setOutbox((current) => [...current, pending])
    void deliver(pending)
  }, [deliver, draft])

  const retry = useCallback((id: string) => {
    const pending = outbox.find((entry) => entry.id === id)
    if (!pending || pending.state !== "failed") return
    haptic.tap()
    setOutbox((current) => current.map((entry) => entry.id === id ? { ...entry, state: "sending" } : entry))
    void deliver(pending)
  }, [deliver, outbox])

  const rows = useMemo(
    () => chatRows({ messages: messages || [], pending: outbox, isClientView: true, unreadAfter, studioName }),
    [messages, outbox, studioName, unreadAfter]
  )
  const animateIds = useMemo(() => {
    const initial = initialIdsRef.current
    return new Set(rows.filter((row) => row.kind === "message" && (!initial || !initial.has(row.key))).map((row) => row.key))
  }, [rows])

  const empty = messages != null && messages.length === 0 && outbox.length === 0
  const shownLogo = logoUrl && !logoFailed ? logoUrl : null

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ChatHeader
      title={studioName}
      mark={<StudioMark name={studioName} logoUrl={shownLogo} theme={theme} size={42} onLogoError={() => setLogoFailed(true)} />}
      onBack={() => (router.canGoBack() ? router.back() : router.navigate("/(app)" as never))}
      theme={theme}
      topInset={insets.top}
    />
    <View style={{ flex: 1 }}>
      {messages == null && error
        ? <ChatError message={error} onRetry={() => void load()} theme={theme} />
        : messages == null
          ? <ChatSkeleton theme={theme} />
          : empty
            ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 12 }}>
              <StudioMark name={studioName} logoUrl={shownLogo} theme={theme} size={76} />
              <Text accessibilityRole="header" style={[memberType.title, { color: theme.text, fontSize: 24, textAlign: "center", marginTop: 6 }]}>Say hello to {studioName}</Text>
              <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center", lineHeight: 21 }}>
                Ask about classes, your plan or anything else. The team replies right here.
              </Text>
              <View style={{ gap: 8, marginTop: 8, alignItems: "center" }}>
                {SUGGESTIONS.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" accessibilityHint="Puts these words in the message box"
                  onPress={() => { haptic.tap(); setDraft(suggestion) }}
                  style={({ pressed }) => ({ height: 40, paddingHorizontal: 16, borderRadius: 20, justifyContent: "center", backgroundColor: theme.soft, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
                  <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "600" }}>{suggestion}</Text>
                </Pressable>)}
              </View>
            </View>
            : <ChatList rows={rows} theme={theme} shortLinks animateIds={animateIds} onRetry={retry} />}
    </View>
    <ChatComposer value={draft} onChangeText={setDraft} onSend={send} placeholder="Message" theme={theme} bottomInset={insets.bottom + 8} />
  </View>
}

/** Home's dot: true when the studio wrote after the member last opened Messages. Checked each time Home shows. */
export function useMemberInboxDot(enabled: boolean) {
  const { token } = useAuth()
  const [dot, setDot] = useState(false)
  useFocusEffect(useCallback(() => {
    if (!enabled || !token) {
      setDot(false)
      return
    }
    let cancelled = false
    Promise.all([mobileApi.inbox(token), readMemberInboxSeen()])
      .then(([response, seen]) => { if (!cancelled) setDot(hasUnreadFromStudio(latestStudioMessageAt(response.messages || []), seen)) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [enabled, token]))
  return dot
}
