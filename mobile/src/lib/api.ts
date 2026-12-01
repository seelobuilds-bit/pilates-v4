import { mobileConfig } from "@/src/lib/config"
import { withQuery } from "@/src/lib/query-path"
import { RECEIPT_REGISTER_TIMEOUT_MS, type MobileReceipt, type MobileReceiptUploadLink } from "@/src/lib/receipt-upload"
import type { MobilePromotionPreview, MobileSpecialOfferResponse } from "@/src/components/member/special-offer-logic"
import type { BreezeChatSummary, BreezeTurn } from "@/src/components/staff/breeze-logic"
import type {
  MobileBootstrapResponse,
  MobileClassFlowContentDetailResponse,
  MobileClassFlowsResponse,
  MobileClassTypeDetailResponse,
  MobileClassTypesResponse,
  MobileCommunityMessage,
  MobileCommunityResponse,
  MobileClientDetailResponse,
  MobileClientPlanCancelResponse,
  MobileClientPlansResponse,
  MobileClientVaultResponse,
  MobileVaultFolderResponse,
  MobileVaultFoldersResponse,
  MobileVaultPlaybackResponse,
  MobileVaultProgressBody,
  MobileVaultProgressResponse,
  MobileClientsResponse,
  MobileInboxResponse,
  MobileInboxThreadResponse,
  MobileInboxClientSearchResponse,
  MobileInvoiceDetailResponse,
  MobileInvoicesResponse,
  MobileLeaderboardDetailResponse,
  MobileLeaderboardsResponse,
  MobileLoginResponse,
  MobileRegistrationRequest,
  MobileLocationsResponse,
  MobileLocationDetailResponse,
  MobileMarketingResponse,
  MobileMarketingCampaignDetailResponse,
  MobileMarketingCampaignStatusAction,
  MobileMarketingCampaignStatusActionResponse,
  MobileMarketingAutomationDetailResponse,
  MobileMarketingCreateAutomationInput,
  MobileMarketingCreateAutomationResponse,
  MobileMarketingCreateCampaignInput,
  MobileMarketingCreateCampaignResponse,
  MobileMarketingAutomationStatusAction,
  MobileMarketingAutomationStatusActionResponse,
  MobileBookClassResponse,
  MobileBookingCatalogEntry,
  MobileBookingOption,
  MobileCreditPurchaseResponse,
  MobileCreditPurchaseConfirmation,
  MobileGiftRecipient,
  MobileProviderCheckoutCompletion,
  MobilePaymentsResponse,
  MobileCreatePaymentResponse,
  MobilePaymentDetailResponse,
  MobilePushRegisterParams,
  MobilePushStatus,
  MobileReportsResponse,
  MobileScheduleDetailResponse,
  MobileStaffCancelBookingResponse,
  MobileStaffMoveBookingResponse,
  MobileStaffMoveTargetsResponse,
  MobileScheduleResponse,
  MobileSessionUser,
  MobileClientPersonalNotes,
  MobileReferralResponse,
  MobileSocialResponse,
  MobileSocialFlowStatusAction,
  MobileSocialFlowStatusActionResponse,
  MobileSocialFlowDetailResponse,
  MobileStoreOverviewResponse,
  MobileStoreProductDetailResponse,
  MobileStudioBrandingResponse,
  MobileStudioBrandingUpdateResponse,
  MobileTeachersResponse,
  MobileTeacherDetailResponse,
  MobileVaultAudience,
  MobileVaultCoursePublishAction,
  MobileVaultCoursePublishActionResponse,
  MobileVaultCourseDetailResponse,
  MobileClientVaultCourseDetailResponse,
  MobileVaultResponse,
  PublicStudioAppConfigResponse,
  MobileQrCodeOpenResponse,
} from "@/src/types/mobile"

interface ApiRequestOptions extends RequestInit {
  token?: string | null
  /** How long to wait for a reply (15 seconds unless a call needs longer). */
  timeoutMs?: number
}

export class ApiError extends Error {
  status: number
  payload: unknown

  constructor(message: string, status: number, payload: unknown) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.payload = payload
  }
}

let unauthorizedHandler: (() => void) | null = null

export function setMobileApiUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler
}

// Each sign-out starts a new "generation". Anything still on its way from before then is stopped and
// never reports back, so a screen that is closing can't show an error or sign the next person out.
let sessionGeneration = 0
const inFlight = new Set<AbortController>()

