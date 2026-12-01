import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { AppState, Pressable, StyleSheet, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { onBreezeOpenRequest, takeBreezeOpenRequest } from "@/src/lib/breeze-launch"
import { BREEZE_TODAY_SUGGESTIONS, breezeGreeting, newConversationId } from "./breeze-logic"
import { BreezeScreen, type BreezeLaunch, type BreezeOrbOrigin } from "./breeze-chat"
import { BreezeOrb } from "./breeze-orb"
import { haptic, staffShadow, useStaffTheme, type StaffTheme } from "./staff-theme"

type OpenOptions = { question?: string; conversationId?: string; origin?: BreezeOrbOrigin | null }

type BreezeContextValue = {
  /** The server said yes (200): show Breeze. Anything else: show nothing at all. */
  available: boolean
  open: (options?: OpenOptions) => void
}

const BreezeContext = createContext<BreezeContextValue>({ available: false, open: () => undefined })

export function useBreeze() {
  return useContext(BreezeContext)
}

/**
 * Whether this owner gets Breeze: `GET /api/mobile/breeze` answers 200 only when the studio has it on.
 * 404 (off), 401/403 or any error = hidden. Asked again when the app comes back to the front.
 */
export function useBreezeAvailability(token: string | null, enabled: boolean) {
  const [state, setState] = useState<{ available: boolean; ready: boolean }>({ available: false, ready: false })
  useEffect(() => {
    if (!enabled || !token) {
      setState({ available: false, ready: false })
      return
    }
    let live = true
    const check = () => {
      mobileApi.breezeStatus(token)
        .then((reply) => { if (live) setState({ available: reply?.on === true, ready: reply?.ready === true }) })
        .catch(() => { if (live) setState({ available: false, ready: false }) })
    }
    check()
    const subscription = AppState.addEventListener("change", (next) => { if (next === "active") check() })
    return () => { live = false; subscription.remove() }
  }, [enabled, token])
  return state
}

/**
 * Breeze for the owner in the new team look. `enabled` = owner + new look; when off (or the server
 * says Breeze is off) this draws nothing and changes nothing. Holds the full-screen chat above the tabs.
 */
export function BreezeProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const { token, user } = useAuth()
  const { available, ready } = useBreezeAvailability(token, enabled)
  const [launch, setLaunch] = useState<BreezeLaunch | null>(null)
  // The chat the owner was last in, so the orb brings them back to it.
  const lastChat = useRef<string | null>(null)
  const keyRef = useRef(0)

  const open = useCallback((options: OpenOptions = {}) => {
    keyRef.current += 1
    const reuse = options.conversationId || (options.question ? null : lastChat.current)
    const conversationId = reuse || newConversationId()
    setLaunch({ key: keyRef.current, conversationId, fresh: !reuse, question: options.question, origin: options.origin ?? null })
  }, [])

  // A tapped "Breeze has finished" notification: open that chat (once Breeze is known to be on).
  useEffect(() => {
    if (!available) return
    const waiting = takeBreezeOpenRequest()
    if (waiting) open({ conversationId: waiting })
    return onBreezeOpenRequest(() => {
      const id = takeBreezeOpenRequest()
      if (id) open({ conversationId: id })
    })
  }, [available, open])

  const onConversation = useCallback((id: string) => { lastChat.current = id }, [])
  const onClosed = useCallback(() => setLaunch(null), [])

  const value = useMemo(() => ({ available: enabled && available, open }), [available, enabled, open])

  return <BreezeContext.Provider value={value}>
    {children}
    {enabled && available && launch && token
      ? <BreezeScreen launch={launch} token={token} ready={ready} studioSubdomain={user?.studio?.subdomain || mobileConfig.studioSubdomain} userId={user?.id || ""}
        onConversation={onConversation} onClosed={onClosed} />
      : null}
  </BreezeContext.Provider>
}

/** Measures an orb on screen so the chat can grow out of it. */
function useOrbOrigin(size: number) {
  const ref = useRef<View>(null)
  const measure = (then: (origin: BreezeOrbOrigin | null) => void) => {
    const node = ref.current
    if (!node) { then(null); return }
    node.measureInWindow((x, y) => then(Number.isFinite(x) && Number.isFinite(y) ? { x, y, size } : null))
  }
  return { ref, measure }
}

/** The Breeze card at the top of the owner's Today screen: a hello and two questions to tap. */
export function BreezeTodayCard({ firstName }: { firstName?: string | null }) {
  const { available, open } = useBreeze()
  const theme = useStaffTheme()
  const orb = useOrbOrigin(52)
  if (!available) return null
  const go = (question?: string) => {
    haptic.tap()
    orb.measure((origin) => open({ question, origin }))
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={`Breeze. ${breezeGreeting(firstName)}`} accessibilityHint="Opens Breeze" onPress={() => go()}
    style={({ pressed }) => [styles.card, staffShadow.card, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View ref={orb.ref} collapsable={false}><BreezeOrb size={52} color={theme.brand} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: theme.deep, fontSize: 13, fontWeight: "800", letterSpacing: 0.6 }}>BREEZE</Text>
        <Text style={{ color: theme.text, fontSize: 17, lineHeight: 22, fontWeight: "800", letterSpacing: -0.3 }}>{breezeGreeting(firstName)}</Text>
      </View>
      <Ionicons name="arrow-forward" size={20} color={theme.muted} />
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
      {BREEZE_TODAY_SUGGESTIONS.map((question) => <SuggestionChip key={question} label={question} theme={theme} onPress={() => go(question)} />)}
    </View>
  </Pressable>
}

function SuggestionChip({ label, theme, onPress }: { label: string; theme: StaffTheme; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Ask Breeze: ${label}`} onPress={onPress} hitSlop={4}
    style={({ pressed }) => [styles.chip, { backgroundColor: theme.soft, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
    <Text numberOfLines={1} style={{ color: theme.deep, fontSize: 14, fontWeight: "700" }}>{label}</Text>
  </Pressable>
}

export const BREEZE_TAB_ORB = 58

/** The floating orb beside the owner's tab bar: tap to talk to Breeze from any screen. */
export function BreezeTabOrb() {
  const { available, open } = useBreeze()
  const theme = useStaffTheme()
  const orb = useOrbOrigin(48)
  if (!available) return null
  return <Pressable accessibilityRole="button" accessibilityLabel="Ask Breeze" accessibilityHint="Opens your studio assistant"
    onPress={() => { haptic.tap(); orb.measure((origin) => open({ origin })) }}
    style={({ pressed }) => [styles.tabOrb, { backgroundColor: "rgba(255,255,255,0.95)", transform: [{ scale: pressed ? 0.92 : 1 }] }]}>
    <View ref={orb.ref} collapsable={false}><BreezeOrb size={48} color={theme.brand} /></View>
  </Pressable>
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 20, marginTop: 20, padding: 16, borderRadius: 26 },
  chip: { height: 38, paddingHorizontal: 14, borderRadius: 19, justifyContent: "center", maxWidth: "100%" },
  tabOrb: {
    width: BREEZE_TAB_ORB, height: BREEZE_TAB_ORB, borderRadius: BREEZE_TAB_ORB / 2, alignItems: "center", justifyContent: "center",
    shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 10,
    borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0,0,0,0.06)",
  },
})
