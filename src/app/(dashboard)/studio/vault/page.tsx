"use client"

import { useState, useEffect, useRef, type ChangeEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { VaultWatchingPanel } from "@/components/vault/vault-watching-panel"
import { AffiliateReport } from "@/components/studio/owner-reports/affiliate-report"
import { uploadFileDirect } from "@/lib/direct-upload"
import { getCurrencySymbol } from "@/lib/utils"
import {
  BarChart3,
  CheckCircle,
  Crown,
  Folder,
  Link2,
  Loader2,
  Lock,
  Plus,
  Save,
  Trash2,
  Unlock,
  Users,
} from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"

// Courses as the Subscription tab needs them: which ones the Vault subscription covers.
interface Course {
  id: string
  title: string
  audience: "STUDIO_OWNERS" | "TEACHERS" | "CLIENTS" | "ALL"
  isPublished: boolean
  includeInSubscription: boolean
  enrollmentCount: number
}

interface VaultFolder {
  id: string
  title: string
  description: string | null
  thumbnailUrl: string | null
  isPublished: boolean
  forMembers: boolean
  isLegacyPaidCourse: boolean
  videoCount: number
  freeCount: number
  paidCount: number
  people: number
}

interface SubscriptionPlan {
  id: string
  name: string
  description: string
  audience: "STUDIO_OWNERS" | "TEACHERS" | "CLIENTS"
  monthlyPrice: number
  quarterlyPrice: number | null
  yearlyPrice: number | null
  currency?: string
  features: string[]
  includesClasses: boolean
  classCreditsPerMonth: number | null
  isActive: boolean
  activeSubscribers: number
  includedCourses: Array<{ id: string; title: string }>
  communityChat: { id: string; isEnabled: boolean } | null
}

function folderLine(folder: VaultFolder) {
  const parts = [`${folder.videoCount} ${folder.videoCount === 1 ? "video" : "videos"}`]
  if (folder.freeCount > 0 && folder.paidCount > 0) parts.push(`${folder.freeCount} free · ${folder.paidCount} paid`)
  else if (folder.paidCount > 0) parts.push("all paid")
  else if (folder.videoCount > 0) parts.push("all free")
  return parts.join(" · ")
}

export default function StudioVaultPage() {
  const router = useRouter()
  const { data: session } = useSession()
  const isDemoSession = session?.user?.isDemoSession === true
  const [loading, setLoading] = useState(true)
  const [folders, setFolders] = useState<VaultFolder[]>([])
  const [courses, setCourses] = useState<Course[]>([])

  // Subscription Plans (3 tiers)
  const [subscriptionPlans, setSubscriptionPlans] = useState<SubscriptionPlan[]>([])
  const [selectedTier, setSelectedTier] = useState<"STUDIO_OWNERS" | "TEACHERS" | "CLIENTS">("CLIENTS")
  const [editingPlan, setEditingPlan] = useState({
    audience: "CLIENTS" as "STUDIO_OWNERS" | "TEACHERS" | "CLIENTS",
    name: "",
    description: "",
    monthlyPrice: 49,
    quarterlyPrice: 129,
    yearlyPrice: 399,
    features: [] as string[],
    includesClasses: false,
    classCreditsPerMonth: 0
  })
  const [savingPlan, setSavingPlan] = useState(false)
  // Plans are saved in the studio's own currency (from GET /api/vault/subscription).
  const [planCurrency, setPlanCurrency] = useState("USD")
  const planSymbol = getCurrencySymbol(planCurrency)
  const [newFeature, setNewFeature] = useState("")

  // New folder
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [uploadingThumbnail, setUploadingThumbnail] = useState(false)
  const thumbnailInputRef = useRef<HTMLInputElement | null>(null)
  const [newFolder, setNewFolder] = useState({ title: "", description: "", thumbnailUrl: "", isPublished: true })

  useEffect(() => {
    fetchData()
  }, [])

  function showDemoReadonlyMessage() {
    alert("Demo account is read-only.")
  }

  async function uploadFolderCover(file: File) {
    setUploadingThumbnail(true)
    try {
      const data = await uploadFileDirect(file, {
        type: "thumbnail",
        folder: "vault/course-thumbnails",
      })
      setNewFolder((prev) => ({ ...prev, thumbnailUrl: data.url }))
    } catch (error) {
      console.error("Cover upload failed:", error)
      setCreateError(friendlyErrorMessage(error, "The picture didn't upload. Please try again."))
    } finally {
      setUploadingThumbnail(false)
    }
  }

  async function onThumbnailChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    await uploadFolderCover(file)
    event.target.value = ""
  }

  async function fetchData() {
    try {
      const [foldersRes, coursesRes, subRes] = await Promise.all([
        fetch("/api/vault/folders"),
        fetch("/api/vault/courses"),
        fetch("/api/vault/subscription")
      ])

      if (foldersRes.ok) {
        const data = await foldersRes.json()
        setFolders(data.folders || [])
      }

      if (coursesRes.ok) {
        const data = await coursesRes.json()
        setCourses(data.courses || [])
      }

      if (subRes.ok) {
        const data = await subRes.json()
        setSubscriptionPlans(data.plans || [])
        if (data.currency) setPlanCurrency(data.currency)

        // Set initial editing plan from selected tier
        const currentPlan = data.plans?.find((p: SubscriptionPlan) => p.audience === selectedTier)
        if (currentPlan) {
          setEditingPlan({
            audience: currentPlan.audience,
            name: currentPlan.name,
            description: currentPlan.description,
            monthlyPrice: currentPlan.monthlyPrice,
            quarterlyPrice: currentPlan.quarterlyPrice || 0,
            yearlyPrice: currentPlan.yearlyPrice || 0,
            features: currentPlan.features || [],
            includesClasses: currentPlan.includesClasses,
            classCreditsPerMonth: currentPlan.classCreditsPerMonth || 0
          })
        }
      }
    } catch (err) {
      console.error("Failed to fetch vault data:", err)
    }
    setLoading(false)
  }

  async function createFolder() {
    if (isDemoSession) {
      showDemoReadonlyMessage()
      return
    }
    if (!newFolder.title.trim()) {
      setCreateError("Give the folder a name.")
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch("/api/vault/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newFolder)
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.folderId) throw new Error(data?.error || "The folder wasn't created. Please try again.")
      router.push(`/studio/vault/${data.folderId}`)
    } catch (err) {
      setCreateError(friendlyErrorMessage(err, "The folder wasn't created. Please try again."))
      setCreating(false)
    }
  }

  async function toggleSubscriptionInclusion(courseId: string, include: boolean) {
    if (isDemoSession) {
      showDemoReadonlyMessage()
      return
    }
    try {
      const res = await fetch("/api/vault/subscription", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, includeInSubscription: include })
      })

      if (res.ok) {
        setCourses(courses.map(c =>
          c.id === courseId ? { ...c, includeInSubscription: include } : c
        ))
      }
    } catch (err) {
      console.error("Failed to toggle subscription inclusion:", err)
    }
  }

  async function saveSubscriptionPlan() {
    if (isDemoSession) {
      showDemoReadonlyMessage()
      return
    }
    setSavingPlan(true)
    try {
      const res = await fetch("/api/vault/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingPlan)
      })

      if (res.ok) {
        // Refresh plans
        const plansRes = await fetch("/api/vault/subscription")
        if (plansRes.ok) {
          const data = await plansRes.json()
          setSubscriptionPlans(data.plans || [])
          if (data.currency) setPlanCurrency(data.currency)
        }
      }
    } catch (err) {
      console.error("Failed to save subscription plan:", err)
    }
    setSavingPlan(false)
  }

  function selectTier(tier: "STUDIO_OWNERS" | "TEACHERS" | "CLIENTS") {
    setSelectedTier(tier)
    const existingPlan = subscriptionPlans.find(p => p.audience === tier)
    if (existingPlan) {
      setEditingPlan({
        audience: tier,
        name: existingPlan.name,
        description: existingPlan.description,
        monthlyPrice: existingPlan.monthlyPrice,
        quarterlyPrice: existingPlan.quarterlyPrice || 0,
        yearlyPrice: existingPlan.yearlyPrice || 0,
        features: existingPlan.features || [],
        includesClasses: existingPlan.includesClasses,
        classCreditsPerMonth: existingPlan.classCreditsPerMonth || 0
      })
    } else {
      // Default values for new tier
      const defaults: Record<string, { name: string; description: string }> = {
        STUDIO_OWNERS: {
          name: "Studio Owner Vault",
          description: "Exclusive business growth courses and community for studio owners."
        },
        TEACHERS: {
          name: "Teacher Vault",
          description: "Advanced teaching skills and career development for Pilates instructors."
        },
        CLIENTS: {
          name: "At-Home Vault",
          description: "Unlimited at-home workouts and community support for your fitness journey."
        }
      }
      setEditingPlan({
        audience: tier,
        name: defaults[tier].name,
        description: defaults[tier].description,
        monthlyPrice: tier === "STUDIO_OWNERS" ? 99 : tier === "TEACHERS" ? 49 : 29,
        quarterlyPrice: tier === "STUDIO_OWNERS" ? 249 : tier === "TEACHERS" ? 129 : 79,
        yearlyPrice: tier === "STUDIO_OWNERS" ? 799 : tier === "TEACHERS" ? 399 : 249,
        features: ["Access to all courses", "Community chat", "New content weekly"],
        includesClasses: false,
        classCreditsPerMonth: 0
      })
    }
  }

  function addFeature() {
    if (newFeature.trim()) {
      setEditingPlan({
        ...editingPlan,
        features: [...editingPlan.features, newFeature.trim()]
      })
      setNewFeature("")
    }
  }

  function removeFeature(index: number) {
    setEditingPlan({
      ...editingPlan,
      features: editingPlan.features.filter((_, i) => i !== index)
    })
  }

  if (loading) {
    return (
      <div className="h-[calc(100vh-4rem)] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {isDemoSession && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Demo mode is read-only. You can look around the vault, but folder, video and subscription changes are disabled.
        </div>
      )}
      {/* Header */}
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">The Vault</h1>
          <p className="text-gray-500 mt-1 max-w-2xl">
            Folders of videos for your members. Free videos need only an account at the studio; paid videos need the Vault subscription.
          </p>
        </div>
        <Button
          onClick={() => (isDemoSession ? showDemoReadonlyMessage() : setShowCreateModal(true))}
          disabled={isDemoSession}
          className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
        >
          <Plus className="h-4 w-4 mr-2" />
          New folder
        </Button>
      </div>

      <Tabs defaultValue="folders" className="space-y-6">
        <TabsList className="bg-white border flex w-fit max-w-full overflow-x-auto whitespace-nowrap">
          <TabsTrigger value="folders" className="shrink-0">
            <Folder className="h-4 w-4 mr-2" />
            Folders
          </TabsTrigger>
          <TabsTrigger value="watching" className="shrink-0">
            <BarChart3 className="h-4 w-4 mr-2" />
            Watching
          </TabsTrigger>
          <TabsTrigger value="subscription" className="shrink-0">
            <Crown className="h-4 w-4 mr-2" />
            Subscription
          </TabsTrigger>
          <TabsTrigger value="affiliates" className="shrink-0">
            <Link2 className="h-4 w-4 mr-2" />
            Affiliates
          </TabsTrigger>
        </TabsList>

        {/* Folders Tab */}
        <TabsContent value="folders" className="space-y-4">
          {folders.length === 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="py-12 text-center">
                <Folder className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                <h3 className="font-medium text-gray-900 mb-1">No folders yet</h3>
                <p className="text-gray-500 mb-4">Make a folder like &quot;Stretching series&quot;, then add a few videos to it.</p>
                <Button
                  onClick={() => (isDemoSession ? showDemoReadonlyMessage() : setShowCreateModal(true))}
                  disabled={isDemoSession}
                  className="bg-violet-600 hover:bg-violet-700"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  New folder
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {folders.map(folder => (
                <Link key={folder.id} href={`/studio/vault/${folder.id}`} className="block">
                  <Card className="h-full overflow-hidden border-0 shadow-sm transition-shadow hover:shadow-md">
                    <CardContent className="p-0">
                      <div
                        className="relative flex aspect-video items-end bg-cover bg-center p-4"
                        style={
                          folder.thumbnailUrl
                            ? { backgroundImage: `url(${JSON.stringify(folder.thumbnailUrl)})` }
                            : { background: "linear-gradient(135deg, #7c3aed, #1f2937)" }
                        }
                      >
                        {folder.thumbnailUrl ? <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" /> : null}
                        <span className="relative text-lg font-semibold text-white">{folder.title}</span>
                        <div className="absolute right-3 top-3 flex gap-1.5">
                          {!folder.forMembers ? <Badge className="bg-white/90 text-gray-700">Not for members</Badge> : null}
                          {folder.isPublished ? (
                            <Badge className="bg-green-500 text-white">Showing</Badge>
                          ) : (
                            <Badge className="bg-white/90 text-gray-700">Hidden</Badge>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1 p-4 text-sm text-gray-600">
                        <span>{folderLine(folder)}</span>
                        <span className="flex items-center gap-1.5 text-gray-500">
                          <Users className="h-3.5 w-3.5" />
                          {folder.people === 1 ? "1 person watched" : `${folder.people} people watched`}
                        </span>
                        {folder.isLegacyPaidCourse ? (
                          <span className="text-xs text-amber-700">Older paid course: members buy it on its own page.</span>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Watching Tab */}
        <TabsContent value="watching" className="space-y-4">
          <VaultWatchingPanel />
        </TabsContent>

        {/* Subscription Tab */}
        <TabsContent value="subscription" className="space-y-6">
          {/* 3 Subscription Tiers Header */}
          <div>
            <div>
              <h3 className="text-lg font-semibold text-gray-900">Subscription Tiers</h3>
              <p className="text-sm text-gray-500">
                Configure 3 subscription types with their own community chats. 
                <strong className="text-violet-600"> Click a tier below, fill in the details, and click Save to create it.</strong>
              </p>
            </div>
          </div>

          {/* Tier Selection */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { key: "STUDIO_OWNERS" as const, label: "Studio Owners", icon: "🏢", color: "purple" },
              { key: "TEACHERS" as const, label: "Teachers", icon: "🎓", color: "blue" },
              { key: "CLIENTS" as const, label: "At-Home Members", icon: "🏠", color: "green" }
            ].map(tier => {
              const plan = subscriptionPlans.find(p => p.audience === tier.key)
              return (
                <Card 
                  key={tier.key}
                  className={`border-2 cursor-pointer transition-all ${
                    selectedTier === tier.key 
                      ? `border-${tier.color}-500 bg-${tier.color}-50` 
                      : "border-gray-200 hover:border-gray-300"
                  }`}
                  onClick={() => selectTier(tier.key)}
                >
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-2xl">{tier.icon}</span>
                      {plan ? (
                        <Badge className="bg-green-100 text-green-700">Active</Badge>
                      ) : (
                        <Badge variant="secondary">Not Set Up</Badge>
                      )}
                    </div>
                    <h4 className="font-semibold text-gray-900">{tier.label}</h4>
                    {plan ? (
                      <div className="mt-2 text-sm text-gray-500">
                        <p>{getCurrencySymbol(plan.currency || planCurrency)}{plan.monthlyPrice}/mo • {plan.activeSubscribers} subscribers</p>
                        <p>{plan.includedCourses.length} courses included</p>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-gray-400">Click to configure</p>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>

          {/* Selected Tier Configuration */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Plan Configuration */}
            <div className="lg:col-span-2 space-y-6">
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <h3 className="font-semibold text-gray-900">
                      {selectedTier === "STUDIO_OWNERS" ? "Studio Owners" : selectedTier === "TEACHERS" ? "Teachers" : "At-Home Members"} Plan
                    </h3>
                    <Badge className={subscriptionPlans.find(p => p.audience === selectedTier) ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-700"}>
                      {subscriptionPlans.find(p => p.audience === selectedTier) ? "Active" : "Not Set Up"}
                    </Badge>
                  </div>
                  
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Plan Name</Label>
                      <Input
                        value={editingPlan.name}
                        onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                        placeholder="e.g., Studio Owner Vault"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Description</Label>
                      <Textarea
                        value={editingPlan.description}
                        onChange={(e) => setEditingPlan({ ...editingPlan, description: e.target.value })}
                        placeholder="Describe what subscribers get..."
                        rows={3}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div className="space-y-2">
                        <Label>Monthly ({planSymbol})</Label>
                        <Input
                          type="number"
                          value={editingPlan.monthlyPrice}
                          onChange={(e) => setEditingPlan({ ...editingPlan, monthlyPrice: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Quarterly ({planSymbol})</Label>
                        <Input
                          type="number"
                          value={editingPlan.quarterlyPrice}
                          onChange={(e) => setEditingPlan({ ...editingPlan, quarterlyPrice: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Yearly ({planSymbol})</Label>
                        <Input
                          type="number"
                          value={editingPlan.yearlyPrice}
                          onChange={(e) => setEditingPlan({ ...editingPlan, yearlyPrice: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Features (bullet points)</Label>
                      <div className="space-y-2">
                        {editingPlan.features.map((feature, i) => (
                        <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <Input value={feature} disabled className="flex-1" />
                            <Button variant="ghost" size="sm" disabled={isDemoSession} onClick={() => removeFeature(i)}>
                              <Trash2 className="h-4 w-4 text-red-500" />
                            </Button>
                          </div>
                        ))}
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <Input
                            value={newFeature}
                            onChange={(e) => setNewFeature(e.target.value)}
                            placeholder="Add a feature..."
                            disabled={isDemoSession}
                            onKeyPress={(e) => e.key === "Enter" && addFeature()}
                          />
                          <Button variant="outline" size="sm" disabled={isDemoSession} onClick={addFeature}>
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>

                    <Button 
                      onClick={saveSubscriptionPlan} 
                      disabled={savingPlan || !editingPlan.name || isDemoSession}
                      className={`w-full ${subscriptionPlans.find(p => p.audience === selectedTier) 
                        ? "bg-violet-600 hover:bg-violet-700" 
                        : "bg-green-600 hover:bg-green-700"}`}
                      size="lg"
                    >
                      {savingPlan ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                      {subscriptionPlans.find(p => p.audience === selectedTier) 
                        ? `Update ${selectedTier === "STUDIO_OWNERS" ? "Studio Owners" : selectedTier === "TEACHERS" ? "Teachers" : "At-Home"} Community`
                        : `Create ${selectedTier === "STUDIO_OWNERS" ? "Studio Owners" : selectedTier === "TEACHERS" ? "Teachers" : "At-Home"} Community`}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Courses for this tier */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <h3 className="font-semibold text-gray-900 mb-2">Courses for {selectedTier === "STUDIO_OWNERS" ? "Studio Owners" : selectedTier === "TEACHERS" ? "Teachers" : "At-Home Members"}</h3>
                  <p className="text-sm text-gray-500 mb-4">Courses with matching audience will be included in this subscription</p>
                  
                  <div className="space-y-3">
                    {courses.filter(c => c.audience === selectedTier || c.audience === "ALL").map(course => (
                      <div key={course.id} className="flex flex-col gap-3 p-3 bg-gray-50 rounded-lg sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-violet-100 rounded-lg flex items-center justify-center">
                            {course.includeInSubscription ? (
                              <Unlock className="h-4 w-4 text-violet-600" />
                            ) : (
                              <Lock className="h-4 w-4 text-gray-400" />
                            )}
                          </div>
                          <div>
                            <p className="font-medium text-gray-900 text-sm">{course.title}</p>
                            <p className="text-xs text-gray-500">{course.enrollmentCount} enrolled</p>
                          </div>
                        </div>
                        <Switch
                          checked={course.includeInSubscription}
                          disabled={isDemoSession}
                          onCheckedChange={(v) => toggleSubscriptionInclusion(course.id, v)}
                        />
                      </div>
                    ))}
                    {courses.filter(c => c.audience === selectedTier || c.audience === "ALL").length === 0 && (
                      <p className="text-center py-4 text-gray-500 text-sm">
                        No courses for this audience yet. Create courses with the &quot;{selectedTier === "STUDIO_OWNERS" ? "Studio Owners" : selectedTier === "TEACHERS" ? "Teachers" : "Clients"}&quot; audience.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Preview & Stats */}
            <div className="space-y-6">
              {/* Preview Card */}
              <Card className="border-0 shadow-sm bg-gradient-to-br from-violet-50 to-purple-50">
                <CardContent className="p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <Crown className="h-5 w-5 text-violet-600" />
                    <h3 className="font-semibold text-gray-900">Preview</h3>
                  </div>
                  <h4 className="text-xl font-bold text-gray-900 mb-2">{editingPlan.name || "Plan Name"}</h4>
                  <p className="text-gray-600 text-sm mb-4">{editingPlan.description || "Plan description..."}</p>
                  
                  <div className="flex items-baseline gap-2 mb-4">
                    <span className="text-3xl font-bold text-violet-600">{planSymbol}{editingPlan.monthlyPrice}</span>
                    <span className="text-gray-500">/month</span>
                  </div>

                  <ul className="space-y-2 mb-4">
                    <li className="flex items-center gap-2 text-sm">
                      <CheckCircle className="h-4 w-4 text-green-500" />
                      Community chat access
                    </li>
                    {editingPlan.features.slice(0, 3).map((feature, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        {feature}
                      </li>
                    ))}
                  </ul>

                  <Button className="w-full bg-violet-600 hover:bg-violet-700" disabled>
                    Subscribe (Preview)
                  </Button>
                </CardContent>
              </Card>

              {/* Stats Card */}
              <Card className="border-0 shadow-sm">
                <CardContent className="p-4">
                  <h3 className="font-semibold text-gray-900 text-sm mb-3">Plan Stats</h3>
                  <div className="space-y-2">
                    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-500">Active Subscribers</span>
                      <span className="font-medium">{subscriptionPlans.find(p => p.audience === selectedTier)?.activeSubscribers || 0}</span>
                    </div>
                    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-500">Courses Included</span>
                      <span className="font-medium">{courses.filter(c => c.audience === selectedTier && c.includeInSubscription).length}</span>
                    </div>
                    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-gray-500">Est. Monthly Revenue</span>
                      <span className="font-medium text-green-600">
                        {planSymbol}{((subscriptionPlans.find(p => p.audience === selectedTier)?.activeSubscribers || 0) * editingPlan.monthlyPrice).toFixed(0)}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="affiliates">
          <AffiliateReport />
        </TabsContent>
      </Tabs>

      {/* New folder */}
      <Dialog open={showCreateModal} onOpenChange={(open) => { setShowCreateModal(open); if (!open) setCreateError(null) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New folder</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="vault-folder-title">Name</Label>
              <Input
                id="vault-folder-title"
                value={newFolder.title}
                onChange={(e) => setNewFolder({ ...newFolder, title: e.target.value })}
                placeholder="e.g. Stretching series"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vault-folder-description">Short description (optional)</Label>
              <Textarea
                id="vault-folder-description"
                value={newFolder.description}
                onChange={(e) => setNewFolder({ ...newFolder, description: e.target.value })}
                placeholder="e.g. Ten-minute stretches for tight backs and hips."
                rows={3}
              />
            </div>
            <div className="space-y-2">
              <Label>Cover picture (optional)</Label>
              <div className="flex items-center gap-3">
                {newFolder.thumbnailUrl ? (
                  <div
                    className="h-14 w-24 shrink-0 rounded-md bg-cover bg-center"
                    style={{ backgroundImage: `url(${JSON.stringify(newFolder.thumbnailUrl)})` }}
                  />
                ) : null}
                <Button type="button" variant="outline" onClick={() => thumbnailInputRef.current?.click()} disabled={uploadingThumbnail}>
                  {uploadingThumbnail ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {newFolder.thumbnailUrl ? "Change picture" : "Upload picture"}
                </Button>
                <input ref={thumbnailInputRef} type="file" accept="image/*" className="hidden" onChange={onThumbnailChange} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg bg-gray-50 p-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Show to members</p>
                <p className="text-xs text-gray-500">Turn off to add videos first and show the folder later.</p>
              </div>
              <Switch checked={newFolder.isPublished} onCheckedChange={(v) => setNewFolder({ ...newFolder, isPublished: v })} />
            </div>
            {createError ? <p className="text-sm text-red-600">{createError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateModal(false)}>Cancel</Button>
            <Button onClick={createFolder} disabled={creating || uploadingThumbnail} className="bg-violet-600 hover:bg-violet-700">
              {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Create folder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
