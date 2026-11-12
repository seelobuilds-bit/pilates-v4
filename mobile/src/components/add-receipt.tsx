import { Ionicons } from "@expo/vector-icons"
import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import * as ImagePicker from "expo-image-picker"
import { useFocusEffect, useRouter } from "expo-router"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import {
  type MobileReceipt,
  type ReceiptPhoto,
  RECEIPT_JPEG_QUALITY,
  RECEIPT_LONGEST_EDGE,
  ReceiptReadingNotFinishedError,
  isUnreadReceipt,
  receiptResizeTarget,
  receiptResultLines,
  receiptStorageHeaders,
  resizedReceiptProblem,
  uploadReceiptPhoto,
} from "@/src/lib/receipt-upload"
import { getStudioPrimaryColor, getStudioThemeColors, withOpacity, type MobileThemeColors } from "@/src/lib/theme"

// "Add a receipt" for studio owners: take or choose a photo of a receipt; it is read and filed in
// Accounting exactly as on the website. Hidden unless the server says Accounting is on for this owner.

/**
 * The picked or taken photo as a new JPEG: longest side at most 2400 px, quality 0.7. Re-encoding
 * also drops the photo's metadata, location included. Returns the new file with its REAL size.
 */
async function resizeForUpload(asset: { uri: string; width?: number | null; height?: number | null }): Promise<ReceiptPhoto> {
  const render = async (uri: string, target: { width: number } | { height: number } | null) => {
    const context = ImageManipulator.manipulate(uri)
    if (target) context.resize(target)
    const image = await context.renderAsync()
    return image.saveAsync({ format: SaveFormat.JPEG, compress: RECEIPT_JPEG_QUALITY })
  }
  let saved = await render(asset.uri, receiptResizeTarget(asset.width, asset.height))
  // The picker's sizes can be before the photo is turned upright: check the result and shrink again if needed.
  if (Math.max(saved.width, saved.height) > RECEIPT_LONGEST_EDGE) saved = await render(saved.uri, receiptResizeTarget(saved.width, saved.height))
  const size = (await (await fetch(saved.uri)).blob()).size
  return { uri: saved.uri, fileName: "receipt.jpg", mimeType: "image/jpeg", size }
}

