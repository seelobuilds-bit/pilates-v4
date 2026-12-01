import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator, Animated, AppState, BackHandler, Easing, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native"
import { Ionicons } from "@expo/vector-icons"
import * as WebBrowser from "expo-web-browser"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { ApiError, mobileApi } from "@/src/lib/api"
import { askBreeze } from "@/src/lib/breeze-stream"
import { clearBreezeConsent, giveBreezeConsent, hasBreezeConsent } from "@/src/lib/breeze-consent"
import { mobileConfig } from "@/src/lib/config"
import {
  applyStreamEvent, BREEZE_CONSENT_TEXT, BREEZE_CONSENT_TITLE, BREEZE_PRIVACY_URL, BREEZE_REPORT_REASONS, BREEZE_SLOW_NOTE, BREEZE_SUGGESTIONS,
  breezeTimeAgo, canReportAnswer, chatIsRunning, EMPTY_BREEZE_CHAT, messagesFromTurns, newConversationId, replaceCard, reportBody,
  type BreezeCard, type BreezeChat, type BreezeChatSummary, type BreezeFile, type BreezeMessage, type BreezeReportReason,
} from "./breeze-logic"
import { BreezeAnswerText } from "./breeze-markdown"
import { BreezeCampaignCardView, BreezeChangeCardView, BreezeReportCard } from "./breeze-cards"
import { BreezeOrb } from "./breeze-orb"
import { BreezeReportViewer } from "./breeze-pdf"
import { haptic, rgba, staffShadow, staffType, useStaffTheme, type StaffTheme } from "./staff-theme"

/** Where the orb that was tapped sits on screen, so the chat can grow out of it. */
export type BreezeOrbOrigin = { x: number; y: number; size: number }

/** `fresh` = a brand-new chat (nothing to load). */
export type BreezeLaunch = { key: number; conversationId: string; fresh?: boolean; question?: string; origin?: BreezeOrbOrigin | null }

const HEADER_ORB = 40
const POLL_MS = 3000
const SLOW_AFTER_MS = 8000
/** A question asked here that the server hasn't shown yet: trust our copy this long before the server's. */
const TRUST_LOCAL_MS = 5 * 60_000
const MAX_QUESTION = 2000

type Props = {
  launch: BreezeLaunch
  token: string
  ready: boolean
  /** Who is asking, for remembering their "Allow" on this phone. */
  studioSubdomain: string
  userId: string
  onConversation: (conversationId: string) => void
  onClosed: () => void
}

/**
 * Breeze, full screen: the chat grows out of the orb that was tapped. Answers stream in a line at a
 * time. Leaving (or putting the phone away) stops listening; the job carries on at the server and
 * the owner gets a "Breeze has finished" notification. Coming back reloads the chat and checks every
 * few seconds until it is done.
 */
