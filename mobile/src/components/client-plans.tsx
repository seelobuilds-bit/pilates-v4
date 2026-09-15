import { StudioHero } from "./studio-hero"
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { useCallback, useMemo, useState } from "react"
import { useFocusEffect, useRouter } from "expo-router"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity } from "@/src/lib/theme"
import type { MobileClientPlan } from "@/src/types/mobile"
import { planCadenceLabel, planCancellationText, planCreditLabel } from "@/src/lib/client-plans"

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

export function ClientPlans({ title = "Plans", onBookClass }: { title?: string; onBookClass?: () => void }) {
  const router = useRouter()
  const { token, user, bootstrap, refreshBootstrap } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const styles = useMemo(() => createStyles(themeColors), [themeColors])
  const [plans, setPlans] = useState<MobileClientPlan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creditTotal, setCreditTotal] = useState<number | null>(null)
  const [cancellingPlanId, setCancellingPlanId] = useState<string | null>(null)

  const isClient = user?.role === "CLIENT"
  const studioCurrency = bootstrap?.studio?.currency || user?.studio?.currency || null

  const loadPlans = useCallback(async () => {
    if (!token || !isClient) {
      setPlans([])
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const response = await mobileApi.clientPlans(token)
      setPlans(response.plans)
      setCreditTotal(response.creditSnapshot?.totalUsableCredits ?? null)
    } catch {
      setError("Your plans could not be loaded. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [isClient, token])

  useFocusEffect(useCallback(() => {
    void loadPlans()
  }, [loadPlans]))

  const handleCancelPlan = useCallback(
    (plan: MobileClientPlan) => {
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
              void mobileApi
                .cancelClientPlan(token, plan.id)
                .then(async (response) => {
                  Alert.alert("Plan updated", response.message)
                  await Promise.all([loadPlans(), refreshBootstrap()])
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
    },
    [loadPlans, refreshBootstrap, token]
  )

  const activeCredits = useMemo(() => bootstrap?.metrics?.availableCredits ?? user?.credits ?? 0, [bootstrap?.metrics?.availableCredits, user?.credits])

  if (!isClient) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>Plans are for client accounts.</Text>
      </View>
    )
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <StudioHero eyebrow={title} title={`${creditTotal ?? activeCredits} credits available`} summary="Manage your active memberships and renewals." />

      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Your plans</Text>
        <Text style={styles.sectionText}>
          Review your memberships, billing periods and class packs. Cancelling a membership stops future charges and keeps the current billing period active.
        </Text>
      </View>

      {loading ? <Text style={styles.infoText}>Loading plans...</Text> : null}
      {error && <Pressable onPress={() => void loadPlans()} accessibilityRole="button"><Text style={{ color: "#b91c1c" }}>{error} Tap to retry.</Text></Pressable>}
      {!loading && !error && plans.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No active plans yet.</Text>
          <Text style={styles.emptyText}>Book a class or buy a pack to see it here.</Text>
          <Pressable style={[styles.primaryButton, { backgroundColor: primaryColor }]} onPress={() => onBookClass ? onBookClass() : router.push("/(app)/schedule")}>
            <Text style={styles.primaryButtonText}>Book a class</Text>
          </Pressable>
        </View>
      ) : null}

      {plans.map((plan) => {
        const priceLabel = formatPlanPrice(plan.pricePerCycle, plan.currency || studioCurrency)
        return (
          <View
            key={plan.id}
            style={[
              styles.planCard,
              plan.status === "active"
                ? { borderColor: withOpacity(primaryColor, 0.28), backgroundColor: withOpacity(primaryColor, 0.05) }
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
            {plan.currentIntervalStart && plan.currentIntervalEnd && <Text style={styles.planMeta}>Current period: {new Date(plan.currentIntervalStart).toLocaleDateString()} – {new Date(plan.currentIntervalEnd).toLocaleDateString()}</Text>}
            {plan.billingFailureMessage && <Text style={{ color: "#b91c1c" }}>{plan.billingFailureMessage}</Text>}
            {plan.description ? <Text style={styles.planMeta}>{plan.description}</Text> : null}
            {plan.classTypeName ? <Text style={styles.planMeta}>Class: {plan.classTypeName}</Text> : null}
            {plan.teacherName ? <Text style={styles.planMeta}>Teacher: {plan.teacherName}</Text> : null}
            {plan.locationName ? <Text style={styles.planMeta}>Location: {plan.locationName}</Text> : null}
            {typeof plan.creditsPerRenewal === "number" ? <Text style={styles.planMeta}>Credits added: {plan.creditsPerRenewal}</Text> : null}
            {plan.nextChargeAt ? (
              <Text style={styles.planMeta}>
                {plan.status === "active" ? "Next charge" : "Ends"}: {new Date(plan.nextChargeAt).toLocaleString()}
              </Text>
            ) : null}

            {plan.status === "active" ? (
              <Pressable
                style={[
                  styles.secondaryButton,
                  { borderColor: primaryColor },
                  cancellingPlanId === plan.id && styles.secondaryButtonDisabled,
                ]}
                onPress={() => handleCancelPlan(plan)}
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
    </ScrollView>
  )
}

function createStyles(themeColors: ReturnType<typeof getStudioThemeColors>) {
  return StyleSheet.create({
    container: {
      padding: 20,
      gap: 16,
      paddingBottom: 140,
      backgroundColor: themeColors.canvas,
    },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: themeColors.canvas,
      padding: 24,
    },
    heroCard: {
      borderWidth: 1,
      borderRadius: 24,
      padding: 20,
      gap: 8,
    },
    title: {
      fontFamily: "serif",
      fontSize: 28,
      fontWeight: "700",
      color: themeColors.text,
    },
    heroMeta: {
      fontSize: 15,
      color: themeColors.textMuted,
    },
    sectionCard: {
      backgroundColor: themeColors.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: themeColors.border,
      padding: 18,
      gap: 8,
    },
    sectionTitle: {
      fontSize: 20,
      fontWeight: "700",
      color: themeColors.text,
    },
    sectionText: {
      fontSize: 14,
      lineHeight: 20,
      color: themeColors.textMuted,
    },
    infoText: {
      fontSize: 14,
      color: themeColors.textMuted,
    },
    emptyCard: {
      backgroundColor: themeColors.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: themeColors.border,
      padding: 20,
      gap: 10,
    },
    emptyTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: themeColors.text,
    },
    emptyText: {
      fontSize: 14,
      color: themeColors.textMuted,
    },
    primaryButton: {
      marginTop: 6,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 14,
      alignItems: "center",
    },
    primaryButtonText: {
      color: "#ffffff",
      fontSize: 15,
      fontWeight: "700",
    },
    planCard: {
      backgroundColor: themeColors.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: themeColors.border,
      padding: 18,
      gap: 8,
    },
    planCardCancelled: {
      backgroundColor: themeColors.canvas,
      borderColor: themeColors.border,
    },
    planHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 12,
    },
    planTitleBlock: {
      flex: 1,
      gap: 4,
    },
    planTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: themeColors.text,
    },
    planBadge: {
      fontSize: 12,
      fontWeight: "700",
    },
    planBadgeCancelled: {
      color: themeColors.textSubtle,
    },
    planPrice: {
      fontSize: 16,
      fontWeight: "700",
      color: themeColors.text,
    },
    planMeta: {
      fontSize: 14,
      color: themeColors.textMuted,
    },
    secondaryButton: {
      marginTop: 8,
      alignItems: "center",
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    secondaryButtonText: {
      fontSize: 14,
      fontWeight: "700",
    },
    secondaryButtonDisabled: {
      opacity: 0.5,
    },
  })
}
