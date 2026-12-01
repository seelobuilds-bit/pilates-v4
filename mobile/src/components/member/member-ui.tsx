import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { ActivityIndicator, Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAndroidKeyboardInset } from "@/src/hooks/use-android-keyboard-inset"
import { purchaseConsent, recurringDisclosure, savedCardDisclosure } from "@/src/lib/client-booking"
import { memberShadow, rgba, type MemberTheme } from "./member-theme"

/** Scrolls the sheet so the field being typed in sits above the keyboard (Android; nothing on iPhone). */
const MemberSheetRevealContext = createContext<() => void>(() => {})

/** For text fields inside a MemberSheet: call from onFocus so a field tapped while the keyboard is already up is shown. */
export function useMemberSheetReveal() {
  return useContext(MemberSheetRevealContext)
}

/**
 * A bottom sheet over a dimmed backdrop that slides up (react-native Animated + Modal only).
 * On Android the app draws edge to edge and a Modal is its own window, so the keyboard would cover
 * the bottom of the sheet: while it is up the sheet sits on top of it and scrolls the field in use into view.
 */
export function MemberSheet({ visible, onClose, theme, children, label }: {
  visible: boolean; onClose: () => void; theme: MemberTheme; children: React.ReactNode; label: string
}) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const keyboard = useAndroidKeyboardInset()
  const progress = useRef(new Animated.Value(0)).current
  const [shown, setShown] = useState(visible)
  const scrollRef = useRef<ScrollView>(null)
  const contentRef = useRef<View>(null)
  const scrollTop = useRef(0)
  const viewHeight = useRef(0)

  useEffect(() => {
    if (visible) {
      setShown(true)
      Animated.spring(progress, { toValue: 1, useNativeDriver: true, damping: 24, stiffness: 210, mass: 1 }).start()
    } else {
      Animated.timing(progress, { toValue: 0, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(({ finished }) => {
        if (finished) setShown(false)
      })
    }
  }, [progress, visible])

  const reveal = useCallback(() => {
    if (Platform.OS !== "android") return
    // Wait a moment for the sheet to settle above the keyboard before measuring.
    setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput?.()
      const content = contentRef.current
      if (!input || !content) return
      input.measureLayout(content, (_x, y, _width, fieldHeight) => {
        const top = scrollTop.current
        const visibleHeight = viewHeight.current
        if (y < top + 12) scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true })
        else if (y + fieldHeight > top + visibleHeight - 12) scrollRef.current?.scrollTo({ y: y + fieldHeight - visibleHeight + 24, animated: true })
      }, () => {})
    }, 120)
  }, [])

  useEffect(() => { if (keyboard > 0) reveal() }, [keyboard, reveal])

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] })
  // With the keyboard up the sheet sits on top of it and keeps clear of the status bar.
  const maxHeight = keyboard > 0 ? Math.min(height * 0.92, height - keyboard - insets.top - 12) : height * 0.92
  return <Modal visible={shown} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.44)", opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>
      <Animated.View accessibilityViewIsModal accessibilityLabel={label}
        style={[styles.sheet, { backgroundColor: theme.canvas, bottom: keyboard, maxHeight, paddingBottom: keyboard > 0 ? 12 : insets.bottom + 18, transform: [{ translateY }] }]}>
        <View style={[styles.handle, { backgroundColor: theme.line }]} />
        <MemberSheetRevealContext.Provider value={reveal}>
          <ScrollView ref={scrollRef} style={{ flexGrow: 0 }} contentContainerStyle={styles.sheetContent} bounces={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
            scrollEventThrottle={32} onScroll={(event) => { scrollTop.current = event.nativeEvent.contentOffset.y }}
            onLayout={(event) => { viewHeight.current = event.nativeEvent.layout.height }}>
            <View ref={contentRef} collapsable={false}>{children}</View>
          </ScrollView>
        </MemberSheetRevealContext.Provider>
      </Animated.View>
    </View>
  </Modal>
}

/** Brand circle with a tick that springs in. */
export function SuccessTick({ theme }: { theme: MemberTheme }) {
  const scale = useRef(new Animated.Value(0.5)).current
  const opacity = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, damping: 9, stiffness: 180, mass: 0.9 }),
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start()
  }, [opacity, scale])
  return <Animated.View style={[styles.tick, memberShadow.raised, { backgroundColor: theme.brand, opacity, transform: [{ scale }] }]}>
    <Ionicons name="checkmark" size={50} color={theme.onBrand} />
  </Animated.View>
}

