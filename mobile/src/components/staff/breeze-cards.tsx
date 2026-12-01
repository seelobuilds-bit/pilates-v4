import { useState } from "react"
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { ApiError, mobileApi } from "@/src/lib/api"
import {
  approveLabel, BREEZE_RISK_NOTE, campaignCardBadge, canApproveChange, changeCardBadge, decidedCampaignCard, decidedChangeCard,
  isSafeBreezeLink, matchLine, shortPreview, type BreezeCampaignCard, type BreezeCard, type BreezeChangeCard, type BreezeFile,
} from "./breeze-logic"
import { haptic, rgba, staffColors, staffShadow, type StaffTheme } from "./staff-theme"

const RED = "#B42318"
const RED_SOFT = "#FDECEA"

type CardProps<T> = { card: T; theme: StaffTheme; token: string; onDecided: (next: BreezeCard) => void; onOpenPage: (path: string) => void }

function problemText(error: unknown) {
  if (error instanceof ApiError) return error.status === 408 ? "I lost the connection. Please try again." : error.message
  return "I lost the connection. Please try again."
}

/** A change Breeze prepared. Nothing happens until the owner taps Approve. */
export function BreezeChangeCardView({ card, theme, token, onDecided, onOpenPage }: CardProps<BreezeChangeCard>) {
  const [busy, setBusy] = useState<"approve" | "dismiss" | null>(null)
  const [error, setError] = useState("")
  const [moneyOk, setMoneyOk] = useState(false)
  const money = card.risk === "money"
  const warn = (card.risk === "money" || card.risk === "destructive") && !card.state
  const note = card.state ? null : BREEZE_RISK_NOTE[card.risk]
  const decide = async (decision: "approve" | "dismiss") => {
    if (busy || (decision === "approve" && !canApproveChange(card, moneyOk))) return
    haptic.tap()
    setBusy(decision)
    setError("")
    try {
      const reply = await mobileApi.breezeDecide(token, card.id, decision === "approve" && money ? { decision, moneyConfirmed: true } : { decision })
      const next = decidedChangeCard(card, decision, reply || {})
      if (decision === "approve") (next.state === "done" ? haptic.success : haptic.warning)()
      onDecided(next)
    } catch (problem) {
      haptic.warning()
      setError(problemText(problem))
    } finally {
      setBusy(null)
    }
  }
  return <View style={[styles.card, staffShadow.card, { backgroundColor: theme.surface, borderColor: warn ? "#F5B5AE" : theme.line }]}>
    <View style={[styles.cardTop, { backgroundColor: warn ? RED_SOFT : theme.soft }]}>
      <Ionicons name="sparkles" size={16} color={warn ? RED : theme.deep} />
      <Text numberOfLines={2} style={{ flex: 1, color: warn ? RED : theme.deep, fontSize: 14, fontWeight: "800" }}>{card.title}</Text>
      <Badge text={changeCardBadge(card)} theme={theme} />
    </View>
    <View style={styles.cardBody}>
      {!!card.summary && <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21, fontWeight: "500" }}>{card.summary}</Text>}
      <Text style={[styles.label, { color: theme.muted }]}>WHAT WILL CHANGE</Text>
      <View style={{ gap: 10 }}>
        {card.steps.map((step, index) => {
          const outcome = card.outcomes?.[index]
          const tone = outcome ? (outcome.ok ? { bg: staffColors.successSoft, fg: staffColors.success } : { bg: RED_SOFT, fg: RED }) : { bg: theme.soft, fg: theme.deep }
          return <View key={index} style={{ flexDirection: "row", gap: 10 }}>
            <View style={[styles.stepDot, { backgroundColor: tone.bg }]}>
              {outcome ? <Ionicons name={outcome.ok ? "checkmark" : "close"} size={14} color={tone.fg} /> : <Text style={{ color: tone.fg, fontSize: 12, fontWeight: "800" }}>{index + 1}</Text>}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{step.label}</Text>
              {step.details.map((line, lineIndex) => <Text key={lineIndex} style={{ color: theme.muted, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>{line}</Text>)}
              {outcome && !outcome.ok && !!outcome.message && <Text style={{ color: RED, fontSize: 13, fontWeight: "600" }}>{outcome.message}</Text>}
            </View>
          </View>
        })}
      </View>
      {!!note && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Ionicons name="alert-circle" size={16} color={warn ? RED : theme.warn} />
        <Text style={{ flex: 1, color: warn ? RED : theme.warn, fontSize: 13, fontWeight: "700" }}>{note}</Text>
      </View>}
      {!!error && <Text style={{ color: RED, fontSize: 13, fontWeight: "600" }}>{error}</Text>}
      {card.state === "dismissed"
        ? <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>Put aside. Nothing changed.</Text>
        : card.state
          ? (card.page && isSafeBreezeLink(card.page)
            ? <SoftButton icon="open-outline" label="Open the page" theme={theme} onPress={() => onOpenPage(card.page as string)} />
            : null)
          : <>
            {money && <Pressable accessibilityRole="switch" accessibilityState={{ checked: moneyOk }} onPress={() => { haptic.tap(); setMoneyOk((value) => !value) }}
              style={[styles.moneyRow, { backgroundColor: RED_SOFT }]}>
              <Text style={{ flex: 1, color: RED, fontSize: 14, fontWeight: "700" }}>I understand this moves money</Text>
              <Switch value={moneyOk} onValueChange={(value) => { haptic.tap(); setMoneyOk(value) }} trackColor={{ true: RED, false: rgba(theme.text, 0.2) }} thumbColor="#FFFFFF" />
            </Pressable>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <MainButton label={busy === "approve" ? "Doing it…" : approveLabel(card)} busy={busy === "approve"} disabled={busy !== null || !canApproveChange(card, moneyOk)}
                color={warn ? RED : theme.brand} ink={warn ? "#FFFFFF" : theme.onBrand} onPress={() => void decide("approve")} />
              <PlainButton label="Not now" disabled={busy !== null} theme={theme} onPress={() => void decide("dismiss")} />
            </View>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "500" }}>Nothing changes until you approve.</Text>
          </>}
    </View>
  </View>
}

