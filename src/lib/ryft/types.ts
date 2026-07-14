export type RyftMetadata = Record<string, string>
export type RyftJsonObject = Record<string, unknown>

export interface RyftRequestOptions {
  accountId?: string | null
  signal?: AbortSignal
}

export interface RyftListQuery {
  startTimestamp?: number
  endTimestamp?: number
  ascending?: boolean
  limit?: number
  startsAfter?: string
}

export type RyftPaymentType = "Standard" | "Unscheduled" | "Recurring"
export type RyftEntryMode = "Online" | "MOTO"
export type RyftCaptureFlow = "Automatic" | "Manual"
export type RyftPaymentSessionStatus =
  | "PendingPayment"
  | "PendingAction"
  | "Processing"
  | "Approved"
  | "Captured"
  | "Voided"

export interface RyftRebillingDetail {
  amountVariance?: "Fixed" | "Variable"
  numberOfDaysBetweenPayments: number
  totalNumberOfPayments?: number | null
  currentPaymentNumber?: number | null
  expiry?: number | null
}

export interface RyftCustomerDetailsInput {
  id?: string | null
  firstName?: string | null
  lastName?: string | null
  homePhoneNumber?: string | null
  mobilePhoneNumber?: string | null
  metadata?: RyftMetadata | null
}

export interface RyftPaymentRequestPaymentMethod {
  id?: string
  card?: RyftJsonObject
  billingAddress?: RyftJsonObject
  [key: string]: unknown
}

export interface RyftCreatePaymentSessionRequest {
  amount: number
  currency: string
  customerEmail?: string | null
  customerDetails?: RyftCustomerDetailsInput | null
  platformFee?: number | null
  splits?: RyftJsonObject | null
  captureFlow?: RyftCaptureFlow | null
  paymentType?: RyftPaymentType | null
  entryMode?: RyftEntryMode | null
  previousPayment?: { id: string } | null
  rebillingDetail?: RyftRebillingDetail | null
  verifyAccount?: boolean | null
  shippingDetails?: RyftJsonObject | null
  orderDetails?: RyftJsonObject | null
  metadata?: RyftMetadata | null
  statementDescriptor?: RyftJsonObject | null
  returnUrl?: string | null
  attemptPayment?: { paymentMethod: RyftPaymentRequestPaymentMethod } | null
  paymentSettings?: RyftJsonObject | null
}

export type RyftUpdatePaymentSessionRequest = Partial<
  Pick<
    RyftCreatePaymentSessionRequest,
    | "amount"
    | "currency"
    | "platformFee"
    | "splits"
    | "captureFlow"
    | "metadata"
    | "shippingDetails"
    | "orderDetails"
    | "statementDescriptor"
    | "paymentSettings"
  >
>

export interface RyftCapturePaymentRequest {
  amount?: number | null
  captureType?: "Final" | "NotFinal" | null
  platformFee?: number | null
  splits?: RyftJsonObject | null
  settings?: RyftJsonObject | null
}

export interface RyftCreateRefundRequest {
  amount?: number | null
  reason?: string | null
  refundPlatformFee?: boolean | null
  splits?: RyftJsonObject | null
  captureTransaction?: { id: string } | null
}

export interface RyftLastPaymentError {
  code?: string
  message?: string
  [key: string]: unknown
}

export interface RyftPaymentSession {
  id: string
  amount: number
  currency: string
  paymentType?: RyftPaymentType | null
  entryMode?: RyftEntryMode | null
  customerEmail?: string | null
  customerDetails?: (RyftCustomerDetailsInput & { id?: string | null }) | null
  previousPayment?: { id?: string } | null
  rebillingDetail?: RyftRebillingDetail | null
  paymentMethod?: RyftJsonObject | null
  platformFee?: number | null
  status: RyftPaymentSessionStatus
  metadata?: RyftMetadata | null
  clientSecret?: string | null
  lastError?: RyftLastPaymentError | null
  refundedAmount?: number
  requiredAction?: RyftJsonObject | null
  returnUrl?: string | null
  captureFlow?: RyftCaptureFlow | null
  createdTimestamp?: number
  lastUpdatedTimestamp?: number
  [key: string]: unknown
}

export interface RyftPaymentTransaction {
  id: string
  paymentSessionId?: string
  type?: string
  status?: string
  amount?: number
  currency?: string
  refundedAmount?: number
  reason?: string | null
  createdTimestamp?: number
  lastUpdatedTimestamp?: number
  [key: string]: unknown
}

export interface RyftPaymentSessionsPage {
  items: RyftPaymentSession[]
  paginationToken?: string | null
}

export interface RyftPaymentTransactionsPage {
  items: RyftPaymentTransaction[]
  paginationToken?: string | null
}

export interface RyftCreateCustomerRequest {
  email: string
  firstName?: string | null
  lastName?: string | null
  homePhoneNumber?: string | null
  mobilePhoneNumber?: string | null
  metadata?: RyftMetadata | null
}

export type RyftUpdateCustomerRequest = Partial<RyftCreateCustomerRequest> & {
  defaultPaymentMethod?: string | null
}

export interface RyftCustomer {
  id: string
  email: string
  firstName?: string | null
  lastName?: string | null
  homePhoneNumber?: string | null
  mobilePhoneNumber?: string | null
  defaultPaymentMethod?: string | null
  metadata?: RyftMetadata | null
  createdTimestamp?: number
  [key: string]: unknown
}

export interface RyftCustomersPage {
  items: RyftCustomer[]
  paginationToken?: string | null
}

