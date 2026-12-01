import { useEffect, useMemo, useRef } from "react"
import { ActivityIndicator, Animated, Easing, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { Image } from "expo-image"
import { MemberLinkedText } from "./member-linked-text"
import { haptic, memberShadow, rgba, type MemberTheme } from "./member-theme"
import type { ChatBubbleModel, ChatRow } from "./chat-logic"

// The new-look conversation parts, shared by the member's Messages and the new team look's inbox.

/** The studio's logo on a white circle, or its first letter on its colour. */
export function StudioMark({ name, logoUrl, theme, size = 44, onLogoError }: {
  name: string; logoUrl: string | null; theme: MemberTheme; size?: number; onLogoError?: () => void
}) {
  const letter = (name.trim()[0] || "").toUpperCase()
  return <View accessible={false} style={[{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center",
    backgroundColor: logoUrl ? "#FFFFFF" : theme.brand, borderWidth: logoUrl ? StyleSheet.hairlineWidth : 0, borderColor: theme.line }, memberShadow.card]}>
    {logoUrl
      ? <Image source={{ uri: logoUrl }} contentFit="contain" style={{ width: size * 0.64, height: size * 0.64 }} onError={onLogoError} />
      : <Text style={{ color: theme.onBrand, fontSize: size * 0.42, fontWeight: "800" }}>{letter}</Text>}
  </View>
}

/** The initials circle for a customer (team look). */
export function ChatAvatar({ name, theme, size = 44 }: { name: string; theme: MemberTheme; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "?"
  return <View accessible={false} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.soft, alignItems: "center", justifyContent: "center" }}>
    <Text style={{ color: theme.deep, fontSize: size * 0.36, fontWeight: "800" }}>{initials}</Text>
  </View>
}

export function ChatHeader({ title, subtitle, mark, onBack, theme, topInset }: {
  title: string; subtitle?: string | null; mark: React.ReactNode; onBack: () => void; theme: MemberTheme; topInset: number
}) {
  return <View style={[styles.header, { paddingTop: topInset + 10, backgroundColor: theme.canvas, borderBottomColor: theme.line }]}>
    <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={() => { haptic.tap(); onBack() }}
      style={({ pressed }) => [styles.headerBack, { backgroundColor: theme.surface, transform: [{ scale: pressed ? 0.94 : 1 }] }, memberShadow.card]}>
      <Ionicons name="chevron-back" size={22} color={theme.text} />
    </Pressable>
    {mark}
    <View style={{ flex: 1 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={{ color: theme.text, fontSize: 19, fontWeight: "800", letterSpacing: -0.4 }}>{title}</Text>
      {subtitle ? <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{subtitle}</Text> : null}
    </View>
  </View>
}

/** Slides up and fades in once, when `animate` is on (new messages only, not the ones already there). */
function Appear({ animate, children }: { animate: boolean; children: React.ReactNode }) {
  const progress = useRef(new Animated.Value(animate ? 0 : 1)).current
  useEffect(() => {
    if (!animate) return
    Animated.spring(progress, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 220, mass: 0.8 }).start()
  }, [animate, progress])
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [14, 0] })
  return <Animated.View style={{ opacity: progress, transform: [{ translateY }] }}>{children}</Animated.View>
}