/** A client group and a draft email. Approving makes the draft; nothing is sent. */
export function BreezeCampaignCardView({ card, theme, token, onDecided, onOpenPage }: CardProps<BreezeCampaignCard>) {
  const [busy, setBusy] = useState<"approve" | "dismiss" | null>(null)
  const [error, setError] = useState("")
  const decide = async (decision: "approve" | "dismiss") => {
    if (busy || card.state) return
    haptic.tap()
    setBusy(decision)
    setError("")
    try {
      const reply = await mobileApi.breezeDecide(token, card.id, { decision })
      if (decision === "approve") haptic.success()
      onDecided(decidedCampaignCard(card, decision, reply || {}))
    } catch (problem) {
      haptic.warning()
      setError(problemText(problem))
    } finally {
      setBusy(null)
    }
  }
  return <View style={[styles.card, staffShadow.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
    <View style={[styles.cardTop, { backgroundColor: theme.soft }]}>
      <Ionicons name="mail" size={16} color={theme.deep} />
      <Text numberOfLines={2} style={{ flex: 1, color: theme.deep, fontSize: 14, fontWeight: "800" }}>{card.campaignName || "Email to clients"}</Text>
      <Badge text={campaignCardBadge(card)} theme={theme} />
    </View>
    <View style={styles.cardBody}>
      <View style={{ gap: 3 }}>
        <Text style={[styles.label, { color: theme.muted }]}>WHO GETS IT</Text>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{card.groupName}</Text>
        <Text style={{ color: theme.muted, fontSize: 14, fontWeight: "600" }}>{matchLine(card)}</Text>
      </View>
      <View style={[styles.preview, { backgroundColor: rgba(theme.text, 0.035), borderColor: theme.line }]}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "800" }}>{card.subject}</Text>
        <Text style={{ color: theme.muted, fontSize: 14, lineHeight: 20, fontWeight: "500" }}>{shortPreview(card.body)}</Text>
      </View>
      {!!error && <Text style={{ color: RED, fontSize: 13, fontWeight: "600" }}>{error}</Text>}
      {card.state === "approved"
        ? <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="checkmark-circle" size={18} color={staffColors.success} />
            <Text style={{ flex: 1, color: theme.text, fontSize: 14, fontWeight: "700" }}>Draft campaign ready — finish it on the dashboard</Text>
          </View>
          {!!card.url && isSafeBreezeLink(card.url) && <SoftButton icon="open-outline" label="Open the draft" theme={theme} onPress={() => onOpenPage(card.url as string)} />}
        </View>
        : card.state === "dismissed"
          ? <Text style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>Put aside. Nothing was made.</Text>
          : <>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <MainButton label={busy === "approve" ? "Making it…" : "Create the draft"} busy={busy === "approve"} disabled={busy !== null} color={theme.brand} ink={theme.onBrand} onPress={() => void decide("approve")} />
              <PlainButton label="Not now" disabled={busy !== null} theme={theme} onPress={() => void decide("dismiss")} />
            </View>
            <Text style={{ color: theme.muted, fontSize: 12, fontWeight: "500" }}>Nothing is sent. You can still change it before sending.</Text>
          </>}
    </View>
  </View>
}

