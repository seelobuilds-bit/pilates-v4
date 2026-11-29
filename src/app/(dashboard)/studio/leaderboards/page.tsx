"use client"

import { useState, useEffect } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  getReadableLeaderboardForegroundColor,
  normalizeLeaderboardColor,
  resolveLeaderboardAccentTextColor,
} from "@/lib/leaderboards/presentation"
import {
  Trophy,
  Medal,
  Award,
  Star,
  TrendingUp,
  Crown,
  Gift,
  Loader2,
  ChevronRight,
  Flame,
  Target,
  Users,
  Calendar,
  Share2,
  BookOpen,
  Heart,
  ArrowUp,
  ArrowDown,
  Minus
} from "lucide-react"
import { formatLocalDate } from "@/lib/date-locale"

interface Prize {
  id: string
  position: number
  name: string
  description: string | null
  prizeType: string
  prizeValue: number | null
  imageUrl: string | null
  sponsorName: string | null
  sponsorLogo: string | null
}

interface Entry {
  id: string
  studioId: string | null
  teacherId: string | null
  score: number
  rank: number | null
  previousRank: number | null
  participant: {
    id: string
    name: string
    subdomain?: string
  } | null
}

interface Period {
  id: string
  name: string
  startDate: string
  endDate: string
  status: string
  entries: Entry[]
  totalEntries: number
}

interface Leaderboard {
  id: string
  name: string
  slug: string
  description: string | null
  category: string
  participantType: string
  timeframe: string
  metricName: string
  metricUnit: string | null
  icon: string | null
  color: string | null
  isFeatured: boolean
  prizes: Prize[]
  currentPeriod: Period | null
}

interface GroupedCategory {
  id: string
  name: string
  icon: string
  leaderboards: Leaderboard[]
}

