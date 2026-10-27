import * as SecureStore from "expo-secure-store"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { ApiError, mobileApi, setMobileApiUnauthorizedHandler } from "@/src/lib/api"
import { mobileConfig } from "@/src/lib/config"
import { registerForPushNotificationsAsync } from "@/src/lib/push"
import { setStudioRuntimeBrandingFoundation, setStudioRuntimePrimaryColor } from "@/src/lib/theme"
import type { MobileBootstrapResponse, MobileLoginResponse, MobileRegistrationRequest, MobilePushCategory, MobileRole, MobileSessionUser } from "@/src/types/mobile"

const SESSION_TOKEN_KEY = "current_mobile_session_token"
const PUSH_ENABLED_KEY = "current_mobile_push_enabled"
const PUSH_CATEGORIES_KEY = "current_mobile_push_categories"
const PUSH_CATEGORY_OPTIONS: MobilePushCategory[] = ["INBOX", "BOOKINGS", "SYSTEM"]

type OwnerSession = { token: string; user: MobileSessionUser; bootstrap: MobileBootstrapResponse | null }
type ViewSwitchResult = "switched" | "needs-sign-in"

interface AuthContextValue {
  user: MobileSessionUser | null
  token: string | null
  loading: boolean
  bootstrap: MobileBootstrapResponse | null
  pushEnabled: boolean
  pushCategories: MobilePushCategory[]
  signIn: (email: string, password: string, studioSubdomainOverride?: string) => Promise<void>
  register: (request: MobileRegistrationRequest, studioSubdomainOverride?: string) => Promise<void>
  signOut: () => Promise<void>
  refreshBootstrap: () => Promise<MobileBootstrapResponse | null>
  updatePushEnabled: (next: boolean) => Promise<void>
  updatePushCategoryPreference: (category: MobilePushCategory, next: boolean) => Promise<void>
  /** The side of the app an owner is looking at, or null when they are themselves. */
  viewingAs: MobileRole | null
  canSwitchView: boolean
  switchingView: MobileRole | null
  switchView: (target: MobileRole, credentials?: { email: string; password: string }) => Promise<ViewSwitchResult>
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function persistToken(token: string | null) {
  if (!token) {
    await SecureStore.deleteItemAsync(SESSION_TOKEN_KEY)
    return
  }
  await SecureStore.setItemAsync(SESSION_TOKEN_KEY, token)
}

async function persistPushEnabled(next: boolean) {
  await SecureStore.setItemAsync(PUSH_ENABLED_KEY, next ? "1" : "0")
}

async function persistPushCategories(next: MobilePushCategory[]) {
  await SecureStore.setItemAsync(PUSH_CATEGORIES_KEY, JSON.stringify(next))
}

function normalizePushCategories(input: unknown): MobilePushCategory[] {
  if (!Array.isArray(input)) {
    return [...PUSH_CATEGORY_OPTIONS]
  }

  const allowed = new Set(PUSH_CATEGORY_OPTIONS)
  const normalized = Array.from(
    new Set(input.map((value) => String(value || "").trim().toUpperCase()))
  ).filter((value): value is MobilePushCategory => allowed.has(value as MobilePushCategory))

  return PUSH_CATEGORY_OPTIONS.filter((category) => normalized.includes(category))
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<MobileSessionUser | null>(null)
  const [bootstrap, setBootstrap] = useState<MobileBootstrapResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [pushEnabled, setPushEnabled] = useState(true)
  const [pushCategories, setPushCategories] = useState<MobilePushCategory[]>([...PUSH_CATEGORY_OPTIONS])
  const [pushPreferenceReady, setPushPreferenceReady] = useState(false)
  const registeredPushTokenRef = useRef<string | null>(null)
  const registeredPushSignatureRef = useRef<string | null>(null)
  // "View as": the owner's own login waits here while they look at the teacher or member side.
  // Only the owner's token is ever saved on the device, so the app always reopens as the owner.
  const [ownerSession, setOwnerSession] = useState<OwnerSession | null>(null)
  const ownerSessionRef = useRef<OwnerSession | null>(null)
  const viewCacheRef = useRef<Partial<Record<MobileRole, { response: MobileLoginResponse; expiresAt: number }>>>({})
  const [switchingView, setSwitchingView] = useState<MobileRole | null>(null)

  useEffect(() => {
    ownerSessionRef.current = ownerSession
  }, [ownerSession])

  const restoreOwnerSession = useCallback(() => {
    const owner = ownerSessionRef.current
    if (!owner) return
    ownerSessionRef.current = null
    setOwnerSession(null)
    setToken(owner.token)
    setUser(owner.user)
    setBootstrap(owner.bootstrap)
    setStudioRuntimeBrandingFoundation(owner.bootstrap?.brandingFoundation || null)
    setStudioRuntimePrimaryColor(owner.bootstrap?.studio?.primaryColor || owner.user.studio.primaryColor || null)
  }, [])

  const clearSession = useCallback(async () => {
    ownerSessionRef.current = null
    viewCacheRef.current = {}
    setOwnerSession(null)
    setToken(null)
    setUser(null)
    setBootstrap(null)
    setStudioRuntimePrimaryColor(null)
    setStudioRuntimeBrandingFoundation(null)
    registeredPushTokenRef.current = null
    registeredPushSignatureRef.current = null
    await persistToken(null)
  }, [])

  useEffect(() => {
    setMobileApiUnauthorizedHandler(() => {
      // An expired teacher or member view goes back to the owner instead of signing them out.
      if (ownerSessionRef.current) {
        viewCacheRef.current = {}
        restoreOwnerSession()
        return
      }
      void clearSession()
    })

    return () => {
      setMobileApiUnauthorizedHandler(null)
    }
  }, [clearSession, restoreOwnerSession])

  const refreshBootstrap = useCallback(async () => {
    if (!token) {
      setBootstrap(null)
      setStudioRuntimePrimaryColor(user?.studio?.primaryColor || null)
      return null
    }
    try {
      const nextBootstrap = await mobileApi.bootstrap(token)
      setBootstrap(nextBootstrap)
      setStudioRuntimeBrandingFoundation(nextBootstrap.brandingFoundation || null)
      setStudioRuntimePrimaryColor(nextBootstrap.studio.primaryColor || user?.studio?.primaryColor || null)
      return nextBootstrap
    } catch {
      // Keep the last known bootstrap; auth handler will clear session on 401.
      return null
    }
  }, [token, user?.studio?.primaryColor])

  const signOut = useCallback(async () => {
    // Signing out from a teacher or member view signs the owner out too.
    const currentToken = ownerSessionRef.current?.token ?? token
    const registeredPushToken = registeredPushTokenRef.current
    await clearSession()

    if (currentToken) {
      if (registeredPushToken) {
        try {
          await mobileApi.unregisterPushToken(currentToken, { expoPushToken: registeredPushToken })
        } catch {
          // Best-effort cleanup only.
        }
      }

      try {
        await mobileApi.logout(currentToken)
      } catch {
        // Token is deleted locally regardless of network result.
      }
    }
  }, [clearSession, token])

  const registerCurrentPushDevice = useCallback(async (currentToken: string, notificationCategories: MobilePushCategory[]) => {
    const registration = await registerForPushNotificationsAsync()
    if (!registration.enabled || !registration.params) {
      return
    }

    const nextSignature = `${registration.params.expoPushToken}|${notificationCategories.join(",")}`
    if (registeredPushSignatureRef.current === nextSignature) {
      return
    }

    await mobileApi.registerPushToken(currentToken, {
      ...registration.params,
      notificationCategories,
    })
    registeredPushTokenRef.current = registration.params.expoPushToken
    registeredPushSignatureRef.current = nextSignature
  }, [])

  const unregisterCurrentPushDevice = useCallback(async (currentToken: string) => {
    let pushToken = registeredPushTokenRef.current
    if (!pushToken) {
      const registration = await registerForPushNotificationsAsync()
      if (registration.enabled && registration.params?.expoPushToken) {
        pushToken = registration.params.expoPushToken
      }
    }

    if (!pushToken) {
      return
    }

    await mobileApi.unregisterPushToken(currentToken, { expoPushToken: pushToken })
    registeredPushTokenRef.current = null
    registeredPushSignatureRef.current = null
  }, [])

  const updatePushEnabled = useCallback(
    async (next: boolean) => {
      setPushEnabled(next)
      await persistPushEnabled(next)

      if (!token) return

      if (next) {
        await registerCurrentPushDevice(token, pushCategories)
        return
      }

      await unregisterCurrentPushDevice(token)
    },
    [pushCategories, registerCurrentPushDevice, token, unregisterCurrentPushDevice]
  )

  const updatePushCategoryPreference = useCallback(
    async (category: MobilePushCategory, next: boolean) => {
      const nextSet = new Set(pushCategories)
      if (next) {
        nextSet.add(category)
      } else {
        nextSet.delete(category)
      }

      const nextCategories = PUSH_CATEGORY_OPTIONS.filter((item) => nextSet.has(item))
      setPushCategories(nextCategories)
      await persistPushCategories(nextCategories)

      if (!token || !pushEnabled) {
        return
      }

      await registerCurrentPushDevice(token, nextCategories)
    },
    [pushCategories, pushEnabled, registerCurrentPushDevice, token]
  )

  const hydrateFromToken = useCallback(async (sessionToken: string) => {
    const profile = await mobileApi.me(sessionToken)
    if (!mobileConfig.allowSubdomainOverride && mobileConfig.studioSubdomain && profile.studio.subdomain !== mobileConfig.studioSubdomain) {
      throw new Error("This account belongs to a different studio.")
    }
    setToken(sessionToken)
    setUser(profile)
    setStudioRuntimePrimaryColor(profile.studio.primaryColor || null)
    try {
      const nextBootstrap = await mobileApi.bootstrap(sessionToken)
      setBootstrap(nextBootstrap)
      setStudioRuntimeBrandingFoundation(nextBootstrap.brandingFoundation || null)
      setStudioRuntimePrimaryColor(nextBootstrap.studio.primaryColor || profile.studio.primaryColor || null)
    } catch {
      setBootstrap(null)
    }
  }, [])

  const acceptSession = useCallback(async (response: MobileLoginResponse) => {
    if (!mobileConfig.allowSubdomainOverride && mobileConfig.studioSubdomain && response.user.studio.subdomain !== mobileConfig.studioSubdomain) {
      throw new Error("This account belongs to a different studio.")
    }
    await persistToken(response.token)
    setToken(response.token)
    setUser(response.user)
    setStudioRuntimePrimaryColor(response.user.studio.primaryColor || null)

    try {
      const nextBootstrap = await mobileApi.bootstrap(response.token)
      setBootstrap(nextBootstrap)
      setStudioRuntimeBrandingFoundation(nextBootstrap.brandingFoundation || null)
      setStudioRuntimePrimaryColor(nextBootstrap.studio.primaryColor || response.user.studio.primaryColor || null)
    } catch {
      setBootstrap(null)
    }
  }, [])

  const signIn = useCallback(async (email: string, password: string, studioSubdomainOverride?: string) => {
    const studioSubdomain = resolveStudioSubdomain(studioSubdomainOverride)
    await acceptSession(await mobileApi.login({ email, password, studioSubdomain }))
  }, [acceptSession])

  const register = useCallback(async (request: MobileRegistrationRequest, studioSubdomainOverride?: string) => {
    const studioSubdomain = resolveStudioSubdomain(studioSubdomainOverride)
    await acceptSession(await mobileApi.register({ ...request, studioSubdomain }))
  }, [acceptSession])

  useEffect(() => {
    setStudioRuntimeBrandingFoundation(bootstrap?.brandingFoundation || null)
    setStudioRuntimePrimaryColor(bootstrap?.studio?.primaryColor || user?.studio?.primaryColor || null)
  }, [bootstrap?.brandingFoundation, bootstrap?.studio?.primaryColor, user?.studio?.primaryColor])

  useEffect(() => {
    async function boot() {
      try {
        const storedPushEnabled = await SecureStore.getItemAsync(PUSH_ENABLED_KEY)
        setPushEnabled(storedPushEnabled !== "0")

        const storedPushCategories = await SecureStore.getItemAsync(PUSH_CATEGORIES_KEY)
        if (!storedPushCategories) {
          setPushCategories([...PUSH_CATEGORY_OPTIONS])
        } else {
          try {
            setPushCategories(normalizePushCategories(JSON.parse(storedPushCategories)))
          } catch {
            setPushCategories([...PUSH_CATEGORY_OPTIONS])
          }
        }

        setPushPreferenceReady(true)

        const storedToken = await SecureStore.getItemAsync(SESSION_TOKEN_KEY)
        if (!storedToken) return
        await hydrateFromToken(storedToken)
      } catch {
        await clearSession()
        setPushPreferenceReady(true)
      } finally {
        setLoading(false)
      }
    }

    void boot()
  }, [clearSession, hydrateFromToken])

  const switchView = useCallback(async (target: MobileRole, credentials?: { email: string; password: string }): Promise<ViewSwitchResult> => {
    const owner = ownerSessionRef.current ?? (user?.role === "OWNER" && token && user ? { token, user, bootstrap } : null)
    if (!owner) throw new Error("Only the studio owner can switch view.")

    if (target === "OWNER") {
      restoreOwnerSession()
      return "switched"
    }

    const enterView = async (response: MobileLoginResponse) => {
      let nextBootstrap: MobileBootstrapResponse | null = null
      try {
        nextBootstrap = await mobileApi.bootstrap(response.token)
      } catch {
        nextBootstrap = null
      }
      ownerSessionRef.current = owner
      setOwnerSession(owner)
      setToken(response.token)
      setUser(response.user)
      setBootstrap(nextBootstrap)
    }

    const cached = credentials ? null : viewCacheRef.current[target]
    if (cached && cached.expiresAt - Date.now() > 120_000) {
      await enterView(cached.response)
      return "switched"
    }

    setSwitchingView(target)
    try {
      const response = await mobileApi.viewAs(owner.token, {
        view: target === "TEACHER" ? "TEACHER" : "CLIENT",
        ...(credentials ? { email: credentials.email.trim().toLowerCase(), password: credentials.password } : {}),
      })
      viewCacheRef.current[target] = { response, expiresAt: Date.now() + response.expiresIn * 1000 }
      await enterView(response)
      return "switched"
    } catch (error) {
      const code = error instanceof ApiError ? (error.payload as { code?: string } | null)?.code : null
      if (error instanceof ApiError && error.status === 404 && code === "NO_LINKED_ACCOUNT") {
        return "needs-sign-in"
      }
      throw error
    } finally {
      setSwitchingView(null)
    }
  }, [bootstrap, restoreOwnerSession, token, user])

  useEffect(() => {
    // While the owner looks at another side, the phone stays registered to the owner only.
    if (!token || !pushEnabled || !pushPreferenceReady || ownerSession) return
    const currentToken = token

    let cancelled = false

    async function syncPushRegistration() {
      try {
        await registerCurrentPushDevice(currentToken, pushCategories)
        if (cancelled) {
          return
        }
      } catch {
        // Push registration should never block auth/session.
      }
    }

    void syncPushRegistration()

    return () => {
      cancelled = true
    }
  }, [ownerSession, pushCategories, pushEnabled, pushPreferenceReady, registerCurrentPushDevice, token])

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      bootstrap,
      pushEnabled,
      pushCategories,
      signIn,
      register,
      signOut,
      refreshBootstrap,
      updatePushEnabled,
      updatePushCategoryPreference,
      viewingAs: ownerSession ? user?.role ?? null : null,
      canSwitchView: Boolean(ownerSession) || user?.role === "OWNER",
      switchingView,
      switchView,
    }),
    [
      bootstrap,
      ownerSession,
      switchingView,
      switchView,
      loading,
      pushCategories,
      pushEnabled,
      refreshBootstrap,
      signIn,
      register,
      signOut,
      token,
      updatePushCategoryPreference,
      updatePushEnabled,
      user,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

function resolveStudioSubdomain(override?: string) {
  const configured = mobileConfig.studioSubdomain
  const studio = String(mobileConfig.allowSubdomainOverride || !configured ? override || configured : configured).trim().toLowerCase()
  if (!studio) throw new Error("Studio subdomain is not configured for this app")
  return studio
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider")
  }
  return context
}