export function ChatBubble({ bubble, theme, shortLinks, animate, onRetry }: {
  bubble: ChatBubbleModel; theme: MemberTheme; shortLinks: boolean; animate: boolean; onRetry: (id: string) => void
}) {
  const mine = bubble.isMine
  const failed = bubble.pending?.state === "failed"
  const sending = bubble.pending?.state === "sending"
  const big = 20
  const small = 6
  // The corner nearest the next bubble of the same run stays tight, so a run reads as one.
  const corners = mine
    ? { borderTopLeftRadius: big, borderBottomLeftRadius: big, borderTopRightRadius: bubble.firstInRun ? big : small, borderBottomRightRadius: bubble.lastInRun ? big : small }
    : { borderTopRightRadius: big, borderBottomRightRadius: big, borderTopLeftRadius: bubble.firstInRun ? big : small, borderBottomLeftRadius: bubble.lastInRun ? big : small }
  const textColor = mine ? theme.onBrand : theme.text
  const who = mine ? "You" : bubble.sender || "Studio"
  const label = [who, bubble.time, bubble.subject, bubble.body].filter(Boolean).join(", ")

  return <Appear animate={animate}>
    <View style={{ alignItems: mine ? "flex-end" : "flex-start", marginTop: bubble.firstInRun ? 8 : 2 }}>
      {bubble.sender ? <Text style={[styles.sender, { color: theme.muted }]}>{bubble.sender}</Text> : null}
      <Pressable
        accessibilityRole={failed ? "button" : "text"}
        accessibilityLabel={label}
        accessibilityHint={failed ? "Not sent. Double tap to try again." : undefined}
        disabled={!failed}
        onPress={() => onRetry(bubble.id)}
        style={({ pressed }) => [styles.bubble, corners, {
          backgroundColor: mine ? theme.brand : theme.surface,
          opacity: sending ? 0.7 : failed ? (pressed ? 0.4 : 0.55) : 1,
        }, mine ? null : memberShadow.card]}
      >
        {bubble.subject ? <Text style={{ color: textColor, fontSize: 15, fontWeight: "800", marginBottom: 2 }}>{bubble.subject}</Text> : null}
        {shortLinks
          ? <MemberLinkedText text={bubble.body} style={[styles.body, { color: textColor }]} linkColor={mine ? theme.onBrand : theme.deep} />
          : <Text selectable style={[styles.body, { color: textColor }]}>{bubble.body}</Text>}
      </Pressable>
      {(bubble.lastInRun || bubble.pending) ? <View style={styles.footer}>
        {failed
          ? <Pressable accessibilityRole="button" accessibilityLabel="Not sent. Try again" hitSlop={8} onPress={() => onRetry(bubble.id)} style={styles.footerRow}>
            <Ionicons name="alert-circle" size={14} color={theme.danger} />
            <Text style={[styles.footerText, { color: theme.danger, fontWeight: "700" }]}>Not sent. Tap to try again</Text>
          </Pressable>
          : sending
            ? <Text style={[styles.footerText, { color: theme.muted }]}>Sending…</Text>
            : <Text style={[styles.footerText, { color: theme.muted }]}>
              {[bubble.channelNote, bubble.time, bubble.showsSent ? "Sent" : null].filter(Boolean).join(" · ")}
            </Text>}
      </View> : null}
    </View>
  </Appear>
}

export function DayChip({ label, theme }: { label: string; theme: MemberTheme }) {
  return <View style={{ alignItems: "center", paddingTop: 18, paddingBottom: 8 }}>
    <Text accessibilityRole="header" style={[styles.dayChip, { color: theme.muted, backgroundColor: rgba(theme.surface, 0.9) }]}>{label}</Text>
  </View>
}

export function NewLine({ theme }: { theme: MemberTheme }) {
  return <View accessibilityLabel="New messages" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 }}>
    <View style={{ flex: 1, height: 1, backgroundColor: rgba(theme.deep, 0.35) }} />
    <Text style={{ color: theme.deep, fontSize: 12, fontWeight: "800" }}>New</Text>
    <View style={{ flex: 1, height: 1, backgroundColor: rgba(theme.deep, 0.35) }} />
  </View>
}

/** The send button: grey and a little smaller while the box is empty, springing up in the studio colour when there's something to send. */
function SendButton({ ready, onPress, theme }: { ready: boolean; onPress: () => void; theme: MemberTheme }) {
  const scale = useRef(new Animated.Value(ready ? 1 : 0.86)).current
  useEffect(() => {
    Animated.spring(scale, { toValue: ready ? 1 : 0.86, useNativeDriver: true, damping: 9, stiffness: 260, mass: 0.7 }).start()
  }, [ready, scale])
  const press = () => {
    Animated.sequence([
      Animated.timing(scale, { toValue: 0.8, duration: 80, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, damping: 8, stiffness: 300, mass: 0.6 }),
    ]).start()
    onPress()
  }
  return <Pressable accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={press} hitSlop={6}>
    <Animated.View style={[styles.send, { backgroundColor: ready ? theme.brand : theme.line, transform: [{ scale }] }, ready ? memberShadow.button : null]}>
      <Ionicons name="arrow-up" size={22} color={ready ? theme.onBrand : theme.muted} />
    </Animated.View>
  </Pressable>
}

export function ChatComposer({ value, onChangeText, onSend, placeholder, theme, bottomInset, above }: {
  value: string; onChangeText: (next: string) => void; onSend: () => void; placeholder: string; theme: MemberTheme; bottomInset: number; above?: React.ReactNode
}) {
  const ready = value.trim().length > 0
  return <View style={[styles.composer, { paddingBottom: Math.max(bottomInset, 10), backgroundColor: rgba(theme.canvas, 0.97), borderTopColor: theme.line }]}>
    {above}
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        multiline
        accessibilityLabel={placeholder}
        style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.line, color: theme.text }]}
      />
      <SendButton ready={ready} onPress={onSend} theme={theme} />
    </View>
  </View>
}