export function BreezeScreen({ launch, token, ready, studioSubdomain, userId, onConversation, onClosed }: Props) {
  const theme = useStaffTheme()
  const insets = useSafeAreaInsets()
  const baseUrl = mobileConfig.apiBaseUrl
  const [conversationId, setConversationId] = useState(launch.conversationId)
  const [chats, setChats] = useState<Record<string, BreezeChat>>(() => (launch.fresh ? { [launch.conversationId]: { ...EMPTY_BREEZE_CHAT, loaded: true } } : {}))
  const chatsRef = useRef(chats)
  chatsRef.current = chats
  const [view, setView] = useState<"chat" | "list">("chat")
  const [list, setList] = useState<BreezeChatSummary[] | null>(null)
  const [listError, setListError] = useState("")
  const [input, setInput] = useState("")
  const [hint, setHint] = useState("")
  const [slow, setSlow] = useState(false)
  const [active, setActive] = useState(AppState.currentState === "active")
  const [report, setReport] = useState<BreezeFile | null>(null)
  // The owner's OK to use AI (asked once per studio and owner on this phone). Nothing is loaded or sent before it.
  const [consent, setConsent] = useState<"checking" | "needed" | "given">("checking")
  const allowed = consent === "given"
  const [reporting, setReporting] = useState<BreezeMessage | null>(null)
  const [reported, setReported] = useState<Set<string>>(() => new Set())
  const streams = useRef(new Map<string, AbortController>())
  const askedAt = useRef(new Map<string, number>())
  const mounted = useRef(true)
  const inputRef = useRef<TextInput>(null)
  const progress = useRef(new Animated.Value(0)).current
  const closing = useRef(false)

  const chat = chats[conversationId] ?? EMPTY_BREEZE_CHAT
  const running = chatIsRunning(chat)
  const busy = chat.streaming || running

  useEffect(() => {
    let live = true
    hasBreezeConsent(studioSubdomain, userId).then((given) => { if (live) setConsent(given ? "given" : "needed") })
    return () => { live = false }
  }, [studioSubdomain, userId])

  const update = useCallback((id: string, change: (current: BreezeChat) => BreezeChat) => {
    if (!mounted.current) return
    setChats((all) => ({ ...all, [id]: change(all[id] ?? EMPTY_BREEZE_CHAT) }))
  }, [])

  // ---- Opening and closing ----

  useEffect(() => {
    mounted.current = true
    Animated.spring(progress, { toValue: 1, useNativeDriver: true, damping: 22, stiffness: 190, mass: 0.9 }).start()
    const all = streams.current
    return () => {
      mounted.current = false
      // Stop listening: the server finishes the job and sends the "Breeze has finished" notification.
      all.forEach((controller) => controller.abort())
      all.clear()
    }
  }, [progress])

  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    Animated.timing(progress, { toValue: 0, duration: 240, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => onClosed())
  }, [onClosed, progress])

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (report) return false
      if (reporting) { setReporting(null); return true }
      if (view === "list") setView("chat")
      else close()
      return true
    })
    return () => subscription.remove()
  }, [close, report, reporting, view])

  // ---- Loading a chat ----

  const load = useCallback(async (id: string) => {
    try {
      const data = await mobileApi.breezeConversation(token, id)
      const fromServer = messagesFromTurns(Array.isArray(data?.turns) ? data.turns : [])
      update(id, (current) => {
        // An answer coming in on this screen right now is fresher than the saved copy.
        if (current.streaming) return current
        const asked = askedAt.current.get(id) || 0
        const serverBehind = fromServer.length < current.messages.length && chatIsRunning(current) && Date.now() - asked < TRUST_LOCAL_MS
        return serverBehind ? { ...current, loaded: true } : { ...current, messages: fromServer, loaded: true }
      })
    } catch (error) {
      // A chat that was never used yet isn't on the server (404): start it empty. Anything else: try again later.
      if (error instanceof ApiError && error.status === 404) update(id, (current) => ({ ...current, loaded: true }))
      else update(id, (current) => (current.loaded ? current : { ...current, loaded: true }))
    }
  }, [token, update])

  const loadList = useCallback(async () => {
    setListError("")
    try {
      const data = await mobileApi.breezeConversations(token)
      if (mounted.current) setList(Array.isArray(data?.conversations) ? data.conversations : [])
    } catch {
      if (mounted.current) setListError("I couldn't load your chats. Pull down to try again.")
    }
  }, [token])

  useEffect(() => { onConversation(conversationId) }, [conversationId, onConversation])

  useEffect(() => {
    if (allowed && !chat.loaded && !chat.streaming) void load(conversationId)
  }, [allowed, chat.loaded, chat.streaming, conversationId, load])

  // A job still running (left earlier, or the line broke): look again every few seconds.
  useEffect(() => {
    if (!allowed || !running || chat.streaming || !active) return
    const timer = setInterval(() => void load(conversationId), POLL_MS)
    return () => clearInterval(timer)
  }, [active, allowed, chat.streaming, conversationId, load, running])

  useEffect(() => {
    if (!running) { setSlow(false); return }
    const timer = setTimeout(() => setSlow(true), chat.streaming ? SLOW_AFTER_MS : 0)
    return () => clearTimeout(timer)
  }, [chat.streaming, running])

  // Phone put away: stop listening (the owner gets a notification instead). Back again: catch up.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const nowActive = state === "active"
      setActive(nowActive)
      if (!nowActive) {
        streams.current.forEach((controller) => controller.abort())
        streams.current.clear()
      } else {
        const all = chatsRef.current
        Object.keys(all).forEach((id) => { if (chatIsRunning(all[id])) void load(id) })
      }
    })
    return () => subscription.remove()
  }, [load])

  useEffect(() => {
    if (allowed && view === "list") void loadList()
  }, [allowed, loadList, view])

  // ---- Asking ----

  const ask = useCallback(async (raw: string) => {
    const question = raw.trim().slice(0, MAX_QUESTION)
    const id = conversationId
    const current = chats[id] ?? EMPTY_BREEZE_CHAT
    if (!allowed || !question || current.streaming || chatIsRunning(current)) return
    haptic.tap()
    setInput("")
    setHint("")
    const answerId = `answer-${Date.now()}`
    askedAt.current.set(id, Date.now())
    update(id, (chat) => ({
      ...chat,
      loaded: true,
      streaming: true,
      status: "",
      messages: [
        ...chat.messages,
        { id: `question-${Date.now()}`, role: "owner", text: question, files: [], cards: [] },
        { id: answerId, role: "breeze", text: "", files: [], cards: [], pending: true },
      ],
    }))
    const patch = (change: (message: BreezeMessage, status: string) => { message: BreezeMessage; status: string }) => update(id, (chat) => {
      const index = chat.messages.findIndex((message) => message.id === answerId)
      if (index < 0) return chat
      const next = change(chat.messages[index], chat.status)
      const messages = chat.messages.slice()
      messages[index] = next.message
      return { ...chat, messages, status: next.status }
    })
    const controller = new AbortController()
    streams.current.set(id, controller)
    const result = await askBreeze({
      token, question, conversationId: id, signal: controller.signal,
      onEvent: (event) => patch((message, status) => applyStreamEvent(message, status, event)),
    })
    streams.current.delete(id)
    if (!mounted.current) return
    if (result.kind === "refused") {
      haptic.warning()
      patch((message) => ({ message: { ...message, text: result.message, failed: true, pending: false }, status: "" }))
    } else if (result.kind === "ended") {
      patch((message) => ({ message: { ...message, pending: false }, status: "" }))
    }
    // Dropped or stopped: the answer stays "pending" and the chat is checked again until it is done.
    update(id, (chat) => ({ ...chat, streaming: false, status: result.kind === "ended" || result.kind === "refused" ? "" : chat.status }))
  }, [allowed, chats, conversationId, token, update])

  // A question from the Today card's chips.
  const askedLaunch = useRef<number | null>(null)
  useEffect(() => {
    setView("chat")
    setConversationId(launch.conversationId)
    if (launch.fresh) update(launch.conversationId, (current) => (current.loaded ? current : { ...current, loaded: true }))
  }, [launch.conversationId, launch.fresh, launch.key, update])
  useEffect(() => {
    if (!allowed || !launch.question || askedLaunch.current === launch.key || conversationId !== launch.conversationId || !chat.loaded) return
    askedLaunch.current = launch.key
    void ask(launch.question)
    // Only a new launch (or its chat finishing loading) should ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, launch.key, conversationId, chat.loaded])

  const newChat = () => {
    haptic.tap()
    const id = newConversationId()
    update(id, (current) => ({ ...current, loaded: true }))
    setConversationId(id)
    setView("chat")
    setInput("")
  }

  const openChat = (id: string) => {
    haptic.tap()
    setConversationId(id)
    setView("chat")
  }

  const openLink = useCallback((url: string) => {
    void WebBrowser.openBrowserAsync(url, { toolbarColor: theme.canvas, controlsColor: theme.deep }).catch(() => undefined)
  }, [theme.canvas, theme.deep])

  const openPage = useCallback((path: string) => openLink(`${baseUrl}${path}`), [baseUrl, openLink])

  const onDecided = useCallback((next: BreezeCard) => {
    update(conversationId, (chat) => ({ ...chat, messages: replaceCard(chat.messages, next) }))
  }, [conversationId, update])

  const allow = () => {
    haptic.success()
    void giveBreezeConsent(studioSubdomain, userId)
    setConsent("given")
  }

  const stopUsingAi = () => {
    haptic.tap()
    void clearBreezeConsent(studioSubdomain, userId)
    setConsent("needed")
    close()
  }

  const mic = () => {
    haptic.tap()
    inputRef.current?.focus()
    setHint("Tap the mic on your keyboard to talk")
  }

  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(""), 6000)
    return () => clearTimeout(timer)
  }, [hint])

  // ---- Drawing ----

  const rows = useMemo(() => chat.messages.slice().reverse(), [chat.messages])
  const statusLine = chat.status || (busy ? "Thinking…" : "")

  const panelStyle = {
    opacity: progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [48, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    ],
  }
  const target = { x: 16 + 44 + 10, y: insets.top + 8 + (44 - HEADER_ORB) / 2 }
  const origin = launch.origin
  const ghostStyle = origin ? {
    transform: [
      { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [origin.x + origin.size / 2 - (target.x + HEADER_ORB / 2), 0] }) },
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [origin.y + origin.size / 2 - (target.y + HEADER_ORB / 2), 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [origin.size / HEADER_ORB, 1] }) },
    ],
  } : { opacity: progress }

  return <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.canvas }, panelStyle]}>
      {/* Header: the orb (drawn above, so it can fly in), Breeze, chats and a new chat. */}
      <View style={[styles.header, { paddingTop: insets.top + 8, borderBottomColor: theme.line }]}>
        <RoundIcon icon="chevron-down" label="Close Breeze" theme={theme} onPress={close} />
        <View style={{ width: HEADER_ORB, height: HEADER_ORB }} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>Breeze</Text>
          <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{view === "list" ? "Your chats" : busy ? statusLine : "Your studio assistant"}</Text>
        </View>
        {allowed && <RoundIcon icon={view === "list" ? "chatbubble-ellipses" : "albums-outline"} label={view === "list" ? "Back to the chat" : "Your chats"} theme={theme}
          onPress={() => setView((value) => (value === "list" ? "chat" : "list"))} />}
        {allowed && <RoundIcon icon="create-outline" label="New chat" theme={theme} onPress={newChat} />}
      </View>

      {consent === "checking"
        ? <View style={styles.center}><ActivityIndicator color={theme.deep} /></View>
        : consent === "needed"
          ? <ConsentStep theme={theme} bottom={insets.bottom} onAllow={allow} onNotNow={close} onPrivacy={() => openLink(BREEZE_PRIVACY_URL)} />
          : view === "list"
        ? <ChatsList list={list} error={listError} theme={theme} current={conversationId} onOpen={openChat} onNew={newChat} onRefresh={() => void loadList()} onStopAi={stopUsingAi} bottom={insets.bottom} />
        : <>
          <View style={{ flex: 1 }}>
            {!chat.loaded && chat.messages.length === 0
              ? <View style={styles.center}><ActivityIndicator color={theme.deep} /></View>
              : chat.messages.length === 0
                ? <EmptyState theme={theme} ready={ready} onAsk={(question) => void ask(question)} />
                : <FlatList
                  inverted
                  data={rows}
                  keyExtractor={(message) => message.id}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="interactive"
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 14, gap: 12 }}
                  renderItem={({ item, index }) => item.role === "owner"
                    ? <OwnerBubble text={item.text} theme={theme} />
                    : <BreezeTurnView message={item} theme={theme} token={token} baseUrl={baseUrl} latest={index === 0}
                      status={statusLine} slow={slow} onOpenLink={openLink} onOpenPage={openPage} onDecided={onDecided} onOpenReport={setReport}
                      reported={!!item.runId && reported.has(item.runId)} onReport={() => setReporting(item)} />}
                />}
          </View>
          <Composer
            inputRef={inputRef}
            value={input}
            onChange={setInput}
            onSend={() => void ask(input)}
            onMic={mic}
            busy={busy}
            hint={hint}
            theme={theme}
            bottom={insets.bottom + 8}
          />
        </>}
    </Animated.View>

    <Animated.View pointerEvents="none" style={[{ position: "absolute", left: target.x, top: target.y }, ghostStyle]}>
      <BreezeOrb size={HEADER_ORB} color={theme.brand} thinking={busy} />
    </Animated.View>

    <BreezeReportViewer file={report} token={token} theme={theme} onClose={() => setReport(null)} />
    <ReportSheet message={reporting} token={token} theme={theme} bottom={insets.bottom}
      onClose={() => setReporting(null)}
      onSent={(runId) => setReported((all) => new Set(all).add(runId))} />
  </View>
}

