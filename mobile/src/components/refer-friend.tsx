import { Ionicons } from "@expo/vector-icons"
import { useFocusEffect, useRouter } from "expo-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
// Clipboard still ships inside React Native 0.81 (Android's module is built in), so no new native dependency.
import { ActivityIndicator, BackHandler, Clipboard, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity, type MobileThemeColors } from "@/src/lib/theme"
import type { MobileReferralResponse } from "@/src/types/mobile"

// Refer a friend for members: the same words as the website's box in their account. The server
// says whether the studio runs it (`live`) and sends every sentence ready to show.

type LiveReferral = Extract<MobileReferralResponse, { live: true }>

/** "a free class" reads as "A free class" in a row of its own. */
function capitalizeFirst(text: string) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** The Profile entry. Shows nothing unless the studio's programme is live and the call worked. */
export function ReferFriendEntry() {
  const router = useRouter()
  const { token, user } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const styles = useMemo(() => createStyles(themeColors), [themeColors])
  const [referral, setReferral] = useState<LiveReferral | null>(null)
  const isClient = user?.role === "CLIENT"

  useEffect(() => {
    let cancelled = false
    if (!token || !isClient) {
      setReferral(null)
      return
    }
    mobileApi
      .referrals(token)
      .then((response) => {
        if (!cancelled) setReferral(response.live ? response : null)
      })
      .catch(() => {
        if (!cancelled) setReferral(null)
      })
    return () => {
      cancelled = true
    }
  }, [isClient, token])

  if (!referral) return null

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Refer a friend"
      testID="profile.refer-friend"
      style={styles.entryCard}
      onPress={() => router.push("/(app)/refer-a-friend" as never)}
    >
      <View style={[styles.iconBubble, { backgroundColor: withOpacity(primaryColor, 0.12) }]}>
        <Ionicons name="gift-outline" size={20} color={primaryColor} />
      </View>
      <View style={styles.entryText}>
        <Text style={styles.title}>Refer a friend</Text>
        <Text style={styles.muted}>{referral.offerSentence}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={themeColors.textSubtle} />
    </Pressable>
  )
}

