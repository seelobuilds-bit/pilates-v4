import { useEffect, useState } from "react"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  Switch,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { useAuth } from "@/src/context/auth-context"
import { mobileConfig } from "@/src/lib/config"
import { mobileApi } from "@/src/lib/api"
import { validateRegistration } from "@/src/lib/registration"
import type { PublicStudioAppConfigResponse } from "@/src/types/mobile"
import { getStudioAppDisplayName, getStudioPrimaryColor, getStudioThemeColors, mobileTheme, setStudioRuntimeBrandingFoundation, withOpacity } from "@/src/lib/theme"

export default function LoginScreen() {
  const { signIn, register } = useAuth()
  const [registration, setRegistration] = useState(false)
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [phone, setPhone] = useState("")
  const [confirmation, setConfirmation] = useState("")
  // Marketing opt-ins start switched on at sign-up; the member can switch either off before creating the account.
  // SMS only counts (and only shows as on) once a phone number is entered.
  const [marketingEmailOptIn, setMarketingEmailOptIn] = useState(true)
  const [marketingSmsOptIn, setMarketingSmsOptIn] = useState(true)
  const [publicConfig, setPublicConfig] = useState<PublicStudioAppConfigResponse | null>(null)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [studioSubdomain, setStudioSubdomain] = useState(mobileConfig.studioSubdomain)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const themeColors = getStudioThemeColors()
  const primaryColor = getStudioPrimaryColor()
  const canSubmit = email.trim().length > 0 && password.length > 0 && studioSubdomain.trim().length > 0 && !submitting &&
    (!registration || (!!firstName.trim() && !!lastName.trim() && !!confirmation))
  const showSubdomainInput = mobileConfig.allowSubdomainOverride || !mobileConfig.studioSubdomain

  const studioLabel = publicConfig?.brandingFoundation.app.appDisplayName || getStudioAppDisplayName(mobileConfig.studioName)

  useEffect(() => {
    let cancelled = false
    if (!studioSubdomain.trim()) return
    const timer = setTimeout(() => {
      void mobileApi.publicStudioAppConfig(studioSubdomain.trim().toLowerCase()).then((config) => {
        if (cancelled || config.studio.subdomain !== studioSubdomain.trim().toLowerCase()) return
        setStudioRuntimeBrandingFoundation(config.brandingFoundation)
        setPublicConfig(config)
      }).catch(() => { /* Build-time studio branding remains available offline. */ })
    }, showSubdomainInput ? 400 : 0)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [showSubdomainInput, studioSubdomain])

  async function openPolicy(url: string) {
    try { await Linking.openURL(url) } catch { setError("This link could not be opened. Please try again.") }
  }

  async function handleLogin() {
    if (!canSubmit) return
    const request = { firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim(), email: email.trim(), password, marketingEmailOptIn, marketingSmsOptIn: !!phone.trim() && marketingSmsOptIn }
    if (registration) {
      const validationError = validateRegistration(request, confirmation)
      if (validationError) { setError(validationError); return }
    }
    setSubmitting(true)
    setError(null)
    try {
      if (registration) await register(request, studioSubdomain.trim().toLowerCase())
      else await signIn(email.trim(), password, studioSubdomain.trim().toLowerCase())
    } catch (err) {
      const message = err instanceof Error ? err.message : "Login failed"
      setError(message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SafeAreaView edges={["left", "right", "bottom"]} style={[styles.root, { backgroundColor: themeColors.canvas }]}>
      <KeyboardAvoidingView
        style={styles.keyboardWrap}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.container}>
            <LinearGradient colors={[withOpacity(primaryColor, 0.08), themeColors.canvas]} style={styles.brandHeader}>
              {publicConfig?.brandingFoundation.branding.logoUrl ? <Image source={{ uri: publicConfig.brandingFoundation.branding.logoUrl }} contentFit="contain" style={styles.logo} accessibilityLabel={studioLabel} /> : <Text style={[styles.brandName, { color: themeColors.text }]}>{studioLabel}</Text>}
            </LinearGradient>
            <View style={styles.brandCard}>
              <Text accessibilityRole="header" style={[styles.title, { color: themeColors.text }]}>{registration ? "Create your account" : "Sign in"}</Text>
              <Text style={[styles.subtitle, { color: themeColors.textMuted }]}>{registration ? "Join and book without leaving the app." : "Use your existing account details."}</Text>
            </View>
            {!mobileConfig.studioSubdomain ? (
              <Text style={styles.warning}>This build is missing a studio subdomain in its mobile config.</Text>
            ) : null}
            {mobileConfig.allowSubdomainOverride ? (
              <Text style={styles.warning}>Studio override is enabled for internal testing.</Text>
            ) : null}

            <View style={[styles.formCard, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
              {registration && <>
                <View style={styles.nameRow}>
                  <View style={styles.nameField}><Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>First name</Text><TextInput accessibilityLabel="First name" autoComplete="given-name" value={firstName} onChangeText={setFirstName} editable={!submitting} placeholder="First" placeholderTextColor={themeColors.textSubtle} style={[styles.input, { color: themeColors.text, borderColor: themeColors.border }]} /></View>
                  <View style={styles.nameField}><Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Last name</Text><TextInput accessibilityLabel="Last name" autoComplete="family-name" value={lastName} onChangeText={setLastName} editable={!submitting} placeholder="Last" placeholderTextColor={themeColors.textSubtle} style={[styles.input, { color: themeColors.text, borderColor: themeColors.border }]} /></View>
                </View>
              </>}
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
                  accessibilityLabel="Email"
                  autoComplete="email"
                  editable={!submitting}
                  placeholderTextColor={themeColors.textSubtle}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="you@example.com"
                  value={email}
                  onChangeText={setEmail}
                  style={[styles.input, { borderColor: themeColors.borderMuted, color: themeColors.text, backgroundColor: themeColors.surface }]}
                />
              </View>

              {registration && <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Phone (optional)</Text>
                <TextInput accessibilityLabel="Phone (optional)" autoComplete="tel" keyboardType="phone-pad" value={phone} onChangeText={setPhone} editable={!submitting} placeholder="+353 ..." placeholderTextColor={themeColors.textSubtle} style={[styles.input, { color: themeColors.text, borderColor: themeColors.border }]} />
              </View>}

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Password</Text>
                <TextInput
                  accessibilityLabel="Password"
                  autoComplete={registration ? "new-password" : "current-password"}
                  editable={!submitting}
                  placeholderTextColor={themeColors.textSubtle}
                  secureTextEntry
                  placeholder="Your password"
                  value={password}
                  onChangeText={setPassword}
                  style={[styles.input, { borderColor: themeColors.borderMuted, color: themeColors.text, backgroundColor: themeColors.surface }]}
                />
              </View>

              {registration && <>
                <View style={styles.fieldGroup}><Text style={[styles.fieldLabel, { color: themeColors.textMuted }]}>Confirm password</Text><TextInput accessibilityLabel="Confirm password" autoComplete="new-password" secureTextEntry value={confirmation} onChangeText={setConfirmation} editable={!submitting} placeholder="Repeat password" placeholderTextColor={themeColors.textSubtle} style={[styles.input, { color: themeColors.text, borderColor: themeColors.border }]} /></View>
                <View style={styles.nameRow}><Text style={[styles.consentLabel, { color: themeColors.text }]}>Email me studio news and offers</Text><Switch accessibilityLabel="Email me studio news and offers" value={marketingEmailOptIn} onValueChange={setMarketingEmailOptIn} disabled={submitting} trackColor={{ true: primaryColor }} /></View>
                <View style={styles.nameRow}><Text style={[styles.consentLabel, { color: themeColors.text }]}>Text me studio news and offers</Text><Switch accessibilityLabel="Text me studio news and offers" value={!!phone.trim() && marketingSmsOptIn} onValueChange={setMarketingSmsOptIn} disabled={submitting || !phone.trim()} trackColor={{ true: primaryColor }} /></View>
                <Text style={[styles.legalText, { color: themeColors.textMuted, textAlign: "left" }]}>You can switch these off now, or unsubscribe any time.</Text>
              </>}

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable accessibilityRole="button" onPress={handleLogin} disabled={!canSubmit} style={[styles.button, { backgroundColor: primaryColor }, !canSubmit && styles.buttonDisabled]}>
                <Text style={styles.buttonText}>{submitting ? (registration ? "Creating account..." : "Signing in...") : (registration ? "Create account" : "Sign in")}</Text>
              </Pressable>
              {registration && <View style={styles.legal}>
                <Text style={[styles.legalText, { color: themeColors.textMuted }]}>By creating an account, you agree to the studio policies.</Text>
                <View style={styles.legalLinks}>
                  <Pressable accessibilityRole="link" onPress={() => void openPolicy(publicConfig?.brandingFoundation.app.termsUrl || `${mobileConfig.apiBaseUrl}/terms-of-service`)}><Text style={{ color: primaryColor }}>Terms</Text></Pressable>
                  <Pressable accessibilityRole="link" onPress={() => void openPolicy(publicConfig?.brandingFoundation.app.privacyPolicyUrl || `${mobileConfig.apiBaseUrl}/privacy-policy`)}><Text style={{ color: primaryColor }}>Privacy policy</Text></Pressable>
                </View>
              </View>}
              <Pressable accessibilityRole="button" disabled={submitting} onPress={() => { setRegistration(!registration); setError(null) }} style={styles.modeButton}>
                <Text style={[styles.modeText, { color: primaryColor }]}>{registration ? "Already have an account? Sign in" : "New here? Create an account"}</Text>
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
    paddingHorizontal: 24,
    paddingBottom: 40,
    gap: 14,
  },
  brandCard: {
    alignItems: "center",
    paddingBottom: 10,
    gap: 8,
  },
  brandHeader: { height: 140, marginHorizontal: -24, alignItems: "center", justifyContent: "flex-end" },
  kicker: {
    textTransform: "uppercase",
    letterSpacing: 0.8,
    fontSize: 11,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    textAlign: "center",
  },
  subtitle: {
    textAlign: "center",
    fontSize: 16,
  },
  formCard: {
    borderRadius: 24,
    padding: 24,
    gap: 16,
    boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  warning: {
    color: "#b45309",
    fontSize: 13,
  },
  input: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    fontSize: 16,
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
  logo: { width: 150, height: 64, marginBottom: 16 },
  brandName: { fontSize: 26, fontWeight: "700", marginBottom: 16, textAlign: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  nameField: { flex: 1, gap: 6 },
  consentLabel: { flex: 1, fontSize: 14 },
  legal: { gap: 12 },
  legalText: { fontSize: 12, textAlign: "center" },
  legalLinks: { flexDirection: "row", justifyContent: "center", gap: 24 },
  modeButton: { paddingVertical: 12 },
  modeText: { fontSize: 16, fontWeight: "600", textAlign: "center" },
})