function RoundIcon({ icon, label, theme, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; theme: StaffTheme; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={() => { haptic.tap(); onPress() }}
    style={({ pressed }) => [styles.round, staffShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.92 : 1 }] }]}>
    <Ionicons name={icon} size={21} color={theme.text} />
  </Pressable>
}

function EmptyState({ theme, ready, onAsk }: { theme: StaffTheme; ready: boolean; onAsk: (question: string) => void }) {
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.empty}>
    <BreezeOrb size={124} color={theme.brand} />
    <Text style={[staffType.sheetTitle, { color: theme.text, textAlign: "center", marginTop: 14 }]}>What would you like to know?</Text>
    <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center", lineHeight: 21 }}>
      Ask about bookings, clients, classes or money. I can make reports and get changes ready for your OK.
    </Text>
    {!ready && <Text style={[styles.notice, { color: theme.warn, backgroundColor: rgba(theme.warn, 0.1) }]}>Breeze isn&apos;t fully set up yet. Ask CURRENT to finish the set-up.</Text>}
    <View style={{ alignSelf: "stretch", gap: 10, marginTop: 14 }}>
      {BREEZE_SUGGESTIONS.map((suggestion) => <Pressable key={suggestion} accessibilityRole="button" accessibilityLabel={`Ask: ${suggestion}`} onPress={() => onAsk(suggestion)}
        style={({ pressed }) => [styles.suggestion, staffShadow.card, { backgroundColor: theme.surface, borderColor: theme.line, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
        <Ionicons name="sparkles-outline" size={18} color={theme.deep} />
        <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "700" }}>{suggestion}</Text>
        <Ionicons name="arrow-forward" size={18} color={theme.muted} />
      </Pressable>)}
    </View>
  </ScrollView>
}

