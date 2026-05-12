import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { useRouter } from "expo-router"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, mobileTheme, withOpacity } from "@/src/lib/theme"
import type {
  MobileClientVaultCourseSummary,
  MobileClientVaultResponse,
  MobileVaultAudience,
  MobileVaultCourseSummary,
  MobileVaultResponse,
} from "@/src/types/mobile"

function formatCurrency(value: number, currencyCode: string) {
  const normalized = String(currencyCode || "USD").toUpperCase()
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: normalized,
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    return `${value}`
  }
}

function audienceLabel(audience: MobileVaultAudience) {
  if (audience === "STUDIO_OWNERS") return "Owners"
  if (audience === "TEACHERS") return "Teachers"
  if (audience === "CLIENTS") return "Clients"
  return "All"
}

function pricingLabel(item: MobileVaultCourseSummary) {
  if (item.pricingType === "FREE" || item.price <= 0) return "Free"
  if (item.pricingType === "SUBSCRIPTION") return `${formatCurrency(item.price, item.currency)} / sub`
  return formatCurrency(item.price, item.currency)
}

function CourseCard({
  item,
  onViewDetails,
  onTogglePublish,
  canManagePublishing,
  isUpdating,
  primaryColor,
}: {
  item: MobileVaultCourseSummary
  onViewDetails: (courseId: string) => void
  onTogglePublish: (courseId: string, action: "publish" | "unpublish") => void
  canManagePublishing: boolean
  isUpdating: boolean
  primaryColor: string
}) {
  const action = item.isPublished ? "unpublish" : "publish"

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        {item.thumbnailUrl ? <Image source={{ uri: item.thumbnailUrl }} style={styles.courseImage} /> : <View style={styles.imagePlaceholder}><Text style={styles.imagePlaceholderText}>No image</Text></View>}
        <View style={styles.cardHeaderText}>
          <Text style={styles.cardTitle}>{item.title}</Text>
          <Text style={styles.metaText}>{audienceLabel(item.audience)}</Text>
          <Text style={styles.priceText}>{pricingLabel(item)}</Text>
          {item.category ? <Text style={styles.metaText}>{item.category}</Text> : null}
        </View>
        <View style={styles.badgeColumn}>
          <Text style={[styles.statusBadge, item.isPublished ? styles.statusActive : styles.statusInactive]}>
            {item.isPublished ? "Published" : "Draft"}
          </Text>
          {item.isFeatured ? <Text style={styles.featuredBadge}>Featured</Text> : null}
        </View>
      </View>

      {item.subtitle ? <Text style={styles.subtitleText}>{item.subtitle}</Text> : null}

      <View style={styles.pillRow}>
        <Text style={styles.metaPill}>{item.moduleCount} modules</Text>
        <Text style={styles.metaPill}>{item.enrollmentCount} enrollments</Text>
        <Text style={styles.metaPill}>{item.reviewCount} reviews</Text>
        <Text style={styles.metaPill}>Rating {item.averageRating.toFixed(1)}</Text>
      </View>

      <View style={styles.pillRow}>
        <Text style={styles.metaPill}>{item.includeInSubscription ? "In Subscription" : "Standalone"}</Text>
        {item.creatorName ? <Text style={styles.metaPill}>By {item.creatorName}</Text> : null}
      </View>

      {canManagePublishing ? (
        <Pressable
          disabled={isUpdating}
          style={[styles.inlineActionButton, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.12) }]}
          onPress={() => onTogglePublish(item.id, action)}
        >
          <Text style={[styles.inlineActionText, { color: primaryColor }]}>
            {isUpdating ? "Updating..." : action === "publish" ? "Publish" : "Unpublish"}
          </Text>
        </Pressable>
      ) : null}

      <Pressable style={styles.detailsButton} onPress={() => onViewDetails(item.id)}>
        <Text style={styles.detailsButtonText}>Open</Text>
      </Pressable>
    </View>
  )
}

