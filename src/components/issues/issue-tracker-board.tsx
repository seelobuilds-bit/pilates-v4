"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  ClipboardList,
  Clock3,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

type IssueTrackerMode = "hq" | "studio"

type StudioSummary = {
  id: string
  name: string
  subdomain: string
}

type IssueMessage = {
  id: string
  content: string
  senderType: string
  senderName: string
  createdAt: string
  isRead: boolean
  isSystemMessage: boolean
}

type IssueConversation = {
  id: string
  subject: string
  status: string
  priority: string
  category: string | null
  studioId: string | null
  studio?: StudioSummary | null
  tags: string[]
  lastMessageAt: string
  createdAt: string
  unreadByHQ: boolean
  unreadByUser: boolean
  messages: IssueMessage[]
}

type IssueTrackerBoardProps = {
  mode: IssueTrackerMode
}

const ISSUE_CATEGORIES = [
  { value: "payments", label: "Payments & credits" },
  { value: "memberships", label: "Memberships" },
  { value: "bookings", label: "Bookings & waitlists" },
  { value: "customers", label: "Customer account" },
  { value: "schedule", label: "Schedule & classes" },
  { value: "marketing", label: "Marketing & emails" },
  { value: "website_app", label: "Website or app" },
  { value: "account_access", label: "Login & access" },
  { value: "feature_request", label: "Feature request" },
  { value: "other", label: "Other" },
] as const