function OwnerBubble({ text, theme }: { text: string; theme: StaffTheme }) {
  return <View style={{ alignItems: "flex-end", paddingLeft: 48 }}>
    <View style={[styles.ownerBubble, { backgroundColor: theme.brand }]}>
      <Text selectable style={{ color: theme.onBrand, fontSize: 16, lineHeight: 22, fontWeight: "600" }}>{text}</Text>
    </View>
  </View>
}

function BreezeTurnView({ message, theme, token, baseUrl, latest, status, slow, onOpenLink, onOpenPage, onDecided, onOpenReport, reported, onReport }: {
  message: BreezeMessage; theme: StaffTheme; token: string; baseUrl: string; latest: boolean; status: string; slow: boolean
  onOpenLink: (url: string) => void; onOpenPage: (path: string) => void; onDecided: (next: BreezeCard) => void; onOpenReport: (file: BreezeFile) => void
  reported: boolean; onReport: () => void
}) {
  const working = !!message.pending
  return <View style={{ flexDirection: "row", gap: 8, paddingRight: 12 }}>
    <View style={{ width: 30, paddingTop: 2 }}><BreezeOrb size={30} color={theme.brand} still={!latest} thinking={working && latest} /></View>
    <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
      {(!!message.text || !working) && <View style={[styles.breezeBubble, staffShadow.card, { backgroundColor: theme.surface, borderColor: message.failed ? rgba(theme.danger, 0.35) : "transparent" }]}>
        {message.text
          ? <BreezeAnswerText text={message.text} theme={theme} baseUrl={baseUrl} onOpenLink={onOpenLink} />
          : <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500" }}>Done.</Text>}
      </View>}
      {message.files.map((file) => <BreezeReportCard key={file.url} file={file} theme={theme} onOpen={() => onOpenReport(file)} />)}
      {message.cards.map((card) => card.kind === "studio_action"
        ? <BreezeChangeCardView key={card.id} card={card} theme={theme} token={token} onDecided={onDecided} onOpenPage={onOpenPage} />
        : <BreezeCampaignCardView key={card.id} card={card} theme={theme} token={token} onDecided={onDecided} onOpenPage={onOpenPage} />)}
      {working && <View style={{ gap: 6 }}>
        <View style={[styles.typing, { backgroundColor: theme.surface }, staffShadow.card]}>
          <TypingDots color={theme.deep} />
          {latest && !!status && <Text numberOfLines={2} style={{ flexShrink: 1, color: theme.muted, fontSize: 14, fontWeight: "600" }}>{status}</Text>}
        </View>
        {latest && slow && <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18, fontWeight: "500", paddingHorizontal: 4 }}>{BREEZE_SLOW_NOTE}</Text>}
      </View>}
      {canReportAnswer(message) && (reported
        ? <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "600", paddingHorizontal: 4 }}>Reported. Thank you.</Text>
        : <Pressable accessibilityRole="button" accessibilityLabel="Report this answer" hitSlop={8} onPress={() => { haptic.tap(); onReport() }}
          style={({ pressed }) => [styles.flag, { opacity: pressed ? 0.6 : 1 }]}>
          <Ionicons name="flag-outline" size={13} color={theme.muted} />
          <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "700" }}>Report</Text>
        </Pressable>)}
    </View>
  </View>
}

