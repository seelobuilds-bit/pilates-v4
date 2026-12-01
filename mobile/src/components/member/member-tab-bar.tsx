import { Ionicons } from "@expo/vector-icons"
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs"
import { useEffect, useMemo, useRef, useState } from "react"
import { Animated, Keyboard, PanResponder, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { haptic, MEMBER_TAB_BAR_HEIGHT, memberTabBarBottom, useMemberTheme } from "./member-theme"

type TabDefinition = { name: string; label: string; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }

const TABS: TabDefinition[] = [
  { name: "index", label: "Home", icon: "home-outline", activeIcon: "home" },
  { name: "schedule", label: "Book", icon: "calendar-outline", activeIcon: "calendar" },
  { name: "plans", label: "Shop", icon: "bag-handle-outline", activeIcon: "bag-handle" },
  { name: "vault", label: "Vault", icon: "play-circle-outline", activeIcon: "play-circle" },
  { name: "profile", label: "Profile", icon: "person-outline", activeIcon: "person" },
]

/** Routes that open full screen from Home, with no tab bar over them. */
const HIDDEN_ON = new Set(["inbox"])

const WRAP_INSET = 16
const ROW_PADDING = 8
const SPRING = { useNativeDriver: true, damping: 20, stiffness: 240, mass: 0.9 } as const

function clamp(value: number, low: number, high: number) {
  return Math.min(Math.max(value, low), high)
}

/**
 * The new look's floating pill tab bar (members only, behind the studio's switch).
 * Tap a tab, or press and slide: the highlight follows the finger across the tabs and the screen changes to the
 * one it is let go on.
 */
export function MemberTabBar({ state, navigation, vaultEnabled }: BottomTabBarProps & { vaultEnabled: boolean }) {
  const insets = useSafeAreaInsets()
  const theme = useMemberTheme()
  const focusedName = state.routes[state.index]?.name
  const tabs = useMemo(
    () => TABS.filter((tab) => (tab.name !== "vault" || vaultEnabled) && state.routes.some((route) => route.name === tab.name)),
    [state.routes, vaultEnabled],
  )
  // Book also covers a class opened from a QR code.
  const focusedIndex = tabs.findIndex((tab) => focusedName === tab.name
    || (tab.name === "schedule" && focusedName === "schedule/[sessionId]")
    || (tab.name === "vault" && focusedName === "vault/[courseId]"))

  // Steps aside while the keyboard is up, so it never covers the field being typed in.
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboardOpen(true))
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false))
    return () => { shown.remove(); hidden.remove() }
  }, [])

  const [rowWidth, setRowWidth] = useState(0)
  /** The tab under the finger while it slides; kept after letting go until the screen has changed. */
  const [hovered, setHovered] = useState<number | null>(null)
  const slot = rowWidth > 0 && tabs.length > 0 ? rowWidth / tabs.length : 0
  const pillX = useRef(new Animated.Value(0)).current
  const pillScale = useRef(new Animated.Value(1)).current
  const barRef = useRef<View>(null)
  const rowLeft = useRef(WRAP_INSET + ROW_PADDING)
  const touching = useRef(false)
  const placed = useRef(false)
  const hoveredRef = useRef<number | null>(null)
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const go = (index: number) => {
    const tab = tabs[index]
    const route = tab ? state.routes.find((entry) => entry.name === tab.name) : undefined
    if (!route) return
    const focused = index === focusedIndex
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true })
    if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params)
  }
  // The touch handlers are made once, so they read the latest values from here.
  const live = useRef({ slot, count: tabs.length, focusedIndex, go })
  live.current = { slot, count: tabs.length, focusedIndex, go }

  const setHover = (index: number | null) => {
    hoveredRef.current = index
    setHovered(index)
  }

  // At rest the highlight sits under the open tab, and glides there when the tab changes.
  useEffect(() => {
    if (clearTimer.current) { clearTimeout(clearTimer.current); clearTimer.current = null }
    if (!touching.current) setHover(null)
    if (slot <= 0 || focusedIndex < 0 || touching.current) return
    if (!placed.current) {
      placed.current = true
      pillX.setValue(focusedIndex * slot)
      return
    }
    Animated.spring(pillX, { toValue: focusedIndex * slot, ...SPRING }).start()
  }, [focusedIndex, slot, pillX])

  useEffect(() => () => { if (clearTimer.current) clearTimeout(clearTimer.current) }, [])

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => {
      touching.current = true
      Animated.spring(pillScale, { toValue: 1.07, ...SPRING }).start()
      follow(event.nativeEvent.pageX, true)
    },
    onPanResponderMove: (event) => follow(event.nativeEvent.pageX, false),
    onPanResponderRelease: (event) => letGo(event.nativeEvent.pageX),
    onPanResponderTerminate: () => letGo(null),
  })).current

  function indexAt(pageX: number) {
    const { slot: width, count } = live.current
    return clamp(Math.floor((pageX - rowLeft.current) / width), 0, count - 1)
  }

  function follow(pageX: number, first: boolean) {
    const { slot: width, count } = live.current
    if (width <= 0 || count === 0) return
    const index = indexAt(pageX)
    if (hoveredRef.current !== index) {
      // A tick each time the highlight crosses onto another tab.
      if (hoveredRef.current !== null) haptic.tap()
      setHover(index)
    }
    const left = clamp(pageX - rowLeft.current - width / 2, 0, width * (count - 1))
    if (first) Animated.timing(pillX, { toValue: left, duration: 110, useNativeDriver: true }).start()
    else pillX.setValue(left)
  }

  function letGo(pageX: number | null) {
    touching.current = false
    const { slot: width, count, focusedIndex: open, go: openTab } = live.current
    Animated.spring(pillScale, { toValue: 1, ...SPRING }).start()
    if (width <= 0 || count === 0) { setHover(null); return }
    const target = pageX === null ? open : indexAt(pageX)
    if (target < 0) { setHover(null); return }
    Animated.spring(pillX, { toValue: target * width, ...SPRING }).start()
    if (target === open) { setHover(null); return }
    haptic.tap()
    // Keep the new tab lit until the screen has changed (cleared above), with a fallback in case it never does.
    setHover(target)
    clearTimer.current = setTimeout(() => {
      setHover(null)
      const { slot: nowWidth, focusedIndex: nowOpen } = live.current
      if (nowWidth > 0 && nowOpen >= 0) Animated.spring(pillX, { toValue: nowOpen * nowWidth, ...SPRING }).start()
    }, 600)
    openTab(target)
  }

  if (keyboardOpen || (focusedName && HIDDEN_ON.has(focusedName))) return null
  const lit = hovered ?? focusedIndex

  return <View pointerEvents="box-none" style={[styles.wrap, { bottom: memberTabBarBottom(insets.bottom) }]}>
    <View ref={barRef} accessibilityRole="tablist" style={[styles.bar, { backgroundColor: "rgba(255,255,255,0.94)" }]}
      onLayout={(event) => {
        setRowWidth(Math.max(event.nativeEvent.layout.width - ROW_PADDING * 2, 0))
        barRef.current?.measureInWindow((x) => { if (Number.isFinite(x)) rowLeft.current = x + ROW_PADDING })
      }}
      {...responder.panHandlers}>
      {slot > 0 && focusedIndex >= 0
        ? <Animated.View pointerEvents="none" style={[styles.pill, { width: Math.max(slot - 2, 0), backgroundColor: theme.soft, transform: [{ translateX: pillX }, { scale: pillScale }] }]} />
        : null}
      {tabs.map((tab, index) => {
        const on = index === lit
        const color = on ? theme.deep : theme.muted
        return <View key={tab.name} accessible accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: index === focusedIndex }}
          accessibilityActions={[{ name: "activate" }]} onAccessibilityAction={() => go(index)} style={styles.tab}>
          <Ionicons name={on ? tab.activeIcon : tab.icon} size={23} color={color} />
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.15} style={[styles.label, { color }]}>{tab.label}</Text>
        </View>
      })}
    </View>
  </View>
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: WRAP_INSET, right: WRAP_INSET },
  bar: {
    height: MEMBER_TAB_BAR_HEIGHT, borderRadius: 34, flexDirection: "row", alignItems: "center", paddingHorizontal: ROW_PADDING,
    shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 10,
    borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0,0,0,0.06)",
  },
  pill: { position: "absolute", left: ROW_PADDING + 1, top: (MEMBER_TAB_BAR_HEIGHT - 52) / 2, height: 52, borderRadius: 26 },
  tab: { flex: 1, height: 52, alignItems: "center", justifyContent: "center", gap: 3, paddingHorizontal: 7 },
  label: { fontSize: 11, fontWeight: "700", letterSpacing: -0.1, textAlign: "center", alignSelf: "stretch" },
})
