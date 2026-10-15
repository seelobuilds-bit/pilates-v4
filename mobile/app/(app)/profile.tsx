import { StudioHero } from "@/src/components/studio-hero"
import { completeAccountDeletion } from "@/src/lib/account-deletion"
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { getStudioPrimaryColor, mobileTheme, setStudioRuntimePrimaryColor, withOpacity } from "@/src/lib/theme"
import type { MobileClientPlan, MobilePushCategory } from "@/src/types/mobile"
import { planCadenceLabel, planCancellationText, planCreditLabel } from "@/src/lib/client-plans"
import { PaymentMethods } from "@/src/components/payment-methods"
import { ClientPersonalNotes } from "@/src/components/client-personal-notes"

const PUSH_CATEGORY_OPTIONS: {
  key: MobilePushCategory
  label: string
  description: string
}[] = [
  { key: "INBOX", label: "Inbox", description: "New inbound and outbound message alerts" },
  { key: "BOOKINGS", label: "Bookings", description: "New, reactivated, and cancelled class bookings" },
  { key: "SYSTEM", label: "System", description: "Operational updates and push tests" },
]

const BRAND_SWATCHES = ["#2563eb", "#0ea5e9", "#16a34a", "#7c3aed", "#e11d48", "#f97316", "#0f766e", "#111827"]

function normalizeHexColor(value: string) {
  const candidate = value.trim().toLowerCase()
  if (!/^#[0-9a-f]{6}$/.test(candidate)) {
    return null
  }
  return candidate
}

function formatPlanPrice(amount?: number | null, currency?: string | null) {
  if (typeof amount !== "number") return null
  const normalizedCurrency = String(currency || "USD").trim().toUpperCase()
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: normalizedCurrency,
    minimumFractionDigits: Math.abs(amount % 1) > 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount)
}