/** A PDF report Breeze made. Tap to read it, share it or save it. */
export function BreezeReportCard({ file, theme, onOpen }: { file: BreezeFile; theme: StaffTheme; onOpen: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${file.title}. Open the report`} onPress={() => { haptic.tap(); onOpen() }}
    style={({ pressed }) => [styles.report, staffShadow.card, { backgroundColor: theme.surface, borderColor: theme.line, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
    <View style={[styles.reportIcon, { backgroundColor: theme.soft }]}><Ionicons name="document-text" size={22} color={theme.deep} /></View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={2} style={{ color: theme.text, fontSize: 15, fontWeight: "800" }}>{file.title}</Text>
      {!!file.subtitle && <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontWeight: "600" }}>{file.subtitle}</Text>}
    </View>
    <Ionicons name="chevron-forward" size={20} color={theme.muted} />
  </Pressable>
}

function Badge({ text, theme }: { text: string; theme: StaffTheme }) {
  return <View style={[styles.badge, { backgroundColor: theme.surface }]}><Text style={{ color: theme.deep, fontSize: 12, fontWeight: "800" }}>{text}</Text></View>
}

function MainButton({ label, busy, disabled, color, ink, onPress }: { label: string; busy: boolean; disabled: boolean; color: string; ink: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.mainButton, { backgroundColor: color, opacity: disabled && !busy ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    {busy ? <ActivityIndicator size="small" color={ink} /> : <Ionicons name="checkmark" size={18} color={ink} />}
    <Text numberOfLines={1} style={{ color: ink, fontSize: 15, fontWeight: "800" }}>{label}</Text>
  </Pressable>
}

function PlainButton({ label, disabled, theme, onPress }: { label: string; disabled: boolean; theme: StaffTheme; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.plainButton, { borderColor: theme.line, backgroundColor: theme.surface, opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{label}</Text>
  </Pressable>
}

function SoftButton({ icon, label, theme, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; theme: StaffTheme; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptic.tap(); onPress() }}
    style={({ pressed }) => [styles.mainButton, { flex: 0, backgroundColor: theme.soft, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    <Ionicons name={icon} size={17} color={theme.deep} />
    <Text style={{ color: theme.deep, fontSize: 15, fontWeight: "800" }}>{label}</Text>
  </Pressable>
}

const styles = StyleSheet.create({
  card: { borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 11, paddingHorizontal: 14 },
  cardBody: { padding: 14, gap: 12 },
  label: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  badge: { paddingVertical: 4, paddingHorizontal: 9, borderRadius: 12 },
  stepDot: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 1 },
  moneyRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6, paddingLeft: 14, paddingRight: 6, borderRadius: 16, minHeight: 48 },
  mainButton: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, minHeight: 48, paddingHorizontal: 16, borderRadius: 24 },
  plainButton: { minHeight: 48, paddingHorizontal: 18, borderRadius: 24, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  preview: { gap: 6, padding: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  report: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  reportIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
})