/** Small pills to pick how a team message goes out (Chat, Email, Text). */
export function ChannelPills({ value, onChange, theme }: { value: "CHAT" | "EMAIL" | "SMS"; onChange: (next: "CHAT" | "EMAIL" | "SMS") => void; theme: MemberTheme }) {
  const options: { key: "CHAT" | "EMAIL" | "SMS"; label: string }[] = [{ key: "CHAT", label: "Chat" }, { key: "EMAIL", label: "Email" }, { key: "SMS", label: "Text" }]
  return <View style={{ flexDirection: "row", gap: 8 }}>
    {options.map((option) => {
      const on = option.key === value
      return <Pressable key={option.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { haptic.tap(); onChange(option.key) }}
        style={({ pressed }) => [styles.pill, { backgroundColor: on ? theme.brand : theme.surface, borderColor: on ? "transparent" : theme.line, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
        <Text style={{ color: on ? theme.onBrand : theme.text, fontSize: 14, fontWeight: "700" }}>{option.label}</Text>
      </Pressable>
    })}
  </View>
}

/**
 * The conversation, newest at the bottom (an upside-down list, so it opens at the latest message
 * and stays there as the keyboard comes and goes).
 */
export function ChatList({ rows, theme, shortLinks, animateIds, onRetry, footer }: {
  rows: ChatRow[]; theme: MemberTheme; shortLinks: boolean; animateIds: Set<string>; onRetry: (id: string) => void; footer?: React.ReactNode
}) {
  const reversed = useMemo(() => rows.slice().reverse(), [rows])
  return <FlatList
    inverted
    data={reversed}
    keyExtractor={(row) => row.key}
    keyboardShouldPersistTaps="handled"
    keyboardDismissMode="interactive"
    showsVerticalScrollIndicator={false}
    contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10 }}
    ListFooterComponent={footer ? <View>{footer}</View> : null}
    renderItem={({ item }) => item.kind === "day"
      ? <DayChip label={item.label} theme={theme} />
      : item.kind === "new"
        ? <NewLine theme={theme} />
        : <ChatBubble bubble={item.bubble} theme={theme} shortLinks={shortLinks} animate={animateIds.has(item.key)} onRetry={onRetry} />}
  />
}

/** Grey bubbles while the conversation loads. */
export function ChatSkeleton({ theme }: { theme: MemberTheme }) {
  const pulse = useRef(new Animated.Value(1)).current
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.55, duration: 800, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 800, useNativeDriver: true }),
    ]))
    loop.start()
    return () => loop.stop()
  }, [pulse])
  const shapes: [boolean, number][] = [[false, 190], [false, 140], [true, 210], [false, 170], [true, 120]]
  return <Animated.View accessibilityLabel="Loading messages" style={{ opacity: pulse, gap: 10, padding: 14, paddingTop: 24 }}>
    {shapes.map(([mine, width], index) => <View key={index} style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
      <View style={{ width, height: 42, borderRadius: 20, backgroundColor: mine ? theme.soft : theme.surface }} />
    </View>)}
  </Animated.View>
}

export function ChatError({ message, onRetry, theme }: { message: string; onRetry: () => void; theme: MemberTheme }) {
  return <View style={[styles.errorCard, { backgroundColor: theme.surface }, memberShadow.card]}>
    <Text style={{ color: theme.danger, fontSize: 15, fontWeight: "600" }}>{message}</Text>
    <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
      <Text style={{ color: theme.deep, fontSize: 16, fontWeight: "700" }}>Try again</Text>
    </Pressable>
  </View>
}

export function ChatBusy({ theme }: { theme: MemberTheme }) {
  return <ActivityIndicator color={theme.deep} />
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  headerBack: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  sender: { fontSize: 12, fontWeight: "700", marginBottom: 4, marginHorizontal: 6 },
  bubble: { maxWidth: "80%", paddingHorizontal: 14, paddingVertical: 10 },
  body: { fontSize: 16.5, lineHeight: 22 },
  footer: { marginTop: 4, marginHorizontal: 6 },
  footerRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  footerText: { fontSize: 12, fontWeight: "600" },
  dayChip: { fontSize: 12, fontWeight: "700", paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, overflow: "hidden" },
  composer: { paddingHorizontal: 14, paddingTop: 10, gap: 10, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minHeight: 46, maxHeight: 140, borderRadius: 23, borderWidth: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, fontSize: 17 },
  send: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  pill: { height: 34, paddingHorizontal: 14, borderRadius: 17, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  errorCard: { margin: 14, marginTop: 24, padding: 18, borderRadius: 20, gap: 10 },
})
