import { useCallback, useEffect, useState } from "react"
import { FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native"
import { useRouter } from "expo-router"
import { StudioHero } from "@/src/components/studio-hero"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, mobileTheme, withOpacity } from "@/src/lib/theme"
import type { MobileVaultFolderSummary } from "@/src/types/mobile"

function folderLine(folder: MobileVaultFolderSummary) {
  const parts = [`${folder.videoCount} ${folder.videoCount === 1 ? "video" : "videos"}`]
  if (folder.doneCount > 0) parts.push(folder.doneCount === folder.videoCount ? "all done" : `${folder.doneCount} done`)
  if (folder.lockedCount > 0) parts.push(`${folder.lockedCount} for subscribers`)
  return parts.join(" · ")
}

/** Members' Vault home in the app: the studio's video folders with how many they've ticked off. */
export function ClientVaultFoldersScreen() {
  const router = useRouter()
  const { token } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const [folders, setFolders] = useState<MobileVaultFolderSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(
    async (isRefresh = false) => {
      if (!token) return
      if (isRefresh) setRefreshing(true)
      try {
        const response = await mobileApi.clientVaultFolders(token)
        setFolders(response.folders)
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : "The videos couldn't load.")
      } finally {
        setRefreshing(false)
      }
    },
    [token]
  )

  useEffect(() => {
    void load()
  }, [load])

  return (
    <View style={styles.container}>
      <FlatList
        data={folders || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <StudioHero eyebrow="Vault" title="Watch at home" summary="Videos to follow at home. Tick them off as you go." />
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>
        }
        ListEmptyComponent={folders ? <Text style={styles.emptyText}>No videos yet. Check back soon.</Text> : null}
        renderItem={({ item }) => {
          const share = item.videoCount ? item.doneCount / item.videoCount : 0
          return (
            <Pressable
              accessibilityRole="button"
              style={styles.card}
              onPress={() => router.push(`/(app)/vault/${item.id}` as never)}
            >
              {item.thumbnailUrl ? (
                <Image source={{ uri: item.thumbnailUrl }} style={styles.cover} />
              ) : (
                <View style={[styles.cover, { backgroundColor: withOpacity(primaryColor, 0.85) }]} />
              )}
              <View style={styles.cardBody}>
                <Text style={styles.cardTitle}>{item.title}</Text>
                {item.description ? (
                  <Text style={styles.cardDescription} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
                <Text style={styles.metaText}>{folderLine(item)}</Text>
                {item.videoCount > 0 ? (
                  <View style={styles.track}>
                    <View style={[styles.fill, { width: `${Math.round(share * 100)}%` }]} />
                  </View>
                ) : null}
              </View>
            </Pressable>
          )
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: mobileTheme.colors.canvas },
  list: { padding: 20, gap: 14 },
  header: { gap: 12, marginBottom: 4 },
  card: {
    backgroundColor: mobileTheme.colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    overflow: "hidden",
  },
  cover: { width: "100%", aspectRatio: 16 / 7 },
  cardBody: { padding: 16, gap: 6 },
  cardTitle: { fontSize: 18, fontWeight: "700", color: mobileTheme.colors.text },
  cardDescription: { fontSize: 14, lineHeight: 20, color: mobileTheme.colors.textMuted },
  metaText: { fontSize: 13, color: mobileTheme.colors.textMuted },
  track: { height: 6, borderRadius: 999, backgroundColor: mobileTheme.colors.borderMuted, overflow: "hidden", marginTop: 4 },
  fill: { height: "100%", borderRadius: 999, backgroundColor: mobileTheme.colors.success },
  emptyText: { textAlign: "center", color: mobileTheme.colors.textMuted, paddingVertical: 32 },
  errorText: { color: mobileTheme.colors.danger },
})