export function BigButton({ title, onPress, theme, busy, disabled, variant = "brand", accessibilityLabel }: {
  title: string; onPress: () => void; theme: MemberTheme; busy?: boolean; disabled?: boolean; variant?: "brand" | "plain" | "danger"; accessibilityLabel?: string
}) {
  const off = disabled || busy
  if (variant !== "brand") {
    return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel || title} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
      style={({ pressed }) => [styles.plainButton, { opacity: off ? 0.5 : pressed ? 0.6 : 1 }]}>
      <Text style={{ color: variant === "danger" ? theme.danger : theme.deep, fontSize: 16, fontWeight: "600" }}>{title}</Text>
    </Pressable>
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel || title} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
    style={({ pressed }) => [styles.bigButton, memberShadow.button, { backgroundColor: theme.brand, opacity: disabled && !busy ? 0.5 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    {busy ? <ActivityIndicator color={theme.onBrand} /> : <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: theme.onBrand, fontSize: 18, fontWeight: "800", letterSpacing: -0.36 }}>{title}</Text>}
  </Pressable>
}

/** The small right-hand pill on rows and cards. */
export function Pill({ label, theme, tone, style }: { label: string; theme: MemberTheme; tone: "brand" | "soft" | "muted"; style?: StyleProp<ViewStyle> }) {
  const background = tone === "brand" ? theme.brand : theme.soft
  const color = tone === "brand" ? theme.onBrand : theme.deep
  return <View style={[styles.pill, { backgroundColor: background, opacity: tone === "muted" ? 0.6 : 1 }, style]}>
    <Text numberOfLines={1} style={{ color, fontSize: 14, fontWeight: "700" }}>{label}</Text>
  </View>
}

/** A class picture: one of the studio's photos, or a soft tile with a time or letter. */
export function Thumb({ photo, fallback, theme, size = 66 }: { photo: string | null; fallback: string; theme: MemberTheme; size?: number }) {
  if (photo) return <Image source={{ uri: photo }} contentFit="cover" transition={150} style={{ width: size, height: size, borderRadius: 17 }} accessible={false} />
  return <View style={{ width: size, height: size, borderRadius: 17, backgroundColor: theme.soft, alignItems: "center", justifyContent: "center" }}>
    <Text style={{ color: theme.deep, fontSize: fallback.length > 2 ? 16 : 26, fontWeight: "800", letterSpacing: -0.5 }}>{fallback}</Text>
  </View>
}

export function RadioRow({ title, sub, extra, selected, onPress, theme, accessibilityLabel }: {
  title: string; sub?: string | null; extra?: string | null; selected: boolean; onPress?: () => void; theme: MemberTheme; accessibilityLabel?: string
}) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ selected, checked: selected }} accessibilityLabel={accessibilityLabel || title} disabled={!onPress} onPress={onPress}
    style={[styles.radioRow, { backgroundColor: theme.surface, borderColor: selected ? theme.brand : "transparent" }, !selected && memberShadow.card]}>
    <View style={[styles.radio, selected ? { backgroundColor: theme.brand } : { borderWidth: 2, borderColor: theme.line, backgroundColor: theme.surface }]}>
      {selected && <Ionicons name="checkmark" size={16} color={theme.onBrand} />}
    </View>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", letterSpacing: -0.34 }}>{title}</Text>
      {!!sub && <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500", lineHeight: 18 }}>{sub}</Text>}
      {!!extra && <Text style={{ color: theme.deep, fontSize: 13, fontWeight: "600" }}>{extra}</Text>}
    </View>
  </Pressable>
}

export function SpacesStepper({ quantity, max, onChange, theme, disabled }: { quantity: number; max: number; onChange: (next: number) => void; theme: MemberTheme; disabled?: boolean }) {
  return <View style={[styles.stepperRow, { backgroundColor: theme.surface }, memberShadow.card]}>
    <View style={{ flex: 1 }}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>Spaces</Text>
      <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "500" }}>Up to {max}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Fewer spaces" disabled={disabled || quantity <= 1} onPress={() => onChange(Math.max(1, quantity - 1))}
      style={[styles.stepperButton, { backgroundColor: theme.soft, opacity: quantity <= 1 ? 0.4 : 1 }]}>
      <Ionicons name="remove" size={20} color={theme.deep} />
    </Pressable>
    <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 18, fontWeight: "800", minWidth: 28, textAlign: "center" }}>{quantity}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="More spaces" disabled={disabled || quantity >= max} onPress={() => onChange(Math.min(max, quantity + 1))}
      style={[styles.stepperButton, { backgroundColor: theme.soft, opacity: quantity >= max ? 0.4 : 1 }]}>
      <Ionicons name="add" size={20} color={theme.deep} />
    </Pressable>
  </View>
}

