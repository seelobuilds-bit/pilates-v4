import { useMemo, useState } from "react"
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { mobileConfig } from "@/src/lib/config"
import { getStudioAppDisplayName, getStudioPrimaryColor, getStudioThemeColors, mobileTheme, withOpacity } from "@/src/lib/theme"

export default function LoginScreen() {
  const { signIn } = useAuth()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [studioSubdomain, setStudioSubdomain] = useState(mobileConfig.studioSubdomain)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const themeColors = getStudioThemeColors()
  const primaryColor = getStudioPrimaryColor()
  const canSubmit = email.trim().length > 0 && password.length > 0 && studioSubdomain.trim().length > 0 && !submitting
  const showSubdomainInput = mobileConfig.allowSubdomainOverride || !mobileConfig.studioSubdomain

  const studioLabel = useMemo(() => {
    if (mobileConfig.studioName && studioSubdomain) {
      return `${getStudioAppDisplayName(mobileConfig.studioName)} (${studioSubdomain})`
    }
    return getStudioAppDisplayName(mobileConfig.studioName)
  }, [studioSubdomain])

  async function handleLogin() {
    setSubmitting(true)
    setError(null)
    try {
      await signIn(email.trim(), password, studioSubdomain.trim().toLowerCase())
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed"
      setError(message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: themeColors.canvas }]}>
      <KeyboardAvoidingView
        style={styles.keyboardWrap}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.container}>
            <View
              style={[
                styles.brandCard,
                {
                  borderColor: withOpacity(primaryColor, 0.32),
                  backgroundColor: withOpacity(primaryColor, 0.1),
                },
              ]}
            >
              <Text style={[styles.kicker, { color: themeColors.textSubtle }]}>CURRENT Mobile</Text>
              <Text style={[styles.title, { color: themeColors.text }]}>Sign in to {studioLabel}</Text>
              <Text style={[styles.subtitle, { color: themeColors.textMuted }]}>Use the same login you use on the web.</Text>
            </View>
            {!mobileConfig.studioSubdomain ? (
              <Text style={styles.warning}>This build is missing a studio subdomain in its mobile config.</Text>
            ) : null}
            {mobileConfig.allowSubdomainOverride ? (
              <Text style={styles.warning}>Studio override is enabled for internal testing.</Text>
            ) : null}

            <View style={[styles.formCard, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
              {showSubdomainInput ? (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Studio subdomain</Text>
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                  placeholder="your-studio"
                  value={studioSubdomain}
                  onChangeText={setStudioSubdomain}
                  style={[styles.input, { borderColor: themeColors.borderMuted, color: themeColors.text, backgroundColor: themeColors.surface }]}
                />
              </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Email</Text>
                <TextInput
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="you@example.com"
                  value={email}
                  onChangeText={setEmail}
                  style={[styles.input, { borderColor: themeColors.borderMuted, color: themeColors.text, backgroundColor: themeColors.surface }]}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Password</Text>
                <TextInput
                  secureTextEntry
                  placeholder="Your password"
                  value={password}
                  onChangeText={setPassword}
                  style={[styles.input, { borderColor: themeColors.borderMuted, color: themeColors.text, backgroundColor: themeColors.surface }]}
                />
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable onPress={handleLogin} disabled={!canSubmit} style={[styles.button, { backgroundColor: primaryColor }, !canSubmit && styles.buttonDisabled]}>
                <Text style={styles.buttonText}>{submitting ? "Signing in..." : "Sign in"}</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  keyboardWrap: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  container: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 24,
    gap: 14,
  },
  brandCard: {
    borderRadius: mobileTheme.radius.xl,
    borderWidth: 1,
    padding: 16,
    gap: 6,
  },
  kicker: {
    textTransform: "uppercase",
    letterSpacing: 0.8,
    fontSize: 11,
  },
  title: {
    fontSize: 26,
    fontWeight: "700",
  },
  subtitle: {
  },
  formCard: {
    borderRadius: mobileTheme.radius.xl,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  warning: {
    color: "#b45309",
    fontSize: 13,
  },
  input: {
    borderWidth: 1,
    borderRadius: mobileTheme.radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  button: {
    marginTop: 4,
    borderRadius: mobileTheme.radius.lg,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: "white",
    fontWeight: "700",
  },
  error: {
    color: "#dc2626",
  },
})