export interface RyftPaymentMethod {
  id: string
  type: "Card"
  card?: RyftJsonObject | null
  billingAddress?: RyftJsonObject | null
  checks?: RyftJsonObject | null
  customerId?: string | null
  createdTimestamp?: number
  [key: string]: unknown
}

export interface RyftPaymentMethodsPage {
  items: RyftPaymentMethod[]
}

export interface RyftDeletedResource {
  id: string
  deleted?: boolean
  [key: string]: unknown
}

export interface RyftPayoutMethod {
  id: string
  type?: string
  displayName?: string | null
  status: "Valid" | "Invalid" | string
  invalidReason?: string | null
  currency?: string
  countryCode?: string
  bankAccount?: RyftJsonObject | null
  createdTimestamp?: number
  lastUpdatedTimestamp?: number
  [key: string]: unknown
}

export interface RyftPayoutMethods {
  items: RyftPayoutMethod[]
}

// Ryft documents new webhook event types as a non-breaking change. Keep the
// field open while still providing autocomplete for known migration events.
export type RyftKnownEventType =
  | "PaymentSession.approved"
  | "PaymentSession.captured"
  | "PaymentSession.capture_failed"
  | "PaymentSession.declined"
  | "PaymentSession.voided"
  | "PaymentSession.void_failed"
  | "PaymentSession.refunded"
  | "PaymentSession.refund_failed"
  | "PaymentSession.requires_action"
  | "Account.created"
  | "Account.updated"
  | "Account.verification_status_updated"
  | "Person.created"
  | "Person.updated"
  | "Person.deleted"
  | "PayoutMethod.created"
  | "PayoutMethod.updated"
  | "PayoutMethod.deleted"
  | "Payout.created"
  | "Payout.status_updated"
  | "Customer.created"
  | "Customer.updated"
  | "Customer.deleted"
  | "Dispute.created"
  | "Dispute.closed"
  | "Dispute.challenged"
  | "PlatformFee.created"
  | "PlatformFee.refunded"

export type RyftEventType = RyftKnownEventType | (string & {})

export interface RyftEvent<T = RyftJsonObject> {
  id: string
  eventType: RyftEventType
  data: T
  accountId?: string | null
  createdTimestamp: number
  endpoints?: RyftJsonObject[]
}

export interface RyftEventsPage {
  items: RyftEvent[]
  paginationToken?: string | null
}

export type RyftAccountOnboardingFlow = "Hosted" | "NonHosted"
export type RyftAccountEntityType = "Business" | "Individual"

export interface RyftCreateAccountRequest {
  onboardingFlow?: RyftAccountOnboardingFlow | null
  email?: string | null
  entityType?: RyftAccountEntityType | null
  business?: RyftJsonObject | null
  individual?: RyftJsonObject | null
  metadata?: RyftMetadata | null
  settings?: RyftJsonObject | null
  termsOfService?: RyftJsonObject | null
}

export type RyftUpdateAccountRequest = Partial<RyftCreateAccountRequest>

export interface RyftAccount {
  id: string
  type?: "Standard" | "Sub"
  status?: string | null
  email?: string | null
  onboardingFlow?: RyftAccountOnboardingFlow
  actionsRequired?: Array<{
    action?: string | null
    description?: string | null
  }> | null
  entityType?: RyftAccountEntityType | null
  business?: RyftJsonObject | null
  individual?: RyftJsonObject | null
  verification?: {
    status?: string
    requiredFields?: RyftJsonObject[] | null
    requiredDocuments?: RyftJsonObject[] | null
    errors?: RyftJsonObject[] | null
    persons?: RyftJsonObject | null
  }
  capabilities?: RyftJsonObject
  settings?: RyftJsonObject
  metadata?: RyftMetadata | null
  createdTimestamp?: number
  [key: string]: unknown
}

export interface RyftAuthorizeAccountRequest {
  email: string
  redirectUrl: string
  [key: string]: unknown
}

export interface RyftAccountAuthorization {
  url: string
  createdTimestamp?: number
  expiresTimestamp?: number
  [key: string]: unknown
}

export interface RyftCreateAccountLinkRequest {
  accountId: string
  redirectUrl: string
}

export interface RyftAccountLink {
  url: string
  createdTimestamp: number
  expiresTimestamp: number
}

export interface RyftBalance {
  currency: string
  pending?: { amount: number }
  cleared?: { amount: number }
  available?: { amount: number }
  lastUpdatedTimestamp?: number | null
}

export interface RyftBalances {
  items: RyftBalance[]
}

export interface RyftCreatePayoutRequest {
  amount: number
  currency: string
  payoutMethodId: string
  metadata?: RyftMetadata | null
}

export interface RyftPayout {
  id: string
  amount: number
  currency: string
  status: "Completed" | "Failed" | "PendingReview" | "InProgress" | "Returned"
  scheduleType?: "Automatic" | "Manual"
  failureReason?: string | null
  createdTimestamp?: number
  scheduledTimestamp?: number
  completedTimestamp?: number | null
  metadata?: RyftMetadata | null
  [key: string]: unknown
}

export interface RyftPayoutsPage {
  payouts: RyftPayout[]
  paginationToken?: string | null
}

export interface RyftPayoutListQuery extends RyftListQuery {
  startDate?: string
  endDate?: string
}

export interface RyftCustomerListQuery extends RyftListQuery {
  email?: string
}

export interface RyftBalanceQuery {
  currency?: string
}

export interface RyftApiErrorElement {
  code?: string
  message?: string
  [key: string]: unknown
}

export interface RyftApiErrorResponse {
  requestId?: string
  code?: string
  errors?: RyftApiErrorElement[]
  [key: string]: unknown
}
