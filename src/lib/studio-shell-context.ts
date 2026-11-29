import { isAccountancyOn } from "@/lib/accountancy/access"
import { db } from "@/lib/db"
import { getDemoStudioContext } from "@/lib/demo-studio"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { getStudioModuleAccess } from "@/modules/employees/module-access"

export type StudioScopedSessionUser = {
  role?: string | null
  studioId?: string | null
  teacherId?: string | null
  studioName?: string | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
  isDemoSession?: boolean
}

export type StudioShellContext = {
  primaryColor: string | null
  invoicesEnabled: boolean
  employeesEnabled: boolean
  timeOffEnabled: boolean
  teacherInboxEnabled: boolean
  inboxEnabled: boolean
  teacherReportsEnabled: boolean
  classFlowsEnabled: boolean
  reportsEnabled: boolean
  marketingEnabled: boolean
  communityEnabled: boolean
  storeEnabled: boolean
  leaderboardsEnabled: boolean
  vaultEnabled: boolean
  socialEnabled: boolean
  formsEnabled: boolean
  taskTrackerEnabled: boolean
  /** Shows Commerce > Accounting in the owner's menu. */
  accountingEnabled: boolean
  /** The owner's new grouped menu and simpler home page (the "New menu and home page" switch). */
  simpleMenuEnabled: boolean
  isTeacherEmployee: boolean
  canAccessTeacherInvoices: boolean
  studioName: string | null
  studioLogoUrl: string | null
  studioLogoScale: number
  currentUserFirstName: string | null
  currentUserLastName: string | null
  currentUserEmail: string | null
  currentUserDisplayName: string | null
  isDemoSession: boolean
}

const DEFAULT_CONTEXT: StudioShellContext = {
  primaryColor: null,
  invoicesEnabled: true,
  employeesEnabled: false,
  timeOffEnabled: true,
  teacherInboxEnabled: true,
  inboxEnabled: true,
  teacherReportsEnabled: true,
  classFlowsEnabled: true,
  reportsEnabled: true,
  marketingEnabled: true,
  communityEnabled: true,
  storeEnabled: true,
  leaderboardsEnabled: true,
  vaultEnabled: true,
  socialEnabled: true,
  formsEnabled: true,
  taskTrackerEnabled: true,
  accountingEnabled: false,
  simpleMenuEnabled: false,
  isTeacherEmployee: false,
  canAccessTeacherInvoices: true,
  studioName: null,
  studioLogoUrl: null,
  studioLogoScale: 100,
  currentUserFirstName: null,
  currentUserLastName: null,
  currentUserEmail: null,
  currentUserDisplayName: null,
  isDemoSession: false,
}

type StudioShellSnapshot = Omit<
  StudioShellContext,
  "currentUserFirstName" | "currentUserLastName" | "currentUserEmail" | "currentUserDisplayName" | "isDemoSession"
>

async function getStudioShellSnapshot(
  studioId: string,
  role: "OWNER" | "TEACHER",
  teacherId: string | null,
  isDemoSession: boolean
): Promise<StudioShellSnapshot> {
  const [modules, demoStudioContext, accountancyOn, simpleMenuEnabled] = await Promise.all([
    getStudioModuleAccess(studioId),
    isDemoSession ? getDemoStudioContext() : Promise.resolve(null),
    // Accounting is the owner's own money page: never for teachers or the demo.
    role === "OWNER" && !isDemoSession ? isAccountancyOn(studioId).catch(() => false) : Promise.resolve(false),
    // The new menu is the owner's only; teachers and the demo keep the menu they have.
    role === "OWNER" && !isDemoSession
      ? isStudioFeatureOn(studioId, "dashboard.simpleMenu").catch(() => false)
      : Promise.resolve(false),
  ])
  // Its screens read through the Reports gate, so with Reports off it stays hidden (as it was
  // when it lived on the Reports page).
  const accountingEnabled = accountancyOn && modules.reportsEnabled

  const studioLookupId = demoStudioContext?.studioId ?? studioId

  const [studio, teacher] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioLookupId },
      select: {
        name: true,
        logoUrl: true,
        logoScale: true,
        primaryColor: true,
      },
    }),
    role === "TEACHER" && teacherId
      ? db.teacher.findFirst({
          where: {
            id: teacherId,
            studioId,
          },
          select: {
            engagementType: true,
          },
        })
      : Promise.resolve(null),
  ])

  const isTeacherEmployee = teacher?.engagementType === "EMPLOYEE"

  return {
    primaryColor: studio?.primaryColor || null,
    invoicesEnabled: modules.invoicesEnabled,
    employeesEnabled: modules.employeesEnabled,
    timeOffEnabled: modules.timeOffEnabled,
    teacherInboxEnabled: modules.teacherInboxEnabled,
    inboxEnabled: modules.inboxEnabled,
    teacherReportsEnabled: modules.teacherReportsEnabled,
    classFlowsEnabled: modules.classFlowsEnabled,
    reportsEnabled: modules.reportsEnabled,
    marketingEnabled: modules.marketingEnabled,
    communityEnabled: modules.communityEnabled,
    storeEnabled: modules.storeEnabled,
    leaderboardsEnabled: modules.leaderboardsEnabled,
    vaultEnabled: modules.vaultEnabled,
    socialEnabled: modules.socialEnabled,
    formsEnabled: modules.formsEnabled,
    taskTrackerEnabled: modules.taskTrackerEnabled,
    accountingEnabled,
    simpleMenuEnabled,
    isTeacherEmployee,
    canAccessTeacherInvoices: modules.invoicesEnabled && !isTeacherEmployee,
    studioName: isDemoSession
      ? studio?.name ?? demoStudioContext?.studioName ?? null
      : studio?.name ?? null,
    studioLogoUrl: studio?.logoUrl ?? null,
    studioLogoScale: typeof studio?.logoScale === "number" ? studio.logoScale : 100,
  }
}

export async function getStudioShellContext(
  user: StudioScopedSessionUser | null | undefined
): Promise<StudioShellContext> {
  if (!user?.studioId || (user.role !== "OWNER" && user.role !== "TEACHER")) {
    return DEFAULT_CONTEXT
  }

  const [demoStudioContext, shellSnapshot] = await Promise.all([
    user.isDemoSession ? getDemoStudioContext() : Promise.resolve(null),
    getStudioShellSnapshot(
      user.studioId,
      user.role,
      user.teacherId ?? null,
      Boolean(user.isDemoSession)
    ),
  ])
  const currentUserFirstName = user.isDemoSession ? demoStudioContext?.ownerFirstName || "Demo" : user.firstName ?? null
  const currentUserLastName = user.isDemoSession ? demoStudioContext?.ownerLastName || null : user.lastName ?? null
  const currentUserEmail = user.isDemoSession
    ? demoStudioContext?.ownerEmail || "demo@thecurrent.app"
    : user.email ?? null
  const currentUserDisplayName = user.isDemoSession
    ? "Demo"
    : `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || null

  return {
    ...shellSnapshot,
    studioName: shellSnapshot.studioName ?? user.studioName ?? null,
    currentUserFirstName,
    currentUserLastName,
    currentUserEmail,
    currentUserDisplayName,
    isDemoSession: Boolean(user.isDemoSession),
  }
}