const STATUS_OPTIONS = [
  { value: "OPEN", label: "New", className: "border-blue-200 bg-blue-50 text-blue-700" },
  { value: "IN_PROGRESS", label: "In progress", className: "border-amber-200 bg-amber-50 text-amber-700" },
  { value: "WAITING_CUSTOMER", label: "Waiting for studio", className: "border-violet-200 bg-violet-50 text-violet-700" },
  { value: "RESOLVED", label: "Resolved", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  { value: "CLOSED", label: "Closed", className: "border-gray-200 bg-gray-100 text-gray-600" },
] as const

const PRIORITY_OPTIONS = [
  { value: "LOW", label: "Low", className: "bg-gray-100 text-gray-700" },
  { value: "MEDIUM", label: "Normal", className: "bg-blue-50 text-blue-700" },
  { value: "HIGH", label: "High", className: "bg-orange-50 text-orange-700" },
  { value: "URGENT", label: "Urgent", className: "bg-red-50 text-red-700" },
] as const

function statusMeta(status: string) {
  return STATUS_OPTIONS.find((option) => option.value === status) ?? STATUS_OPTIONS[0]
}

function priorityMeta(priority: string) {
  return PRIORITY_OPTIONS.find((option) => option.value === priority) ?? PRIORITY_OPTIONS[1]
}

function categoryLabel(category: string | null) {
  return ISSUE_CATEGORIES.find((option) => option.value === category)?.label ?? "General"
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

function trackerReference(issue: IssueConversation) {
  return issue.tags.find((tag) => /^(RRF|RF-CQ|RE-CQ)-\d{3}$/.test(tag)) ?? null
}

export function IssueTrackerBoard({ mode }: IssueTrackerBoardProps) {
  const isHq = mode === "hq"
  const [issues, setIssues] = useState<IssueConversation[]>([])
  const [studios, setStudios] = useState<StudioSummary[]>([])
  const [selectedIssue, setSelectedIssue] = useState<IssueConversation | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showNewIssue, setShowNewIssue] = useState(false)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("active")
  const [studioFilter, setStudioFilter] = useState("all")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [reply, setReply] = useState("")
  const [newIssue, setNewIssue] = useState({
    subject: "",
    message: "",
    category: "other",
    priority: "MEDIUM",
    studioId: "",
  })

  const loadIssues = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch("/api/support/conversations", { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not load issues")
      setIssues(Array.isArray(data?.conversations) ? data.conversations : [])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load issues")
    } finally {
      setLoading(false)
    }
  }, [])

  const loadStudios = useCallback(async () => {
    if (!isHq) return
    try {
      const response = await fetch("/api/hq/studios", { cache: "no-store" })
      if (!response.ok) return
      const data = await response.json()
      const nextStudios = (Array.isArray(data) ? data : [])
        .map((studio) => ({ id: studio.id, name: studio.name, subdomain: studio.subdomain }))
        .sort((a, b) => a.name.localeCompare(b.name))
      setStudios(nextStudios)
    } catch (loadError) {
      console.error("Could not load studios for issue tracker", loadError)
    }
  }, [isHq])

  useEffect(() => {
    void loadIssues()
    void loadStudios()
  }, [loadIssues, loadStudios])

  const filteredIssues = useMemo(() => {
    const query = search.trim().toLowerCase()
    return issues.filter((issue) => {
      if (statusFilter === "active" && ["RESOLVED", "CLOSED"].includes(issue.status)) return false
      if (statusFilter !== "all" && statusFilter !== "active" && issue.status !== statusFilter) return false
      if (studioFilter !== "all" && issue.studioId !== studioFilter) return false
      if (categoryFilter !== "all" && issue.category !== categoryFilter) return false
      if (!query) return true
      const latestMessage = issue.messages[0]?.content || ""
      return [
        issue.subject,
        issue.studio?.name,
        issue.category,
        latestMessage,
        ...issue.tags,
      ].some((value) => value?.toLowerCase().includes(query))
    })
  }, [categoryFilter, issues, search, statusFilter, studioFilter])

  const stats = useMemo(() => ({
    active: issues.filter((issue) => !["RESOLVED", "CLOSED"].includes(issue.status)).length,
    urgent: issues.filter((issue) => issue.priority === "URGENT" && !["RESOLVED", "CLOSED"].includes(issue.status)).length,
    waiting: issues.filter((issue) => issue.status === "WAITING_CUSTOMER").length,
    resolved: issues.filter((issue) => ["RESOLVED", "CLOSED"].includes(issue.status)).length,
  }), [issues])

  const openIssue = async (issue: IssueConversation) => {
    setSelectedIssue(issue)
    setDetailLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/support/conversations/${issue.id}`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not open this issue")
      setSelectedIssue(data.conversation)
      setIssues((current) => current.map((item) => item.id === issue.id ? { ...item, ...data.conversation } : item))
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not open this issue")
    } finally {
      setDetailLoading(false)
    }
  }

  const createIssue = async () => {
    if (!newIssue.subject.trim() || !newIssue.message.trim()) {
      setError("Add a short title and enough detail for us to understand the issue.")
      return
    }
    if (isHq && !newIssue.studioId) {
      setError("Choose the studio this issue belongs to.")
      return
    }

    setSaving(true)
    setError("")
    setSuccess("")
    try {
      const response = await fetch("/api/support/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newIssue),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not add the issue")
      setIssues((current) => [data.conversation, ...current])
      setSelectedIssue(data.conversation)
      setNewIssue({ subject: "", message: "", category: "other", priority: "MEDIUM", studioId: "" })
      setShowNewIssue(false)
      setSuccess("Issue added. It is now visible in the shared tracker.")
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not add the issue")
    } finally {
      setSaving(false)
    }
  }

  const sendUpdate = async () => {
    if (!selectedIssue || !reply.trim()) return
    setSaving(true)
    setError("")
    try {
      const response = await fetch(`/api/support/conversations/${selectedIssue.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: reply }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not send the update")
      setReply("")
      await openIssue(selectedIssue)
      await loadIssues()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not send the update")
    } finally {
      setSaving(false)
    }
  }

  const updateIssue = async (changes: { status?: string; priority?: string }) => {
    if (!selectedIssue || !isHq) return
    setSaving(true)
    setError("")
    try {
      const response = await fetch(`/api/support/conversations/${selectedIssue.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not update the issue")
      await openIssue({ ...selectedIssue, ...data.conversation })
      await loadIssues()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not update the issue")
    } finally {
      setSaving(false)
    }
  }

  const unreadForViewer = (issue: IssueConversation) => isHq ? issue.unreadByHQ : issue.unreadByUser

  return (
    <div className="min-h-screen bg-gray-50/60 px-3 py-4 sm:px-5 sm:py-6 lg:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium text-violet-700">
              <ClipboardList className="h-4 w-4" />
              Shared issue tracker
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-950 sm:text-3xl">
              {isHq ? "Studio issues" : "Issues & updates"}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-600 sm:text-base">
              {isHq
                ? "See every studio issue, record progress and keep the next action clear in one place."
                : "See what we are working on for your studio, follow progress and add a new issue without it getting lost in chat."}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void loadIssues()} disabled={loading}>
              <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} />
              Refresh
            </Button>
            <Button onClick={() => setShowNewIssue((current) => !current)} className="bg-violet-700 hover:bg-violet-800">
              <Plus className="mr-2 h-4 w-4" />
              Add issue
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Active", value: stats.active, icon: CircleDot, color: "text-blue-600" },
            { label: "Urgent", value: stats.urgent, icon: ShieldAlert, color: "text-red-600" },
            { label: "Waiting on studio", value: stats.waiting, icon: Clock3, color: "text-violet-600" },
            { label: "Resolved", value: stats.resolved, icon: CheckCircle2, color: "text-emerald-600" },
          ].map((stat) => (
            <Card key={stat.label} className="border-gray-200 shadow-sm">
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{stat.label}</p>
                  <p className="mt-1 text-2xl font-bold text-gray-950">{stat.value}</p>
                </div>
                <stat.icon className={cn("h-6 w-6", stat.color)} />
              </CardContent>
            </Card>
          ))}
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
        {success && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            {success}
          </div>
        )}

        {showNewIssue && (
          <Card className="border-violet-200 shadow-sm">
            <CardHeader>
              <CardTitle>Add an issue</CardTitle>
              <CardDescription>
                Tell us what happened, what you expected and who is affected. Do not include passwords, full card numbers or sensitive health details.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 lg:grid-cols-2">
              {isHq && (
                <div className="space-y-2 lg:col-span-2">
                  <Label>Studio</Label>
                  <Select value={newIssue.studioId} onValueChange={(studioId) => setNewIssue((current) => ({ ...current, studioId }))}>
                    <SelectTrigger><SelectValue placeholder="Choose a studio" /></SelectTrigger>
                    <SelectContent>
                      {studios.map((studio) => <SelectItem key={studio.id} value={studio.id}>{studio.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-2 lg:col-span-2">
                <Label htmlFor="issue-title">Short title</Label>
                <Input
                  id="issue-title"
                  value={newIssue.subject}
                  onChange={(event) => setNewIssue((current) => ({ ...current, subject: event.target.value }))}
                  placeholder="For example: Member paid but received no credits"
                  maxLength={160}
                />
              </div>
              <div className="space-y-2">
                <Label>Area</Label>
                <Select value={newIssue.category} onValueChange={(category) => setNewIssue((current) => ({ ...current, category }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ISSUE_CATEGORIES.map((category) => <SelectItem key={category.value} value={category.value}>{category.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Impact</Label>
                <Select value={newIssue.priority} onValueChange={(priority) => setNewIssue((current) => ({ ...current, priority }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITY_OPTIONS.map((priority) => <SelectItem key={priority.value} value={priority.value}>{priority.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 lg:col-span-2">
                <Label htmlFor="issue-detail">What happened?</Label>
                <Textarea
                  id="issue-detail"
                  value={newIssue.message}
                  onChange={(event) => setNewIssue((current) => ({ ...current, message: event.target.value }))}
                  placeholder={"What happened?\nWhat did you expect instead?\nWho or what is affected?\nWhen did it happen?\nCan it be repeated?"}
                  className="min-h-40"
                  maxLength={5000}
                />
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row lg:col-span-2">
                <Button variant="outline" onClick={() => setShowNewIssue(false)} disabled={saving}>Cancel</Button>
                <Button onClick={() => void createIssue()} disabled={saving} className="bg-violet-700 hover:bg-violet-800">
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                  Add to tracker
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        <Card className="border-gray-200 shadow-sm">
          <CardContent className={cn(
            "grid gap-3 p-4",
            isHq ? "lg:grid-cols-[minmax(0,1fr)_190px_190px_190px]" : "lg:grid-cols-[minmax(0,1fr)_220px_220px]"
          )}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, detail or reference" className="pl-9" />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active issues</SelectItem>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUS_OPTIONS.map((status) => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All areas</SelectItem>
                {ISSUE_CATEGORIES.map((category) => <SelectItem key={category.value} value={category.value}>{category.label}</SelectItem>)}
              </SelectContent>
            </Select>
            {isHq && (
              <Select value={studioFilter} onValueChange={setStudioFilter}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All studios</SelectItem>
                  {studios.map((studio) => <SelectItem key={studio.id} value={studio.id}>{studio.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </CardContent>
        </Card>

        <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(360px,0.9fr)_minmax(0,1.35fr)]">
          <Card className="min-w-0 border-gray-200 shadow-sm">
            <CardHeader className="border-b border-gray-100 pb-4">
              <CardTitle className="text-lg">{filteredIssues.length} {filteredIssues.length === 1 ? "issue" : "issues"}</CardTitle>
              <CardDescription>Newest activity first</CardDescription>
            </CardHeader>
            <CardContent className="max-h-[760px] space-y-2 overflow-y-auto p-3">
              {loading ? (
                <div className="flex min-h-48 items-center justify-center text-sm text-gray-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading issues
                </div>
              ) : filteredIssues.length === 0 ? (
                <div className="rounded-xl border border-dashed border-gray-200 px-4 py-12 text-center">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
                  <p className="mt-3 font-medium text-gray-900">No matching issues</p>
                  <p className="mt-1 text-sm text-gray-500">Try another filter or add a new issue.</p>
                </div>
              ) : filteredIssues.map((issue) => {
                const status = statusMeta(issue.status)
                const priority = priorityMeta(issue.priority)
                const reference = trackerReference(issue)
                return (
                  <button
                    key={issue.id}
                    type="button"
                    onClick={() => void openIssue(issue)}
                    className={cn(
                      "w-full rounded-xl border p-4 text-left transition hover:border-violet-300 hover:bg-violet-50/30",
                      selectedIssue?.id === issue.id ? "border-violet-400 bg-violet-50/50" : "border-gray-200 bg-white"
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {unreadForViewer(issue) && <span className="h-2 w-2 rounded-full bg-violet-600" aria-label="Unread update" />}
                          {reference && <span className="text-xs font-semibold text-violet-700">{reference}</span>}
                          <Badge variant="outline" className={status.className}>{status.label}</Badge>
                          <Badge className={cn("border-0", priority.className)}>{priority.label}</Badge>
                        </div>
                        <p className="mt-2 font-semibold leading-5 text-gray-950">{issue.subject}</p>
                        <p className="mt-1 line-clamp-2 text-sm leading-5 text-gray-600">{issue.messages[0]?.content || "No update yet"}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                          {isHq && <span className="inline-flex items-center gap-1"><Building2 className="h-3.5 w-3.5" />{issue.studio?.name || "Platform"}</span>}
                          <span>{categoryLabel(issue.category)}</span>
                          <span>{formatDate(issue.lastMessageAt)}</span>
                        </div>
                      </div>
                      <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-gray-400" />
                    </div>
                  </button>
                )
              })}
            </CardContent>
          </Card>

          <Card className="min-w-0 border-gray-200 shadow-sm">
            {!selectedIssue ? (
              <CardContent className="flex min-h-[420px] flex-col items-center justify-center px-6 text-center">
                <MessageSquare className="h-10 w-10 text-gray-300" />
                <p className="mt-4 font-semibold text-gray-900">Choose an issue</p>
                <p className="mt-1 max-w-sm text-sm leading-6 text-gray-500">Open an issue to see the full context, every update and what happens next.</p>
              </CardContent>
            ) : (
              <>
                <CardHeader className="border-b border-gray-100">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-gray-500">
                        {trackerReference(selectedIssue) && <span className="text-violet-700">{trackerReference(selectedIssue)}</span>}
                        <span>{categoryLabel(selectedIssue.category)}</span>
                        {selectedIssue.studio?.name && <span>• {selectedIssue.studio.name}</span>}
                      </div>
                      <CardTitle className="mt-2 text-xl leading-7">{selectedIssue.subject}</CardTitle>
                      <CardDescription className="mt-2">Opened {formatDate(selectedIssue.createdAt)}</CardDescription>
                    </div>
                    {detailLoading && <Loader2 className="h-5 w-5 animate-spin text-violet-600" />}
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {isHq ? (
                      <>
                        <div className="space-y-2">
                          <Label>Status</Label>
                          <Select value={selectedIssue.status} onValueChange={(status) => void updateIssue({ status })} disabled={saving}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{STATUS_OPTIONS.map((status) => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label>Priority</Label>
                          <Select value={selectedIssue.priority} onValueChange={(priority) => void updateIssue({ priority })} disabled={saving}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>{PRIORITY_OPTIONS.map((priority) => <SelectItem key={priority.value} value={priority.value}>{priority.label}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap gap-2 sm:col-span-2">
                        <Badge variant="outline" className={statusMeta(selectedIssue.status).className}>{statusMeta(selectedIssue.status).label}</Badge>
                        <Badge className={cn("border-0", priorityMeta(selectedIssue.priority).className)}>{priorityMeta(selectedIssue.priority).label} impact</Badge>
                      </div>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-5 p-4 sm:p-6">
                  <div className="max-h-[470px] space-y-4 overflow-y-auto pr-1">
                    {selectedIssue.messages.map((message) => (
                      <div
                        key={message.id}
                        className={cn(
                          "rounded-xl border p-4",
                          message.isSystemMessage
                            ? "border-gray-200 bg-gray-50"
                            : message.senderType === "hq"
                              ? "border-violet-200 bg-violet-50/60"
                              : "border-blue-200 bg-blue-50/50"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-gray-900">
                            {message.isSystemMessage ? "Tracker update" : message.senderType === "hq" ? `CURRENT · ${message.senderName}` : message.senderName}
                          </p>
                          <p className="text-xs text-gray-500">{formatDate(message.createdAt)}</p>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-gray-700">{message.content}</p>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-gray-100 pt-5">
                    <Label htmlFor="issue-update">{isHq ? "Post a progress update" : "Add more information or ask for an update"}</Label>
                    <Textarea
                      id="issue-update"
                      value={reply}
                      onChange={(event) => setReply(event.target.value)}
                      placeholder={isHq ? "Explain what changed, what happens next and who owns it." : "Add anything that will help us understand or confirm the issue."}
                      className="mt-2 min-h-28"
                      maxLength={5000}
                    />
                    <div className="mt-3 flex justify-end">
                      <Button onClick={() => void sendUpdate()} disabled={saving || !reply.trim()} className="bg-violet-700 hover:bg-violet-800">
                        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                        Post update
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
