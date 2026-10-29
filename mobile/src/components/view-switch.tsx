import { useState } from "react"
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { Ionicons } from "@expo/vector-icons"
import { useAuth } from "@/src/context/auth-context"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"
import type { MobileRole } from "@/src/types/mobile"

// Owner "View as": see the teacher or member side of the app without signing out.

const VIEWS: { role: MobileRole; label: string }[] = [
  { role: "OWNER", label: "Owner" },
  { role: "TEACHER", label: "Teacher" },
  { role: "CLIENT", label: "Member" },
]

export function viewLabel(role: MobileRole | null | undefined) {
  return VIEWS.find((view) => view.role === role)?.label ?? "Owner"
}

function signInSummary(role: MobileRole) {
  return role === "TEACHER"
    ? "Use a teacher login at your studio. You'll see exactly what that teacher sees. Your owner login stays signed in."
    : "Use the member account you show people the app with. Anything you book or buy in this view is real and goes on that member's account. Your owner login stays signed in."
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : "We couldn't switch view. Please try again."
}

export function ViewSwitchSection() {
  const { user, canSwitchView, switchingView, switchView } = useAuth()
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  const [signInFor, setSignInFor] = useState<MobileRole | null>(null)

  if (!canSwitchView) return null
  const current = user?.role ?? "OWNER"

  async function choose(role: MobileRole) {
    if (role === current || switchingView) return
    try {
      const result = await switchView(role)
      if (result === "needs-sign-in") setSignInFor(role)
    } catch (error) {
      Alert.alert("Couldn't switch view", errorMessage(error))
    }
  }

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>Switch view</Text>
      <Text style={[styles.summary, { color: colors.textMuted }]}>
        See the app the way your teachers and members do, without signing out.
      </Text>
      <View style={styles.row}>
        {VIEWS.map((view) => {
          const selected = view.role === current
          return (
            <Pressable
              key={view.role}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`View as ${view.label.toLowerCase()}`}
              testID={`view-switch-${view.role.toLowerCase()}`}
              onPress={() => void choose(view.role)}
              style={[
                styles.option,
                selected
                  ? { backgroundColor: primary, borderColor: primary }
                  : { backgroundColor: colors.surface, borderColor: colors.borderMuted },
              ]}
            >
              {switchingView === view.role ? <ActivityIndicator size="small" color={primary} /> : null}
              <Text style={[styles.optionText, { color: selected ? "#ffffff" : colors.text }]}>{view.label}</Text>
            </Pressable>
          )
        })}
      </View>
      <ViewSignInModal role={signInFor} onClose={() => setSignInFor(null)} />
    </View>
  )
}

function ViewSignInModal({ role, onClose }: { role: MobileRole | null; onClose: () => void }) {
  const { switchView } = useAuth()
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const canSubmit = !busy && email.trim().length > 0 && password.length > 0

  function close() {
    setPassword("")
    setMessage(null)
    onClose()
  }

  async function submit() {
    if (!role || !canSubmit) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await switchView(role, { email, password })
      if (result === "switched") {
        setPassword("")
        onClose()
      } else {
        setMessage("Those details don't match an account at your studio.")
      }
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal visible={role !== null} animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <View style={[styles.sheet, { backgroundColor: colors.canvas }]}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              {role === "TEACHER" ? "Sign in to a teacher login" : "Sign in to a member account"}
            </Text>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Cancel">
              <Text style={[styles.cancel, { color: primary }]}>Cancel</Text>
            </Pressable>
          </View>
          {role ? <Text style={[styles.summary, { color: colors.textMuted }]}>{signInSummary(role)}</Text> : null}
          <Text style={[styles.label, { color: colors.textMuted }]}>Email</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            placeholder="name@example.com"
            placeholderTextColor={withOpacity(colors.textMuted, 0.7)}
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.borderMuted, color: colors.text }]}
          />
          <Text style={[styles.label, { color: colors.textMuted }]}>Password</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="password"
            placeholder="Password"
            placeholderTextColor={withOpacity(colors.textMuted, 0.7)}
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.borderMuted, color: colors.text }]}
          />
          {message ? <Text style={styles.error}>{message}</Text> : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => void submit()}
            disabled={!canSubmit}
            style={[styles.submit, { backgroundColor: primary, opacity: canSubmit ? 1 : 0.5 }]}
          >
            {busy ? <ActivityIndicator color="#ffffff" /> : null}
            <Text style={styles.submitText}>{busy ? "Switching..." : `Switch to ${viewLabel(role).toLowerCase()} view`}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** Shown on every screen while an owner is looking at another side of the app. */
export function ViewingAsBanner() {
  const { user, viewingAs, switchView } = useAuth()
  const insets = useSafeAreaInsets()
  const colors = getStudioThemeColors()
  const primary = getStudioPrimaryColor()
  if (!viewingAs) return null
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ")

  return (
    <View style={[styles.banner, { paddingTop: insets.top + 8, backgroundColor: colors.surface, borderBottomColor: colors.borderMuted }]}>
      <Ionicons name="eye" size={16} color={primary} />
      <View style={styles.bannerText}>
        <Text style={[styles.bannerTitle, { color: colors.text }]}>{viewLabel(viewingAs)} view</Text>
        {name ? <Text numberOfLines={1} style={[styles.bannerName, { color: colors.textMuted }]}>{name}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        testID="view-switch-back-to-owner"
        onPress={() => void switchView("OWNER")}
        style={[styles.bannerButton, { backgroundColor: primary }]}
      >
        <Text style={styles.bannerButtonText}>Back to owner</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 18, gap: 10 },
  title: { fontSize: 17, fontWeight: "700" },
  summary: { fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", gap: 8 },
  option: {
    flex: 1,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
  },
  optionText: { fontSize: 15, fontWeight: "600" },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.25)" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 36, gap: 10 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: "700" },
  cancel: { fontSize: 16, fontWeight: "600" },
  label: { fontSize: 13, marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  error: { color: "#dc2626", fontSize: 14 },
  submit: {
    marginTop: 8,
    borderRadius: 18,
    paddingVertical: 15,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  submitText: { color: "#ffffff", fontSize: 16, fontWeight: "700" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  bannerText: { flex: 1 },
  bannerTitle: { fontSize: 15, fontWeight: "700" },
  bannerName: { fontSize: 12 },
  bannerButton: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  bannerButtonText: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
})