function ClientCourseCard({
  item,
  onViewDetails,
}: {
  item: MobileClientVaultCourseSummary
  onViewDetails: (courseId: string) => void
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        {item.thumbnailUrl ? <Image source={{ uri: item.thumbnailUrl }} style={styles.courseImage} /> : <View style={styles.imagePlaceholder}><Text style={styles.imagePlaceholderText}>No image</Text></View>}
        <View style={styles.cardHeaderText}>
          <Text style={styles.cardTitle}>{item.title}</Text>
          {item.subtitle ? <Text style={styles.metaText}>{item.subtitle}</Text> : null}
          {item.category ? <Text style={styles.metaText}>{item.category}</Text> : null}
          <Text style={styles.priceText}>{item.progressPercent}% complete</Text>
        </View>
      </View>

      <View style={styles.pillRow}>
        <Text style={styles.metaPill}>{item.moduleCount} modules</Text>
        <Text style={styles.metaPill}>Updated {new Date(item.updatedAt).toLocaleDateString()}</Text>
      </View>

      <Pressable style={styles.detailsButton} onPress={() => onViewDetails(item.id)}>
        <Text style={styles.detailsButtonText}>Open</Text>
      </Pressable>
    </View>
  )
}

const AUDIENCE_OPTIONS: { value: "all" | MobileVaultAudience; label: string }[] = [
  { value: "all", label: "All" },
  { value: "CLIENTS", label: "Clients" },
  { value: "TEACHERS", label: "Teachers" },
  { value: "STUDIO_OWNERS", label: "Owners" },
]