export function endApiSession() {
  sessionGeneration += 1
  for (const controller of inFlight) controller.abort()
  inFlight.clear()
}

function settleNever<T>(): Promise<T> {
  return new Promise<T>(() => undefined)
}

/** What a Shop purchase may carry besides the pack, exactly as the booking page sends it. */
export type MobileCreditPurchaseExtras = { specialOfferToken?: string; promotionCode?: string; promotionAttemptId?: string }

async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { token, headers, timeoutMs, ...rest } = options
  const controller = new AbortController()
  const generation = sessionGeneration
  inFlight.add(controller)
  const timeout = setTimeout(() => controller.abort(), timeoutMs ?? 15_000)

  try {
    const response = await fetch(`${mobileConfig.apiBaseUrl}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    })

    const payload = await response.json().catch(() => ({}))
    if (generation !== sessionGeneration) return await settleNever<T>()
    if (!response.ok) {
      const message = typeof payload?.error === "string" ? payload.error : "Request failed"
      if (response.status === 401) {
        unauthorizedHandler?.()
      }
      throw new ApiError(message, response.status, payload)
    }

    return payload as T
  } catch (error) {
    if (generation !== sessionGeneration) return await settleNever<T>()
    if (error instanceof ApiError) {
      throw error
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApiError("Request timed out. Check connection and retry.", 408, null)
    }
    throw error
  } finally {
    clearTimeout(timeout)
    inFlight.delete(controller)
  }
}

export const mobileApi = {
  clientPersonalNotes(token: string) {
    return request<MobileClientPersonalNotes>("/api/mobile/profile", { token })
  },
  updateClientPersonalNotes(token: string, notes: Partial<MobileClientPersonalNotes>) {
    return request<MobileClientPersonalNotes>("/api/mobile/profile", {
      method: "PUT", token, body: JSON.stringify(notes),
    })
  },
  // Members only. Teachers, owners and "View as" get { live: false }.
  // Reads only (Profile's check): never makes the member's link.
  referrals(token: string) {
    return request<MobileReferralResponse>("/api/mobile/referrals", { method: "GET", token })
  },
  // Makes the member's link the first time (Refer a friend screen only), like the website's "Get my link".
  createReferralLink(token: string) {
    return request<MobileReferralResponse>("/api/mobile/referrals", { method: "POST", token })
  },
  // Breeze, the owner's assistant (owners only). 404 = off for this studio, so the app shows nothing.
  breezeStatus(token: string) {
    return request<{ on: boolean; ready: boolean }>("/api/mobile/breeze", { method: "GET", token })
  },
  breezeConversations(token: string) {
    return request<{ conversations?: BreezeChatSummary[] }>("/api/mobile/breeze/conversations", { method: "GET", token })
  },
  breezeConversation(token: string, conversationId: string) {
    return request<{ turns?: BreezeTurn[] }>(`/api/mobile/breeze/conversations/${encodeURIComponent(conversationId)}`, { method: "GET", token })
  },
  breezeReport(token: string, body: { runId: string; reason: "wrong" | "offensive" | "unsafe" | "other"; note?: string }) {
    return request<{ ok?: boolean }>("/api/mobile/breeze/report", { method: "POST", token, body: JSON.stringify(body) })
  },
  // An approved card can run up to 30 dashboard steps, so it gets the server's full two minutes.
  breezeDecide(token: string, actionId: string, body: { decision: "approve" | "dismiss"; moneyConfirmed?: true }) {
    return request<{ ok?: boolean; state?: string; outcomes?: unknown; page?: string; url?: string }>(
      `/api/mobile/breeze/actions/${encodeURIComponent(actionId)}`,
      { method: "POST", token, body: JSON.stringify(body), timeoutMs: 125_000 }
    )
  },
  // Owners only: whether to show "Add a receipt" (studio owner, Reports and Accounting on).
  // Teachers, members and "View as" get { enabled: false }.
  accountancyStatus(token: string) {
    return request<{ enabled?: boolean }>("/api/mobile/accountancy/status", { method: "GET", token })
  },
  // A signed link to put one receipt photo straight into the studio's private storage.
  startReceiptUpload(token: string, body: { fileName: string; contentType: string; size: number }) {
    return request<MobileReceiptUploadLink>("/api/mobile/accountancy/receipts/upload", {
      method: "POST", token, body: JSON.stringify(body),
    })
  },
  // Read the uploaded receipt, rename it and file it by month (up to about 25 seconds).
  // One request, never resent (see receipt-upload.ts).
  registerReceipt(token: string, body: { path: string; originalFileName: string }) {
    return request<{ receipt: MobileReceipt }>("/api/mobile/accountancy/receipts", {
      method: "POST", token, body: JSON.stringify(body), timeoutMs: RECEIPT_REGISTER_TIMEOUT_MS,
    })
  },
  deleteAccount(token: string) {
    return request<{ success: boolean; deletedAt: string; retainedRecords: string }>("/api/mobile/account", { method: "DELETE", token })
  },
  login(params: { email: string; password: string; studioSubdomain: string }) {
    return request<MobileLoginResponse>("/api/mobile/auth/login", {
      method: "POST",
      body: JSON.stringify(params),
    })
  },

  // Members only: the same reset email the studio website sends. The reply never says whether the email has an account.
  requestPasswordReset(params: { email: string; studioSubdomain: string }) {
    return request<{ message?: string }>(`/api/booking/${encodeURIComponent(params.studioSubdomain)}/forgot-password`, {
      method: "POST",
      body: JSON.stringify({ email: params.email }),
    })
  },

  register(params: MobileRegistrationRequest & { studioSubdomain: string }) {
    return request<MobileLoginResponse>("/api/mobile/auth/register", {
      method: "POST",
      body: JSON.stringify(params),
    })
  },

  // Owner "View as": a short teacher or member login; see src/lib/mobile-view-as.ts on the server.
  viewAs(ownerToken: string, params: { view: "TEACHER" | "CLIENT"; email?: string; password?: string }) {
    return request<MobileLoginResponse>("/api/mobile/auth/view-as", {
      method: "POST",
      token: ownerToken,
      body: JSON.stringify(params),
    })
  },

  me(token: string) {
    return request<MobileSessionUser>("/api/mobile/auth/me", {
      method: "GET",
      token,
    })
  },


  bootstrap(token: string) {
    return request<MobileBootstrapResponse>("/api/mobile/bootstrap", {
      method: "GET",
      token,
    })
  },

  publicStudioAppConfig(studioSubdomain: string) {
    return request<PublicStudioAppConfigResponse>(
      `/api/public/studios/${encodeURIComponent(studioSubdomain)}/app-config`,
      {
        method: "GET",
      }
    )
  },

  // A scanned QR code opened the app; no sign-in needed (see src/app/api/mobile/qr/[code] on the website).
  openQrCode(code: string, params: { studioSubdomain: string; device: "android" | "ios"; screens: string[] }) {
    return request<MobileQrCodeOpenResponse>(`/api/mobile/qr/${encodeURIComponent(code)}`, {
      method: "POST",
      body: JSON.stringify(params),
    })
  },

  // The app's own special offer screen; no sign-in needed to look (src/app/api/mobile/offers/[token]).
  specialOffer(offerToken: string, token: string | null) {
    return request<MobileSpecialOfferResponse>(`/api/mobile/offers/${encodeURIComponent(offerToken)}?studio=${encodeURIComponent(mobileConfig.studioSubdomain)}`, {
      method: "GET", token: token || undefined,
    })
  },

  /** Checks a scanned discount code against a Shop purchase. Nothing is held or charged. */
  previewDiscount(token: string, body: { code: string; bookingType: string; locationId: string; classTypeId: string; currency: string; subtotalMinor: number; checkout: "credits" }) {
    return request<{ promotion: MobilePromotionPreview }>("/api/mobile/promotions/preview", {
      method: "POST", token, body: JSON.stringify(body),
    })
  },

  studioBranding(token: string) {
    return request<MobileStudioBrandingResponse>("/api/mobile/studio/branding", {
      method: "GET",
      token,
    })
  },

  updateStudioBranding(token: string, primaryColor: string) {
    return request<MobileStudioBrandingUpdateResponse>("/api/mobile/studio/branding", {
      method: "PATCH",
      token,
      body: JSON.stringify({ primaryColor }),
    })
  },

  reports(token: string, params?: { days?: number; startDate?: string; endDate?: string }) {
    return request<MobileReportsResponse>("/api/mobile/reports", {
      method: "POST",
      token,
      body: JSON.stringify({
        days: params?.days,
        startDate: params?.startDate,
        endDate: params?.endDate,
        ts: Date.now(),
      }),
    })
  },

  schedule(token: string, params?: { from?: string; to?: string; mode?: "booked" | "all" | "catalog" }) {
    const search = new URLSearchParams()
    if (params?.from) search.set("from", params.from)
    if (params?.to) search.set("to", params.to)
    if (params?.mode) search.set("mode", params.mode)
    const path = withQuery("/api/mobile/schedule", search)

    return request<MobileScheduleResponse>(path, {
      method: "GET",
      token,
    })
  },

  scheduleDetail(token: string, sessionId: string) {
    return request<MobileScheduleDetailResponse>(`/api/mobile/schedule/${sessionId}`, {
      method: "GET",
      token,
    })
  },

  // Check in, no-show or back to booked (owners, and teachers for their own classes).
  updateAttendance(token: string, sessionId: string, bookingId: string, status: "CONFIRMED" | "COMPLETED" | "NO_SHOW") {
    return request<{ bookingId: string; status: "CONFIRMED" | "COMPLETED" | "NO_SHOW" }>(`/api/mobile/schedule/${sessionId}/bookings/${bookingId}`, {
      method: "PATCH",
      token,
      body: JSON.stringify({ status }),
    })
  },

  staffCancelBooking(token: string, sessionId: string, bookingId: string) {
    return request<MobileStaffCancelBookingResponse>(`/api/mobile/schedule/${sessionId}/bookings/${bookingId}`, {
      method: "DELETE",
      token,
    })
  },

  staffMoveTargets(token: string, sessionId: string, bookingId: string) {
    return request<MobileStaffMoveTargetsResponse>(`/api/mobile/schedule/${sessionId}/bookings/${bookingId}/move`, {
      method: "GET",
      token,
    })
  },

  staffMoveBooking(token: string, sessionId: string, bookingId: string, toClassSessionId: string) {
    return request<MobileStaffMoveBookingResponse>(`/api/mobile/schedule/${sessionId}/bookings/${bookingId}/move`, {
      method: "POST",
      token,
      body: JSON.stringify({ toClassSessionId }),
    })
  },

  inbox(token: string) {
    return request<MobileInboxResponse>("/api/mobile/inbox", {
      method: "GET",
      token,
    })
  },

  clients(token: string, params?: { search?: string }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    const path = withQuery("/api/mobile/clients", search)
    return request<MobileClientsResponse>(path, {
      method: "GET",
      token,
    })
  },

  clientDetail(token: string, clientId: string) {
    return request<MobileClientDetailResponse>(`/api/mobile/clients/${clientId}`, {
      method: "GET",
      token,
    })
  },

  clientPlans(token: string) {
    return request<MobileClientPlansResponse>("/api/mobile/client-plans", {
      method: "GET",
      token,
    })
  },

  paymentMethods(token: string) {
    return request<{ methods: { id: string; type: string; brand: string | null; last4: string | null; expiryMonth: number | null; expiryYear: number | null; isDefault: boolean; provider: string }[] }>("/api/mobile/payment-methods", { method: "GET", token })
  },

  cancelClientPlan(token: string, planId: string) {
    return request<MobileClientPlanCancelResponse>(`/api/mobile/client-plans/${planId}/cancel`, {
      method: "POST",
      token,
    })
  },

  classTypes(token: string, params?: { search?: string; status?: "active" | "all" }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/class-types", search)
    return request<MobileClassTypesResponse>(path, {
      method: "GET",
      token,
    })
  },

  classTypeDetail(token: string, classTypeId: string) {
    return request<MobileClassTypeDetailResponse>(`/api/mobile/class-types/${classTypeId}`, {
      method: "GET",
      token,
    })
  },

  community(token: string, params?: { planId?: string }) {
    const search = new URLSearchParams()
    if (params?.planId) search.set("planId", params.planId)
    const path = withQuery("/api/mobile/community", search)
    return request<MobileCommunityResponse>(path, {
      method: "GET",
      token,
    })
  },

  marketing(token: string, params?: { search?: string }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    const path = withQuery("/api/mobile/marketing", search)
    return request<MobileMarketingResponse>(path, {
      method: "GET",
      token,
    })
  },

  marketingCampaignDetail(token: string, campaignId: string) {
    return request<MobileMarketingCampaignDetailResponse>(`/api/mobile/marketing/campaigns/${campaignId}`, {
      method: "GET",
      token,
    })
  },

  marketingCampaignStatus(token: string, campaignId: string, action: MobileMarketingCampaignStatusAction) {
    return request<MobileMarketingCampaignStatusActionResponse>(`/api/mobile/marketing/campaigns/${campaignId}`, {
      method: "POST",
      token,
      body: JSON.stringify({ action }),
    })
  },

  marketingCreateCampaign(token: string, payload: MobileMarketingCreateCampaignInput) {
    return request<MobileMarketingCreateCampaignResponse>("/api/mobile/marketing", {
      method: "POST",
      token,
      body: JSON.stringify({
        action: "createCampaign",
        campaign: payload,
      }),
    })
  },

  marketingAutomationDetail(token: string, automationId: string) {
    return request<MobileMarketingAutomationDetailResponse>(`/api/mobile/marketing/automations/${automationId}`, {
      method: "GET",
      token,
    })
  },

  marketingAutomationStatus(
    token: string,
    automationId: string,
    action: MobileMarketingAutomationStatusAction
  ) {
    return request<MobileMarketingAutomationStatusActionResponse>(`/api/mobile/marketing/automations/${automationId}`, {
      method: "POST",
      token,
      body: JSON.stringify({ action }),
    })
  },

  marketingCreateAutomation(token: string, payload: MobileMarketingCreateAutomationInput) {
    return request<MobileMarketingCreateAutomationResponse>("/api/mobile/marketing", {
      method: "POST",
      token,
      body: JSON.stringify({
        action: "createAutomation",
        automation: payload,
      }),
    })
  },

  social(token: string, params?: { search?: string }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    const path = withQuery("/api/mobile/social", search)
    return request<MobileSocialResponse>(path, {
      method: "GET",
      token,
    })
  },

  socialFlowDetail(token: string, flowId: string) {
    return request<MobileSocialFlowDetailResponse>(`/api/mobile/social/flows/${flowId}`, {
      method: "GET",
      token,
    })
  },

  socialFlowStatus(token: string, flowId: string, action: MobileSocialFlowStatusAction) {
    return request<MobileSocialFlowStatusActionResponse>(`/api/mobile/social/flows/${flowId}`, {
      method: "POST",
      token,
      body: JSON.stringify({ action }),
    })
  },

  sendCommunityMessage(token: string, params: { planId: string; content: string }) {
    return request<{ message: MobileCommunityMessage }>("/api/mobile/community", {
      method: "POST",
      token,
      body: JSON.stringify(params),
    })
  },

  classFlows(
    token: string,
    params?: {
      categoryId?: string
      type?: "VIDEO" | "PDF" | "ARTICLE" | "QUIZ"
      difficulty?: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT"
      featuredOnly?: boolean
      search?: string
    }
  ) {
    const search = new URLSearchParams()
    if (params?.categoryId) search.set("categoryId", params.categoryId)
    if (params?.type) search.set("type", params.type)
    if (params?.difficulty) search.set("difficulty", params.difficulty)
    if (params?.featuredOnly) search.set("featuredOnly", "1")
    if (params?.search) search.set("search", params.search)
    const path = withQuery("/api/mobile/class-flows", search)
    return request<MobileClassFlowsResponse>(path, {
      method: "GET",
      token,
    })
  },

  classFlowDetail(token: string, contentId: string) {
    return request<MobileClassFlowContentDetailResponse>(`/api/mobile/class-flows/${contentId}`, {
      method: "GET",
      token,
    })
  },

  updateClassFlowProgress(
    token: string,
    contentId: string,
    params: { progressPercent?: number; isCompleted?: boolean; notes?: string | null }
  ) {
    return request<{
      success: boolean
      progress: {
        isCompleted: boolean
        progressPercent: number
        lastViewedAt: string | null
        completedAt: string | null
        notes: string | null
      }
    }>(`/api/mobile/class-flows/${contentId}/progress`, {
      method: "POST",
      token,
      body: JSON.stringify(params),
    })
  },

  teachers(token: string, params?: { search?: string; status?: "active" | "all" }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/teachers", search)
    return request<MobileTeachersResponse>(path, {
      method: "GET",
      token,
    })
  },

  teacherDetail(token: string, teacherId: string) {
    return request<MobileTeacherDetailResponse>(`/api/mobile/teachers/${teacherId}`, {
      method: "GET",
      token,
    })
  },

  locations(token: string, params?: { search?: string; status?: "active" | "all" }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/locations", search)
    return request<MobileLocationsResponse>(path, {
      method: "GET",
      token,
    })
  },

  locationDetail(token: string, locationId: string) {
    return request<MobileLocationDetailResponse>(`/api/mobile/locations/${locationId}`, {
      method: "GET",
      token,
    })
  },

  invoices(token: string, params?: { search?: string; status?: "all" | "DRAFT" | "PENDING" | "SENT" | "PAID" | "CANCELLED" }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/invoices", search)
    return request<MobileInvoicesResponse>(path, {
      method: "GET",
      token,
    })
  },

  invoiceDetail(token: string, invoiceId: string) {
    return request<MobileInvoiceDetailResponse>(`/api/mobile/invoices/${invoiceId}`, {
      method: "GET",
      token,
    })
  },

  payments(
    token: string,
    params?: {
      search?: string
      status?: "all" | "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED"
    }
  ) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/payments", search)
    return request<MobilePaymentsResponse>(path, {
      method: "GET",
      token,
    })
  },

  createPayment(
    token: string,
    params: {
      clientId: string
      amount: number
      locationId?: string | null
      description?: string
      mode: "CARD_ON_FILE" | "TAP_TO_PAY"
      chargeAttemptId?: string
    }
  ) {
    return request<MobileCreatePaymentResponse>("/api/mobile/payments", {
      method: "POST",
      token,
      body: JSON.stringify(params),
    })
  },

  paymentDetail(token: string, paymentId: string) {
    return request<MobilePaymentDetailResponse>(`/api/mobile/payments/${paymentId}`, {
      method: "GET",
      token,
    })
  },

  store(token: string, params?: { search?: string; status?: "active" | "all" }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    const path = withQuery("/api/mobile/store", search)
    return request<MobileStoreOverviewResponse>(path, {
      method: "GET",
      token,
    })
  },

  storeProductDetail(token: string, studioProductId: string) {
    return request<MobileStoreProductDetailResponse>(`/api/mobile/store/products/${studioProductId}`, {
      method: "GET",
      token,
    })
  },

  vault(token: string, params?: { search?: string; status?: "all" | "published" | "draft"; audience?: "all" | MobileVaultAudience }) {
    const search = new URLSearchParams()
    if (params?.search) search.set("search", params.search)
    if (params?.status) search.set("status", params.status)
    if (params?.audience) search.set("audience", params.audience)
    const path = withQuery("/api/mobile/vault", search)
    return request<MobileVaultResponse>(path, {
      method: "GET",
      token,
    })
  },

  clientVault(token: string) {
    return request<MobileClientVaultResponse>("/api/mobile/client-vault", {
      method: "GET",
      token,
    })
  },

  clientVaultFolders(token: string) {
    return request<MobileVaultFoldersResponse>("/api/mobile/client-vault/folders", {
      method: "GET",
      token,
    })
  },

  clientVaultFolder(token: string, folderId: string) {
    return request<MobileVaultFolderResponse>(`/api/mobile/client-vault/folders/${encodeURIComponent(folderId)}`, {
      method: "GET",
      token,
    })
  },

  clientVaultVideoPlayback(token: string, videoId: string) {
    return request<MobileVaultPlaybackResponse>(`/api/mobile/client-vault/videos/${encodeURIComponent(videoId)}/play`, {
      method: "GET",
      token,
    })
  },

  clientVaultVideoProgress(token: string, videoId: string, body: MobileVaultProgressBody) {
    return request<MobileVaultProgressResponse>(`/api/mobile/client-vault/videos/${encodeURIComponent(videoId)}/progress`, {
      method: "POST",
      token,
      body: JSON.stringify(body),
    })
  },

  vaultCourseDetail(token: string, courseId: string) {
    return request<MobileVaultCourseDetailResponse>(`/api/mobile/vault/courses/${courseId}`, {
      method: "GET",
      token,
    })
  },

  clientVaultCourseDetail(token: string, courseId: string) {
    return request<MobileClientVaultCourseDetailResponse>(`/api/mobile/client-vault/${courseId}`, {
      method: "GET",
      token,
    })
  },

  vaultCoursePublish(token: string, courseId: string, action: MobileVaultCoursePublishAction) {
    return request<MobileVaultCoursePublishActionResponse>(`/api/mobile/vault/courses/${courseId}`, {
      method: "POST",
      token,
      body: JSON.stringify({ action }),
    })
  },

  leaderboards(token: string, params?: { type?: "STUDIO" | "TEACHER" }) {
    const search = new URLSearchParams()
    if (params?.type) search.set("type", params.type)
    const path = withQuery("/api/mobile/leaderboards", search)
    return request<MobileLeaderboardsResponse>(path, {
      method: "GET",
      token,
    })
  },

  leaderboardDetail(token: string, leaderboardId: string) {
    return request<MobileLeaderboardDetailResponse>(`/api/mobile/leaderboards/${leaderboardId}`, {
      method: "GET",
      token,
    })
  },

  inboxThread(token: string, clientId: string) {
    const search = new URLSearchParams({ clientId })
    return request<MobileInboxThreadResponse>(`/api/mobile/inbox/thread?${search.toString()}`, {
      method: "GET",
      token,
    })
  },

  // "New message": customers the signed-in owner or instructor may message (2+ letters).
  inboxClients(token: string, searchText: string) {
    const search = new URLSearchParams({ search: searchText })
    return request<MobileInboxClientSearchResponse>(`/api/mobile/inbox/clients?${search.toString()}`, {
      method: "GET",
      token,
    })
  },

  sendInboxMessage(
    token: string,
    params: { clientId?: string; channel: "CHAT" | "EMAIL" | "SMS"; message: string; subject?: string }
  ) {
    return request<{ success: boolean; messageId?: string }>("/api/mobile/inbox/send", {
      method: "POST",
      token,
      body: JSON.stringify(params),
    })
  },

  bookClass(
    token: string,
    classSessionId: string,
    options: {
      useCredit: boolean
      futureMembershipPlanId?: string | null
      paymentAttemptId?: string
      requireProviderCheckout?: boolean
      quantity?: number
      bookingOption?: MobileBookingOption
      autoRenew?: boolean
      savePaymentMethod?: boolean
      recurringConsentAccepted?: boolean
      nativeCheckout?: boolean
    }
  ) {
    const paymentAttemptId =
      options.paymentAttemptId ||
      `mobile_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`
    return request<MobileBookClassResponse>((options.quantity || 1) > 1 ? "/api/mobile/schedule/book-seats" : "/api/mobile/schedule/book", {
      method: "POST",
      token,
      body: JSON.stringify({
        classSessionId,
        useCredit: options.useCredit,
        quantity: options.quantity || 1,
        futureMembershipPlanId: options.useCredit ? options.futureMembershipPlanId || null : null,
        paymentAttemptId,
        requireProviderCheckout: options.requireProviderCheckout === true,
        bookingType: options.useCredit ? "single" : options.bookingOption?.bookingType,
        offerId: options.useCredit ? undefined : options.bookingOption?.offerId,
        packSize: options.useCredit ? undefined : options.bookingOption?.credits,
        autoRenew: !options.useCredit && options.autoRenew === true,
        savePaymentMethod: !options.useCredit && options.savePaymentMethod === true,
        customerSavedMethodConsent: !options.useCredit && options.savePaymentMethod ? { accepted: true, version: 1 } : undefined,
        recurringConsent: !options.useCredit && options.recurringConsentAccepted ? { accepted: true, version: 1 } : undefined,
        checkoutPresentation: options.nativeCheckout ? "EMBEDDED_WEB" : undefined,
        nativeReturnUrl: options.nativeCheckout ? `${mobileConfig.urlScheme}://stripe-redirect` : undefined,
      }),
    })
  },

  joinWaitlist(token: string, classSessionId: string) {
    return request<{ success: boolean }>("/api/mobile/schedule/waitlist", {
      method: "POST", token, body: JSON.stringify({ classSessionId }),
    })
  },

  /** Buys credits for yourself, or (with `gift`) a gift voucher: the booking page's own purchase route either way. */
  purchaseCredits(token: string, offer: MobileBookingCatalogEntry, options: { purchaseAttemptId: string; autoRenew: boolean; savePaymentMethod: boolean; recurringConsentAccepted: boolean; gift?: MobileGiftRecipient; extras?: MobileCreditPurchaseExtras }) {
    return request<MobileCreditPurchaseResponse>(`/api/booking/${encodeURIComponent(mobileConfig.studioSubdomain)}/create-credit-purchase-intent`, {
      method: "POST", token,
      body: JSON.stringify({
        locationId: offer.location.id, classTypeId: offer.classType.id,
        bookingType: offer.bookingOption.bookingType, offerId: offer.bookingOption.offerId,
        packSize: offer.bookingOption.credits, currency: offer.bookingOption.currency,
        purchaseFor: options.gift ? "gift" : "self", purchaseAttemptId: options.purchaseAttemptId, autoRenew: options.gift ? false : options.autoRenew,
        giftRecipient: options.gift,
        returnSource: "book", checkoutPresentation: "EMBEDDED_WEB", nativeReturnUrl: `${mobileConfig.urlScheme}://stripe-redirect`,
        customerSavedMethodConsent: options.savePaymentMethod ? { accepted: true, version: 1 } : undefined,
        recurringConsent: options.recurringConsentAccepted ? { accepted: true, version: 1 } : undefined,
        // Only from the offer screen (the offer's link token) or a checked discount code; left out otherwise.
        specialOfferToken: options.gift ? undefined : options.extras?.specialOfferToken,
        promotionCode: options.gift ? undefined : options.extras?.promotionCode,
        promotionAttemptId: options.gift ? undefined : options.extras?.promotionAttemptId,
      }),
    })
  },

  confirmCreditPurchase(token: string, params: { checkoutId?: string; paymentIntentId?: string; paymentId?: string }) {
    return request<MobileCreditPurchaseConfirmation>(`/api/booking/${encodeURIComponent(mobileConfig.studioSubdomain)}/confirm-credit-purchase`, {
      method: "POST", token, body: JSON.stringify(params),
    })
  },

  confirmCardBooking(token: string, paymentIntentId: string, paymentId: string) {
    return request<MobileBookClassResponse>("/api/mobile/schedule/confirm-payment", {
      method: "POST", token, body: JSON.stringify({ paymentIntentId, paymentId }),
    })
  },

  completeProviderBookingCheckout(token: string, checkoutId: string) {
    return request<MobileProviderCheckoutCompletion>(
      "/api/mobile/schedule/confirm-provider-checkout",
      {
        method: "POST",
        token,
        body: JSON.stringify({ checkoutId }),
      }
    )
  },

  cancelBooking(token: string, bookingId: string) {
    return request<{
      success: boolean
      bookingId?: string
      status?: string
      creditRestored?: boolean
      cancellationType?: "FREE" | "LATE" | "NO_REFUND"
      refundAmount?: number
      refundStatus?: string
      message?: string
      waitlistNotified?: boolean
    }>("/api/mobile/schedule/cancel", {
      method: "POST",
      token,
      body: JSON.stringify({ bookingId }),
    })
  },

  logout(token: string, timeoutMs?: number) {
    return request<{ success: boolean }>("/api/mobile/auth/logout", {
      method: "POST",
      token,
      timeoutMs,
    })
  },

  registerPushToken(token: string, params: MobilePushRegisterParams) {
    return request<{
      success: boolean
      device?: { id: string; platform: string; isEnabled: boolean; notificationCategories?: string[] }
    }>(
      "/api/mobile/push/register",
      {
        method: "POST",
        token,
        body: JSON.stringify(params),
      }
    )
  },

  unregisterPushToken(token: string, params?: { expoPushToken?: string }, timeoutMs?: number) {
    return request<{ success: boolean; disabledCount: number }>("/api/mobile/push/unregister", {
      method: "POST",
      token,
      body: JSON.stringify(params || {}),
      timeoutMs,
    })
  },

  sendPushTest(token: string, params?: { message?: string }) {
    return request<{ success: boolean; attempted: number; sent: number; failed: number; disabled: number }>(
      "/api/mobile/push/test",
      {
        method: "POST",
        token,
        body: JSON.stringify(params || {}),
      }
    )
  },

  pushStatus(token: string) {
    return request<{
      success: boolean
      push: MobilePushStatus
    }>("/api/mobile/push/status", {
      method: "GET",
      token,
    })
  },
}