/** The refill switch and the legally required consent words, exactly as the old options screen shows them. */
export function ConsentBlock({ consent, autoRenewAvailable, autoRenew, onAutoRenew, theme }: {
  consent: ReturnType<typeof purchaseConsent>; autoRenewAvailable: boolean; autoRenew: boolean; onAutoRenew: (value: boolean) => void; theme: MemberTheme
}) {
  return <View style={{ gap: 10 }}>
    {autoRenewAvailable && <View style={[styles.switchRow, { backgroundColor: theme.surface }, memberShadow.card]}>
      <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "600" }}>Automatically refill this pack</Text>
      <Switch accessibilityLabel="Automatically refill this pack" value={autoRenew} onValueChange={onAutoRenew} trackColor={{ true: theme.brand }} />
    </View>}
    <View style={[styles.consent, { backgroundColor: rgba(theme.brand, 0.08) }]}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{consent.recurringConsentAccepted ? "Future payments are included" : consent.savePaymentMethod ? "Card saved for faster checkout" : "Secure card payment"}</Text>
      <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 19 }}>{consent.recurringConsentAccepted ? recurringDisclosure : consent.savePaymentMethod ? savedCardDisclosure : "Pay securely by card without leaving the app. Your card will not be saved for this purchase."}</Text>
    </View>
    <Text style={{ color: theme.muted, fontSize: 13, textAlign: "center" }}>Continue to enter card details securely without leaving the app.</Text>
  </View>
}

export function InlineError({ message, theme }: { message: string | null; theme: MemberTheme }) {
  if (!message) return null
  return <View accessibilityRole="alert" style={[styles.inlineNote, { backgroundColor: rgba(theme.danger, 0.09) }]}>
    <Ionicons name="alert-circle" size={18} color={theme.danger} />
    <Text style={{ flex: 1, color: theme.danger, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>{message}</Text>
  </View>
}

export function InlineNotice({ message, theme }: { message: string | null; theme: MemberTheme }) {
  if (!message) return null
  return <View accessibilityLiveRegion="polite" style={[styles.inlineNote, { backgroundColor: theme.soft }]}>
    <Ionicons name="information-circle" size={18} color={theme.deep} />
    <Text style={{ flex: 1, color: theme.deep, fontSize: 14, fontWeight: "600", lineHeight: 19 }}>{message}</Text>
  </View>
}

export function SectionLabel({ title, theme, action }: { title: string; theme: MemberTheme; action?: { label: string; onPress: () => void } }) {
  return <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 20, paddingHorizontal: 4 }}>
    <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "700", letterSpacing: 0.8 }}>{title}</Text>
    {action && <Pressable accessibilityRole="button" accessibilityLabel={action.label} hitSlop={10} onPress={action.onPress} style={{ minHeight: 44, justifyContent: "center", paddingLeft: 12 }}>
      <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "700" }}>{action.label}</Text>
    </Pressable>}
  </View>
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 36, borderTopRightRadius: 36, paddingTop: 10, shadowColor: "#000000", shadowOpacity: 0.2, shadowRadius: 40, shadowOffset: { width: 0, height: -12 }, elevation: 24 },
  handle: { width: 40, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 14 },
  sheetContent: { paddingHorizontal: 20, paddingBottom: 6 },
  tick: { width: 96, height: 96, borderRadius: 48, alignItems: "center", justifyContent: "center" },
  bigButton: { height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  plainButton: { height: 48, alignItems: "center", justifyContent: "center" },
  pill: { height: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  radioRow: { flexDirection: "row", alignItems: "center", gap: 13, padding: 16, borderRadius: 22, borderWidth: 2 },
  radio: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 22 },
  stepperButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 18, borderRadius: 22 },
  consent: { borderRadius: 22, padding: 16, gap: 6 },
  inlineNote: { flexDirection: "row", alignItems: "flex-start", gap: 9, borderRadius: 18, padding: 14 },
})
