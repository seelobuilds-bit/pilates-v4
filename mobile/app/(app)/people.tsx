import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { useRouter } from "expo-router"
import { useAuth } from "@/src/context/auth-context"
import { mobileApi } from "@/src/lib/api"
import { getStudioPrimaryColor, mobileTheme, withOpacity } from "@/src/lib/theme"
import type { MobileClientSummary } from "@/src/types/mobile"

function formatDateTime(value: string | null) {
  if (!value) return "No bookings yet"
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function ClientCard({ item, showContact }: { item: MobileClientSummary; showContact: boolean }) {
  return (
    <View style={styles.card}>
      <View style={styles.rowTop}>
        <Text style={styles.nameText}>
          {item.firstName} {item.lastName}
        </Text>
        <Text style={[styles.statusBadge, item.isActive ? styles.statusActive : styles.statusInactive]}>
          {item.isActive ? "Active" : "Inactive"}
        </Text>
      </View>
      {showContact ? <Text style={styles.metaText}>{item.email || "No email"}</Text> : null}
      {/* Teachers see phone numbers for everyone booked into their classes, inbox or not. */}
      <Text style={styles.metaText}>{item.phone || "No phone"}</Text>
      <View style={styles.statsRow}>
        <Text style={styles.statPill}>Bookings: {item.totalBookings}</Text>
        <Text style={styles.statPill}>Last: {formatDateTime(item.lastBookingAt)}</Text>
      </View>
    </View>
  )
}

export default function PeopleScreen() {
  const router = useRouter()
  const { token, user, bootstrap } = useAuth()
  const primaryColor = getStudioPrimaryColor()
  const [clients, setClients] = useState<MobileClientSummary[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL")
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latestLoadIdRef = useRef(0)

  const isAllowedRole = user?.role === "OWNER" || user?.role === "TEACHER"
  const canMessageClients =
    user?.role === "OWNER" || (user?.role === "TEACHER" && bootstrap?.features?.teacherInboxEnabled === true)
  const roleLabel = user?.role === "OWNER" ? "Studio owner" : user?.role === "TEACHER" ? "Teacher" : "Account"
  const trimmedSearch = search.trim()
  const searchNormalized = trimmedSearch.toLowerCase()

  const loadClients = useCallback(
    async (isRefresh = false) => {
      if (!token || !isAllowedRole) {
        setLoading(false)
        setClients([])
        return
      }

      if (isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }

      const requestId = latestLoadIdRef.current + 1
      latestLoadIdRef.current = requestId
      setError(null)
      try {
        const response = await mobileApi.clients(token, {})
        if (requestId !== latestLoadIdRef.current) return
        setClients(response.clients || [])
      } catch (err) {
        if (requestId !== latestLoadIdRef.current) return
        const message = err instanceof Error ? err.message : "Failed to load clients"
        setError(message)
      } finally {
        if (requestId !== latestLoadIdRef.current) return
        setLoading(false)
        setRefreshing(false)
      }
    },
    [isAllowedRole, token]
  )

  useEffect(() => {
    const timeout = setTimeout(() => {
      void loadClients()
    }, 220)
    return () => clearTimeout(timeout)
  }, [loadClients])

  const searchScopedClients = useMemo(() => {
    if (!searchNormalized) return clients
    return clients.filter((client) => {
      const haystack = `${client.firstName} ${client.lastName} ${client.email || ""} ${client.phone || ""}`.toLowerCase()
      return haystack.includes(searchNormalized)
    })
  }, [clients, searchNormalized])

  const statusCounts = useMemo(() => {
    const active = searchScopedClients.filter((client) => client.isActive).length
    return {
      ALL: searchScopedClients.length,
      ACTIVE: active,
      INACTIVE: searchScopedClients.length - active,
    } as const
  }, [searchScopedClients])

  const filteredClients = useMemo(() => {
    if (statusFilter === "ALL") return searchScopedClients
    if (statusFilter === "ACTIVE") return searchScopedClients.filter((client) => client.isActive)
    return searchScopedClients.filter((client) => !client.isActive)
  }, [searchScopedClients, statusFilter])

  const emptyText = useMemo(() => {
    if (!isAllowedRole) return "Clients are available for studio owner and teacher accounts."
    if (trimmedSearch) return "No clients matched your search."
    if (statusFilter === "ACTIVE") return "No active clients matched this view."
    if (statusFilter === "INACTIVE") return "No inactive clients matched this view."
    return "No clients available yet."
  }, [isAllowedRole, statusFilter, trimmedSearch])

  const handleMessageClient = useCallback((clientId: string) => {
    router.push({ pathname: "/(app)/inbox", params: { clientId } })
  }, [router])

  const handleViewClient = useCallback(
    (clientId: string) => {
      router.push(`/(app)/people/${clientId}` as never)
    },
    [router]
  )

  // The title, search and filters scroll with the list, so a small phone (or large text) still has room for it.
  const listHeader = (
    <View style={{ gap: 10, marginBottom: 2 }}>
        <View style={[styles.headerCard, { borderColor: withOpacity(primaryColor, 0.25), backgroundColor: withOpacity(primaryColor, 0.09) }]}>
          <Text style={styles.title}>Clients</Text>
          <Text style={styles.subtitle}>{isAllowedRole ? "Open client cards, details, and messages." : `${roleLabel} view`}</Text>
        </View>

        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search by name, email or phone..."
          style={styles.searchInput}
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          <Pressable
            style={[styles.filterButton, statusFilter === "ALL" && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
            onPress={() => setStatusFilter("ALL")}
          >
            <Text style={[styles.filterButtonText, statusFilter === "ALL" && [styles.filterButtonTextActive, { color: primaryColor }]]}>
              {`All ${statusCounts.ALL}`}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.filterButton, statusFilter === "ACTIVE" && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
            onPress={() => setStatusFilter("ACTIVE")}
          >
            <Text style={[styles.filterButtonText, statusFilter === "ACTIVE" && [styles.filterButtonTextActive, { color: primaryColor }]]}>
              {`Active ${statusCounts.ACTIVE}`}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.filterButton, statusFilter === "INACTIVE" && [styles.filterButtonActive, { borderColor: primaryColor, backgroundColor: withOpacity(primaryColor, 0.14) }]]}
            onPress={() => setStatusFilter("INACTIVE")}
          >
            <Text style={[styles.filterButtonText, statusFilter === "INACTIVE" && [styles.filterButtonTextActive, { color: primaryColor }]]}>
              {`Inactive ${statusCounts.INACTIVE}`}
            </Text>
          </Pressable>
        </ScrollView>

        {isAllowedRole ? (
          <Text style={styles.resultsHint}>
            Showing {filteredClients.length} client{filteredClients.length === 1 ? "" : "s"}
          </Text>
        ) : null}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  )

  return (
    <View style={styles.container}>
      {!isAllowedRole ? listHeader : null}
      {!isAllowedRole ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>{emptyText}</Text>
          <Pressable style={[styles.actionButton, { backgroundColor: primaryColor }]} onPress={() => router.push("/(app)/workspace")}>
            <Text style={styles.actionButtonText}>Open more tools</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          ListHeaderComponent={listHeader}
          data={filteredClients}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={styles.clientRowWrap}>
              <ClientCard item={item} showContact={canMessageClients} />
              <View style={styles.clientActionsRow}>
                <Pressable
                  style={[styles.secondaryButton, { borderColor: withOpacity(primaryColor, 0.35), backgroundColor: withOpacity(primaryColor, 0.08) }]}
                  onPress={() => handleViewClient(item.id)}
                >
                  <Text style={[styles.secondaryButtonText, { color: primaryColor }]}>Open</Text>
                </Pressable>
                {canMessageClients ? (
                  <Pressable
                    style={[styles.primaryButton, { borderColor: withOpacity(primaryColor, 0.45), backgroundColor: withOpacity(primaryColor, 0.11) }]}
                    onPress={() => handleMessageClient(item.id)}
                  >
                    <Text style={[styles.primaryButtonText, { color: primaryColor }]}>Message</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          )}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadClients(true)} />}
          ListEmptyComponent={
            !loading ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>{emptyText}</Text>
              </View>
            ) : null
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
    fontSize: 24,
    fontWeight: "700",
    color: mobileTheme.colors.text,
  },
  subtitle: {
    color: mobileTheme.colors.textMuted,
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
    fontSize: 12,
  },
  filterButtonTextActive: {
    fontWeight: "700",
  },
  listContent: {
    paddingBottom: 24,
    gap: 8,
  },
  resultsHint: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
  },
  clientRowWrap: {
    gap: 6,
  },
  clientActionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  card: {
    borderWidth: 1,
    borderColor: mobileTheme.colors.border,
    borderRadius: mobileTheme.radius.lg,
    backgroundColor: mobileTheme.colors.surface,
    padding: 12,
    gap: 4,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  nameText: {
    color: mobileTheme.colors.text,
    fontWeight: "700",
    fontSize: 15,
    flexShrink: 1,
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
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
  metaText: {
    color: mobileTheme.colors.textSubtle,
    fontSize: 12,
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
  primaryButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: mobileTheme.radius.lg,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: {
    fontWeight: "700",
    fontSize: 13,
  },
  secondaryButton: {
    borderWidth: 1,
    borderRadius: mobileTheme.radius.lg,
    paddingVertical: 9,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: {
    fontWeight: "700",
    fontSize: 13,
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