export default function StudioLeaderboardsPage() {
  const [loading, setLoading] = useState(true)
  const [studioLeaderboards, setStudioLeaderboards] = useState<Leaderboard[]>([])
  const [teacherLeaderboards, setTeacherLeaderboards] = useState<Leaderboard[]>([])
  const [studioGrouped, setStudioGrouped] = useState<GroupedCategory[]>([])
  const [teacherGrouped, setTeacherGrouped] = useState<GroupedCategory[]>([])
  const [myRanks, setMyRanks] = useState<Record<string, { rank: number; score: number } | null>>({})
  const [selectedLeaderboard, setSelectedLeaderboard] = useState<Leaderboard | null>(null)
  const [activeTab, setActiveTab] = useState<"studio" | "teacher">("studio")

  useEffect(() => {
    fetchLeaderboards()
  }, [])

  async function fetchLeaderboards() {
    try {
      // Fetch both studio and teacher leaderboards
      const [studioRes, teacherRes] = await Promise.all([
        fetch("/api/leaderboards?type=STUDIO"),
        fetch("/api/leaderboards?type=TEACHER")
      ])
      
      const studioData = await studioRes.json()
      const teacherData = await teacherRes.json()
      
      if (studioRes.ok) {
        setStudioLeaderboards(studioData.leaderboards || [])
        setStudioGrouped(studioData.grouped || [])
        setMyRanks(prev => ({ ...prev, ...(studioData.myRanks || {}) }))
      }
      
      if (teacherRes.ok) {
        setTeacherLeaderboards(teacherData.leaderboards || [])
        setTeacherGrouped(teacherData.grouped || [])
        setMyRanks(prev => ({ ...prev, ...(teacherData.myRanks || {}) }))
      }
    } catch (err) {
      console.error("Failed to fetch leaderboards:", err)
    }
    setLoading(false)
  }
  
  // Combined leaderboards for display
  const leaderboards = activeTab === "studio" ? studioLeaderboards : teacherLeaderboards
  const grouped = activeTab === "studio" ? studioGrouped : teacherGrouped

  const getCategoryIcon = (iconName: string) => {
    const icons: Record<string, React.ReactNode> = {
      Share2: <Share2 className="h-5 w-5" />,
      TrendingUp: <TrendingUp className="h-5 w-5" />,
      BookOpen: <BookOpen className="h-5 w-5" />,
      Calendar: <Calendar className="h-5 w-5" />,
      Heart: <Heart className="h-5 w-5" />,
      Award: <Award className="h-5 w-5" />
    }
    return icons[iconName] || <Trophy className="h-5 w-5" />
  }

  const getPrizeIcon = (type: string) => {
    const icons: Record<string, React.ReactNode> = {
      CASH: <span className="text-lg">💵</span>,
      GIFT_CARD: <span className="text-lg">🎁</span>,
      HOLIDAY: <span className="text-lg">✈️</span>,
      MERCHANDISE: <span className="text-lg">👕</span>,
      SUBSCRIPTION: <span className="text-lg">⭐</span>,
      FEATURE_SPOTLIGHT: <span className="text-lg">🔦</span>,
      BADGE: <span className="text-lg">🏅</span>,
      OTHER: <span className="text-lg">🎉</span>
    }
    return icons[type] || <Gift className="h-5 w-5" />
  }

  const getPositionIcon = (position: number) => {
    if (position === 1) return <Crown className="h-5 w-5 text-yellow-500" />
    if (position === 2) return <Medal className="h-5 w-5 text-gray-400" />
    if (position === 3) return <Medal className="h-5 w-5 text-amber-600" />
    return <span className="font-bold text-gray-500">{position}</span>
  }

  const getRankChange = (current: number | null, previous: number | null) => {
    if (!current || !previous) return null
    const diff = previous - current
    if (diff > 0) return <span className="flex items-center text-green-600 text-xs"><ArrowUp className="h-3 w-3" />{diff}</span>
    if (diff < 0) return <span className="flex items-center text-red-600 text-xs"><ArrowDown className="h-3 w-3" />{Math.abs(diff)}</span>
    return <Minus className="h-3 w-3 text-gray-400" />
  }

  const formatScore = (score: number, unit: string | null) => {
    if (unit === "%") return `${score.toFixed(1)}%`
    if (score >= 1000000) return `${(score / 1000000).toFixed(1)}M`
    if (score >= 1000) return `${(score / 1000).toFixed(1)}K`
    return score.toLocaleString()
  }

  const leaderboardAccentColor = (color: string | null) => normalizeLeaderboardColor(color)

  if (loading) {
    return (
      <div className="h-[calc(100vh-4rem)] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  // Featured leaderboards
  const featuredLeaderboards = leaderboards.filter(lb => lb.isFeatured)

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,rgba(245,158,11,0.13),transparent_28%),linear-gradient(135deg,#fafaf9_0%,#ffffff_42%,#f8fafc_100%)] px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      {/* Header */}
      <div className="mb-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 p-2 text-white shadow-md shadow-amber-200">
                <Trophy className="h-6 w-6" />
              </div>
              <h1 className="text-2xl font-bold text-gray-900">Leaderboards</h1>
            </div>
            <p className="text-gray-500">Compete across Current and win amazing prizes!</p>
          </div>
          
          {/* Studio vs Teacher Toggle */}
          <div className="flex w-full flex-wrap rounded-xl border border-gray-200 bg-white/95 p-1 shadow-sm ring-1 ring-black/5 sm:w-auto">
            <button
              onClick={() => setActiveTab("studio")}
              className={`flex-1 px-3 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-2 sm:flex-none sm:px-6 ${
                activeTab === "studio"
                  ? "bg-violet-600 text-white shadow-md"
                  : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              <Target className="h-4 w-4" />
              Studio Rankings
              <Badge variant={activeTab === "studio" ? "secondary" : "outline"} className="ml-1">
                {studioLeaderboards.length}
              </Badge>
            </button>
            <button
              onClick={() => setActiveTab("teacher")}
              className={`flex-1 px-3 py-2.5 rounded-lg font-medium text-sm transition-all flex items-center justify-center gap-2 sm:flex-none sm:px-6 ${
                activeTab === "teacher"
                  ? "bg-emerald-600 text-white shadow-md"
                  : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              <Users className="h-4 w-4" />
              Teacher Rankings
              <Badge variant={activeTab === "teacher" ? "secondary" : "outline"} className="ml-1">
                {teacherLeaderboards.length}
              </Badge>
            </button>
          </div>
        </div>
      </div>

      {/* Your Rankings Summary */}
      {leaderboards.length > 0 && (
        <Card className={`mb-8 overflow-hidden border-0 text-white shadow-xl ring-1 ring-black/10 ${
          activeTab === "studio" 
            ? "bg-gradient-to-r from-[#15111f] via-[#241738] to-[#6d2017]"
            : "bg-gradient-to-r from-[#0d1512] via-[#10241d] to-[#0f6b56]"
        }`}>
          <CardContent className="p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold mb-1">
                  {activeTab === "studio" ? "Your Studio Rankings" : "Your Teacher Rankings"}
                </h2>
                <p className={activeTab === "studio" ? "text-amber-100/85 text-sm" : "text-emerald-100/85 text-sm"}>
                  {activeTab === "studio" 
                    ? "Compete with other studios across Current!" 
                    : "Compete with instructors across all studios!"}
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                {Object.entries(myRanks)
                  .filter(([lbId, rank]) => {
                    const lb = leaderboards.find(l => l.id === lbId)
                    return rank !== null && lb
                  })
                  .sort((a, b) => (a[1]?.rank || 999) - (b[1]?.rank || 999))
                  .slice(0, 3)
                  .map(([lbId, rank]) => {
                    const lb = leaderboards.find(l => l.id === lbId)
                    if (!lb || !rank) return null
                    return (
                      <div key={lbId} className="min-w-[112px] rounded-xl border border-white/35 bg-black/35 px-4 py-3 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_12px_24px_rgba(0,0,0,0.18)] backdrop-blur">
                        <p className="mb-1 text-xs font-semibold text-white">{lb.name}</p>
                        <p className="text-2xl font-bold text-white drop-shadow-sm">#{rank.rank}</p>
                      </div>
                    )
                  })}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Featured Leaderboards */}
      {featuredLeaderboards.length > 0 && (
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-4">
            <Flame className="h-5 w-5 text-orange-500" />
            <h2 className="text-lg font-semibold text-gray-900">Featured Competitions</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {featuredLeaderboards.map(lb => (
              <Card 
                key={lb.id} 
                className="cursor-pointer overflow-hidden border border-gray-200/80 bg-white shadow-md shadow-gray-200/70 transition-all hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-xl hover:shadow-gray-200"
                onClick={() => setSelectedLeaderboard(lb)}
              >
                <div 
                  className="h-2"
                  style={{ backgroundColor: leaderboardAccentColor(lb.color) }}
                />
                <CardContent className="p-5">
                  <div className="flex items-start justify-between mb-3">
                    <div className="min-w-0 pr-3">
                      <h3 className="font-semibold text-gray-900">{lb.name}</h3>
                      <p className="text-sm text-gray-500">
                        {lb.currentPeriod
                          ? `${lb.currentPeriod.name} (${formatLocalDate(new Date(lb.currentPeriod.startDate))} - ${formatLocalDate(new Date(lb.currentPeriod.endDate))})`
                          : `Cycle: ${lb.timeframe.toLowerCase()}`}
                      </p>
                    </div>
                    <Badge className="shrink-0 border border-amber-200 bg-amber-100 text-amber-800">
                      <Star className="h-3 w-3 mr-1" />
                      Featured
                    </Badge>
                  </div>

                  {/* Top 3 */}
                  {lb.currentPeriod && lb.currentPeriod.entries.length > 0 && (
                    <div className="space-y-2 mb-4">
                      {lb.currentPeriod.entries.slice(0, 3).map((entry, idx) => (
                        <div 
                          key={entry.id}
                          className={`flex flex-col gap-2 rounded-lg border p-2 sm:flex-row sm:items-center sm:justify-between ${
                            idx === 0 ? "border-amber-200 bg-amber-50" : "border-gray-200 bg-gray-50"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            {getPositionIcon(idx + 1)}
                            <span className="text-sm font-medium truncate max-w-[120px] sm:max-w-[180px]">
                              {entry.participant?.name || "Unknown"}
                            </span>
                          </div>
                          <span className="text-sm font-semibold text-gray-950">
                            {formatScore(entry.score, lb.metricUnit)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Prizes Preview */}
                  {lb.prizes.length > 0 && (
                    <div className="flex items-center gap-2 border-t border-gray-200 pt-3">
                      <Gift className="h-4 w-4 text-gray-400" />
                      <span className="text-xs text-gray-500">
                        Win: {lb.prizes[0].name}
                        {lb.prizes.length > 1 && ` + ${lb.prizes.length - 1} more`}
                      </span>
                    </div>
                  )}

                  {/* Your Rank */}
                  {myRanks[lb.id] && (
                    <div className="mt-3 flex flex-col gap-2 border-t border-gray-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-sm text-gray-500">Your Rank</span>
                      <span className="font-bold text-gray-950">
                        #{myRanks[lb.id]?.rank}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* All Leaderboards by Category */}
      {grouped.length > 0 && (
      <Tabs defaultValue={grouped[0]?.id || "content"} className="space-y-6">
        <TabsList className="h-auto w-fit max-w-full flex-wrap justify-start gap-1 rounded-xl border border-gray-200 bg-white/95 p-1 shadow-sm ring-1 ring-black/5">
          {grouped.map(cat => (
            <TabsTrigger key={cat.id} value={cat.id} className="gap-2 rounded-lg px-4 py-2 data-[state=active]:shadow-sm">
              {getCategoryIcon(cat.icon)}
              {cat.name}
              <Badge variant="secondary" className="ml-1 text-xs">
                {cat.leaderboards.length}
              </Badge>
            </TabsTrigger>
          ))}
        </TabsList>

        {grouped.map(cat => (
          <TabsContent key={cat.id} value={cat.id}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {cat.leaderboards.map(lb => (
                <Card 
                  key={lb.id} 
                  className="cursor-pointer border border-gray-200/80 bg-white shadow-sm shadow-gray-200/60 transition-all hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-lg hover:shadow-gray-200"
                  onClick={() => setSelectedLeaderboard(lb)}
                >
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between mb-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <div 
                          className="shrink-0 rounded-lg border border-gray-200 p-2"
                          style={{ backgroundColor: `${leaderboardAccentColor(lb.color)}20` }}
                        >
                          <Target
                            className="h-5 w-5"
                            style={{ color: resolveLeaderboardAccentTextColor(lb.color) }}
                          />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-semibold text-gray-900">{lb.name}</h3>
                          <p className="text-xs text-gray-500">
                            {lb.currentPeriod?.totalEntries || 0} participants •{" "}
                            {lb.currentPeriod
                              ? `active period ${formatLocalDate(new Date(lb.currentPeriod.startDate))} - ${formatLocalDate(new Date(lb.currentPeriod.endDate))}`
                              : "no active period"}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="h-5 w-5 text-gray-300" />
                    </div>

                    {/* Top Entries */}
                    {lb.currentPeriod && lb.currentPeriod.entries.length > 0 ? (
                      <div className="space-y-2">
                        {lb.currentPeriod.entries.slice(0, 5).map((entry, idx) => (
                          <div 
                            key={entry.id}
                            className="flex flex-col gap-1 rounded-lg px-2 py-1.5 sm:flex-row sm:items-center sm:justify-between odd:bg-gray-50/80"
                          >
                            <div className="flex items-center gap-3">
                              <div className="w-6 flex justify-center">
                                {idx < 3 ? getPositionIcon(idx + 1) : (
                                  <span className="text-sm text-gray-400">{idx + 1}</span>
                                )}
                              </div>
                              <span className="max-w-[150px] truncate text-sm text-gray-800 sm:max-w-[220px]">
                                {entry.participant?.name || "Unknown"}
                              </span>
                              {getRankChange(entry.rank, entry.previousRank)}
                            </div>
                            <span className="text-sm font-semibold text-gray-950">
                              {formatScore(entry.score, lb.metricUnit)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-400 text-center py-4">
                        No entries yet. Be the first!
                      </p>
                    )}

                    {/* Your Rank & Prize */}
                    <div className="mt-4 pt-4 border-t flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      {myRanks[lb.id] ? (
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4 text-gray-400" />
                          <span className="text-sm text-gray-600">
                            You: <span className="font-semibold">#{myRanks[lb.id]?.rank}</span>
                          </span>
                        </div>
                      ) : (
                        <span className="text-sm text-gray-400">Not ranked yet</span>
                      )}
                      {lb.prizes[0] && (
                        <div className="flex items-center gap-1 text-sm">
                          {getPrizeIcon(lb.prizes[0].prizeType)}
                          <span className="text-gray-600">{lb.prizes[0].name}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        ))}
      </Tabs>
      )}

      {/* Leaderboard Detail Modal */}
      {selectedLeaderboard && (
        <div 
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setSelectedLeaderboard(null)}
        >
          <Card 
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div 
              className="h-3"
              style={{ backgroundColor: leaderboardAccentColor(selectedLeaderboard.color) }}
            />
            <CardHeader>
              <div className="flex items-start justify-between">
                <div>
                  <CardTitle className="text-xl">{selectedLeaderboard.name}</CardTitle>
                  <p className="text-gray-500 text-sm mt-1">
                    {selectedLeaderboard.description || `Compete to be the best in ${selectedLeaderboard.metricName}!`}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSelectedLeaderboard(null)}>
                  ✕
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Period Info */}
              {selectedLeaderboard.currentPeriod && (
                <div className="flex flex-col gap-2 rounded-lg bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-gray-400" />
                    <span className="text-sm font-medium">{selectedLeaderboard.currentPeriod.name}</span>
                  </div>
                  <Badge>{selectedLeaderboard.currentPeriod.totalEntries} participants</Badge>
                </div>
              )}

              {/* Prizes */}
              {selectedLeaderboard.prizes.length > 0 && (
                <div>
                  <h3 className="font-semibold text-gray-900 mb-4 flex items-center gap-2">
                    <Gift className="h-5 w-5 text-amber-500" />
                    Prizes Up For Grabs
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {selectedLeaderboard.prizes.map(prize => (
                      <div 
                        key={prize.id}
                        className={`relative p-5 rounded-2xl text-center overflow-hidden ${
                          prize.position === 1 
                            ? "bg-gradient-to-br from-yellow-400 to-amber-500 text-white shadow-lg shadow-yellow-200" 
                            : prize.position === 2
                              ? "bg-gradient-to-br from-gray-300 to-gray-400 text-white shadow-lg shadow-gray-200"
                              : "bg-gradient-to-br from-amber-600 to-orange-600 text-white shadow-lg shadow-amber-200"
                        }`}
                      >
                        {/* Position Badge */}
                        <div className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-xs font-bold ${
                          prize.position === 1 
                            ? "bg-white/30 text-white" 
                            : prize.position === 2
                              ? "bg-white/30 text-white"
                              : "bg-white/30 text-white"
                        }`}>
                          {prize.position === 1 ? "🥇 1ST" : prize.position === 2 ? "🥈 2ND" : "🥉 3RD"}
                        </div>
                        
                        {/* Prize Icon */}
                        <div className="text-4xl mb-3 mt-4">
                          {prize.prizeType === "CASH" ? "💵" : 
                           prize.prizeType === "GIFT_CARD" ? "🎁" :
                           prize.prizeType === "HOLIDAY" ? "✈️" :
                           prize.prizeType === "MERCHANDISE" ? "👕" :
                           prize.prizeType === "SUBSCRIPTION" ? "⭐" : "🏆"}
                        </div>
                        
                        <p className="font-bold text-lg">{prize.name}</p>
                        {prize.prizeValue && (
                          <p className={`text-2xl font-bold mt-1 ${
                            prize.position === 1 ? "text-yellow-100" : "text-white/90"
                          }`}>
                            ${prize.prizeValue.toLocaleString()}
                          </p>
                        )}
                        {prize.sponsorName && (
                          <p className="text-xs mt-2 opacity-80">Sponsored by {prize.sponsorName}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Full Rankings */}
              <div>
                <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                  <Trophy className="h-5 w-5 text-violet-500" />
                  Rankings
                </h3>
                <div className="space-y-2">
                  {selectedLeaderboard.currentPeriod?.entries.map((entry, idx) => (
                    <div 
                      key={entry.id}
                      className={`flex flex-col gap-2 p-3 rounded-lg sm:flex-row sm:items-center sm:justify-between ${
                        idx === 0 ? "bg-yellow-50 border border-yellow-200" :
                        idx === 1 ? "bg-gray-50 border border-gray-200" :
                        idx === 2 ? "bg-amber-50 border border-amber-200" :
                        "bg-white border border-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-8 flex justify-center">
                          {getPositionIcon(idx + 1)}
                        </div>
                        <div>
                          <p className="font-medium">{entry.participant?.name || "Unknown"}</p>
                          {getRankChange(entry.rank, entry.previousRank)}
                        </div>
                      </div>
                      <div className="text-right">
                        <p 
                          className="font-bold"
                          style={{ color: resolveLeaderboardAccentTextColor(selectedLeaderboard.color) }}
                        >
                          {formatScore(entry.score, selectedLeaderboard.metricUnit)}
                        </p>
                        <p className="text-xs text-gray-400">{selectedLeaderboard.metricName}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Your Position */}
              {myRanks[selectedLeaderboard.id] && (
                <div 
                  className="p-4 rounded-xl text-white"
                  style={{
                    backgroundColor: leaderboardAccentColor(selectedLeaderboard.color),
                    color: getReadableLeaderboardForegroundColor(selectedLeaderboard.color),
                  }}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm opacity-80">Your Position</p>
                      <p className="text-3xl font-bold">#{myRanks[selectedLeaderboard.id]?.rank}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm opacity-80">Your Score</p>
                      <p className="text-2xl font-bold">
                        {formatScore(myRanks[selectedLeaderboard.id]?.score || 0, selectedLeaderboard.metricUnit)}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Empty State */}
      {leaderboards.length === 0 && !loading && (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-12 text-center">
            <Trophy className="h-16 w-16 mx-auto mb-4 text-gray-200" />
            <h3 className="text-lg font-medium text-gray-900 mb-2">No Active Leaderboards</h3>
            <p className="text-gray-500 mb-4">Check back soon for new competitions and prizes!</p>
            <Button 
              variant="outline" 
              onClick={fetchLeaderboards}
              className="mt-2"
            >
              Retry Loading
            </Button>
          </CardContent>
        </Card>
      )}
      
      {/* Debug: Show if we have data but grouped is empty */}
      {leaderboards.length > 0 && grouped.length === 0 && (
        <Card className="border-amber-200 bg-amber-50 shadow-sm mt-4">
          <CardContent className="p-4">
            <p className="text-amber-800 text-sm">
              Found {leaderboards.length} leaderboards but groups are empty. Categories may not match.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}