/** The Profile entry. Shows nothing unless the owner can use Accounting (any failure keeps it hidden). */
export function AddReceiptEntry() {
  const router = useRouter()
  const { token, user, viewingAs } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const styles = useMemo(() => createStyles(themeColors), [themeColors])
  const [available, setAvailable] = useState(false)
  const isOwner = user?.role === "OWNER" && !viewingAs

  useEffect(() => {
    let cancelled = false
    setAvailable(false)
    if (!token || !isOwner) return
    mobileApi
      .accountancyStatus(token)
      .then((response) => {
        if (!cancelled) setAvailable(response?.enabled === true)
      })
      .catch(() => {
        if (!cancelled) setAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [isOwner, token])

  if (!available) return null

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add a receipt"
      testID="profile.add-receipt"
      style={styles.entryCard}
      onPress={() => router.push("/(app)/add-receipt" as never)}
    >
      <View style={[styles.iconBubble, { backgroundColor: withOpacity(primaryColor, 0.12) }]}>
        <Ionicons name="receipt-outline" size={20} color={primaryColor} />
      </View>
      <View style={styles.entryText}>
        <Text style={styles.title}>Add a receipt</Text>
        <Text style={styles.muted}>Take or choose a photo. We&apos;ll read it and file it in Accounting.</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={themeColors.textSubtle} />
    </Pressable>
  )
}

type Step =
  | { kind: "pick" }
  | { kind: "uploading" }
  | { kind: "reading" }
  | { kind: "done"; receipt: MobileReceipt }
  // canRetry: nothing was filed, so sending the same photo again (with a fresh upload) is safe.
  | { kind: "error"; message: string; canRetry: boolean }

/** PUT the photo straight to storage with the signed link. Resolves with the HTTP status (0: no reply). */
async function putPhoto(url: string, photo: ReceiptPhoto) {
  try {
    const file = await (await fetch(photo.uri)).blob()
    const response = await fetch(url, { method: "PUT", headers: receiptStorageHeaders(photo.mimeType), body: file })
    return response.status
  } catch {
    return 0
  }
}

/** The Add a receipt screen: Take a photo / Choose a photo, progress, then what was filed. */
export function AddReceiptScreen() {
  const { token, user, viewingAs } = useAuth()
  const router = useRouter()
  const primaryColor = getStudioPrimaryColor()
  const themeColors = getStudioThemeColors()
  const styles = useMemo(() => createStyles(themeColors), [themeColors])
  const [step, setStep] = useState<Step>({ kind: "pick" })
  const [cameraBlocked, setCameraBlocked] = useState(false)
  const photo = useRef<ReceiptPhoto | null>(null)
  const isOwner = user?.role === "OWNER" && !viewingAs
  const working = step.kind === "uploading" || step.kind === "reading"

  // A fresh screen each time it is opened from Profile (unless a receipt is still on its way).
  useFocusEffect(
    useCallback(() => {
      setStep((current) => (current.kind === "uploading" || current.kind === "reading" ? current : { kind: "pick" }))
      setCameraBlocked(false)
    }, [])
  )

  const send = useCallback(async () => {
    const current = photo.current
    if (!token || !current) return
    try {
      const receipt = await uploadReceiptPhoto(
        current,
        {
          startUpload: (body) => mobileApi.startReceiptUpload(token, body),
          putFile: putPhoto,
          register: (body) => mobileApi.registerReceipt(token, body),
        },
        { onStage: (stage) => setStep({ kind: stage }) }
      )
      setStep({ kind: "done", receipt })
    } catch (error) {
      // A failed reading step may still have saved it: never offer to send it again.
      const canRetry = !(error instanceof ReceiptReadingNotFinishedError)
      setStep({ kind: "error", canRetry, message: error instanceof Error && error.message ? error.message : "Something went wrong. Please try again." })
    }
  }, [token])

  const pick = useCallback(
    async (source: "camera" | "library") => {
      setCameraBlocked(false)
      try {
        if (source === "camera") {
          const permission = await ImagePicker.requestCameraPermissionsAsync()
          if (!permission.granted) {
            setCameraBlocked(true)
            return
          }
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1, exif: false }
        const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
        const asset = result.canceled ? null : result.assets?.[0]
        if (!asset) return
        setStep({ kind: "uploading" })
        const resized = await resizeForUpload(asset)
        // Said plainly before anything is uploaded.
        const problem = resizedReceiptProblem(resized.size)
        if (problem) {
          photo.current = null
          setStep({ kind: "error", message: problem, canRetry: false })
          return
        }
        photo.current = resized
        await send()
      } catch {
        photo.current = null
        setStep({ kind: "error", message: "We couldn't open that photo. Please try another.", canRetry: false })
      }
    },
    [send]
  )

  if (!isOwner) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <Text style={styles.muted}>Only the studio owner can add receipts.</Text>
        </View>
      </ScrollView>
    )
  }

  const result = step.kind === "done" ? receiptResultLines(step.receipt) : null

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={[styles.iconBubble, { backgroundColor: withOpacity(primaryColor, 0.12) }]}>
            <Ionicons name="receipt-outline" size={20} color={primaryColor} />
          </View>
          <Text style={styles.title}>Add a receipt</Text>
        </View>

        {step.kind === "pick" ? (
          <>
            <Text style={styles.body}>Take a photo of a receipt or choose one. We&apos;ll read it and file it under the right month in Accounting.</Text>
            <Pressable
              accessibilityRole="button"
              testID="add-receipt.camera"
              style={[styles.primaryButton, { backgroundColor: primaryColor }]}
              onPress={() => void pick("camera")}
            >
              <Ionicons name="camera-outline" size={18} color="#ffffff" />
              <Text style={styles.primaryButtonText}>Take a photo</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              testID="add-receipt.library"
              style={[styles.secondaryButton, { borderColor: primaryColor }]}
              onPress={() => void pick("library")}
            >
              <Ionicons name="images-outline" size={18} color={primaryColor} />
              <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Choose a photo</Text>
            </Pressable>
            {cameraBlocked ? (
              <View style={styles.notice}>
                <Text style={styles.error}>The camera is turned off for this app. You can turn it on in Settings, or choose a photo instead.</Text>
                <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
                  <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Open Settings</Text>
                </Pressable>
              </View>
            ) : null}
          </>
        ) : null}

        {working ? (
          <View style={styles.progress} accessibilityLiveRegion="polite">
            <ActivityIndicator color={primaryColor} />
            <View style={styles.entryText}>
              <Text style={styles.body}>{step.kind === "uploading" ? "Uploading…" : "Reading your receipt…"}</Text>
              {step.kind === "reading" ? <Text style={styles.small}>This can take up to 20 seconds.</Text> : null}
            </View>
          </View>
        ) : null}

        {result ? (
          <>
            <View style={styles.resultRow} accessibilityLiveRegion="polite">
              {/* A tick only when something was read off it; otherwise it is saved but needs a look. */}
              {step.kind === "done" && isUnreadReceipt(step.receipt) ? (
                <Ionicons name="alert-circle" size={22} color={themeColors.textMuted} />
              ) : (
                <Ionicons name="checkmark-circle" size={22} color={themeColors.success} />
              )}
              <Text style={[styles.body, styles.resultText]} testID="add-receipt.summary">
                {result.summary}
              </Text>
            </View>
            {result.checkNote ? <Text style={styles.muted}>{result.checkNote}</Text> : null}
            <Pressable
              accessibilityRole="button"
              testID="add-receipt.another"
              style={[styles.primaryButton, { backgroundColor: primaryColor }]}
              onPress={() => setStep({ kind: "pick" })}
            >
              <Text style={styles.primaryButtonText}>Add another</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={[styles.secondaryButton, { borderColor: primaryColor }]} onPress={() => router.navigate("/(app)/profile" as never)}>
              <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Done</Text>
            </Pressable>
          </>
        ) : null}

        {step.kind === "error" ? (
          <>
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {step.message}
            </Text>
            {step.canRetry && photo.current ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  testID="add-receipt.retry"
                  style={[styles.primaryButton, { backgroundColor: primaryColor }]}
                  onPress={() => {
                    setStep({ kind: "uploading" })
                    void send()
                  }}
                >
                  <Text style={styles.primaryButtonText}>Try again</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={[styles.secondaryButton, { borderColor: primaryColor }]} onPress={() => setStep({ kind: "pick" })}>
                  <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Use a different photo</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                accessibilityRole="button"
                testID="add-receipt.start-again"
                style={[styles.primaryButton, { backgroundColor: primaryColor }]}
                onPress={() => {
                  photo.current = null
                  setStep({ kind: "pick" })
                }}
              >
                <Text style={styles.primaryButtonText}>Start again with a photo</Text>
              </Pressable>
            )}
          </>
        ) : null}
      </View>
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
      gap: 12,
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
    notice: { gap: 8 },
    progress: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
    resultRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    resultText: { flex: 1, fontWeight: "700" },
    primaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
      borderRadius: 10,
    },
    primaryButtonText: { color: "#ffffff", fontWeight: "700" },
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
  })
}
