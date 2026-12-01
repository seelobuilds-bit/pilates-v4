import { useEffect, useMemo, useRef } from "react"
import { Text, TextInput, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useAndroidKeyboardInset } from "@/src/hooks/use-android-keyboard-inset"
import type { MobileInboxMessage } from "@/src/types/mobile"
import { chatRows } from "../member/chat-logic"
import { ChannelPills, ChatAvatar, ChatComposer, ChatHeader, ChatList, ChatSkeleton } from "../member/chat-ui"
import { useStaffTheme } from "./staff-theme"

type Channel = "CHAT" | "EMAIL" | "SMS"

/**
 * One customer's conversation in the new team look: the same bubbles and message box as the member's
 * Messages. The inbox screen keeps loading and sending exactly as before; this only draws it.
 */
export function StaffChatThread({
  clientName, clientEmail, messages, loading, error, sending, currentUserName,
  draft, onDraft, channel, onChannel, subject, onSubject, onSend, onBack,
}: {
  clientName: string; clientEmail: string; messages: MobileInboxMessage[]; loading: boolean; error: string | null; sending: boolean; currentUserName: string
  draft: string; onDraft: (next: string) => void; channel: Channel; onChannel: (next: Channel) => void; subject: string; onSubject: (next: string) => void
  onSend: () => void; onBack: () => void
}) {
  const theme = useStaffTheme()
  const keyboardUp = useAndroidKeyboardInset() > 0
  const insets = useSafeAreaInsets()
  const rows = useMemo(() => chatRows({ messages, isClientView: false, currentUserName }), [currentUserName, messages])
  // Bubbles already there when the conversation opened stay still; new ones slide in.
  const initialIds = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!initialIds.current && !loading) initialIds.current = new Set(messages.map((message) => message.id))
  }, [loading, messages])
  const animateIds = useMemo(() => {
    const initial = initialIds.current
    return new Set(initial ? rows.filter((row) => row.kind === "message" && !initial.has(row.key)).map((row) => row.key) : [])
  }, [rows])
  const firstName = clientName.split(/\s+/)[0] || ""

  return <View style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ChatHeader title={clientName} subtitle={clientEmail || null} mark={<ChatAvatar name={clientName} theme={theme} size={42} />} onBack={onBack} theme={theme} topInset={0} />
    {error ? <Text style={{ color: theme.danger, fontSize: 14, fontWeight: "600", paddingHorizontal: 16, paddingTop: 10 }}>{error}</Text> : null}
    <View style={{ flex: 1 }}>
      {loading && messages.length === 0
        ? <ChatSkeleton theme={theme} />
        : messages.length === 0
          ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 28 }}>
            <ChatAvatar name={clientName} theme={theme} size={68} />
            <Text style={{ color: theme.text, fontSize: 22, fontWeight: "800" }}>No messages yet</Text>
            <Text style={{ color: theme.muted, fontSize: 15, fontWeight: "500", textAlign: "center" }}>Write to {firstName || "them"} below. They&apos;ll see it in their app.</Text>
          </View>
          : <ChatList rows={rows} theme={theme} shortLinks={false} animateIds={animateIds} onRetry={() => undefined} />}
    </View>
    <ChatComposer
      value={draft}
      onChangeText={onDraft}
      onSend={() => { if (!sending) onSend() }}
      placeholder={sending ? "Sending…" : firstName ? `Message ${firstName}` : "Write a message"}
      theme={theme}
      // Keyboard up: the app lifts the screen by the keyboard less the phone's bottom bar, so keep that bar's height.
      // Keyboard down: the floating tab bar's space is already left under the screen.
      bottomInset={keyboardUp ? insets.bottom + 8 : 12}
      above={<>
        <ChannelPills value={channel} onChange={onChannel} theme={theme} />
        {channel === "EMAIL"
          ? <TextInput value={subject} onChangeText={onSubject} placeholder="Subject" placeholderTextColor={theme.muted}
            style={{ height: 44, borderRadius: 22, borderWidth: 1, borderColor: theme.line, backgroundColor: theme.surface, paddingHorizontal: 16, fontSize: 16, fontWeight: "600", color: theme.text }} />
          : null}
      </>}
    />
  </View>
}
