import { useCallback, useState } from "react"
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { ApiError, mobileApi } from "@/src/lib/api"
import { mobileTheme, withOpacity } from "@/src/lib/theme"
import type { MobileStaffMoveTarget } from "@/src/types/mobile"

// Cancel and Move for one client on a class list (owners, and teachers when the studio allows it).
// The server does the work with the studio's own staff cancel and credit booking, so the class
// credit goes back on cancel and moves with the client on a move.

export const CANCELLABLE = new Set(["CONFIRMED", "COMPLETED", "NO_SHOW"])
// When one of these comes back the class list changed even though the move did not finish.
export const CHANGED_KINDS = new Set(["PUT_BACK", "CANCELLED_CREDIT_KEPT", "CANCELLED_NO_CREDIT"])

// The confirm words, shared with the new team look's class screen so both ask the same thing.
export function cancelBookingQuestion(clientName: string) {
  return `Take ${clientName} out of this class? Their class credit goes back to them. A card payment is not refunded automatically.`
}

export function moveBookingQuestion(clientName: string, target: MobileStaffMoveTarget) {
  return `Move ${clientName} to ${target.className}, ${formatSlot(target)}? Their credit moves with them.`
}

export function movedMessage(clientName: string, target: MobileStaffMoveTarget) {
  return `${clientName} moved to ${target.className}, ${formatSlot(target)}, with the same credit.`
}

export function formatSlot(target: MobileStaffMoveTarget) {
  const start = new Date(target.startTime)
  const end = new Date(target.endTime)
  if (Number.isNaN(start.getTime())) return target.startTime
  const day = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(start)
  const time = (date: Date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  return `${day} • ${time(start)}${Number.isNaN(end.getTime()) ? "" : ` - ${time(end)}`}`
}

export function StaffBookingActions({
  token,
  sessionId,
  bookingId,
  status,
  clientName,
  primaryColor,
  onChanged,
}: {
  token: string
  sessionId: string
  bookingId: string
  status: string
  clientName: string
  primaryColor: string
  onChanged: (message: string, kind: "success" | "error") => void
}) {
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [blocker, setBlocker] = useState<string | null>(null)
  const [targets, setTargets] = useState<MobileStaffMoveTarget[]>([])

  const cancel = useCallback(() => {
    Alert.alert("Cancel booking?", cancelBookingQuestion(clientName), [
      { text: "Keep booking", style: "cancel" },
      {
        text: "Cancel booking",
        style: "destructive",
        onPress: () => {
          setBusy(true)
          mobileApi
            .staffCancelBooking(token, sessionId, bookingId)
            .then((result) => onChanged(result.message || "Booking cancelled.", "success"))
            .catch((error) => onChanged(error instanceof Error ? error.message : "Could not cancel the booking", "error"))
            .finally(() => setBusy(false))
        },
      },
    ])
  }, [bookingId, clientName, onChanged, sessionId, token])

  const openPicker = useCallback(async () => {
    setPickerOpen(true)
    setLoadingTargets(true)
    setBlocker(null)
    setTargets([])
    try {
      const result = await mobileApi.staffMoveTargets(token, sessionId, bookingId)
      setBlocker(result.blocker)
      setTargets(result.targets || [])
    } catch (error) {
      setBlocker(error instanceof Error ? error.message : "Classes could not be loaded.")
    } finally {
      setLoadingTargets(false)
    }
  }, [bookingId, sessionId, token])

  const moveTo = useCallback(
    (target: MobileStaffMoveTarget) => {
      Alert.alert("Move booking?", moveBookingQuestion(clientName, target), [
        { text: "Not now", style: "cancel" },
        {
          text: "Move",
          onPress: () => {
            setBusy(true)
            mobileApi
              .staffMoveBooking(token, sessionId, bookingId, target.id)
              .then(() => {
                setPickerOpen(false)
                onChanged(movedMessage(clientName, target), "success")
              })
              .catch((error) => {
                const payload = error instanceof ApiError ? (error.payload as { kind?: string } | null) : null
                if (payload?.kind && CHANGED_KINDS.has(payload.kind)) setPickerOpen(false)
                onChanged(error instanceof Error ? error.message : "Could not move the booking", "error")
              })
              .finally(() => setBusy(false))
          },
        },
      ])
    },
    [bookingId, clientName, onChanged, sessionId, token]
  )

  if (!CANCELLABLE.has(status)) return null

  return (
    <View style={styles.row}>
      {status === "CONFIRMED" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Move ${clientName} to another class`}
          style={[styles.button, { borderColor: withOpacity(primaryColor, 0.35) }, busy && styles.disabled]}
          disabled={busy}
          onPress={() => void openPicker()}
        >
          <Text style={[styles.buttonText, { color: primaryColor }]}>Move</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Cancel ${clientName}'s booking`}
        style={[styles.button, styles.cancelButton, busy && styles.disabled]}
        disabled={busy}
        onPress={cancel}
      >
        <Text style={[styles.buttonText, styles.cancelText]}>{busy ? "Working..." : "Cancel"}</Text>
      </Pressable>

      <Modal visible={pickerOpen} animationType="slide" transparent onRequestClose={() => setPickerOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Move {clientName}</Text>
            <Text style={styles.sheetHint}>Pick another class. Their credit moves with them.</Text>
            {loadingTargets ? (
              <ActivityIndicator color={primaryColor} style={styles.loader} />
            ) : blocker ? (
              <Text style={styles.blocker}>{blocker}</Text>
            ) : targets.length === 0 ? (
              <Text style={styles.sheetHint}>No class in the next four weeks has a free space for them.</Text>
            ) : (
              <ScrollView style={styles.list}>
                {targets.map((target) => (
                  <Pressable
                    key={target.id}
                    accessibilityRole="button"
                    style={[styles.target, busy && styles.disabled]}
                    disabled={busy}
                    onPress={() => moveTo(target)}
                  >
                    <Text style={styles.targetTitle}>{target.className}</Text>
                    <Text style={styles.targetMeta}>{formatSlot(target)}</Text>
                    <Text style={styles.targetMeta}>
                      {target.locationName} • {target.spotsLeft} space{target.spotsLeft === 1 ? "" : "s"} left
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <Pressable accessibilityRole="button" style={styles.closeButton} onPress={() => setPickerOpen(false)} disabled={busy}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, marginTop: 6 },
  button: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  buttonText: { fontSize: 12, fontWeight: "700" },
  cancelButton: { borderColor: "#fecaca" },
  cancelText: { color: "#dc2626" },
  disabled: { opacity: 0.5 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: mobileTheme.colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    gap: 8,
    maxHeight: "80%",
  },
  sheetTitle: { color: mobileTheme.colors.text, fontWeight: "700", fontSize: 17 },
  sheetHint: { color: mobileTheme.colors.textSubtle, fontSize: 13 },
  blocker: { color: "#92400e", backgroundColor: "#fef3c7", padding: 10, borderRadius: 10, fontSize: 13 },
  loader: { marginVertical: 24 },
  list: { marginTop: 4 },
  target: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    padding: 12,
    marginBottom: 8,
    gap: 2,
  },
  targetTitle: { color: mobileTheme.colors.text, fontWeight: "700" },
  targetMeta: { color: mobileTheme.colors.textSubtle, fontSize: 12 },
  closeButton: { alignItems: "center", paddingVertical: 12 },
  closeText: { color: mobileTheme.colors.textSubtle, fontWeight: "700" },
})