/** The Refer a friend screen: the member's link, Share, Copy link, friends and rewards. */
export function ReferFriendScreen() {
  const { token, user } = useAuth()
  const router = useRouter()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const styles = useMemo(() => createStyles(themeColors), [themeColors])
  const [data, setData] = useState<MobileReferralResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isClient = user?.role === "CLIENT"

  const load = useCallback(async (readOnly = false) => {
    if (!token || !isClient) {
      setData({ live: false })
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      // Opening this screen is the member asking for their link: made the first time, then the same one.
      // Pulling to refresh once the link exists only reads.
      setData(await (readOnly ? mobileApi.referrals(token) : mobileApi.createReferralLink(token)))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your link could not be made. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [isClient, token])

  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load])
  )

  // The phone's back button goes to Profile (where this screen opens from), like the header's back
  // arrow. Only while this screen is showing: tabs stay mounted after a visit.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        router.navigate("/(app)/profile" as never)
        return true
      })
      return () => subscription.remove()
    }, [router])
  )

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current)
    },
    []
  )

  async function share(text: string) {
    try {
      await Share.share({ message: text }, { dialogTitle: "Refer a friend" })
    } catch {
      // The member closed the share sheet or no app could take it; nothing to tell them.
    }
  }

  function copy(url: string) {
    Clipboard.setString(url)
    setCopied(true)
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), 1600)
  }

  const referral: LiveReferral | null = data?.live ? data : null
  const url = referral?.url || null
  const shareText = referral?.shareText || url

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading && data !== null} onRefresh={() => void load(Boolean(url))} tintColor={primaryColor} />}
    >
      {loading && data === null ? <ActivityIndicator color={primaryColor} accessibilityLabel="Getting your link" /> : null}

      {error && !referral ? (
        <View style={styles.card}>
          <Text style={styles.error}>{error}</Text>
          <Pressable accessibilityRole="button" style={[styles.secondaryButton, { borderColor: primaryColor }]} onPress={() => void load()}>
            <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Try again</Text>
          </Pressable>
        </View>
      ) : null}

      {!error && data && !data.live ? (
        <View style={styles.card}>
          <Text style={styles.muted}>Refer a friend isn&apos;t available at this studio right now.</Text>
        </View>
      ) : null}

      {referral ? (
        <>
          <View style={styles.card}>
            <View style={styles.headerRow}>
              <View style={[styles.iconBubble, { backgroundColor: withOpacity(primaryColor, 0.12) }]}>
                <Ionicons name="gift-outline" size={20} color={primaryColor} />
              </View>
              <Text style={styles.title}>Refer a friend</Text>
            </View>
            <Text style={styles.body}>{referral.offerSentence}</Text>
            {url ? (
              <Text
                selectable
                numberOfLines={1}
                ellipsizeMode="middle"
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={styles.link}
                accessibilityLabel={`Your link ${url}`}
              >
                {url}
              </Text>
            ) : loading ? (
              <View style={styles.linkPending}>
                <ActivityIndicator color={primaryColor} />
                <Text style={styles.muted}>Getting your link…</Text>
              </View>
            ) : (
              <View style={styles.linkPending}>
                <Text style={styles.error}>{error || "Your link could not be made. Please try again."}</Text>
                <Pressable accessibilityRole="button" onPress={() => void load()}>
                  <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Try again</Text>
                </Pressable>
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !shareText }}
              disabled={!shareText}
              testID="refer-friend.share"
              style={[styles.primaryButton, { backgroundColor: primaryColor }, !shareText && styles.disabled]}
              onPress={() => (shareText ? void share(shareText) : undefined)}
            >
              <Ionicons name="share-social-outline" size={18} color="#ffffff" />
              <Text style={styles.primaryButtonText}>Share</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !url }}
              disabled={!url}
              testID="refer-friend.copy"
              style={[styles.secondaryButton, { borderColor: primaryColor }, !url && styles.disabled]}
              onPress={() => (url ? copy(url) : undefined)}
            >
              <Ionicons name={copied ? "checkmark" : "copy-outline"} size={18} color={primaryColor} />
              <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>{copied ? "Copied" : "Copy link"}</Text>
            </Pressable>
            <Text style={styles.small}>{referral.friendsLabel}</Text>
          </View>

          {referral.rewards.length ? (
            <View style={styles.card}>
              <Text style={styles.title}>Your rewards</Text>
              <Text style={styles.muted}>{referral.rewardsHint || "Use a code when you book."}</Text>
              {referral.rewards.map((reward) => (
                <View
                  key={reward.id}
                  style={[
                    styles.reward,
                    reward.used
                      ? { borderColor: themeColors.borderMuted }
                      : { borderColor: withOpacity(primaryColor, 0.28), backgroundColor: withOpacity(primaryColor, 0.06) },
                  ]}
                >
                  <View style={styles.rewardHeader}>
                    <Text selectable style={[styles.rewardCode, reward.used && styles.usedText]}>
                      {reward.code}
                    </Text>
                    <Text style={[styles.badge, { color: reward.used ? themeColors.textSubtle : primaryColor }]}>
                      {reward.used ? "Used" : "Ready to use"}
                    </Text>
                  </View>
                  <Text style={styles.body}>{capitalizeFirst(reward.description)}</Text>
                  <Text style={styles.small}>{reward.expiresLabel}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  )
}

function createStyles(colors: MobileThemeColors) {
  return StyleSheet.create({
    container: {
      padding: 20,
      gap: 16,
      paddingBottom: 130,
      backgroundColor: colors.canvas,
    },
    card: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      backgroundColor: colors.surface,
      padding: 14,
      gap: 10,
    },
    entryCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      backgroundColor: colors.surface,
      padding: 12,
    },
    entryText: { flex: 1, gap: 2 },
    headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    iconBubble: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
    title: { color: colors.text, fontWeight: "700", fontSize: 16 },
    body: { color: colors.text },
    muted: { color: colors.textMuted },
    small: { color: colors.textSubtle, fontSize: 12 },
    error: { color: colors.danger },
    link: {
      borderWidth: 1,
      borderColor: colors.borderMuted,
      borderRadius: 10,
      backgroundColor: colors.canvas,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.text,
      fontFamily: "monospace",
      fontSize: 13,
    },
    primaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: 10,
    },
    primaryButtonText: { color: "#ffffff", fontWeight: "700" },
    disabled: { opacity: 0.5 },
    linkPending: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 10,
      paddingVertical: 10,
    },
    secondaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: 10,
      borderWidth: 1,
      backgroundColor: colors.surface,
    },
    secondaryButtonText: { fontWeight: "700" },
    reward: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 4 },
    rewardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
    rewardCode: { color: colors.text, fontWeight: "700", fontFamily: "monospace" },
    usedText: { color: colors.textSubtle, textDecorationLine: "line-through" },
    badge: { fontSize: 12, fontWeight: "700" },
  })
}