export default function VaultScreen() {
  const router = useRouter()
  const { token, user } = useAuth()
  const primaryColor = getStudioPrimaryColor()

  const [data, setData] = useState<MobileVaultResponse | MobileClientVaultResponse | null>(null)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"published" | "all">("published")
  const [audienceFilter, setAudienceFilter] = useState<"all" | MobileVaultAudience>("all")
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [updatingCourseId, setUpdatingCourseId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latestLoadIdRef = useRef(0)

  const isClient = user?.role === "CLIENT"
  const isAllowedRole = user?.role === "OWNER" || user?.role === "TEACHER" || isClient
  const trimmedSearch = search.trim()

  const loadVault = useCallback(
    async (isRefresh = false) => {
      if (!token || !isAllowedRole) {
        setLoading(false)
        setData(null)
        return
      }

      if (isRefresh) setRefreshing(true)
      else setLoading(true)

      const requestId = latestLoadIdRef.current + 1
      latestLoadIdRef.current = requestId
      setError(null)
      try {
        const response = isClient ? await mobileApi.clientVault(token) : await mobileApi.vault(token, {})
        if (requestId !== latestLoadIdRef.current) return
        setData(response)
      } catch (err) {
        if (requestId !== latestLoadIdRef.current) return
        const message = err instanceof Error ? err.message : "Failed to load vault"
        setError(message)
      } finally {
        if (requestId !== latestLoadIdRef.current) return
        setLoading(false)
        setRefreshing(false)
      }
    },
    [isAllowedRole, isClient, token]
  )

  useEffect(() => {
    const timeout = setTimeout(() => {
      void loadVault()
    }, 220)
    return () => clearTimeout(timeout)
  }, [loadVault])

  const studioData = data?.role === "OWNER" || data?.role === "TEACHER" ? data : null
  const clientData = data?.role === "CLIENT" ? data : null

  const searchScopedCourses = useMemo(() => {
    const courses = studioData?.courses || []
    if (!trimmedSearch) return courses
    const normalized = trimmedSearch.toLowerCase()
    return courses.filter((course) => {
      const haystack = `${course.title} ${course.subtitle || ""} ${course.category || ""} ${course.creatorName || ""}`.toLowerCase()
      return haystack.includes(normalized)
    })
  }, [studioData?.courses, trimmedSearch])

  const searchScopedClientCourses = useMemo(() => {
    const courses = clientData?.courses || []
    if (!trimmedSearch) return courses
    const normalized = trimmedSearch.toLowerCase()
    return courses.filter((course) => {
      const haystack = `${course.title} ${course.subtitle || ""} ${course.category || ""}`.toLowerCase()
      return haystack.includes(normalized)
    })
  }, [clientData?.courses, trimmedSearch])

  const filteredCourses = useMemo(() => {
    return searchScopedCourses.filter((course) => {
      if (statusFilter === "published" && !course.isPublished) return false
      if (audienceFilter !== "all" && course.audience !== audienceFilter) return false
      return true
    })
  }, [audienceFilter, searchScopedCourses, statusFilter])

  const statusCounts = useMemo(() => {
    return {
      all: searchScopedCourses.length,
      published: searchScopedCourses.filter((course) => course.isPublished).length,
    } as const
  }, [searchScopedCourses])

  const audienceCounts = useMemo(() => {
    const counts: Record<"all" | MobileVaultAudience, number> = {
      all: searchScopedCourses.length,
      ALL: 0,
      CLIENTS: 0,
      TEACHERS: 0,
      STUDIO_OWNERS: 0,
    }
    for (const course of searchScopedCourses) {
      counts[course.audience] += 1
    }
    return counts
  }, [searchScopedCourses])

  const emptyText = useMemo(() => {
    if (!isAllowedRole) return "Vault is available for studio, teacher, and client accounts only."
    if (isClient && trimmedSearch) return "No courses matched your search."
    if (isClient) return "No courses are available in your account yet."
    const hasActiveFilters = statusFilter !== "all" || audienceFilter !== "all"
    if (trimmedSearch && hasActiveFilters) return "No courses matched your search and filters."
    if (trimmedSearch) return "No courses matched your search."
    if (hasActiveFilters) return "No courses matched current filters."
    return "No courses found."
  }, [audienceFilter, isAllowedRole, isClient, statusFilter, trimmedSearch])

  const canManagePublishing = user?.role === "OWNER"
  const handleViewDetails = useCallback(
    (courseId: string) => {
      router.push(`/(app)/vault/${courseId}` as never)
    },
    [router]
  )

  const handleTogglePublish = useCallback(
    async (courseId: string, action: "publish" | "unpublish") => {
      if (!token || !canManagePublishing) return
      setUpdatingCourseId(courseId)
      setError(null)
      try {
        await mobileApi.vaultCoursePublish(token, courseId, action)
        await loadVault(true)
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to update publish status"
        setError(message)
      } finally {
        setUpdatingCourseId(null)
      }
    },
    [canManagePublishing, loadVault, token]
  )

  return (
    <View style={styles.container}>
      <View style={[styles.headerCard, { borderColor: withOpacity(primaryColor, 0.25), backgroundColor: withOpacity(primaryColor, 0.09) }]}>
        <Text style={styles.title}>The Vault</Text>
        <Text style={styles.subtitle}>{isClient ? "Your courses and subscription content" : "Courses, enrollments, and publishing"}</Text>
        {studioData ? (
          <View style={styles.statsRow}>
            <Text style={styles.statPill}>Courses {studioData.stats.totalCourses}</Text>
            <Text style={styles.statPill}>Published {studioData.stats.publishedCourses}</Text>
            <Text style={styles.statPill}>Featured {studioData.stats.featuredCourses}</Text>
            <Text style={styles.statPill}>Enrollments {studioData.stats.totalEnrollments}</Text>
          </View>
        ) : clientData ? (
          <View style={styles.statsRow}>
            <Text style={styles.statPill}>Courses {clientData.stats.totalCourses}</Text>
            <Text style={styles.statPill}>In progress {clientData.stats.inProgressCourses}</Text>
            <Text style={styles.statPill}>Completed {clientData.stats.completedCourses}</Text>
          </View>
        ) : null}
      </View>

      <TextInput value={search} onChangeText={setSearch} placeholder="Search courses..." style={styles.searchInput} />

      {!isClient ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            <Pressable
              style={[styles.filterButton, statusFilter === "published" && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
              onPress={() => setStatusFilter("published")}
            >
              <Text style={[styles.filterButtonText, statusFilter === "published" && [styles.filterButtonTextActive, { color: primaryColor }]]}>{`Published ${statusCounts.published}`}</Text>
            </Pressable>
            <Pressable
              style={[styles.filterButton, statusFilter === "all" && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
              onPress={() => setStatusFilter("all")}
            >
              <Text style={[styles.filterButtonText, statusFilter === "all" && [styles.filterButtonTextActive, { color: primaryColor }]]}>{`All ${statusCounts.all}`}</Text>
            </Pressable>
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRowWrap}>
            {AUDIENCE_OPTIONS.map((option) => {
              const active = audienceFilter === option.value
              return (
                <Pressable
                  key={option.value}
                  style={[styles.filterButton, active && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
                  onPress={() => setAudienceFilter(option.value)}
                >
                  <Text style={[styles.filterButtonText, active && [styles.filterButtonTextActive, { color: primaryColor }]]}>
                    {`${option.label} ${audienceCounts[option.value]}`}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        </>
      ) : null}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      {!isAllowedRole ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>{emptyText}</Text>
          <Pressable style={[styles.actionButton, { backgroundColor: primaryColor }]} onPress={() => router.push("/(app)/workspace")}>
            <Text style={styles.actionButtonText}>Open more tools</Text>
          </Pressable>
        </View>
      ) : isClient ? (
        <FlatList
          data={searchScopedClientCourses}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ClientCourseCard item={item} onViewDetails={handleViewDetails} />}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadVault(true)} />}
          ListEmptyComponent={
            !loading ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>{emptyText}</Text>
                <Pressable style={[styles.actionButton, { backgroundColor: primaryColor }]} onPress={() => router.push("/(app)/schedule")}>
                  <Text style={styles.actionButtonText}>Book a class</Text>
                </Pressable>
              </View>
            ) : null
          }
          ListFooterComponent={
            <View style={styles.footerSection}>
              <Text style={styles.metaText}>Open a course to continue lessons and review progress.</Text>
            </View>
          }
        />
      ) : (
        <FlatList
          data={filteredCourses}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <CourseCard
              item={item}
              onViewDetails={handleViewDetails}
              onTogglePublish={(courseId, action) => void handleTogglePublish(courseId, action)}
              canManagePublishing={canManagePublishing}
              isUpdating={updatingCourseId === item.id}
              primaryColor={primaryColor}
            />
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadVault(true)} />}
          ListEmptyComponent={!loading ? <View style={styles.emptyWrap}><Text style={styles.emptyText}>{emptyText}</Text></View> : null}
          ListFooterComponent={
            <View style={styles.footerSection}>
              <Text style={styles.metaText}>Browse, publish, and review courses in the app.</Text>
            </View>
          }
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: mobileTheme.colors.canvas,
    padding: 16,
    gap: 10,
  },
  headerCard: {
    borderWidth: 1,
    borderRadius: mobileTheme.radius.xl,
    padding: 14,
    gap: 4,
  },
  title: {
    color: mobileTheme.colors.text,
    fontSize: 24,
    fontWeight: "700",
  },
  subtitle: {
    color: mobileTheme.colors.textMuted,
  },
  statsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  statPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    backgroundColor: "#f8fafc",
    color: mobileTheme.colors.textMuted,
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  searchInput: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    color: mobileTheme.colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    paddingRight: 8,
  },
  filterRowWrap: {
    flexDirection: "row",
    gap: 8,
    paddingRight: 8,
  },
  filterButton: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  filterButtonActive: {
    borderWidth: 1,
  },
  filterButtonText: {
    color: mobileTheme.colors.textMuted,
    fontWeight: "600",
  },
  filterButtonTextActive: {
    fontWeight: "700",
  },
  listContent: {
    gap: 8,
    paddingBottom: 24,
  },
  card: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 12,
    gap: 7,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  courseImage: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: "#e2e8f0",
  },
  imagePlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#e2e8f0",
  },
  imagePlaceholderText: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 10,
    textAlign: "center",
  },
  cardHeaderText: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 14,
  },
  subtitleText: {
    color: mobileTheme.colors.textMuted,
    fontSize: 12,
  },
  priceText: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 13,
  },
  badgeColumn: {
    alignItems: "flex-end",
    gap: 4,
  },
  statusBadge: {
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.35,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusActive: {
    backgroundColor: "#dcfce7",
    color: "#166534",
  },
  statusInactive: {
    backgroundColor: "#fee2e2",
    color: "#991b1b",
  },
  featuredBadge: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "#fef9c3",
    color: "#854d0e",
    textTransform: "uppercase",
    letterSpacing: 0.35,
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  metaPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    backgroundColor: "#f8fafc",
    color: mobileTheme.colors.textMuted,
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  detailsButton: {
    marginTop: 2,
    borderWidth: 1,
    borderColor: mobileTheme.colors.borderMuted,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    backgroundColor: mobileTheme.colors.surface,
  },
  inlineActionButton: {
    marginTop: 1,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
  },
  inlineActionText: {
    fontWeight: "700",
    fontSize: 12,
  },
  detailsButtonText: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 12,
  },
  metaText: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
  },
  footerSection: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 12,
    gap: 8,
    marginTop: 8,
  },
  errorText: {
    color: mobileTheme.colors.danger,
  },
  emptyWrap: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 14,
    gap: 8,
  },
  emptyText: {
    color: mobileTheme.colors.textSubtle,
  },
  actionButton: {
    borderRadius: mobileTheme.radius.lg,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  actionButtonText: {
    color: "#fff",
    fontWeight: "700",
  },
})
