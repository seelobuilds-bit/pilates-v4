import { createContext, useContext, useEffect, useRef, useState } from "react"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import {
  ActivityIndicator,
  Animated,
  Easing,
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
  type TextInputProps,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { rgba, useMemberTheme, type MemberTheme } from "@/src/components/member/member-theme"
import { writeBrandCache } from "@/src/lib/brand-cache"
import { useKeyboardScroll } from "@/src/hooks/use-keyboard-scroll"
import { useAuth } from "@/src/context/auth-context"
import { mobileConfig } from "@/src/lib/config"
import { ApiError, mobileApi } from "@/src/lib/api"
import { validateRegistration } from "@/src/lib/registration"
import type { PublicStudioAppConfigResponse } from "@/src/types/mobile"
import { getStudioAppDisplayName, getStudioBrandingFoundation, setStudioRuntimeBrandingFoundation } from "@/src/lib/theme"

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
  const [forgotPassword, setForgotPassword] = useState(false)
  const theme = useMemberTheme()
  const insets = useSafeAreaInsets()
  const keyboardScroll = useKeyboardScroll()
  const appear = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.timing(appear, { toValue: 1, duration: 380, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start()
  }, [appear])
  const canSubmit = email.trim().length > 0 && password.length > 0 && studioSubdomain.trim().length > 0 && !submitting &&
    (!registration || (!!firstName.trim() && !!lastName.trim() && !!confirmation))
  const showSubdomainInput = mobileConfig.allowSubdomainOverride || !mobileConfig.studioSubdomain

  const studioLabel = publicConfig?.brandingFoundation.app.appDisplayName || getStudioAppDisplayName(mobileConfig.studioName)
  // The logo shows straight away when the phone remembers it, before the studio's details arrive.
  const logoUrl = publicConfig?.brandingFoundation.branding.logoUrl || getStudioBrandingFoundation()?.branding?.logoUrl || null
  const [logoFailed, setLogoFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!studioSubdomain.trim()) return
    const timer = setTimeout(() => {
      void mobileApi.publicStudioAppConfig(studioSubdomain.trim().toLowerCase()).then((config) => {
        if (cancelled || config.studio.subdomain !== studioSubdomain.trim().toLowerCase()) return
        setStudioRuntimeBrandingFoundation(config.brandingFoundation)
        writeBrandCache(config.brandingFoundation, config.studio.subdomain)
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
    const request = { firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim(), email: email.trim(), password, marketingEmailOptIn, marketingSmsOptIn }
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
    <View style={[styles.root, { backgroundColor: theme.canvas }]}>
      <LinearGradient pointerEvents="none" colors={[rgba(theme.brand, 0.24), rgba(theme.brand, 0.07), theme.canvas]} locations={[0, 0.45, 0.8]} style={StyleSheet.absoluteFill} />
      <KeyboardAvoidingView style={styles.keyboardWrap} behavior="padding" enabled={Platform.OS === "ios"}>
        <RevealFieldContext.Provider value={keyboardScroll.onFocusField}>
        <ScrollView
          ref={keyboardScroll.ref}
          onScroll={keyboardScroll.onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + 36, paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={[styles.container, { opacity: appear, transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }]}>
            <View style={styles.brandHeader}>
              {logoUrl && !logoFailed
                ? <Image source={{ uri: logoUrl }} contentFit="contain" style={styles.logo} accessibilityLabel={studioLabel} onError={() => setLogoFailed(true)} transition={0} />
                : <Text style={[styles.brandName, { color: theme.text }]}>{studioLabel}</Text>}
            </View>
            <View style={styles.brandCard}>
              <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{forgotPassword ? "Reset your password" : registration ? "Create your account" : "Sign in"}</Text>
              {!forgotPassword && <Text style={[styles.subtitle, { color: theme.muted }]}>{registration ? "Join and book without leaving the app." : "Use your existing account details."}</Text>}
            </View>
            {!mobileConfig.studioSubdomain ? (
              <Text style={[styles.warning, { color: theme.warn }]}>This build is missing a studio subdomain in its mobile config.</Text>
            ) : null}
            {mobileConfig.allowSubdomainOverride ? (
              <Text style={[styles.warning, { color: theme.warn }]}>Studio override is enabled for internal testing.</Text>
            ) : null}

            {forgotPassword ? (
              <ForgotPasswordCard
                initialEmail={email.trim()}
                studioSubdomain={studioSubdomain.trim().toLowerCase()}
                onBack={(typedEmail) => { if (typedEmail) setEmail(typedEmail); setForgotPassword(false); setError(null) }}
              />
            ) : (
            <View style={[styles.formCard, { backgroundColor: theme.surface }]}>
              {registration && <>
                <View style={styles.nameRow}>
                  <Field theme={theme} label="First name" style={styles.nameField} accessibilityLabel="First name" autoComplete="given-name" value={firstName} onChangeText={setFirstName} editable={!submitting} placeholder="First" />
                  <Field theme={theme} label="Last name" style={styles.nameField} accessibilityLabel="Last name" autoComplete="family-name" value={lastName} onChangeText={setLastName} editable={!submitting} placeholder="Last" />
                </View>
              </>}
              {showSubdomainInput ? (
                <Field theme={theme} label="Studio subdomain" autoCapitalize="none" autoCorrect={false} placeholder="your-studio" value={studioSubdomain} onChangeText={setStudioSubdomain} />
              ) : null}

              <Field theme={theme} label="Email" accessibilityLabel="Email" autoComplete="email" editable={!submitting} autoCapitalize="none" keyboardType="email-address"
                placeholder="you@example.com" value={email} onChangeText={setEmail} />

              {registration && <Field theme={theme} label="Phone (optional)" accessibilityLabel="Phone (optional)" autoComplete="tel" keyboardType="phone-pad" value={phone} onChangeText={setPhone} editable={!submitting} placeholder="+353 ..." />}

              <View style={styles.fieldGroup}>
                <Field theme={theme} label="Password" accessibilityLabel="Password" autoComplete={registration ? "new-password" : "current-password"} editable={!submitting}
                  secureTextEntry placeholder="Your password" value={password} onChangeText={setPassword} onSubmitEditing={() => { if (!registration) void handleLogin() }} />
                {!registration && (
                  <Pressable accessibilityRole="button" disabled={submitting} onPress={() => { setForgotPassword(true); setError(null) }} style={styles.forgotLink}>
                    <Text style={[styles.forgotText, { color: theme.deep }]}>Forgot password?</Text>
                  </Pressable>
                )}
              </View>

              {registration && <>
                <Field theme={theme} label="Confirm password" accessibilityLabel="Confirm password" autoComplete="new-password" secureTextEntry value={confirmation} onChangeText={setConfirmation} editable={!submitting} placeholder="Repeat password" />
                <View style={styles.nameRow}><Text style={[styles.consentLabel, { color: theme.text }]}>Email me studio news and offers</Text><Switch accessibilityLabel="Email me studio news and offers" value={marketingEmailOptIn} onValueChange={setMarketingEmailOptIn} disabled={submitting} trackColor={{ true: theme.brand }} /></View>
                <View style={styles.nameRow}><Text style={[styles.consentLabel, { color: theme.text }]}>Text me studio news and offers</Text><Switch accessibilityLabel="Text me studio news and offers" value={marketingSmsOptIn} onValueChange={setMarketingSmsOptIn} disabled={submitting} trackColor={{ true: theme.brand }} /></View>
                <Text style={[styles.legalText, { color: theme.muted, textAlign: "left" }]}>You can switch these off now, or unsubscribe any time.</Text>
              </>}

              {error ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

              <PrimaryButton theme={theme} onPress={handleLogin} disabled={!canSubmit} busy={submitting}
                title={submitting ? (registration ? "Creating account..." : "Signing in...") : (registration ? "Create account" : "Sign in")} />
              {registration && <View style={styles.legal}>
                <Text style={[styles.legalText, { color: theme.muted }]}>By creating an account, you agree to the studio policies.</Text>
                <View style={styles.legalLinks}>
                  <Pressable accessibilityRole="link" style={styles.linkTarget} onPress={() => void openPolicy(publicConfig?.brandingFoundation.app.termsUrl || `${mobileConfig.apiBaseUrl}/terms-of-service`)}><Text style={{ color: theme.deep, fontWeight: "600" }}>Terms</Text></Pressable>
                  <Pressable accessibilityRole="link" style={styles.linkTarget} onPress={() => void openPolicy(publicConfig?.brandingFoundation.app.privacyPolicyUrl || `${mobileConfig.apiBaseUrl}/privacy-policy`)}><Text style={{ color: theme.deep, fontWeight: "600" }}>Privacy policy</Text></Pressable>
                </View>
              </View>}
              <Pressable accessibilityRole="button" disabled={submitting} onPress={() => { setRegistration(!registration); setError(null) }} style={styles.modeButton}>
                <Text style={[styles.modeText, { color: theme.deep }]}>{registration ? "Already have an account? Sign in" : "New here? Create an account"}</Text>
              </Pressable>
            </View>
            )}
          </Animated.View>
        </ScrollView>
        </RevealFieldContext.Provider>
      </KeyboardAvoidingView>
      {/* Keeps the phone's clock readable when the form scrolls under it. */}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: rgba(theme.canvas, 0.94) }} />
    </View>
  )
}

/** Moving between boxes while the keyboard is open keeps the new box in view. */
const RevealFieldContext = createContext<() => void>(() => undefined)

/** A labelled text box in the studio's look, with a clear edge in the studio colour while typing. */
function Field({ theme, label, style, ...input }: TextInputProps & { theme: MemberTheme; label: string }) {
  const [focused, setFocused] = useState(false)
  const reveal = useContext(RevealFieldContext)
  return (
    <View style={[styles.fieldGroup, style]}>
      <Text style={[styles.fieldLabel, { color: theme.muted }]}>{label}</Text>
      <TextInput
        placeholderTextColor={rgba(theme.text, 0.42)}
        {...input}
        onFocus={(event) => { setFocused(true); reveal(); input.onFocus?.(event) }}
        onBlur={(event) => { setFocused(false); input.onBlur?.(event) }}
        style={[styles.input, { color: theme.text, backgroundColor: theme.chip, borderColor: focused ? theme.deep : "transparent" }]}
      />
    </View>
  )
}

function PrimaryButton({ theme, title, onPress, disabled, busy }: { theme: MemberTheme; title: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled, busy: !!busy }} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.button, { backgroundColor: theme.brand, opacity: disabled && !busy ? 0.45 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      {busy ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <ActivityIndicator color={theme.onBrand} />
        <Text style={[styles.buttonText, { color: theme.onBrand }]}>{title}</Text>
      </View> : <Text style={[styles.buttonText, { color: theme.onBrand }]}>{title}</Text>}
    </Pressable>
  )
}

// Members only: sends the same reset email as the studio website, and never says whether the email has an account.
function ForgotPasswordCard({ initialEmail, studioSubdomain, onBack }: { initialEmail: string; studioSubdomain: string; onBack: (email: string) => void }) {
  const [email, setEmail] = useState(initialEmail)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const theme = useMemberTheme()
  const canSend = email.trim().length > 0 && studioSubdomain.length > 0 && !sending

  async function handleSend() {
    if (!canSend) return
    if (!email.includes("@")) { setError("Enter a valid email address."); return }
    setSending(true)
    setError(null)
    try {
      await mobileApi.requestPasswordReset({ email: email.trim(), studioSubdomain })
      setSent(true)
    } catch (err) {
      // A 429 carries a plain "try again later" message from the server; anything else gets a generic retry line.
      setError(err instanceof ApiError && err.status === 429 ? err.message : "Something went wrong. Please try again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <View style={[styles.formCard, { backgroundColor: theme.surface }]}>
      {sent ? (
        <View style={{ gap: 10, alignItems: "center" }}>
          <View style={[styles.sentIcon, { backgroundColor: theme.soft }]}><Text style={{ color: theme.deep, fontSize: 24, fontWeight: "800" }}>✓</Text></View>
          <Text accessibilityLiveRegion="polite" style={[styles.subtitle, { color: theme.muted }]}>{"If that email has an account, we've sent a link to reset your password. Check your inbox and spam folder."}</Text>
        </View>
      ) : (
        <>
          <Text style={[styles.subtitle, { color: theme.muted }]}>{"Enter your email and we'll send you a link to set a new password."}</Text>
          <Field
            theme={theme}
            label="Email"
            accessibilityLabel="Email"
            autoComplete="email"
            autoCapitalize="none"
            keyboardType="email-address"
            editable={!sending}
            placeholder="you@example.com"
            value={email}
            onChangeText={setEmail}
            onSubmitEditing={() => void handleSend()}
          />
          {error ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}
          <PrimaryButton theme={theme} onPress={() => void handleSend()} disabled={!canSend} busy={sending} title={sending ? "Sending..." : "Send reset link"} />
        </>
      )}
      <Pressable accessibilityRole="button" disabled={sending} onPress={() => onBack(email.trim())} style={styles.modeButton}>
        <Text style={[styles.modeText, { color: theme.deep }]}>Back to sign in</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  keyboardWrap: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: "center" },
  container: { paddingHorizontal: 22, gap: 18, width: "100%", maxWidth: 480, alignSelf: "center" },
  brandHeader: { alignItems: "center", justifyContent: "center", minHeight: 96 },
  brandCard: { alignItems: "center", gap: 6, paddingBottom: 4 },
  title: { fontSize: 34, fontWeight: "800", letterSpacing: -1.2, textAlign: "center" },
  subtitle: { textAlign: "center", fontSize: 16, fontWeight: "500", lineHeight: 22 },
  formCard: {
    borderRadius: 30, padding: 22, gap: 16,
    shadowColor: "#000000", shadowOpacity: 0.08, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 4,
  },
  fieldGroup: { gap: 7 },
  fieldLabel: { fontSize: 13, fontWeight: "700", letterSpacing: 0.2 },
  warning: { fontSize: 13, fontWeight: "600", textAlign: "center" },
  input: { minHeight: 56, borderWidth: 2, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, fontSize: 17 },
  button: { marginTop: 4, minHeight: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", paddingHorizontal: 20,
    shadowColor: "#000000", shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  buttonText: { fontSize: 18, fontWeight: "800", letterSpacing: -0.3 },
  error: { fontSize: 15, fontWeight: "600", lineHeight: 20 },
  logo: { width: 220, height: 92 },
  brandName: { fontSize: 32, fontWeight: "800", letterSpacing: -1.1, textAlign: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  nameField: { flex: 1 },
  consentLabel: { flex: 1, fontSize: 15, fontWeight: "500" },
  legal: { gap: 8 },
  legalText: { fontSize: 13, textAlign: "center", lineHeight: 18 },
  legalLinks: { flexDirection: "row", justifyContent: "center", gap: 12 },
  linkTarget: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  modeButton: { minHeight: 48, justifyContent: "center" },
  modeText: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  forgotLink: { alignSelf: "flex-end", minHeight: 44, justifyContent: "center", paddingLeft: 12 },
  forgotText: { fontSize: 15, fontWeight: "700" },
  sentIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
})