function TypingDots({ color }: { color: string }) {
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0))).current
  useEffect(() => {
    const loops = dots.map((dot, index) => Animated.loop(Animated.sequence([
      Animated.delay(index * 150),
      Animated.timing(dot, { toValue: 1, duration: 300, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(dot, { toValue: 0, duration: 300, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.delay((2 - index) * 150 + 200),
    ])))
    loops.forEach((loop) => loop.start())
    return () => loops.forEach((loop) => loop.stop())
  }, [dots])
  return <View accessibilityLabel="Breeze is thinking" style={{ flexDirection: "row", gap: 5, paddingVertical: 4 }}>
    {dots.map((dot, index) => <Animated.View key={index} style={{
      width: 8, height: 8, borderRadius: 4, backgroundColor: color,
      opacity: dot.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
      transform: [{ translateY: dot.interpolate({ inputRange: [0, 1], outputRange: [0, -5] }) }],
    }} />)}
  </View>
}

function Composer({ inputRef, value, onChange, onSend, onMic, busy, hint, theme, bottom }: {
  inputRef: React.RefObject<TextInput | null>; value: string; onChange: (next: string) => void; onSend: () => void; onMic: () => void
  busy: boolean; hint: string; theme: StaffTheme; bottom: number
}) {
  const ready = value.trim().length > 0 && !busy
  return <View style={[styles.composer, { paddingBottom: bottom, backgroundColor: rgba(theme.canvas, 0.98), borderTopColor: theme.line }]}>
    {!!hint && <View style={[styles.hint, { backgroundColor: theme.soft }]}>
      <Ionicons name="mic" size={16} color={theme.deep} />
      <Text style={{ flex: 1, color: theme.deep, fontSize: 14, fontWeight: "700" }}>{hint}</Text>
    </View>}
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChange}
        placeholder={busy ? "Breeze is answering…" : "Ask Breeze anything"}
        placeholderTextColor={theme.muted}
        multiline
        maxLength={MAX_QUESTION}
        accessibilityLabel="Ask Breeze"
        style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.text }]}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Talk instead of typing" hitSlop={4} onPress={onMic}
        style={({ pressed }) => [styles.circle, { backgroundColor: theme.surface, borderColor: theme.line, borderWidth: 1, transform: [{ scale: pressed ? 0.92 : 1 }] }]}>
        <Ionicons name="mic-outline" size={22} color={theme.text} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !ready }} disabled={!ready} hitSlop={4} onPress={onSend}
        style={({ pressed }) => [styles.circle, { backgroundColor: ready ? theme.brand : theme.line, transform: [{ scale: pressed ? 0.9 : 1 }] }, ready && staffShadow.button]}>
        <Ionicons name="arrow-up" size={22} color={ready ? theme.onBrand : theme.muted} />
      </Pressable>
    </View>
  </View>
}

