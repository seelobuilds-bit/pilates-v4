import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, mobileTheme } from "@/src/lib/theme"
import { VaultVideoPlayer, type VaultPlayerReport } from "@/src/components/vault/vault-video-player"
import type { MobileVaultFolderResponse, MobileVaultFolderVideo, MobileVaultPlayback, MobileVaultProgressBody } from "@/src/types/mobile"

function videoSubtitle(video: MobileVaultFolderVideo) {
  const parts: string[] = []
  if (video.durationSeconds) parts.push(`${Math.max(1, Math.round(video.durationSeconds / 60))} min`)
  if (video.isDone) parts.push("Watched")
  else if (video.watchedPercent > 0) parts.push(`${video.watchedPercent}% watched`)
  return parts.join(" · ")
}

/** One folder in the app: the player, the video list with ticks, and a lock on paid videos. */
export function ClientVaultFolderScreen({ folderId }: { folderId: string }) {
  const { token } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const [data, setData] = useState<MobileVaultFolderResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [playback, setPlayback] = useState<{ videoId: string; playback: MobileVaultPlayback } | null>(null)
  const [playbackError, setPlaybackError] = useState<string | null>(null)
  const scrollRef = useRef<ScrollView | null>(null)

  const load = useCallback(
    async (isRefresh = false) => {
      if (!token || !folderId) return
      if (isRefresh) setRefreshing(true)
      try {
        const response = await mobileApi.clientVaultFolder(token, folderId)
        setData(response)
        setError(null)
        setSelectedId((current) => {
          if (current && response.videos.some((video) => video.id === current)) return current
          const next = response.videos.find((video) => video.access === "watch" && !video.isDone) || response.videos[0]
          return next?.id ?? null
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : "The videos couldn't load.")
      } finally {
        setRefreshing(false)
      }
    },
    [folderId, token]
  )

  useEffect(() => {
    void load()
  }, [load])

  const selected = useMemo(() => data?.videos.find((video) => video.id === selectedId) ?? null, [data, selectedId])

  useEffect(() => {
    if (!token || !selected || selected.access !== "watch" || playback?.videoId === selected.id) return
    let cancelled = false
    setPlaybackError(null)
    mobileApi
      .clientVaultVideoPlayback(token, selected.id)
      .then((response) => {
        if (!cancelled) setPlayback({ videoId: selected.id, playback: response.playback })
      })
      .catch((err) => {
        if (!cancelled) setPlaybackError(err instanceof Error ? err.message : "This video can't be played right now.")
      })
    return () => {
      cancelled = true
    }
  }, [playback?.videoId, selected, token])

  const applyProgress = useCallback((videoId: string, patch: Partial<Pick<MobileVaultFolderVideo, "isDone" | "watchedPercent" | "resumeSeconds" | "watchedSeconds">>) => {
    setData((current) => {
      if (!current) return current
      const videos = current.videos.map((video) => (video.id === videoId ? { ...video, ...patch } : video))
      return { ...current, videos, folder: { ...current.folder, doneCount: videos.filter((video) => video.isDone).length } }
    })
  }, [])

  const sendProgress = useCallback(
    async (videoId: string, body: MobileVaultProgressBody) => {
      if (!token) return null
      try {
        const result = await mobileApi.clientVaultVideoProgress(token, videoId, body)
        if (result.saved) {
          applyProgress(videoId, {
            ...(result.isDone !== undefined ? { isDone: result.isDone } : {}),
            ...(result.watchedPercent !== undefined ? { watchedPercent: result.watchedPercent } : {}),
            ...(result.resumeSeconds !== undefined ? { resumeSeconds: result.resumeSeconds } : {}),
            ...(result.watchedSeconds !== undefined ? { watchedSeconds: result.watchedSeconds } : {}),
          })
        }
        return result
      } catch {
        return null
      }
    },
    [applyProgress, token]
  )

  const handleReport = useCallback(
    (report: VaultPlayerReport) => {
      if (playback) void sendProgress(playback.videoId, report)
    },
    [playback, sendProgress]
  )

  async function toggleDone(video: MobileVaultFolderVideo) {
    if (video.access !== "watch") return
    applyProgress(video.id, { isDone: !video.isDone })
    const result = await sendProgress(video.id, { done: !video.isDone })
    if (!result?.saved) applyProgress(video.id, { isDone: video.isDone })
  }

  if (error && !data) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{error}</Text>
      </View>
    )
  }
  if (!data) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator />
      </View>
    )
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}
    >
      <View style={styles.titleBlock}>
        <Text accessibilityRole="header" style={styles.title}>
          {data.folder.title}
        </Text>
        {data.folder.description ? <Text style={styles.description}>{data.folder.description}</Text> : null}
        <Text style={styles.metaText}>
          {data.folder.doneCount} of {data.folder.videoCount} done
        </Text>
      </View>

      {selected ? (
        <View style={styles.playerBlock}>
          {selected.access === "watch" && playback?.videoId === selected.id ? (
            <VaultVideoPlayer
              playback={playback.playback}
              resumeSeconds={selected.resumeSeconds}
              watchedSeconds={selected.watchedSeconds ?? 0}
              reportEverySeconds={data.player.reportEverySeconds}
              onReport={handleReport}
            />
          ) : (
            <View style={styles.playerPlaceholder}>
              {selected.access === "locked" ? (
                <>
                  <Text style={styles.lockIcon}>🔒</Text>
                  <Text style={styles.placeholderTitle}>Part of the Vault subscription</Text>
                  <Text style={styles.placeholderText}>This video is for Vault subscribers.</Text>
                </>
              ) : playbackError ? (
                <Text style={styles.placeholderText}>{playbackError}</Text>
              ) : (
                <ActivityIndicator color="#fff" />
              )}
            </View>
          )}
          <View style={styles.selectedRow}>
            <View style={styles.selectedText}>
              <Text style={styles.selectedTitle}>{selected.title}</Text>
              {videoSubtitle(selected) ? <Text style={styles.metaText}>{videoSubtitle(selected)}</Text> : null}
            </View>
            {selected.access === "watch" ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void toggleDone(selected)}
                style={[styles.doneButton, selected.isDone ? styles.doneButtonOn : { backgroundColor: primaryColor }]}
              >
                <Text style={[styles.doneButtonText, selected.isDone && styles.doneButtonTextOn]}>{selected.isDone ? "Done ✓" : "Mark as done"}</Text>
              </Pressable>
            ) : null}
          </View>
          {selected.description ? <Text style={styles.description}>{selected.description}</Text> : null}
        </View>
      ) : (
        <Text style={styles.metaText}>No videos in this folder yet.</Text>
      )}

      <View style={styles.list}>
        {data.videos.map((video) => {
          const active = video.id === selectedId
          const locked = video.access === "locked"
          return (
            <View key={video.id} style={[styles.row, active && styles.rowActive]}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: video.isDone, disabled: locked }}
                accessibilityLabel={locked ? `${video.title}, locked` : `Mark ${video.title} as ${video.isDone ? "not done" : "done"}`}
                disabled={locked}
                onPress={() => void toggleDone(video)}
                style={[styles.tick, locked ? styles.tickLocked : video.isDone ? styles.tickDone : null]}
              >
                <Text style={[styles.tickMark, video.isDone && styles.tickMarkDone]}>{locked ? "🔒" : video.isDone ? "✓" : ""}</Text>
              </Pressable>
              <Pressable
                style={styles.rowText}
                onPress={() => {
                  setSelectedId(video.id)
                  scrollRef.current?.scrollTo({ y: 0, animated: true })
                }}
              >
                <Text style={[styles.rowTitle, locked && styles.rowTitleLocked]} numberOfLines={2}>
                  {video.title}
                </Text>
                <Text style={styles.metaText}>{videoSubtitle(video) || (video.isFree ? "Free" : "Subscribers")}</Text>
              </Pressable>
              <Text style={[styles.pill, video.isFree ? styles.pillFree : styles.pillPaid]}>{video.isFree ? "Free" : "Subscribers"}</Text>
            </View>
          )
        })}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: mobileTheme.colors.canvas },
  content: { padding: 20, gap: 18, paddingBottom: 40 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: mobileTheme.colors.canvas },
  titleBlock: { gap: 6 },
  title: { fontFamily: "serif", fontSize: 28, fontWeight: "700", color: mobileTheme.colors.text },
  description: { fontSize: 15, lineHeight: 22, color: mobileTheme.colors.textMuted },
  metaText: { fontSize: 13, color: mobileTheme.colors.textMuted },
  errorText: { color: mobileTheme.colors.danger, textAlign: "center" },
  playerBlock: { gap: 12 },
  playerPlaceholder: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: 16,
    backgroundColor: "#111827",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: 20,
  },
  lockIcon: { fontSize: 26 },
  placeholderTitle: { color: "#fff", fontSize: 17, fontWeight: "700", textAlign: "center" },
  placeholderText: { color: "rgba(255,255,255,0.75)", fontSize: 14, textAlign: "center" },
  selectedRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  selectedText: { flex: 1, gap: 2 },
  selectedTitle: { fontSize: 17, fontWeight: "700", color: mobileTheme.colors.text },
  doneButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999 },
  doneButtonOn: { backgroundColor: "#dcfce7" },
  doneButtonText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  doneButtonTextOn: { color: "#166534" },
  list: { gap: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    backgroundColor: mobileTheme.colors.surface,
  },
  rowActive: { borderColor: mobileTheme.colors.text },
  tick: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: mobileTheme.colors.borderMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  tickDone: { backgroundColor: mobileTheme.colors.success, borderColor: mobileTheme.colors.success },
  tickLocked: { borderColor: "transparent", backgroundColor: mobileTheme.colors.canvas },
  tickMark: { fontSize: 13, color: mobileTheme.colors.textMuted },
  tickMarkDone: { color: "#fff", fontWeight: "700" },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: "600", color: mobileTheme.colors.text },
  rowTitleLocked: { color: mobileTheme.colors.textMuted },
  pill: { fontSize: 11, fontWeight: "700", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: "hidden" },
  pillFree: { backgroundColor: "#dcfce7", color: "#166534" },
  pillPaid: { backgroundColor: "#fef3c7", color: "#92400e" },
})