export default function ProfileScreen() {
  const {
    user,
    bootstrap,
    token,
    pushEnabled,
    pushCategories,
    updatePushEnabled,
    updatePushCategoryPreference,
    refreshBootstrap,
    signOut,
  } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [openingExternalLink, setOpeningExternalLink] = useState<string | null>(null)
  const [sendingTestPush, setSendingTestPush] = useState(false)
  const [updatingPushPreference, setUpdatingPushPreference] = useState(false)
  const [updatingPushCategory, setUpdatingPushCategory] = useState<MobilePushCategory | null>(null)
  const [pushStatusLoading, setPushStatusLoading] = useState(false)
  const [brandColorInput, setBrandColorInput] = useState(primaryColor)
  const [updatingBrandColor, setUpdatingBrandColor] = useState(false)
  const [loadingClientPlans, setLoadingClientPlans] = useState(false)
  const [clientPlans, setClientPlans] = useState<MobileClientPlan[]>([])
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null)
  const [pushStatus, setPushStatus] = useState<{
    totalCount: number
    enabledCount: number
    disabledCount: number
    latestSeenAt: string | null
    notificationCategories: MobilePushCategory[]
  } | null>(null)

  const subdomain = useMemo(
    () => (bootstrap?.studio?.subdomain || user?.studio?.subdomain || mobileConfig.studioSubdomain || "").trim().toLowerCase(),
    [bootstrap?.studio?.subdomain, user?.studio?.subdomain]
  )

  const accountDeletionUrl = useMemo(() => {
    if (bootstrap?.links?.accountDeletionUrl) return bootstrap.links.accountDeletionUrl
    if (!subdomain) return null
    const base = mobileConfig.apiBaseUrl.replace(/\/$/, "")
    return `${base}/${subdomain}/account?source=mobile&intent=deletion-request`
  }, [bootstrap?.links?.accountDeletionUrl, subdomain])

  const supportLinks = useMemo(() => {
    const app = bootstrap?.brandingFoundation?.app
    return [
      app?.supportEmail
        ? { id: "support-email", label: "Email support", url: `mailto:${app.supportEmail}` }
        : null,
      app?.supportUrl
        ? { id: "support-url", label: "Support centre", url: app.supportUrl }
        : null,
      app?.privacyPolicyUrl
        ? { id: "privacy-url", label: "Privacy policy", url: app.privacyPolicyUrl }
        : null,
      app?.termsUrl
        ? { id: "terms-url", label: "Terms of service", url: app.termsUrl }
        : null,
    ].filter((item): item is { id: string; label: string; url: string } => Boolean(item?.url))
  }, [bootstrap?.brandingFoundation?.app])

  const loadPushStatus = useCallback(async () => {
    if (!token) {
      setPushStatus(null)
      return
    }

    setPushStatusLoading(true)
    try {
      const response = await mobileApi.pushStatus(token)
      setPushStatus(response.push)
    } catch {
      setPushStatus(null)
    } finally {
      setPushStatusLoading(false)
    }
  }, [token])

  useEffect(() => {
    void loadPushStatus()
  }, [loadPushStatus])

  const loadClientPlans = useCallback(async () => {
    if (!token || user?.role !== "CLIENT") {
      setClientPlans([])
      return
    }

    setLoadingClientPlans(true)
    try {
      const response = await mobileApi.clientPlans(token)
      setClientPlans(response.plans)
    } catch {
      setClientPlans([])
    } finally {
      setLoadingClientPlans(false)
    }
  }, [token, user?.role])

  useEffect(() => {
    void loadClientPlans()
  }, [loadClientPlans])

  const handleAccountDeletion = async () => {
    if (user?.role === "CLIENT") {
      if (!token || deletingAccount) return
      Alert.alert("Delete your account?", "This permanently deletes your account and personal profile, stops active renewals and signs you out. Records required for legal or financial obligations may be retained. This cannot be undone.", [
        { text: "Keep account", style: "cancel" },
        { text: "Delete account", style: "destructive", onPress: () => {
          setDeletingAccount(true)
          void completeAccountDeletion(() => mobileApi.deleteAccount(token), signOut)
            .catch(error => Alert.alert("Deletion could not be completed", error instanceof Error ? error.message : "Please try again."))
            .finally(() => setDeletingAccount(false))
        } },
      ])
      return
    }
    if (!accountDeletionUrl) {
      Alert.alert("Studio missing", "Studio subdomain is required to open account deletion settings.")
      return
    }

    setDeletingAccount(true)
    try {
      await Linking.openURL(accountDeletionUrl)
    } catch {
      Alert.alert("Could not open link", "Please try again in a moment.")
    } finally {
      setDeletingAccount(false)
    }
  }

  const handleOpenExternalLink = async (id: string, url: string) => {
    setOpeningExternalLink(id)
    try {
      await Linking.openURL(url)
    } catch {
      Alert.alert("Could not open link", "Please try again in a moment.")
    } finally {
      setOpeningExternalLink(null)
    }
  }

  const handleTestPush = async () => {
    if (!token) {
      Alert.alert("Session expired", "Please sign in again to run a push test.")
      return
    }

    setSendingTestPush(true)
    try {
      const result = await mobileApi.sendPushTest(token)
      if (result.sent > 0) {
        Alert.alert("Push sent", `Delivered ${result.sent} test notification(s).`)
      } else {
        Alert.alert(
          "No active push device",
          "No enabled push token was found for this account on this studio. Re-open the app on a physical device and allow notifications."
        )
      }
      await loadPushStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to send push test"
      Alert.alert("Push test failed", message)
    } finally {
      setSendingTestPush(false)
    }
  }

  const handleTogglePushPreference = async () => {
    setUpdatingPushPreference(true)
    try {
      await updatePushEnabled(!pushEnabled)
      await loadPushStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update push setting"
      Alert.alert("Push setting failed", message)
    } finally {
      setUpdatingPushPreference(false)
    }
  }

  const handleTogglePushCategory = async (category: MobilePushCategory, next: boolean) => {
    setUpdatingPushCategory(category)
    try {
      await updatePushCategoryPreference(category, next)
      await loadPushStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update notification category"
      Alert.alert("Category update failed", message)
    } finally {
      setUpdatingPushCategory(null)
    }
  }

  const serverCategories = pushStatus?.notificationCategories || []
  const displayName = `${user?.firstName || ""} ${user?.lastName || ""}`.trim() || "Unknown User"
  const studioName = bootstrap?.studio?.name || user?.studio?.name || mobileConfig.studioName
  const isOwner = user?.role === "OWNER"
  const isClient = user?.role === "CLIENT"
  const storedStudioColor = bootstrap?.studio?.primaryColor || user?.studio?.primaryColor || null

  useEffect(() => {
    const normalized = normalizeHexColor(storedStudioColor || "")
    if (normalized) {
      setBrandColorInput(normalized)
      return
    }
    setBrandColorInput(getStudioPrimaryColor())
  }, [storedStudioColor])

  const handleSaveBrandColor = async () => {
    if (!token) {
      Alert.alert("Session expired", "Please sign in again.")
      return
    }

    const normalized = normalizeHexColor(brandColorInput)
    if (!normalized) {
      Alert.alert("Invalid color", "Use a hex color like #2563eb")
      return
    }

    setUpdatingBrandColor(true)
    try {
      const response = await mobileApi.updateStudioBranding(token, normalized)
      setStudioRuntimePrimaryColor(response.studio.primaryColor || normalized)
      await refreshBootstrap()
      Alert.alert("Saved", "App accent color updated for this studio.")
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update studio color"
      Alert.alert("Could not save color", message)
    } finally {
      setUpdatingBrandColor(false)
    }
  }

  const handleCancelClientPlan = async (plan: MobileClientPlan) => {
    if (!token) {
      Alert.alert("Session expired", "Please sign in again.")
      return
    }

    Alert.alert(
      "Cancel plan?",
      planCancellationText(plan),
      [
        { text: "Keep plan", style: "cancel" },
        {
          text: "Cancel plan",
          style: "destructive",
          onPress: () => {
            setCancellingPlanId(plan.id)
            void mobileApi.cancelClientPlan(token, plan.id)
              .then(async (response) => {
                Alert.alert("Plan updated", response.message)
                await Promise.all([loadClientPlans(), refreshBootstrap()])
              })
              .catch((error) => {
                const message = error instanceof Error ? error.message : "Failed to cancel class plan"
                Alert.alert("Could not cancel", message)
              })
              .finally(() => {
                setCancellingPlanId(null)
              })
          },
        },
      ]
    )
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <StudioHero eyebrow="Profile" title={displayName} summary={studioName} />

      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Your details</Text>
        <Text style={styles.row}>Name: {displayName}</Text>
        <Text style={styles.row}>Email: {user?.email || "-"}</Text>
        {!isClient && <Text style={styles.row}>Role: {user?.role || "-"}</Text>}
        {isClient ? <Text style={styles.row}>Credits: {bootstrap?.metrics?.availableCredits ?? user?.credits ?? 0}</Text> : null}
        {isClient ? <Text style={styles.row}>Active Class Plans: {bootstrap?.metrics?.activeClassPlans ?? 0}</Text> : null}
      </View>

      {isClient && <PaymentMethods />}
      {isClient && token ? <ClientPersonalNotes key={user.id} token={token} /> : null}
      {isClient ? (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Class plans</Text>
          <Text style={styles.row}>Manage renewals and see how each plan works.</Text>
          {loadingClientPlans ? <Text style={styles.row}>Loading class plans...</Text> : null}
          {!loadingClientPlans && clientPlans.length === 0 ? (
            <Text style={styles.row}>No recurring plans yet.</Text>
          ) : null}
          {clientPlans.map((plan) => {
            const priceLabel = formatPlanPrice(plan.pricePerCycle, plan.currency || bootstrap?.studio?.currency || user?.studio?.currency || null)
            return (
              <View
                key={plan.id}
                style={[
                  styles.planCard,
                  plan.status === "active"
                    ? { borderColor: withOpacity(primaryColor, 0.28), backgroundColor: withOpacity(primaryColor, 0.06) }
                    : styles.planCardCancelled,
                ]}
              >
                <View style={styles.planHeader}>
                  <View style={styles.planTitleBlock}>
                    <Text style={styles.planTitle}>{plan.title}</Text>
                    <Text style={[styles.planBadge, plan.status === "active" ? { color: primaryColor } : styles.planBadgeCancelled]}>
                      {plan.status === "active" ? "Active" : "Cancelling"}
                    </Text>
                  </View>
                  {priceLabel ? <Text style={styles.planPrice}>{priceLabel}{plan.kind === "WEEKLY" ? "/week" : ""}</Text> : null}
                </View>
                <Text style={styles.planMeta}>{planCadenceLabel(plan)}</Text>
                {planCreditLabel(plan) && <Text style={styles.planMeta}>{planCreditLabel(plan)}</Text>}
                {plan.currentIntervalEnd && <Text style={styles.planMeta}>Current period ends: {new Date(plan.currentIntervalEnd).toLocaleDateString()}</Text>}
                {plan.billingFailureMessage && <Text style={{ color: "#b91c1c" }}>{plan.billingFailureMessage}</Text>}
                {plan.description ? <Text style={styles.planMeta}>{plan.description}</Text> : null}
                {plan.classTypeName ? <Text style={styles.planMeta}>Class: {plan.classTypeName}</Text> : null}
                {plan.teacherName ? <Text style={styles.planMeta}>Teacher: {plan.teacherName}</Text> : null}
                {plan.locationName ? <Text style={styles.planMeta}>Location: {plan.locationName}</Text> : null}
                {typeof plan.creditsPerRenewal === "number" ? (
                  <Text style={styles.planMeta}>Credits added: {plan.creditsPerRenewal}</Text>
                ) : null}
                {plan.nextChargeAt ? (
                  <Text style={styles.planMeta}>
                    {plan.status === "active" ? "Next charge" : "Ends"}: {new Date(plan.nextChargeAt).toLocaleString()}
                  </Text>
                ) : null}
                {plan.status === "active" ? (
                  <Pressable
                    style={[
                      styles.secondaryButton,
                      styles.planActionButton,
                      { borderColor: primaryColor },
                      cancellingPlanId === plan.id && styles.secondaryButtonDisabled,
                    ]}
                    onPress={() => void handleCancelClientPlan(plan)}
                    disabled={cancellingPlanId === plan.id}
                  >
                    <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>
                      {cancellingPlanId === plan.id ? "Cancelling..." : "Cancel plan"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )
          })}
        </View>
      ) : null}

      {isOwner ? (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>App color</Text>
          <Text style={styles.row}>Choose the accent color used across the app.</Text>
          <View style={styles.swatchRow}>
            {BRAND_SWATCHES.map((swatch) => {
              const selected = normalizeHexColor(brandColorInput) === swatch
              return (
                <Pressable
                  key={swatch}
                  style={[styles.swatchButton, { backgroundColor: swatch }, selected ? styles.swatchSelected : null]}
                  onPress={() => setBrandColorInput(swatch)}
                />
              )
            })}
          </View>
          <TextInput
            value={brandColorInput}
            onChangeText={setBrandColorInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="#2563eb"
            style={styles.colorInput}
          />
          <Pressable
            style={[styles.secondaryButton, { borderColor: primaryColor }, updatingBrandColor && styles.secondaryButtonDisabled]}
            onPress={() => void handleSaveBrandColor()}
            disabled={updatingBrandColor}
          >
            <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>
              {updatingBrandColor ? "Saving color..." : "Save app color"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Notifications</Text>
        <Text style={styles.row}>Device preference: {pushEnabled ? "Enabled" : "Paused"}</Text>
        <Text style={styles.row}>
          Categories: {pushCategories.length > 0 ? pushCategories.join(", ") : "None (all muted)"}
        </Text>
        {!isClient && <>
        <Text style={styles.row}>
          Registrations: {pushStatusLoading ? "Checking..." : `${pushStatus?.enabledCount || 0} enabled / ${pushStatus?.totalCount || 0} total`}
        </Text>
        {pushStatus?.latestSeenAt ? <Text style={styles.row}>Last activity: {new Date(pushStatus.latestSeenAt).toLocaleString()}</Text> : null}
        <Text style={styles.row}>
          Server categories: {pushStatusLoading ? "Checking..." : serverCategories.length > 0 ? serverCategories.join(", ") : "None"}
        </Text>
        </>}
      </View>

      <View style={styles.actionsCard}>
        {supportLinks.length > 0 ? (
          <View style={styles.categorySection}>
            <Text style={styles.sectionTitle}>Help & policies</Text>
            {supportLinks.map((item) => (
              <Pressable
                key={item.id}
                style={[styles.secondaryButton, openingExternalLink === item.id && styles.secondaryButtonDisabled]}
                onPress={() => void handleOpenExternalLink(item.id, item.url)}
                disabled={openingExternalLink === item.id}
              >
                <Text style={styles.secondaryButtonText}>
                  {openingExternalLink === item.id ? "Opening..." : item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.categorySection}>
          <Text style={styles.sectionTitle}>Alert types</Text>
          {PUSH_CATEGORY_OPTIONS.map((option) => {
            const isEnabled = pushCategories.includes(option.key)
            const isUpdating = updatingPushCategory === option.key
            return (
              <Pressable
                key={option.key}
                style={[
                  styles.categoryButton,
                  isEnabled
                    ? [styles.categoryButtonEnabled, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.12) }]
                    : styles.categoryButtonDisabled,
                  (!pushEnabled || isUpdating) && styles.categoryButtonMuted,
                ]}
                onPress={() => void handleTogglePushCategory(option.key, !isEnabled)}
                disabled={!pushEnabled || isUpdating}
              >
                <Text
                  style={[styles.categoryButtonLabel, isEnabled ? [styles.categoryButtonLabelEnabled, { color: primaryColor }] : styles.categoryButtonLabelDisabled]}
                >
                  {isUpdating ? "Updating..." : `${isEnabled ? "On" : "Off"} - ${option.label}`}
                </Text>
                <Text style={styles.categoryButtonDescription}>{option.description}</Text>
              </Pressable>
            )
          })}
          {!pushEnabled ? <Text style={styles.categoryHint}>Turn on device notifications first to change alert types.</Text> : null}
        </View>

        <Pressable
          style={[styles.secondaryButton, deletingAccount && styles.secondaryButtonDisabled]}
          onPress={() => void handleAccountDeletion()}
          disabled={deletingAccount}
        >
          <Text style={styles.secondaryButtonText}>
            {deletingAccount ? "Deleting..." : "Delete account"}
          </Text>
        </Pressable>

        {!isClient && <>
        <Pressable
          style={[styles.secondaryButton, sendingTestPush && styles.secondaryButtonDisabled]}
          onPress={() => void handleTestPush()}
          disabled={sendingTestPush}
        >
          <Text style={styles.secondaryButtonText}>
            {sendingTestPush ? "Sending test..." : "Send test alert"}
          </Text>
        </Pressable>
        </>}

        <Pressable
          style={[styles.secondaryButton, updatingPushPreference && styles.secondaryButtonDisabled]}
          onPress={() => void handleTogglePushPreference()}
          disabled={updatingPushPreference}
        >
          <Text style={styles.secondaryButtonText}>
            {updatingPushPreference
              ? "Updating notifications..."
              : pushEnabled
                ? "Pause notifications on this device"
                : "Turn on notifications on this device"}
          </Text>
        </Pressable>

        <Pressable style={[styles.button, { backgroundColor: primaryColor }]} onPress={() => void signOut()}>
          <Text style={styles.buttonText}>Sign out</Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    gap: 20,
    backgroundColor: mobileTheme.colors.canvas,
    paddingBottom: 130,
  },
  heroCard: {
    borderRadius: mobileTheme.radius.xl,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  title: { fontSize: 24, fontWeight: "700", color: mobileTheme.colors.text },
  heroText: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 16,
  },
  heroMeta: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
    fontWeight: "600",
  },
  heroSubMeta: {
    color: mobileTheme.colors.textFaint,
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  sectionCard: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 12,
    gap: 4,
  },
  sectionTitle: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    marginBottom: 2,
  },
  row: { color: mobileTheme.colors.textMuted },
  planCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 4,
    marginTop: 8,
  },
  planCardCancelled: {
    borderColor: mobileTheme.colors.borderMuted,
    backgroundColor: mobileTheme.colors.surface,
  },
  planHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  planTitleBlock: {
    flex: 1,
    gap: 2,
  },
  planTitle: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
  },
  planBadge: {
    fontSize: 12,
    fontWeight: "700",
  },
  planBadgeCancelled: {
    color: mobileTheme.colors.textSubtle,
  },
  planPrice: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 12,
  },
  planMeta: {
    color: mobileTheme.colors.textMuted,
    fontSize: 12,
  },
  planActionButton: {
    marginTop: 6,
  },
  actionsCard: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 12,
    gap: 8,
  },
  categorySection: {
    gap: 6,
    marginBottom: 4,
  },
  categoryButton: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 3,
  },
  categoryButtonEnabled: {
    backgroundColor: "#eff6ff",
    borderColor: mobileTheme.colors.borderMuted,
  },
  categoryButtonDisabled: {
    backgroundColor: mobileTheme.colors.surface,
    borderColor: mobileTheme.colors.borderMuted,
  },
  categoryButtonMuted: {
    opacity: 0.6,
  },
  categoryButtonLabel: {
    fontWeight: "700",
  },
  categoryButtonLabelEnabled: {
    color: mobileTheme.colors.text,
  },
  categoryButtonLabelDisabled: {
    color: mobileTheme.colors.textMuted,
  },
  categoryButtonDescription: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
  },
  categoryHint: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
  },
  button: {
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: mobileTheme.colors.text,
    alignItems: "center",
  },
  buttonText: { color: "white", fontWeight: "700" },
  secondaryButton: {
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: mobileTheme.colors.surface,
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    alignItems: "center",
  },
  secondaryButtonDisabled: {
    opacity: 0.6,
  },
  secondaryButtonText: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
  },
  swatchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  swatchButton: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
  },
  swatchSelected: {
    borderWidth: 2,
    borderColor: mobileTheme.colors.text,
  },
  colorInput: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: mobileTheme.colors.text,
    backgroundColor: mobileTheme.colors.surface,
  },
})