function ChatsList({ list, error, theme, current, onOpen, onNew, onRefresh, onStopAi, bottom }: {
  list: BreezeChatSummary[] | null; error: string; theme: StaffTheme; current: string; onOpen: (id: string) => void; onNew: () => void; onRefresh: () => void
  onStopAi: () => void; bottom: number
}) {
  return <FlatList
    data={list || []}
    keyExtractor={(item) => item.id}
    refreshing={false}
    onRefresh={onRefresh}
    contentContainerStyle={{ padding: 16, paddingBottom: bottom + 24, gap: 10 }}
    ListHeaderComponent={<Pressable accessibilityRole="button" accessibilityLabel="New chat" onPress={onNew}
      style={({ pressed }) => [styles.newChat, { backgroundColor: theme.brand, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      <Ionicons name="add" size={22} color={theme.onBrand} />
      <Text style={{ color: theme.onBrand, fontSize: 16, fontWeight: "800" }}>New chat</Text>
    </Pressable>}
    ListEmptyComponent={list === null && !error
      ? <ActivityIndicator color={theme.deep} style={{ marginTop: 30 }} />
      : <Text style={{ color: error ? theme.danger : theme.muted, fontSize: 15, fontWeight: "600", textAlign: "center", marginTop: 30 }}>{error || "No chats yet. Ask Breeze something to start one."}</Text>}
    ListFooterComponent={<Pressable accessibilityRole="button" accessibilityLabel="Stop Breeze using AI" accessibilityHint="Breeze will ask you again next time" onPress={onStopAi}
      style={({ pressed }) => [styles.stopAi, { borderColor: theme.line, opacity: pressed ? 0.7 : 1 }]}>
      <Ionicons name="hand-left-outline" size={18} color={theme.muted} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>Stop Breeze using AI</Text>
        <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>Breeze will ask for your OK again next time.</Text>
      </View>
    </Pressable>}
    renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}. ${breezeTimeAgo(item.updatedAt)}${item.running ? ". Working" : ""}`}
      onPress={() => onOpen(item.id)}
      style={({ pressed }) => [styles.chatRow, staffShadow.card, { backgroundColor: theme.surface, borderColor: item.id === current ? theme.brand : "transparent", transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{item.title || "A chat with Breeze"}</Text>
        <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{breezeTimeAgo(item.updatedAt)}{item.questions > 1 ? ` · ${item.questions} questions` : ""}</Text>
      </View>
      {item.running
        ? <View style={[styles.working, { backgroundColor: theme.soft }]}><Text style={{ color: theme.deep, fontSize: 12, fontWeight: "800" }}>Working…</Text></View>
        : <Ionicons name="chevron-forward" size={20} color={theme.muted} />}
    </Pressable>}
  />
}

/** Asked once before Breeze is first used (store rules): what is sent, to whom, and that nothing changes without Approve. */
function ConsentStep({ theme, bottom, onAllow, onNotNow, onPrivacy }: { theme: StaffTheme; bottom: number; onAllow: () => void; onNotNow: () => void; onPrivacy: () => void }) {
  return <ScrollView contentContainerStyle={[styles.consent, { paddingBottom: bottom + 24 }]}>
    <BreezeOrb size={112} color={theme.brand} />
    <Text accessibilityRole="header" style={[staffType.sheetTitle, { color: theme.text, textAlign: "center", marginTop: 12 }]}>{BREEZE_CONSENT_TITLE}</Text>
    <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23, fontWeight: "500", textAlign: "center" }}>{BREEZE_CONSENT_TEXT}</Text>
    <Pressable accessibilityRole="link" accessibilityLabel="Read the privacy policy" hitSlop={8} onPress={() => { haptic.tap(); onPrivacy() }} style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "800", textDecorationLine: "underline" }}>Read the privacy policy</Text>
    </Pressable>
    <View style={{ alignSelf: "stretch", gap: 10, marginTop: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Allow and continue" onPress={onAllow}
        style={({ pressed }) => [styles.bigButton, staffShadow.button, { backgroundColor: theme.brand, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
        <Text style={{ color: theme.onBrand, fontSize: 17, fontWeight: "800" }}>Allow and continue</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Not now" onPress={() => { haptic.tap(); onNotNow() }}
        style={({ pressed }) => [styles.bigButton, { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>Not now</Text>
      </Pressable>
    </View>
  </ScrollView>
}

/** "Report" under an answer: pick what's wrong, add a note if you like, send it to the CURRENT team. */
function ReportSheet({ message, token, theme, bottom, onClose, onSent }: {
  message: BreezeMessage | null; token: string; theme: StaffTheme; bottom: number; onClose: () => void; onSent: (runId: string) => void
}) {
  const [reason, setReason] = useState<BreezeReportReason | null>(null)
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { setReason(null); setNote(""); setSending(false); setDone(false); setError("") }, [message?.runId])
  const send = async () => {
    if (!message?.runId || !reason || sending) return
    haptic.tap()
    setSending(true)
    setError("")
    try {
      await mobileApi.breezeReport(token, reportBody(message.runId, reason, note))
      haptic.success()
      onSent(message.runId)
      setDone(true)
    } catch (problem) {
      haptic.warning()
      setError(problem instanceof ApiError && problem.status !== 408 ? problem.message : "I lost the connection. Please try again.")
    } finally {
      setSending(false)
    }
  }
  return <Modal visible={!!message} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
    <Pressable accessibilityLabel="Close" style={styles.scrim} onPress={onClose} />
    <View style={[styles.sheet, { backgroundColor: theme.canvas, paddingBottom: bottom + 16 }]}>
      <View style={[styles.grabber, { backgroundColor: theme.line }]} />
      {done
        ? <View style={{ alignItems: "center", gap: 12, paddingVertical: 18 }}>
          <Ionicons name="checkmark-circle" size={44} color={theme.deep} />
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: "800", textAlign: "center" }}>Thanks, the CURRENT team will look at it.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}
            style={({ pressed }) => [styles.bigButton, { alignSelf: "stretch", backgroundColor: theme.brand, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
            <Text style={{ color: theme.onBrand, fontSize: 17, fontWeight: "800" }}>Close</Text>
          </Pressable>
        </View>
        : <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={[staffType.title, { color: theme.text }]}>What&apos;s wrong with this answer?</Text>
          {BREEZE_REPORT_REASONS.map((option) => {
            const on = option.value === reason
            return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={option.label}
              onPress={() => { haptic.tap(); setReason(option.value) }}
              style={[styles.reason, { backgroundColor: theme.surface, borderColor: on ? theme.brand : theme.line }]}>
              <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={20} color={on ? theme.deep : theme.muted} />
              <Text style={{ color: theme.text, fontSize: 16, fontWeight: on ? "800" : "600" }}>{option.label}</Text>
            </Pressable>
          })}
          <TextInput value={note} onChangeText={setNote} placeholder="Tell us more (optional)" placeholderTextColor={theme.muted} multiline maxLength={1000}
            accessibilityLabel="Tell us more (optional)"
            style={[styles.note, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.text }]} />
          {!!error && <Text style={{ color: theme.danger, fontSize: 14, fontWeight: "600" }}>{error}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel="Send report" accessibilityState={{ disabled: !reason || sending }} disabled={!reason || sending} onPress={() => void send()}
            style={({ pressed }) => [styles.bigButton, { backgroundColor: theme.brand, opacity: reason ? 1 : 0.45, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
            {sending ? <ActivityIndicator color={theme.onBrand} /> : <Text style={{ color: theme.onBrand, fontSize: 17, fontWeight: "800" }}>Send report</Text>}
          </Pressable>
        </View>}
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  consent: { alignItems: "center", paddingHorizontal: 24, paddingTop: 30, gap: 12 },
  bigButton: { minHeight: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  flag: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingHorizontal: 4, minHeight: 28 },
  stopAi: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, marginTop: 14 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { paddingHorizontal: 20, paddingTop: 10, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  grabber: { width: 40, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 14 },
  reason: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1.5 },
  note: { minHeight: 80, maxHeight: 140, borderRadius: 18, borderWidth: 1, padding: 14, fontSize: 16, textAlignVertical: "top" },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", paddingHorizontal: 24, paddingTop: 34, paddingBottom: 24, gap: 8 },
  notice: { fontSize: 14, fontWeight: "700", padding: 12, borderRadius: 14, textAlign: "center", marginTop: 8 },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 54, paddingHorizontal: 16, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  ownerBubble: { paddingVertical: 11, paddingHorizontal: 15, borderRadius: 22, borderBottomRightRadius: 6, maxWidth: "100%" },
  breezeBubble: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 22, borderTopLeftRadius: 6, borderWidth: 1 },
  typing: { flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "flex-start", paddingVertical: 11, paddingHorizontal: 14, borderRadius: 20, borderTopLeftRadius: 6, maxWidth: "100%" },
  composer: { paddingHorizontal: 12, paddingTop: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  hint: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 14 },
  input: { flex: 1, minHeight: 46, maxHeight: 140, borderRadius: 23, borderWidth: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, fontSize: 17 },
  circle: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  newChat: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 52, borderRadius: 26, marginBottom: 6 },
  chatRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 20, borderWidth: 1.5 },
  working: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 12 },
})
