import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import Stripe from "stripe"
import {
  buildLegacyCreditPurchaseSettlementPlan,
  buildHistoricalBackupBookingResolutionPlan,
  hashCreditPurchaseStoredSettlementPlan,
  type LegacyCreditPurchaseSettlementPlanV1,
} from "../src/lib/credit-purchase-settlement-plan"
import {
  BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
  reverseClientCreditDebitForBooking,
} from "../src/lib/location-scoped-credits"
import { loadLocalEnv } from "./lib/load-local-env"

export const LIVE_INTEGRITY_REPAIR_VERSION = 1
export const LIVE_INTEGRITY_REPAIR_SOURCE =
  "reformed_riverflow_live_integrity_v1"
const ADVISORY_LOCK_KEY = "reformed-riverflow-live-integrity-v1"
const SNAPSHOT_PATTERN = /^[a-f0-9]{64}$/

export type ReconciliationTarget = "staging" | "production"
export type ReconciliationPhase =
  | "predeploy-marker"
  | "postdeploy-legacy-sweep"
  | "postdeploy-repair"

type Arguments = {
  target: ReconciliationTarget
  phase: ReconciliationPhase
  apply: boolean
  expectedCount: number | null
  expectedSnapshot: string | null
  confirmation: string | null
}

const RIVERFLOW = {
  studioId: "cmr9ec3jq000bg2yaa9h3c5eu",
  subdomain: "riverflow",
  locationId: "cmr9fhm3v00034acjxm60tseq",
} as const

const REFORMED = {
  studioId: "studio_2fa9d0ecdf918d1be82b6a",
  subdomain: "reformed",
  locationId: "loc_3878086f42e4517c0cc243",
} as const

const LEONA = {
  paymentId: "cmrkps7dj000bo0gw708tf9el",
  clientId: "cmrkpp8ex000112g48zze37ss",
  paymentIntentId: "pi_3Tt6oY53uhYgr2mp1zuPO5fC",
  chargeId: "ch_3Tt6oY53uhYgr2mp11hcV2CF",
  amountMinor: 6500,
  currency: "eur",
  credits: 4,
  startsAt: "2026-07-14T13:56:02.739Z",
  expiresAt: "2026-09-12T13:56:02.739Z",
  offerId: "intro-4",
  offerLabel: "Intro Offer",
  classTypeId: "cmrauvb0c0005mqy9mz8uosat",
} as const

const HANNAH = {
  paymentId: "cmrnl664v000410f5bnmf9ndr",
  clientId: "cmrnl4pzr000gvt2ldr5sev84",
  paymentIntentId: "pi_3TtpzO53uhYgr2mp0Y4o1DjJ",
  chargeId: "py_3TtpzO53uhYgr2mp01ktnTTd",
  amountMinor: 5000,
  currency: "eur",
  grantId: "cmron1k3x0002rpjp3elhi5ek",
  issuanceLedgerId: "cmron1krs0004rpjpgpn82tuv",
  bookingIds: [
    "cmror1hb40002gh7vtge27zpz",
    "cmror1i640004gh7vyzo4ha4d",
  ],
  debitLedgerIds: [
    "cmror1kc40006gh7vxwckaja8",
    "cmror1luv0008gh7vopfzz3lk",
  ],
  classSessionId: "cmrc3lb2g000o13i7v2oxsyvc",
  bookingGroupId: "bg_74f3abba8c1047838904e9e3d066e895",
  credits: 2,
} as const

type LegacyPendingCreditPurchase = {
  paymentId: string
  paymentIntentId: string
  processor: "PRIMARY" | "BACKUP"
  accountScopeId: string
  expectedProviderStatus:
    | "requires_payment_method"
    | "requires_confirmation"
    | "succeeded"
  clientId: string
  amountMinor: number
  currency: "eur"
  paymentCreatedAt: string
  providerCreatedAt: number
  purchaseStartedAt: string
  bookingType: "single" | "intro" | "pack"
  offerId: string
  offerLabel: string
  creditsPurchased: number
  packSize: string
  packExpiresAfterDays: number | null
  autoRenewMetadata: "" | "false"
  classTypeId?: string
  classTypeName?: string
  failedLatestChargeId?: string
  successfulChargeId?: string
  expectedLastPaymentErrorCode?: string
  expectedLastPaymentErrorDeclineCode?: string | null
  initialPaymentStatus?: "PENDING" | "FAILED" | "SUCCEEDED"
  initialFailureMessage?: string | null
  expectedAmountReceived?: number
}

// The complete finite set of 19 Riverflow credits-only PaymentIntents which
// remained retryable and unpaid in the final global preflight. This list is
// intentionally closed: discovery queries can never add a row to an apply.
export const LEGACY_PENDING_CREDIT_PURCHASES: readonly LegacyPendingCreditPurchase[] = [
  {
    paymentId: "cmrdmx6y5000jxsnpx65op7io",
    paymentIntentId: "pi_3TrJSDIwVSsCY3CP3pEGbC5e",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrdmp2te0001ai4gjzhquthd",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-09T15:01:33.678Z",
    providerCreatedAt: 1783609293,
    purchaseStartedAt: "2026-07-09T15:01:33.434Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 1,
    autoRenewMetadata: "",
    classTypeId: "cmrauuy760003mqy9yjf45991",
    classTypeName: "Athletic Reformer",
    failedLatestChargeId: "ch_3TrJSDIwVSsCY3CP3GFLCaib",
    expectedLastPaymentErrorCode: "expired_card",
    expectedLastPaymentErrorDeclineCode: "expired_card",
    initialPaymentStatus: "FAILED",
    initialFailureMessage: "Your card has expired.",
  },
  {
    paymentId: "cmrfez78d0003hfwscnli8t3g",
    paymentIntentId: "pi_3TrlRWIwVSsCY3CP0bYn7En5",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrfevxow00036du5gd7xrvjc",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T20:54:42.781Z",
    providerCreatedAt: 1783716882,
    purchaseStartedAt: "2026-07-10T20:54:42.558Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
    expectedLastPaymentErrorCode: "payment_intent_authentication_failure",
    expectedLastPaymentErrorDeclineCode: null,
    initialPaymentStatus: "FAILED",
    initialFailureMessage:
      "The provided PaymentMethod has failed authentication. You can provide payment_method_data or a new PaymentMethod to attempt to fulfill this PaymentIntent again.",
  },
  {
    paymentId: "cmrff5c1t0003nxz84wx8a6bw",
    paymentIntentId: "pi_3TrlW8IwVSsCY3CP4E2kXTgY",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrfevxow00036du5gd7xrvjc",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T20:59:28.961Z",
    providerCreatedAt: 1783717168,
    purchaseStartedAt: "2026-07-10T20:59:28.730Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
    expectedLastPaymentErrorCode: "payment_intent_authentication_failure",
    expectedLastPaymentErrorDeclineCode: null,
    initialPaymentStatus: "FAILED",
    initialFailureMessage:
      "The provided PaymentMethod has failed authentication. You can provide payment_method_data or a new PaymentMethod to attempt to fulfill this PaymentIntent again.",
  },
  {
    paymentId: "cmrepj85b0003lpr5h5rrn41n",
    paymentIntentId: "pi_3TraKEIwVSsCY3CP35jxe1HX",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrdiepyb00017y3uxbsreo4m",
    amountMinor: 18000,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T09:02:27.071Z",
    providerCreatedAt: 1783674146,
    purchaseStartedAt: "2026-07-10T09:02:26.825Z",
    bookingType: "pack",
    offerId: "pack-10",
    offerLabel: "10 Class Pack",
    creditsPurchased: 10,
    packSize: "10",
    packExpiresAfterDays: 88,
    autoRenewMetadata: "false",
  },
  {
    paymentId: "cmreplo2r0007lpr5veh5auy1",
    paymentIntentId: "pi_3TraM4IwVSsCY3CP2Mz3lob5",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrdiepyb00017y3uxbsreo4m",
    amountMinor: 2500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T09:04:21.028Z",
    providerCreatedAt: 1783674260,
    purchaseStartedAt: "2026-07-10T09:04:20.802Z",
    bookingType: "single",
    offerId: "single-drop-in",
    offerLabel: "Single Session",
    creditsPurchased: 1,
    packSize: "",
    packExpiresAfterDays: null,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrfekdz50009n8dhbumasidl",
    paymentIntentId: "pi_3TrlGNIwVSsCY3CP30fbhsLy",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrfek6520005n8dhkameo0z3",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T20:43:11.682Z",
    providerCreatedAt: 1783716191,
    purchaseStartedAt: "2026-07-10T20:43:11.436Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrfezqvl0007hfwsm9oq2y1q",
    paymentIntentId: "pi_3TrlRwIwVSsCY3CP1nhiLT1l",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrfek6520005n8dhkameo0z3",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T20:55:08.241Z",
    providerCreatedAt: 1783716908,
    purchaseStartedAt: "2026-07-10T20:55:07.978Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrfgxudm0003x1so60s0b8b6",
    paymentIntentId: "pi_3TrmIgIwVSsCY3CP3nVNAMHn",
    processor: "PRIMARY",
    accountScopeId: "acct_1Tqbq6IwVSsCY3CP",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrdiepyb00017y3uxbsreo4m",
    amountMinor: 2500,
    currency: "eur",
    paymentCreatedAt: "2026-07-10T21:49:38.698Z",
    providerCreatedAt: 1783720178,
    purchaseStartedAt: "2026-07-10T21:49:38.460Z",
    bookingType: "single",
    offerId: "single-drop-in",
    offerLabel: "Single Session",
    creditsPurchased: 1,
    packSize: "",
    packExpiresAfterDays: null,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrjfd2bs0005htfc8nc4zc1c",
    paymentIntentId: "pi_3TsmX053uhYgr2mp0AMvXjMo",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrjf7ppx0001htfcpt1oceep",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-13T16:16:34.312Z",
    providerCreatedAt: 1783959394,
    purchaseStartedAt: "2026-07-13T16:16:34.078Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrjfvf0m000b6j8hkeyeysbp",
    paymentIntentId: "pi_3Tsmkn53uhYgr2mp14X1a55r",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_confirmation",
    clientId: "cmrjf7ppx0001htfcpt1oceep",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-13T16:30:49.740Z",
    providerCreatedAt: 1783960249,
    purchaseStartedAt: "2026-07-13T16:30:49.516Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrksqfuj0007yj8gsr9yi9a2",
    paymentIntentId: "pi_3Tt86V53uhYgr2mp0JlNJlLb",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrksq4ov0003yj8gycchb0na",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-14T15:18:39.548Z",
    providerCreatedAt: 1784042319,
    purchaseStartedAt: "2026-07-14T15:18:39.312Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrl600op000ip3y5s6qv4fwt",
    paymentIntentId: "pi_3TtDtt53uhYgr2mp0Lkh7R07",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_confirmation",
    clientId: "cmrl5qyc1000i13kbl4mulvph",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-14T21:30:01.465Z",
    providerCreatedAt: 1784064601,
    purchaseStartedAt: "2026-07-14T21:30:01.231Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrm1scjc0005pmme6ks3iicd",
    paymentIntentId: "pi_3TtRn153uhYgr2mp0U5vvyhp",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_confirmation",
    clientId: "cmrm1ru1u0001pmmex6mpvkw5",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-15T12:19:51.288Z",
    providerCreatedAt: 1784117991,
    purchaseStartedAt: "2026-07-15T12:19:51.052Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrmk5cst0007y5lbkijzqfu4",
    paymentIntentId: "pi_3TtZoR53uhYgr2mp11FUQ2T6",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_confirmation",
    clientId: "cmrmk54yd0001y5lbhoaxdzk5",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-15T20:53:51.245Z",
    providerCreatedAt: 1784148831,
    purchaseStartedAt: "2026-07-15T20:53:51.031Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrn765780003atzf6aadfhf6",
    paymentIntentId: "pi_3Ttjs753uhYgr2mp1lWRV2vy",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrmide6j000q129b45tsadv9",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-16T07:38:19.220Z",
    providerCreatedAt: 1784187499,
    purchaseStartedAt: "2026-07-16T07:38:18.918Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrn79wpp00031285axe2zvo4",
    paymentIntentId: "pi_3Ttjuw53uhYgr2mp0TiSTe0v",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrmide6j000q129b45tsadv9",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-16T07:41:14.845Z",
    providerCreatedAt: 1784187674,
    purchaseStartedAt: "2026-07-16T07:41:14.626Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
    failedLatestChargeId: "py_3Ttjuw53uhYgr2mp0twHLl8t",
    expectedLastPaymentErrorCode: "payment_intent_authentication_failure",
    expectedLastPaymentErrorDeclineCode: "generic_decline",
  },
  {
    paymentId: "cmrn89mqj0003qee5e8v0e6lq",
    paymentIntentId: "pi_3TtkLp53uhYgr2mp1QHSGuQS",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrmide6j000q129b45tsadv9",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-16T08:09:01.531Z",
    providerCreatedAt: 1784189341,
    purchaseStartedAt: "2026-07-16T08:09:01.304Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrng80og0009xuwgcmmq7wof",
    paymentIntentId: "pi_3TtnpL53uhYgr2mp0yiCIk5T",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrng7rt60003xuwgyl2tk96h",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-16T11:51:43.217Z",
    providerCreatedAt: 1784202703,
    purchaseStartedAt: "2026-07-16T11:51:42.990Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
  {
    paymentId: "cmrny4ian0007mr9lvmc8045f",
    paymentIntentId: "pi_3TtveK53uhYgr2mp0gllvmwk",
    processor: "BACKUP",
    accountScopeId: "acct_1TeZB353uhYgr2mp",
    expectedProviderStatus: "requires_payment_method",
    clientId: "cmrny491c0001mr9l74z75rmu",
    amountMinor: 6500,
    currency: "eur",
    paymentCreatedAt: "2026-07-16T20:12:52.511Z",
    providerCreatedAt: 1784232772,
    purchaseStartedAt: "2026-07-16T20:12:52.274Z",
    bookingType: "intro",
    offerId: "intro-4",
    offerLabel: "Intro Offer",
    creditsPurchased: 4,
    packSize: "4",
    packExpiresAfterDays: 60,
    autoRenewMetadata: "",
  },
] as const

const LEONA_LEGACY_CREDIT_PURCHASE: LegacyPendingCreditPurchase = {
  paymentId: LEONA.paymentId,
  paymentIntentId: LEONA.paymentIntentId,
  processor: "BACKUP",
  accountScopeId: "acct_1TeZB353uhYgr2mp",
  expectedProviderStatus: "succeeded",
  clientId: LEONA.clientId,
  amountMinor: LEONA.amountMinor,
  currency: "eur",
  paymentCreatedAt: "2026-07-14T13:56:03.032Z",
  providerCreatedAt: 1784037362,
  purchaseStartedAt: LEONA.startsAt,
  bookingType: "intro",
  offerId: LEONA.offerId,
  offerLabel: LEONA.offerLabel,
  creditsPurchased: LEONA.credits,
  packSize: "4",
  packExpiresAfterDays: 60,
  autoRenewMetadata: "",
  successfulChargeId: LEONA.chargeId,
  initialPaymentStatus: "SUCCEEDED",
  expectedAmountReceived: LEONA.amountMinor,
}

export const LEGACY_CREDIT_PURCHASE_TRANSITIONS: readonly LegacyPendingCreditPurchase[] = [
  ...LEGACY_PENDING_CREDIT_PURCHASES,
  LEONA_LEGACY_CREDIT_PURCHASE,
]

function initialLegacyPaymentStatus(expected: LegacyPendingCreditPurchase) {
  return expected.initialPaymentStatus || "PENDING"
}

function expectedLegacyAmountReceived(expected: LegacyPendingCreditPurchase) {
  return expected.expectedAmountReceived ?? 0
}

function legacyClassTypeId(expected: LegacyPendingCreditPurchase) {
  return expected.classTypeId || "cmrauvb0c0005mqy9mz8uosat"
}

function legacyClassTypeName(expected: LegacyPendingCreditPurchase) {
  return expected.classTypeName || "Mixed Level Reformer"
}

function expectedLegacyLocalChargeId(expected: LegacyPendingCreditPurchase) {
  return expected.successfulChargeId || null
}

function expectedLegacyLocalNetAmount(expected: LegacyPendingCreditPurchase) {
  return initialLegacyPaymentStatus(expected) === "SUCCEEDED"
    ? expectedLegacyAmountReceived(expected)
    : null
}

function expectedLegacyFailureMessage(expected: LegacyPendingCreditPurchase) {
  return expected.initialFailureMessage ?? null
}

export function expectedLegacyProviderMetadata(
  expected: LegacyPendingCreditPurchase
): Record<string, string> {
  return {
    autoRenew: expected.autoRenewMetadata,
    bookingType: expected.bookingType,
    classTypeId: legacyClassTypeId(expected),
    classTypeName: legacyClassTypeName(expected),
    clientId: expected.clientId,
    creditsPurchased: String(expected.creditsPurchased),
    currentIntervalEnd: "",
    currentIntervalStart: expected.purchaseStartedAt,
    ...(expected.processor === "BACKUP"
      ? { currentStripeProcessor: "backup" }
      : {}),
    locationId: RIVERFLOW.locationId,
    locationName: "Riverflow",
    nextChargeAt: "",
    offerId: expected.offerId,
    offerLabel: expected.offerLabel,
    packExpiresAfterDays:
      expected.packExpiresAfterDays === null
        ? ""
        : String(expected.packExpiresAfterDays),
    packSize: expected.packSize,
    purchaseKind: "credits_only",
    recurringInterval: "",
    recurringIntervalCount: "",
    studioId: RIVERFLOW.studioId,
  }
}

export function buildLegacyPendingCreditPurchasePlan(
  expected: LegacyPendingCreditPurchase
): LegacyCreditPurchaseSettlementPlanV1 {
  return buildLegacyCreditPurchaseSettlementPlan({
    purchaseAttemptId: `legacy_${expected.paymentId}_${expected.paymentIntentId}`,
    purchaseStartedAt: expected.purchaseStartedAt,
    paymentId: expected.paymentId,
    paymentIntentId: expected.paymentIntentId,
    studioId: RIVERFLOW.studioId,
    clientId: expected.clientId,
    locationId: RIVERFLOW.locationId,
    locationName: "Riverflow",
    classTypeId: legacyClassTypeId(expected),
    classTypeName: legacyClassTypeName(expected),
    currency: expected.currency,
    paymentAmountMinor: expected.amountMinor,
    processor: expected.processor,
    accountScopeId: expected.accountScopeId,
    bookingType: expected.bookingType,
    offerId: expected.offerId,
    offerLabel: expected.offerLabel,
    creditsPurchased: expected.creditsPurchased,
    autoRenew: false,
    packExpiresAfterDays: expected.packExpiresAfterDays,
    recurringInterval: null,
    recurringIntervalCount: null,
    currentIntervalStart: expected.purchaseStartedAt,
    currentIntervalEnd: null,
    nextChargeAt: null,
    exactProviderMetadata: expectedLegacyProviderMetadata(expected),
  })
}

// Exact ACTIVE, value-bearing final-delta grants only. Two genuinely expired,
// zero-value rows are deliberately excluded below and are never mutated.
export const FINAL_DELTA_GRANT_IDS = [
  "grant_22a926f6766565f4ce13a6",
  "grant_4029e5204753100c8f2560",
  "grant_065a19ff3c0a9b0b0437b1",
  "grant_3dc7d429b636f054e702bc",
  "grant_6cf16a48eb63e4b5a6957f",
  "grant_5c5ebfacf438bfe352d39c",
  "grant_ed5858f1b289eacc9527d6",
  "grant_5f5479b58277cb947f9d90",
  "grant_c9cfc46b99281993a157e0",
  "grant_24d767e1726c3f59f43511",
  "grant_3f48a99a52fe2dfcefe82e",
] as const

const FINAL_DELTA_SOURCE_FILE = "ni/All Packages--2026-06-24.csv"
const FINAL_DELTA_ACCOUNT = "acct_1ThTafINiGPWVefr"
const FINAL_DELTA_METADATA_KEY = "liveIntegrityReconciliationV1"

const CANCELLATIONS = [
  {
    key: "cancellation:cathy-armstrong",
    bookingId: "booking_6b88f758c7181a2507b2fbfa",
    debitLedgerId: "cmqx335of001fq7wul3bssm9p",
    grantId: "grant_e0958c683fa9b2d7d1cf8f",
    clientId: "client_fccd61dd33500d347dbef5",
    debitReason: "legitfit_live_delta_booking_credit_used",
    debitSource: "legitfit_live_delta",
    grantTotal: 9,
    grantRemaining: 6,
    grantExpiresAt: "2026-10-20T13:30:00.000Z",
  },
  {
    key: "cancellation:eilish-odoherty",
    bookingId: "cmqw6ls5z000240ozvlv55to4",
    debitLedgerId: "cmqw6lsed000440oz1k8onbki",
    grantId: "grant_d200b0288ce5b54d304c50",
    clientId: "client_6cf85e45de843a111bf1c4",
    debitReason: "legitfit_live_delta_booking",
    debitSource: "legitfit_live_read",
    grantTotal: 7,
    grantRemaining: 1,
    grantExpiresAt: "2026-11-17T07:06:00.000Z",
  },
  {
    key: "cancellation:gayle-wilson-1",
    bookingId: "booking_b57ed96ce2c354c911094931",
    debitLedgerId: "cmqx333tz0014q7wu2tmeuue9",
    grantId: "grant_41d5faf48ff71b52ae6f62",
    clientId: "client_d60f87d16e8b77eaee2719",
    debitReason: "legitfit_live_delta_booking_credit_used",
    debitSource: "legitfit_live_delta",
    grantTotal: 3,
    grantRemaining: 1,
    grantExpiresAt: "2026-08-31T13:05:00.000Z",
  },
  {
    key: "cancellation:gayle-wilson-2",
    bookingId: "booking_a0ffd0f517cbe9dbef99061e",
    debitLedgerId: "cmqx336am001kq7wu06czeu66",
    grantId: "grant_41d5faf48ff71b52ae6f62",
    clientId: "client_d60f87d16e8b77eaee2719",
    debitReason: "legitfit_live_delta_booking_credit_used",
    debitSource: "legitfit_live_delta",
    grantTotal: 3,
    grantRemaining: 1,
    grantExpiresAt: "2026-08-31T13:05:00.000Z",
  },
  {
    key: "cancellation:pamela-wilson",
    bookingId: "booking_c0bfedb4b8d728b6bbf81176",
    debitLedgerId: "cmqzdmkwt001aqlt8j8hrdc6q",
    grantId: "grant_be4bae5463f17860334dad",
    clientId: "client_5de195c9006a3dc1b55f4e",
    debitReason: "legitfit_live_delta_booking_credit_used",
    debitSource: "legitfit_live_delta",
    grantTotal: 5,
    grantRemaining: 1,
    grantExpiresAt: "2026-08-19T17:10:00.000Z",
  },
] as const

const DUPLICATES = [
  {
    key: "duplicate:ciara",
    paymentId: "cmr81wyu10004ntuqmi1cc8ub",
    paymentIntentId: "pi_3TptcqRAEmzMPp3q0RRniiBL",
    chargeId: "ch_3TptcqRAEmzMPp3q0UBfDtj8",
    accountScopeId: "acct_1ThTHfRAEmzMPp3q",
    amountMinor: 2100,
    currency: "eur",
    keepBookingId: "cmr81xnxy0007ntuqw783v4rf",
    cancelBookingId: "cmr81xpip0009tmgfpfj6xdey",
    keepStatus: "CONFIRMED",
    cancelStatus: "CONFIRMED",
    keepCreatedAt: "2026-07-05T17:15:12.886Z",
    cancelCreatedAt: "2026-07-05T17:15:14.929Z",
  },
  {
    key: "duplicate:anne",
    paymentId: "cmr8ym0th0004rfu2zpcquavw",
    paymentIntentId: "pi_3Tq7uaINiGPWVefr0bno61TF",
    chargeId: "ch_3Tq7uaINiGPWVefr0UQsuIHk",
    accountScopeId: "acct_1ThTafINiGPWVefr",
    amountMinor: 1700,
    currency: "gbp",
    keepBookingId: "cmr8ymo520007rfu2dzj993or",
    cancelBookingId: "cmr8ympq00002otkubd3pb9f5",
    keepStatus: "COMPLETED",
    cancelStatus: "CONFIRMED",
    keepCreatedAt: "2026-07-06T08:30:27.254Z",
    cancelCreatedAt: "2026-07-06T08:30:29.305Z",
  },
  {
    key: "duplicate:robyn",
    paymentId: "cmrg1dav90004uhztpwnvi68z",
    paymentIntentId: "pi_3TrvE8INiGPWVefr111zxLxg",
    chargeId: "ch_3TrvE8INiGPWVefr1guMCp8A",
    accountScopeId: "acct_1ThTafINiGPWVefr",
    amountMinor: 1700,
    currency: "gbp",
    keepBookingId: "cmrg1dmm3000auhzthwne8mcx",
    cancelBookingId: "cmrg1do6f0008603tj6gebzln",
    keepStatus: "CONFIRMED",
    cancelStatus: "CONFIRMED",
    keepCreatedAt: "2026-07-11T07:21:47.451Z",
    cancelCreatedAt: "2026-07-11T07:21:49.480Z",
  },
] as const

const DUPLICATE_REASON =
  "Admin reconciliation: duplicate database row; one Stripe-paid seat retained"

const INTENTIONALLY_UNTOUCHED = [
  {
    subject: "Catriona Dowling / Carole O'Neill expiries",
    reason:
      "Stripe metadata explicitly sold one-day expiry; a later 60-day setting is not proof of an error.",
  },
  {
    subject:
      "grant_17db317278c4504cc96caa / grant_bc5c1b0706b524e492a550",
    reason: "Genuinely expired, zero remaining final-delta grants; no value to recover.",
  },
  {
    subject: "Rita Lunney; Kara Gallagher; Catherine Alvarez; Roisin O Rourke",
    reason: "Attendance, refund, or prior manual-remedy intent is not provable.",
  },
  {
    subject: "Debra, Agnes O'Brien, Chelsea, Elaine; Nicole Browne; Emma Coalter",
    reason: "Refund/goodwill intent or prior manual remedy is ambiguous.",
  },
] as const

function argumentValue(argv: string[], name: string) {
  const prefix = `--${name}=`
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) || null
}

function confirmationPhrase(target: ReconciliationTarget, phase: ReconciliationPhase) {
  return `APPLY_${target.toUpperCase()}_${phase.toUpperCase().replaceAll("-", "_")}_LIVE_INTEGRITY_V1`
}

export function parseArguments(argv: string[]): Arguments {
  const target = argumentValue(argv, "target")
  if (target !== "staging" && target !== "production") {
    throw new Error("An explicit --target=staging or --target=production is required")
  }
  const phase = argumentValue(argv, "phase")
  if (
    phase !== "predeploy-marker" &&
    phase !== "postdeploy-legacy-sweep" &&
    phase !== "postdeploy-repair"
  ) {
    throw new Error(
      "An explicit --phase=predeploy-marker, --phase=postdeploy-legacy-sweep, or --phase=postdeploy-repair is required"
    )
  }
  const apply = argv.includes("--apply")
  const countValue = argumentValue(argv, "expected-count")
  const expectedCount = countValue !== null && /^\d+$/.test(countValue)
    ? Number(countValue)
    : null
  const expectedSnapshot = argumentValue(argv, "expected-snapshot")?.toLowerCase() || null
  const confirmation = argumentValue(argv, "confirm")

  if (apply && !Number.isSafeInteger(expectedCount)) {
    throw new Error("Refusing to apply without --expected-count=<exact dry-run count>")
  }
  if (apply && !expectedSnapshot?.match(SNAPSHOT_PATTERN)) {
    throw new Error(
      "Refusing to apply without --expected-snapshot=<exact dry-run SHA-256 hash>"
    )
  }
  if (apply && confirmation !== confirmationPhrase(target, phase)) {
    throw new Error(
      `Refusing to apply without --confirm=${confirmationPhrase(target, phase)}`
    )
  }
  return { target, phase, apply, expectedCount, expectedSnapshot, confirmation }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id || null
}

function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(record[key])}`
  ).join(",")}}`
}

function snapshotHash(value: unknown) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex")
}

function iso(value: Date | null | undefined) {
  return value?.toISOString() || null
}

function requireCondition(errors: string[], condition: unknown, message: string) {
  if (!condition) errors.push(message)
}

type ProviderTarget = {
  key: string
  processor: "PRIMARY" | "BACKUP"
  accountScopeId: string
  paymentIntentId: string
  chargeId: string | null
  amountMinor: number
  currency: string
  expectedStatus: Stripe.PaymentIntent.Status
  expectedAmountReceived: number
  expectedProviderCreatedAt: number | null
  providerMode: "exact" | "legacy_sweep"
  metadata: "hannah" | "duplicate" | "legacy_credit_purchase"
  legacyExpected?: LegacyPendingCreditPurchase
}

type ProviderProof = {
  key: string
  ok: boolean
  errors: string[]
  // Kept out of the hashed evidence payload. Apply uses the exact object from
  // the final GET-only preflight when invoking the shared settlement helper.
  paymentIntent: Stripe.PaymentIntent | null
  evidence: {
    processor: "PRIMARY" | "BACKUP"
    accountScopeId: string
    paymentIntentId: string
    status: string | null
    amount: number | null
    amountReceived: number | null
    currency: string | null
    created: number | null
    latestChargeId: string | null
    metadata: Record<string, string>
    chargeId: string | null
    chargeStatus: string | null
    chargeAmount: number | null
    chargeCurrency: string | null
    chargePaid: boolean | null
    chargeRefunded: boolean | null
    chargeAmountRefunded: number | null
    chargePaymentIntentId: string | null
    receiptUrl: string | null
    refundIds: string[]
    refundsHasMore: boolean | null
    lastPaymentErrorCode: string | null
    lastPaymentErrorDeclineCode: string | null
  }
}

function providerTargets(phase: ReconciliationPhase): ProviderTarget[] {
  if (phase === "predeploy-marker") {
    return [
      {
        key: "hannah:marker",
        processor: "BACKUP",
        accountScopeId: String(process.env.STRIPE_BACKUP_ACCOUNT_ID || ""),
        paymentIntentId: HANNAH.paymentIntentId,
        chargeId: HANNAH.chargeId,
        amountMinor: HANNAH.amountMinor,
        currency: HANNAH.currency,
        expectedStatus: "succeeded",
        expectedAmountReceived: HANNAH.amountMinor,
        expectedProviderCreatedAt: null,
        providerMode: "exact",
        metadata: "hannah",
      },
      ...LEGACY_CREDIT_PURCHASE_TRANSITIONS.map((expected) => ({
        key: `legacy-credit-plan:${expected.paymentId}`,
        processor: expected.processor,
        accountScopeId: expected.accountScopeId,
        paymentIntentId: expected.paymentIntentId,
        chargeId:
          expected.successfulChargeId || expected.failedLatestChargeId || null,
        amountMinor: expected.amountMinor,
        currency: expected.currency,
        expectedStatus: expected.expectedProviderStatus,
        expectedAmountReceived: expectedLegacyAmountReceived(expected),
        expectedProviderCreatedAt: expected.providerCreatedAt,
        providerMode: "exact" as const,
        metadata: "legacy_credit_purchase" as const,
        legacyExpected: expected,
      })),
    ]
  }
  if (phase === "postdeploy-legacy-sweep") {
    return LEGACY_CREDIT_PURCHASE_TRANSITIONS.map((expected) => ({
      key: `legacy-credit-sweep:${expected.paymentId}`,
      processor: expected.processor,
      accountScopeId: expected.accountScopeId,
      paymentIntentId: expected.paymentIntentId,
      chargeId:
        expected.successfulChargeId || expected.failedLatestChargeId || null,
      amountMinor: expected.amountMinor,
      currency: expected.currency,
      expectedStatus: expected.expectedProviderStatus,
      expectedAmountReceived: expectedLegacyAmountReceived(expected),
      expectedProviderCreatedAt: expected.providerCreatedAt,
      providerMode: "legacy_sweep" as const,
      metadata: "legacy_credit_purchase" as const,
      legacyExpected: expected,
    }))
  }
  return [
    {
      key: "hannah:finalize",
      processor: "BACKUP",
      accountScopeId: String(process.env.STRIPE_BACKUP_ACCOUNT_ID || ""),
      paymentIntentId: HANNAH.paymentIntentId,
      chargeId: HANNAH.chargeId,
      amountMinor: HANNAH.amountMinor,
      currency: HANNAH.currency,
      expectedStatus: "succeeded",
      expectedAmountReceived: HANNAH.amountMinor,
      expectedProviderCreatedAt: null,
      providerMode: "exact",
      metadata: "hannah",
    },
    ...DUPLICATES.map((duplicate) => ({
      key: duplicate.key,
      processor: "PRIMARY" as const,
      accountScopeId: duplicate.accountScopeId,
      paymentIntentId: duplicate.paymentIntentId,
      chargeId: duplicate.chargeId,
      amountMinor: duplicate.amountMinor,
      currency: duplicate.currency,
      expectedStatus: "succeeded" as const,
      expectedAmountReceived: duplicate.amountMinor,
      expectedProviderCreatedAt: null,
      providerMode: "exact" as const,
      metadata: "duplicate" as const,
    })),
  ]
}

function stripeClient(processor: "PRIMARY" | "BACKUP") {
  const key = processor === "BACKUP"
    ? String(process.env.STRIPE_BACKUP_READ_KEY || "").trim()
    : String(process.env.STRIPE_PRIMARY_READ_KEY || process.env.STRIPE_SECRET_KEY || "").trim()
  if (!key || (processor === "BACKUP" && !key.startsWith("rk_"))) {
    throw new Error(
      processor === "BACKUP"
        ? "STRIPE_BACKUP_READ_KEY must be the restricted read key"
        : "STRIPE_PRIMARY_READ_KEY or STRIPE_SECRET_KEY is required for GET-only proof"
    )
  }
  if (!key.startsWith("rk_") && !key.startsWith("sk_")) {
    throw new Error("Stripe reconciliation credential is not a server-side key")
  }
  return new Stripe(key, { apiVersion: "2025-12-15.clover", typescript: true })
}

async function stripeRetrievePaymentIntent(
  stripe: Stripe,
  id: string,
  accountScopeId: string | null
) {
  return accountScopeId
    ? stripe.paymentIntents.retrieve(id, {}, { stripeAccount: accountScopeId })
    : stripe.paymentIntents.retrieve(id)
}

async function stripeRetrieveCharge(
  stripe: Stripe,
  id: string,
  accountScopeId: string | null
) {
  return accountScopeId
    ? stripe.charges.retrieve(id, {}, { stripeAccount: accountScopeId })
    : stripe.charges.retrieve(id)
}

async function stripeListRefunds(
  stripe: Stripe,
  paymentIntentId: string,
  accountScopeId: string | null
) {
  const params: Stripe.RefundListParams = { payment_intent: paymentIntentId, limit: 100 }
  return accountScopeId
    ? stripe.refunds.list(params, { stripeAccount: accountScopeId })
    : stripe.refunds.list(params)
}

function validateProviderMetadata(
  target: ProviderTarget,
  metadata: Record<string, string>,
  errors: string[]
) {
  if (target.metadata === "legacy_credit_purchase") {
    const expected = target.legacyExpected
    requireCondition(errors, Boolean(expected), "legacy allowlist entry is missing")
    if (expected) {
      const exact = expectedLegacyProviderMetadata(expected)
      requireCondition(
        errors,
        canonicalJson(metadata) === canonicalJson(exact),
        "complete legacy provider metadata map changed"
      )
    }
    return
  }

  if (target.metadata === "hannah") {
    requireCondition(errors, metadata.clientId === HANNAH.clientId, "client metadata changed")
    requireCondition(errors, metadata.studioId === RIVERFLOW.studioId, "studio metadata changed")
    requireCondition(errors, metadata.classSessionId === HANNAH.classSessionId, "class metadata changed")
    requireCondition(errors, metadata.quantity === "1", "quantity is not one")
    requireCondition(errors, metadata.totalBookedSeats === "2", "seat count is not two")
    requireCondition(errors, metadata.creditsPurchased === "2", "purchased credits is not two")
    requireCondition(errors, metadata.includedCredits === "2", "included credits is not two")
    requireCondition(errors, metadata.existingCreditsApplied === "0", "existing credits were applied")
    requireCondition(errors, metadata.sessionCount === "1", "session count is not one")
    requireCondition(errors, metadata.currentStripeProcessor === "backup", "processor metadata changed")
    let quantities: unknown = null
    try { quantities = JSON.parse(metadata.classSessionQuantities || "null") } catch { /* fail below */ }
    requireCondition(
      errors,
      Array.isArray(quantities) && quantities.length === 1 &&
        asRecord(quantities[0])?.classSessionId === HANNAH.classSessionId &&
        asRecord(quantities[0])?.quantity === 2,
      "classSessionQuantities no longer proves two seats"
    )
    return
  }

  requireCondition(errors, metadata.quantity === "1", "quantity is not one")
  requireCondition(errors, metadata.totalBookedSeats === "1", "totalBookedSeats is not one")
  requireCondition(errors, metadata.sessionCount === "1", "sessionCount is not one")
  requireCondition(errors, metadata.creditsPurchased === "1", "creditsPurchased is not one")
  requireCondition(errors, metadata.includedCredits === "1", "includedCredits is not one")
  requireCondition(errors, metadata.existingCreditsApplied === "0", "existing credits were applied")
  let quantities: unknown = null
  try { quantities = JSON.parse(metadata.classSessionQuantities || "null") } catch { /* fail below */ }
  requireCondition(
    errors,
    Array.isArray(quantities) && quantities.length === 1 &&
      asRecord(quantities[0])?.quantity === 1 &&
      asRecord(quantities[0])?.classSessionId === metadata.classSessionId,
    "classSessionQuantities no longer proves one seat"
  )
}

async function retrieveProviderProof(target: ProviderTarget): Promise<ProviderProof> {
  const errors: string[] = []
  const empty: ProviderProof["evidence"] = {
    processor: target.processor,
    accountScopeId: target.accountScopeId,
    paymentIntentId: target.paymentIntentId,
    status: null,
    amount: null,
    amountReceived: null,
    currency: null,
    created: null,
    latestChargeId: null,
    metadata: {},
    chargeId: null,
    chargeStatus: null,
    chargeAmount: null,
    chargeCurrency: null,
    chargePaid: null,
    chargeRefunded: null,
    chargeAmountRefunded: null,
    chargePaymentIntentId: null,
    receiptUrl: null,
    refundIds: [],
    refundsHasMore: null,
    lastPaymentErrorCode: null,
    lastPaymentErrorDeclineCode: null,
  }
  try {
    requireCondition(errors, Boolean(target.accountScopeId), "Stripe account scope is missing")
    if (target.processor === "BACKUP") {
      requireCondition(
        errors,
        process.env.STRIPE_BACKUP_ACCOUNT_ID === target.accountScopeId,
        "backup Stripe account scope does not match the allowlist"
      )
    }
    const stripe = stripeClient(target.processor)
    const requestScope = target.processor === "PRIMARY" ? target.accountScopeId : null
    const [paymentIntent, refunds] = await Promise.all([
      stripeRetrievePaymentIntent(stripe, target.paymentIntentId, requestScope),
      stripeListRefunds(stripe, target.paymentIntentId, requestScope),
    ])
    const latestChargeId = objectId(paymentIntent.latest_charge)
    const chargeIdToRead = target.providerMode === "legacy_sweep"
      ? latestChargeId
      : target.chargeId
    const charge = chargeIdToRead
      ? await stripeRetrieveCharge(stripe, chargeIdToRead, requestScope)
      : null
    const evidence: ProviderProof["evidence"] = {
      processor: target.processor,
      accountScopeId: target.accountScopeId,
      paymentIntentId: paymentIntent.id,
      status: paymentIntent.status,
      amount: paymentIntent.amount,
      amountReceived: paymentIntent.amount_received,
      currency: paymentIntent.currency.toLowerCase(),
      created: paymentIntent.created,
      latestChargeId: objectId(paymentIntent.latest_charge),
      metadata: { ...paymentIntent.metadata },
      chargeId: charge?.id || null,
      chargeStatus: charge?.status || null,
      chargeAmount: charge?.amount ?? null,
      chargeCurrency: charge?.currency.toLowerCase() || null,
      chargePaid: charge?.paid ?? null,
      chargeRefunded: charge?.refunded ?? null,
      chargeAmountRefunded: charge?.amount_refunded ?? null,
      chargePaymentIntentId: charge ? objectId(charge.payment_intent) : null,
      receiptUrl: charge?.receipt_url || null,
      refundIds: refunds.data.map((refund) => refund.id).sort(),
      refundsHasMore: refunds.has_more,
      lastPaymentErrorCode: paymentIntent.last_payment_error?.code || null,
      lastPaymentErrorDeclineCode:
        paymentIntent.last_payment_error?.decline_code || null,
    }
    requireCondition(errors, paymentIntent.id === target.paymentIntentId, "PaymentIntent identity changed")
    requireCondition(errors, paymentIntent.amount === target.amountMinor, "PaymentIntent amount changed")
    requireCondition(errors, paymentIntent.currency.toLowerCase() === target.currency, "currency changed")
    if (target.expectedProviderCreatedAt !== null) {
      requireCondition(
        errors,
        paymentIntent.created === target.expectedProviderCreatedAt,
        "PaymentIntent created timestamp changed"
      )
    }
    if (target.providerMode === "exact") {
      requireCondition(errors, paymentIntent.status === target.expectedStatus, "PaymentIntent status changed")
      requireCondition(errors, paymentIntent.amount_received === target.expectedAmountReceived, "amount_received changed")
      requireCondition(errors, latestChargeId === target.chargeId, "latest charge changed")
    }

    const succeeded = paymentIntent.status === "succeeded"
    const protectedUnpaid =
      paymentIntent.status === "requires_payment_method" ||
      paymentIntent.status === "requires_confirmation"
    if (target.providerMode === "legacy_sweep") {
      requireCondition(
        errors,
        succeeded || protectedUnpaid,
        "legacy PaymentIntent is neither exact succeeded nor protected unpaid"
      )
    }

    if (succeeded) {
      requireCondition(errors, paymentIntent.amount_received === target.amountMinor, "succeeded amount_received changed")
      requireCondition(errors, Boolean(latestChargeId), "succeeded PaymentIntent has no latest charge")
      requireCondition(errors, charge?.id === latestChargeId, "charge identity changed")
      requireCondition(errors, charge?.status === "succeeded" && charge.paid, "charge is not paid/succeeded")
      requireCondition(errors, charge?.amount === target.amountMinor, "charge amount changed")
      requireCondition(errors, charge?.currency.toLowerCase() === target.currency, "charge currency changed")
      requireCondition(errors, objectId(charge?.payment_intent) === target.paymentIntentId, "charge PI changed")
      requireCondition(errors, charge?.refunded === false && charge.amount_refunded === 0, "charge has a refund")
    } else if (protectedUnpaid) {
      requireCondition(errors, paymentIntent.amount_received === 0, "unpaid legacy intent received money")
      if (latestChargeId) {
        requireCondition(errors, charge?.id === latestChargeId, "failed charge identity changed")
        requireCondition(errors, charge?.status === "failed" && charge.paid === false, "latest charge is not failed/unpaid")
        requireCondition(errors, charge?.amount === target.amountMinor, "failed charge amount changed")
        requireCondition(errors, charge?.currency.toLowerCase() === target.currency, "failed charge currency changed")
        requireCondition(errors, objectId(charge?.payment_intent) === target.paymentIntentId, "failed charge PI changed")
        requireCondition(errors, charge?.refunded === false && charge.amount_refunded === 0, "failed charge has a refund")
      } else {
        requireCondition(errors, charge === null, "unexpected charge was retrieved")
      }
      if (target.providerMode === "exact") {
        const expected = target.legacyExpected
        requireCondition(
          errors,
          (paymentIntent.last_payment_error?.code || null) ===
              (expected?.expectedLastPaymentErrorCode || null) &&
            (paymentIntent.last_payment_error?.decline_code || null) ===
              (expected?.expectedLastPaymentErrorDeclineCode || null),
          "last payment error fingerprint changed"
        )
      }
    }
    requireCondition(errors, refunds.data.length === 0 && !refunds.has_more, "provider refund list is not empty")
    validateProviderMetadata(target, paymentIntent.metadata, errors)
    return {
      key: target.key,
      ok: errors.length === 0,
      errors,
      paymentIntent,
      evidence,
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
    return {
      key: target.key,
      ok: false,
      errors,
      paymentIntent: null,
      evidence: empty,
    }
  }
}

async function retrieveProviderProofs(phase: ReconciliationPhase) {
  const targets = providerTargets(phase)
  const proofs: ProviderProof[] = []
  // Deliberately sequential: this is a tiny, auditable GET-only allowlist.
  for (const target of targets) proofs.push(await retrieveProviderProof(target))
  return proofs.sort((left, right) => left.key.localeCompare(right.key))
}

type RepairReader = Pick<
  Prisma.TransactionClient,
  | "payment"
  | "paymentRefund"
  | "clientCreditGrant"
  | "clientCreditLedger"
  | "booking"
  | "client"
  | "studio"
  | "classSession"
  | "waitlist"
>

type ActionStatus = "PLANNED" | "ALREADY_RESOLVED" | "BLOCKED"
type SnapshotAction = {
  key: string
  kind: string
  status: ActionStatus
  errors: string[]
  evidence: unknown
}

type RepairSnapshot = {
  hash: string
  payload: {
    version: number
    phase: ReconciliationPhase
    actions: SnapshotAction[]
    intentionallyUntouched: typeof INTENTIONALLY_UNTOUCHED
  }
  plannedCount: number
  blockedCount: number
}

function makeAction(
  key: string,
  kind: string,
  evidence: unknown,
  errors: string[],
  alreadyResolved = false
): SnapshotAction {
  return {
    key,
    kind,
    status: errors.length > 0
      ? "BLOCKED"
      : alreadyResolved
        ? "ALREADY_RESOLVED"
        : "PLANNED",
    errors: [...errors].sort(),
    evidence,
  }
}

function proofByKey(proofs: ProviderProof[], key: string) {
  return proofs.find((proof) => proof.key === key) || null
}

type ExactCreditEntitlementValidator =
  typeof import("../src/lib/credit-purchase-settlement")["exactCreditPurchaseGrantAndLedger"]

async function legacyPaymentEvidence(
  db: RepairReader,
  expected: LegacyPendingCreditPurchase
) {
  const payment = await db.payment.findUnique({
    where: { id: expected.paymentId },
    include: {
      studio: { select: { id: true, subdomain: true } },
      client: {
        select: {
          id: true,
          studioId: true,
          credits: true,
          locationCreditBalances: {
            where: { locationId: RIVERFLOW.locationId },
            select: { id: true, credits: true },
          },
        },
      },
      refunds: { orderBy: { id: "asc" }, select: { id: true } },
      bookings: { orderBy: { id: "asc" }, select: { id: true } },
      creditGrants: { orderBy: { id: "asc" } },
      creditLedger: { orderBy: { id: "asc" } },
    },
  })
  const [possibleUnlinkedGrants, possibleUnlinkedPositiveLedgers] = payment
    ? await Promise.all([
        db.clientCreditGrant.findMany({
          where: {
            studioId: RIVERFLOW.studioId,
            clientId: expected.clientId,
            createdAt: { gte: payment.createdAt },
            OR: [
              { paymentId: null },
              { paymentId: { not: expected.paymentId } },
            ],
          },
          orderBy: { id: "asc" },
          select: {
            id: true,
            createdAt: true,
            source: true,
            totalCredits: true,
            remainingCredits: true,
            paymentId: true,
          },
        }),
        db.clientCreditLedger.findMany({
          where: {
            studioId: RIVERFLOW.studioId,
            clientId: expected.clientId,
            delta: { gt: 0 },
            createdAt: { gte: payment.createdAt },
            OR: [
              { paymentId: null },
              { paymentId: { not: expected.paymentId } },
            ],
          },
          orderBy: { id: "asc" },
          select: {
            id: true,
            createdAt: true,
            source: true,
            reason: true,
            delta: true,
            paymentId: true,
            clientCreditGrantId: true,
          },
        }),
      ])
    : [[], []]
  return { payment, possibleUnlinkedGrants, possibleUnlinkedPositiveLedgers }
}

function legacyPlanEvidence(expected: LegacyPendingCreditPurchase, errors: string[]) {
  let intendedPlan: LegacyCreditPurchaseSettlementPlanV1 | null = null
  let intendedPlanHash: string | null = null
  try {
    intendedPlan = buildLegacyPendingCreditPurchasePlan(expected)
    intendedPlanHash = hashCreditPurchaseStoredSettlementPlan(intendedPlan)
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }
  return { intendedPlan, intendedPlanHash }
}

function inspectLegacyCommon(
  expected: LegacyPendingCreditPurchase,
  proof: ProviderProof | null,
  evidence: Awaited<ReturnType<typeof legacyPaymentEvidence>>,
  intendedPlan: LegacyCreditPurchaseSettlementPlanV1 | null,
  intendedPlanHash: string | null,
  errors: string[]
) {
  const { payment } = evidence
  requireCondition(errors, Boolean(payment), "allowlisted legacy Payment is missing")
  if (!payment) return false
  requireCondition(errors, payment.studioId === RIVERFLOW.studioId, "Payment studio changed")
  requireCondition(errors, payment.studio.subdomain === RIVERFLOW.subdomain, "Payment studio subdomain changed")
  requireCondition(errors, payment.clientId === expected.clientId, "Payment client changed")
  requireCondition(errors, payment.client.studioId === RIVERFLOW.studioId, "client studio changed")
  requireCondition(errors, payment.amount === expected.amountMinor, "Payment amount changed")
  requireCondition(errors, payment.currency.toLowerCase() === expected.currency, "Payment currency changed")
  requireCondition(errors, payment.origin === "BOOKING", "Payment origin changed")
  requireCondition(errors, payment.collectionMethod === "ONLINE", "Payment collection method changed")
  requireCondition(errors, payment.cardPresent === false, "Payment unexpectedly became card-present")
  requireCondition(errors, payment.description === `${expected.offerLabel} credits - Riverflow`, "Payment description changed")
  requireCondition(errors, payment.stripePaymentIntentId === expected.paymentIntentId, "PaymentIntent linkage changed")
  requireCondition(errors, payment.stripeProcessor === expected.processor, "Payment processor changed")
  requireCondition(errors, payment.stripeConnectedAccountId === expected.accountScopeId, "Payment account scope changed")
  requireCondition(errors, iso(payment.createdAt) === expected.paymentCreatedAt, "Payment created timestamp changed")
  requireCondition(errors, payment.stripeRefundId === null, "local Stripe refund unexpectedly exists")
  requireCondition(errors, payment.stripeFee === null && payment.applicationFee === null, "local fee fields unexpectedly exist")
  requireCondition(errors, payment.refundedAmount === null && payment.refundedAt === null, "local refund value unexpectedly exists")
  requireCondition(
    errors,
    payment.backupSettlementBatchReference === null &&
      payment.backupSettledAt === null &&
      payment.backupSettlementPaidAmountMinor === null &&
      payment.backupSettlementApprovedBy === null,
    "manual backup settlement fields unexpectedly exist"
  )
  requireCondition(errors, payment.refunds.length === 0, "local PaymentRefund exists")
  requireCondition(errors, payment.bookings.length === 0, "Payment unexpectedly has a booking")
  requireCondition(errors, Boolean(intendedPlan && intendedPlanHash), "legacy plan could not be built")
  if (proof) {
    requireCondition(errors, proof.ok, "provider proof is not exact")
    requireCondition(errors, proof.evidence.accountScopeId === expected.accountScopeId, "provider account proof changed")
    requireCondition(errors, proof.evidence.paymentIntentId === expected.paymentIntentId, "provider PaymentIntent proof changed")
    requireCondition(
      errors,
      canonicalJson(proof.evidence.metadata) ===
        canonicalJson(expectedLegacyProviderMetadata(expected)),
      "sealed legacy metadata proof changed"
    )
  }
  return Boolean(
    intendedPlan &&
      intendedPlanHash &&
      canonicalJson(payment.bookingSettlementPlan) === canonicalJson(intendedPlan) &&
      payment.bookingSettlementPlanHash === intendedPlanHash
  )
}

async function inspectLegacyPendingCreditPurchase(
  db: RepairReader,
  expected: LegacyPendingCreditPurchase,
  proof: ProviderProof | null
): Promise<SnapshotAction> {
  const errors = proof?.errors ? [...proof.errors] : ["provider proof is missing"]
  const evidence = await legacyPaymentEvidence(db, expected)
  const planEvidence = legacyPlanEvidence(expected, errors)
  const markerMatches = inspectLegacyCommon(
    expected,
    proof,
    evidence,
    planEvidence.intendedPlan,
    planEvidence.intendedPlanHash,
    errors
  )
  const { payment } = evidence
  if (payment) {
    requireCondition(errors, payment.status === initialLegacyPaymentStatus(expected), "legacy Payment status changed")
    requireCondition(errors, payment.stripeChargeId === expectedLegacyLocalChargeId(expected), "local charge changed")
    requireCondition(errors, payment.netAmount === expectedLegacyLocalNetAmount(expected), "local net amount changed")
    requireCondition(errors, payment.receiptUrl === null, "local receipt unexpectedly exists")
    requireCondition(errors, payment.failureMessage === expectedLegacyFailureMessage(expected), "local failure marker changed")
    requireCondition(errors, payment.creditGrants.length === 0, "Payment already has a credit grant")
    requireCondition(errors, payment.creditLedger.length === 0, "Payment already has a credit ledger")
    if (!markerMatches) {
      requireCondition(errors, payment.bookingSettlementPlan === null, "Payment already has a different settlement plan")
      requireCondition(errors, payment.bookingSettlementPlanHash === null, "Payment already has a different settlement hash")
    }
  }
  if (initialLegacyPaymentStatus(expected) === "SUCCEEDED") {
    requireCondition(errors, evidence.possibleUnlinkedGrants.length === 0, "paid legacy client has a possible post-payment grant remedy")
    requireCondition(errors, evidence.possibleUnlinkedPositiveLedgers.length === 0, "paid legacy client has a possible post-payment ledger remedy")
    requireCondition(errors, payment?.client.credits === 0, "paid legacy client cache already contains value")
    requireCondition(errors, payment?.client.locationCreditBalances.every((row) => row.credits === 0), "paid legacy location cache already contains value")
  }
  if (proof) {
    requireCondition(errors, proof.evidence.status === expected.expectedProviderStatus, "provider status changed")
    requireCondition(errors, proof.evidence.amountReceived === expectedLegacyAmountReceived(expected), "provider amount_received changed")
  }
  return makeAction(
    `legacy-credit-plan:${expected.paymentId}`,
    "seal_legacy_credit_settlement_plan_only",
    {
      ...evidence,
      provider: proof?.evidence || null,
      ...planEvidence,
    },
    errors,
    markerMatches
  )
}

async function inspectLegacyCreditPurchaseSweep(
  db: RepairReader,
  expected: LegacyPendingCreditPurchase,
  proof: ProviderProof | null,
  exactEntitlement: ExactCreditEntitlementValidator
): Promise<SnapshotAction> {
  const errors = proof?.errors ? [...proof.errors] : ["provider proof is missing"]
  const evidence = await legacyPaymentEvidence(db, expected)
  const planEvidence = legacyPlanEvidence(expected, errors)
  const markerMatches = inspectLegacyCommon(
    expected,
    proof,
    evidence,
    planEvidence.intendedPlan,
    planEvidence.intendedPlanHash,
    errors
  )
  requireCondition(errors, markerMatches, "exact predeploy legacy plan/hash is not present")
  const payment = evidence.payment
  const protectedUnpaid =
    proof?.evidence.status === "requires_payment_method" ||
    proof?.evidence.status === "requires_confirmation"
  const succeeded = proof?.evidence.status === "succeeded"
  let canonicalEntitlement = false
  if (payment) {
    const positiveLedgers = payment.creditLedger.filter((row) => row.delta > 0)
    const noEntitlement =
      payment.creditGrants.length === 0 && positiveLedgers.length === 0
    const exactReplayShape =
      payment.creditGrants.length === 1 && positiveLedgers.length === 1
    requireCondition(
      errors,
      noEntitlement || exactReplayShape,
      "legacy Payment has a partial or duplicate entitlement shape"
    )
    if (protectedUnpaid) {
      requireCondition(errors, noEntitlement, "unpaid legacy intent unexpectedly has entitlement value")
      requireCondition(errors, payment.status === "PENDING" || payment.status === "FAILED", "unpaid legacy Payment status is unsafe")
      requireCondition(errors, payment.stripeChargeId === null && payment.netAmount === null, "unpaid legacy Payment has local paid fields")
    } else if (succeeded) {
      requireCondition(errors, payment.status === "PENDING" || payment.status === "FAILED" || payment.status === "SUCCEEDED", "paid legacy Payment status is unsafe")
      requireCondition(errors, payment.stripeChargeId === null || payment.stripeChargeId === proof?.evidence.latestChargeId, "paid legacy local charge conflicts with provider")
      requireCondition(errors, payment.netAmount === null || payment.netAmount === expected.amountMinor, "paid legacy local net amount conflicts with provider")
      if (exactReplayShape && planEvidence.intendedPlan && planEvidence.intendedPlanHash) {
        canonicalEntitlement = Boolean(
          exactEntitlement({
            plan: planEvidence.intendedPlan,
            planHash: planEvidence.intendedPlanHash,
            grant: payment.creditGrants[0],
            ledger: positiveLedgers[0],
          }) &&
            payment.creditGrants[0].clientBookingPlanId === null &&
            positiveLedgers[0].clientBookingPlanId === null &&
            payment.status === "SUCCEEDED" &&
            payment.stripeChargeId === proof?.evidence.latestChargeId &&
            payment.netAmount === expected.amountMinor &&
            payment.failureMessage === null
        )
        requireCondition(errors, canonicalEntitlement, "existing legacy entitlement is not canonical")
      } else if (noEntitlement) {
        requireCondition(errors, evidence.possibleUnlinkedGrants.length === 0, "paid legacy client has a possible post-payment grant remedy")
        requireCondition(errors, evidence.possibleUnlinkedPositiveLedgers.length === 0, "paid legacy client has a possible post-payment ledger remedy")
      }
    }
  }
  requireCondition(errors, protectedUnpaid || succeeded, "provider state is not sweep-safe")
  const alreadyResolved = protectedUnpaid || canonicalEntitlement
  return makeAction(
    `legacy-credit-sweep:${expected.paymentId}`,
    protectedUnpaid
      ? "protect_unpaid_legacy_credit_intent"
      : canonicalEntitlement
        ? "canonical_legacy_entitlement_already_present"
        : "settle_exact_succeeded_legacy_credit_purchase",
    {
      ...evidence,
      provider: proof?.evidence || null,
      ...planEvidence,
      canonicalEntitlement,
    },
    errors,
    alreadyResolved
  )
}

async function hannahEvidence(db: RepairReader) {
  const [payment, grant, issuance, debitLedgers, bookings] = await Promise.all([
    db.payment.findUnique({
      where: { id: HANNAH.paymentId },
      include: { refunds: { orderBy: { id: "asc" } }, creditGrants: true, creditLedger: true },
    }),
    db.clientCreditGrant.findUnique({ where: { id: HANNAH.grantId } }),
    db.clientCreditLedger.findUnique({ where: { id: HANNAH.issuanceLedgerId } }),
    db.clientCreditLedger.findMany({
      where: { id: { in: [...HANNAH.debitLedgerIds] } },
      orderBy: { id: "asc" },
    }),
    db.booking.findMany({
      where: { id: { in: [...HANNAH.bookingIds] } },
      orderBy: { id: "asc" },
      include: {
        creditLedger: { orderBy: { id: "asc" } },
        refunds: true,
        automationJobs: true,
        teacherReview: true,
      },
    }),
  ])
  return { payment, grant, issuance, debitLedgers, bookings }
}

function buildHannahPlan(evidence: Awaited<ReturnType<typeof hannahEvidence>>) {
  const { payment, grant, issuance, debitLedgers, bookings } = evidence
  if (!payment || !grant || !issuance || debitLedgers.length !== 2 || bookings.length !== 2) {
    return null
  }
  const timestamps = [grant.createdAt, issuance.createdAt, ...debitLedgers.map((row) => row.createdAt), ...bookings.map((row) => row.createdAt)]
  const resolvedAt = new Date(Math.max(...timestamps.map((value) => value.getTime()))).toISOString()
  return buildHistoricalBackupBookingResolutionPlan({
    paymentId: HANNAH.paymentId,
    paymentIntentId: HANNAH.paymentIntentId,
    studioId: RIVERFLOW.studioId,
    clientId: HANNAH.clientId,
    currency: HANNAH.currency,
    paymentAmountMinor: HANNAH.amountMinor,
    processor: "BACKUP",
    accountScopeId: payment.stripeConnectedAccountId || "",
    creditsResolved: HANNAH.credits,
    manualGrantId: HANNAH.grantId,
    manualIssuanceLedgerId: HANNAH.issuanceLedgerId,
    bookingIds: [...HANNAH.bookingIds],
    bookingDebitLedgerIds: [...HANNAH.debitLedgerIds],
    locationId: RIVERFLOW.locationId,
    classSessionId: HANNAH.classSessionId,
    bookingGroupId: HANNAH.bookingGroupId,
    resolvedAt,
  })
}

async function inspectHannah(
  db: RepairReader,
  proof: ProviderProof | null,
  phase: ReconciliationPhase
): Promise<SnapshotAction> {
  const errors = proof?.errors ? [...proof.errors] : ["provider proof is missing"]
  const evidence = await hannahEvidence(db)
  const { payment, grant, issuance, debitLedgers, bookings } = evidence
  requireCondition(errors, Boolean(payment && grant && issuance), "exact payment/grant/issuance chain is incomplete")
  requireCondition(errors, debitLedgers.length === 2 && bookings.length === 2, "exact two-debit/two-booking chain is incomplete")
  if (payment) {
    requireCondition(errors, payment.studioId === RIVERFLOW.studioId && payment.clientId === HANNAH.clientId, "Payment scope changed")
    requireCondition(errors, payment.amount === HANNAH.amountMinor && payment.currency.toLowerCase() === HANNAH.currency, "Payment amount/currency changed")
    requireCondition(errors, payment.stripePaymentIntentId === HANNAH.paymentIntentId, "Payment PI changed")
    requireCondition(errors, payment.stripeProcessor === "BACKUP", "Payment processor changed")
    requireCondition(errors, payment.stripeConnectedAccountId === proof?.evidence.accountScopeId, "Payment account changed")
    requireCondition(errors, payment.refunds.length === 0, "local PaymentRefund exists")
    requireCondition(errors, payment.creditGrants.length === 0 && payment.creditLedger.length === 0, "manual remedy was improperly linked to Payment")
  }
  if (grant) {
    requireCondition(errors, grant.studioId === RIVERFLOW.studioId && grant.clientId === HANNAH.clientId, "manual grant scope changed")
    requireCondition(errors, grant.kind === "MANUAL" && grant.status === "USED", "manual grant kind/status changed")
    requireCondition(errors, grant.totalCredits === 2 && grant.remainingCredits === 0, "manual grant value changed")
    requireCondition(errors, grant.locationId === null && grant.paymentId === null && grant.clientBookingPlanId === null, "manual grant gained commercial lineage")
    requireCondition(errors, grant.source === "studio_manual_credit_adjustment", "manual grant source changed")
  }
  if (issuance) {
    requireCondition(errors, issuance.delta === 2 && issuance.reason === "Manual credit adjustment: +2", "manual issuance changed")
    requireCondition(errors, issuance.source === "studio_manual_credit_adjustment", "manual issuance source changed")
    requireCondition(errors, issuance.clientCreditGrantId === HANNAH.grantId, "issuance grant changed")
    requireCondition(errors, issuance.paymentId === null && issuance.bookingId === null && issuance.locationId === null, "issuance acquired unrelated lineage")
  }
  for (const debit of debitLedgers) {
    requireCondition(errors, HANNAH.debitLedgerIds.includes(debit.id as never), `unexpected debit ${debit.id}`)
    requireCondition(errors, debit.delta === -1 && debit.source === "client_booking", `debit ${debit.id} changed`)
    requireCondition(errors, debit.clientCreditGrantId === HANNAH.grantId && debit.paymentId === null, `debit ${debit.id} lineage changed`)
    requireCondition(errors, Boolean(debit.bookingId && HANNAH.bookingIds.includes(debit.bookingId as never)), `debit ${debit.id} booking changed`)
  }
  for (const booking of bookings) {
    requireCondition(errors, booking.status === "CONFIRMED" && booking.paymentId === null, `booking ${booking.id} status/payment changed`)
    requireCondition(errors, booking.studioId === RIVERFLOW.studioId && booking.clientId === HANNAH.clientId, `booking ${booking.id} scope changed`)
    requireCondition(errors, booking.classSessionId === HANNAH.classSessionId, `booking ${booking.id} class changed`)
    requireCondition(errors, booking.bookingGroupId === HANNAH.bookingGroupId, `booking ${booking.id} group changed`)
    requireCondition(errors, booking.refunds.length === 0 && booking.automationJobs.length === 0 && !booking.teacherReview, `booking ${booking.id} has downstream activity`)
    const expectedDebitId = booking.id === HANNAH.bookingIds[0]
      ? HANNAH.debitLedgerIds[0]
      : HANNAH.debitLedgerIds[1]
    requireCondition(errors, booking.creditLedger.length === 1 && booking.creditLedger[0].id === expectedDebitId, `booking ${booking.id} ledger set changed`)
  }
  const seatNumbers = bookings.map((booking) => booking.seatNumber).sort()
  requireCondition(errors, seatNumbers.length === 2 && seatNumbers[0] === 1 && seatNumbers[1] === 2, "manual remedy seats are not exactly 1 and 2")
  requireCondition(errors, bookings.filter((booking) => booking.isPrimarySeat).length === 1, "manual remedy does not have exactly one primary seat")

  let plan = null
  let planHash: string | null = null
  try {
    plan = buildHannahPlan(evidence)
    planHash = plan ? hashCreditPurchaseStoredSettlementPlan(plan) : null
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }
  requireCondition(errors, Boolean(plan && planHash), "historical resolution marker could not be built")
  const markerMatches = Boolean(
    payment && plan && planHash &&
      canonicalJson(payment.bookingSettlementPlan) === canonicalJson(plan) &&
      payment.bookingSettlementPlanHash === planHash
  )

  if (phase === "predeploy-marker") {
    if (!markerMatches) {
      requireCondition(errors, payment?.bookingSettlementPlan === null, "Payment already has a different settlement plan")
      requireCondition(errors, payment?.bookingSettlementPlanHash === null, "Payment already has a different settlement hash")
      requireCondition(errors, payment?.status === "PENDING", "predeploy marker requires PENDING Payment")
      requireCondition(errors, payment?.stripeChargeId === null, "predeploy marker requires no local charge")
    }
    return makeAction("hannah:marker", "write_zero_value_predeploy_resolution_marker", {
      ...evidence,
      provider: proof?.evidence || null,
      intendedPlan: plan,
      intendedPlanHash: planHash,
    }, errors, markerMatches)
  }

  requireCondition(errors, markerMatches, "exact predeploy historical marker/hash is not present")
  const alreadyFinalized = markerMatches && payment?.status === "SUCCEEDED" &&
    payment.stripeChargeId === HANNAH.chargeId && payment.netAmount === HANNAH.amountMinor
  if (!alreadyFinalized) {
    requireCondition(errors, payment?.status === "PENDING", "Hannah Payment is neither PENDING nor exact finalized state")
    requireCondition(errors, payment?.stripeChargeId === null, "Hannah Payment has an unexpected local charge")
  }
  return makeAction("hannah:finalize", "finalize_marker_protected_paid_booking", {
    ...evidence,
    provider: proof?.evidence || null,
    intendedPlan: plan,
    intendedPlanHash: planHash,
  }, errors, Boolean(alreadyFinalized))
}

async function inspectFinalDeltaGrant(
  db: RepairReader,
  grantId: string
): Promise<SnapshotAction> {
  const errors: string[] = []
  const grant = await db.clientCreditGrant.findUnique({
    where: { id: grantId },
    include: {
      payment: { include: { refunds: { orderBy: { id: "asc" } } } },
      clientBookingPlan: { select: { id: true, source: true, studioId: true, clientId: true } },
      ledger: { orderBy: { id: "asc" } },
    },
  })
  requireCondition(errors, Boolean(grant), "exact final-delta grant is missing")
  const metadata = asRecord(grant?.metadata)
  const priorMarker = asRecord(metadata?.[FINAL_DELTA_METADATA_KEY])
  const alreadyResolved = Boolean(grant?.paymentId === null && priorMarker?.version === 1)
  const originalPaymentId = alreadyResolved
    ? typeof priorMarker?.originalSyntheticPaymentId === "string"
      ? priorMarker.originalSyntheticPaymentId
      : null
    : grant?.paymentId || null
  const originalPayment = originalPaymentId
    ? await db.payment.findUnique({
        where: { id: originalPaymentId },
        include: { refunds: { orderBy: { id: "asc" } } },
      })
    : null

  if (grant) {
    requireCondition(errors, grant.studioId === REFORMED.studioId, "grant studio changed")
    requireCondition(errors, grant.kind === "PACK" && grant.status === "ACTIVE", "grant is not ACTIVE PACK value")
    requireCondition(errors, grant.remainingCredits > 0, "grant no longer carries value")
    requireCondition(errors, grant.source === "legitfit", "grant source changed")
    requireCondition(errors, grant.sourceFile === FINAL_DELTA_SOURCE_FILE, "sourceFile changed")
    requireCondition(errors, Number.isSafeInteger(grant.sourceRow), "sourceRow is missing")
    requireCondition(errors, metadata?.sourceSet === "final-2026-06-25", "sourceSet marker changed")
    requireCondition(errors, Boolean(grant.clientBookingPlanId), "final-delta plan link is missing")
    requireCondition(errors, grant.clientBookingPlan?.source === "legitfit_final_delta", "plan source changed")
    requireCondition(errors, grant.clientBookingPlan?.studioId === grant.studioId && grant.clientBookingPlan?.clientId === grant.clientId, "plan scope changed")
  }
  requireCondition(errors, Boolean(originalPayment), "synthetic Payment evidence is missing")
  if (originalPayment) {
    requireCondition(errors, originalPayment.studioId === REFORMED.studioId, "synthetic Payment studio changed")
    requireCondition(errors, originalPayment.clientId === grant?.clientId, "synthetic Payment client changed")
    requireCondition(errors, originalPayment.status === "REFUNDED", "synthetic Payment is not REFUNDED")
    requireCondition(errors, originalPayment.stripeProcessor === "PRIMARY", "synthetic Payment processor changed")
    requireCondition(errors, originalPayment.stripeConnectedAccountId === FINAL_DELTA_ACCOUNT, "synthetic Payment account changed")
    requireCondition(errors, originalPayment.description?.startsWith("LegitFit Package:") === true, "synthetic Payment description changed")
    requireCondition(errors, originalPayment.stripePaymentIntentId === null, "synthetic Payment has a PI")
    requireCondition(errors, originalPayment.stripeChargeId === null, "synthetic Payment has a charge")
    requireCondition(errors, originalPayment.stripeCheckoutSessionId === null, "synthetic Payment has checkout")
    requireCondition(errors, originalPayment.stripeRefundId === null, "synthetic Payment has a refund id")
    requireCondition(errors, originalPayment.refunds.length === 0, "synthetic Payment has PaymentRefund rows")
  }
  if (alreadyResolved) {
    requireCondition(errors, priorMarker?.action === "detach_refunded_legitfit_final_delta_payment", "detach provenance action changed")
  } else {
    requireCondition(errors, Boolean(grant?.paymentId && grant.payment), "grant Payment link changed")
    requireCondition(errors, priorMarker === null, "grant already has a conflicting repair marker")
  }
  return makeAction(`final-delta:${grantId}`, "detach_synthetic_refunded_payment", {
    grant,
    originalPayment,
    originalPaymentId,
  }, errors, alreadyResolved)
}

async function inspectCancellation(
  db: RepairReader,
  expected: (typeof CANCELLATIONS)[number]
): Promise<SnapshotAction> {
  const errors: string[] = []
  const [booking, debit, grant, reversals] = await Promise.all([
    db.booking.findUnique({
      where: { id: expected.bookingId },
      include: {
        classSession: { select: { id: true, studioId: true, locationId: true } },
        refunds: true,
      },
    }),
    db.clientCreditLedger.findUnique({ where: { id: expected.debitLedgerId } }),
    db.clientCreditGrant.findUnique({
      where: { id: expected.grantId },
      include: {
        payment: { include: { refunds: true } },
        clientBookingPlan: { select: { id: true, studioId: true, clientId: true } },
      },
    }),
    db.clientCreditLedger.findMany({
      where: {
        bookingId: expected.bookingId,
        reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON,
      },
      orderBy: { id: "asc" },
    }),
  ])
  requireCondition(errors, Boolean(booking && debit && grant), "booking/debit/grant chain is incomplete")
  requireCondition(errors, reversals.length <= 1, "more than one reversal exists")
  const alreadyResolved = reversals.length === 1
  if (booking) {
    requireCondition(errors, booking.status === "CANCELLED" && Boolean(booking.cancelledAt), "booking is not cancelled")
    requireCondition(errors, booking.cancellationReason?.includes("FREE") === true, "cancellation is not audited FREE")
    requireCondition(errors, booking.studioId === REFORMED.studioId && booking.clientId === expected.clientId, "booking scope changed")
    requireCondition(errors, booking.classSession.locationId === REFORMED.locationId, "class location changed")
    requireCondition(errors, booking.refunds.length === 0, "booking unexpectedly has refunds")
  }
  if (debit) {
    requireCondition(errors, debit.delta === -1, "debit is not exactly -1")
    requireCondition(errors, debit.reason === expected.debitReason && debit.source === expected.debitSource, "debit source/reason changed")
    requireCondition(errors, debit.studioId === REFORMED.studioId && debit.clientId === expected.clientId, "debit scope changed")
    requireCondition(errors, debit.locationId === REFORMED.locationId, "debit location changed")
    requireCondition(errors, debit.bookingId === expected.bookingId && debit.clientCreditGrantId === expected.grantId, "debit lineage changed")
    requireCondition(errors, debit.paymentId === null, "booking debit gained a Payment")
  }
  if (grant) {
    requireCondition(errors, grant.kind === "PACK", "original grant is not PACK")
    requireCondition(errors, grant.studioId === REFORMED.studioId && grant.clientId === expected.clientId, "grant scope changed")
    requireCondition(errors, grant.totalCredits === expected.grantTotal, "grant total changed")
    requireCondition(errors, iso(grant.expiresAt) === expected.grantExpiresAt, "grant expiry changed")
    requireCondition(errors, grant.clientBookingPlanId === debit?.clientBookingPlanId, "grant/debit plan lineage changed")
    requireCondition(errors, grant.clientBookingPlan?.studioId === REFORMED.studioId && grant.clientBookingPlan?.clientId === expected.clientId, "plan scope changed")
    if (!alreadyResolved) {
      requireCondition(errors, grant.status === "ACTIVE", "original grant is not ACTIVE")
      // Gayle's two actions intentionally share the same pre-state fingerprint.
      requireCondition(errors, grant.remainingCredits === expected.grantRemaining, "grant remaining changed before grouped repair")
      requireCondition(errors, !grant.expiresAt || grant.expiresAt > new Date(), "original grant has expired")
    }
    if (grant.payment) {
      const succeededRefund = grant.payment.refunds
        .filter((refund) => refund.status === "SUCCEEDED")
        .reduce((sum, refund) => sum + refund.amountMinor, 0)
      requireCondition(errors, grant.payment.status === "SUCCEEDED" || grant.payment.status === "PARTIALLY_REFUNDED", "grant Payment is ineligible")
      requireCondition(errors, succeededRefund < grant.payment.amount, "grant Payment is fully refunded")
      requireCondition(errors, !grant.payment.refunds.some((refund) => ["REQUESTING", "PENDING", "REQUIRES_ACTION"].includes(refund.status)), "grant Payment refund is pending")
    }
  }
  if (alreadyResolved) {
    const reversal = reversals[0]
    requireCondition(errors, reversal.delta === 1, "existing reversal is not +1")
    requireCondition(errors, reversal.clientCreditGrantId === expected.grantId, "existing reversal grant changed")
    requireCondition(errors, reversal.source === LIVE_INTEGRITY_REPAIR_SOURCE, "existing reversal source changed")
  }
  return makeAction(expected.key, "restore_exact_cancelled_booking_debit", {
    booking,
    debit,
    grant,
    reversals,
  }, errors, alreadyResolved)
}

async function inspectDuplicate(
  db: RepairReader,
  expected: (typeof DUPLICATES)[number],
  proof: ProviderProof | null
): Promise<SnapshotAction> {
  const errors = proof?.errors ? [...proof.errors] : ["provider proof is missing"]
  const payment = await db.payment.findUnique({
    where: { id: expected.paymentId },
    include: {
      refunds: true,
      bookings: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          refunds: true,
          creditLedger: true,
          automationJobs: true,
          teacherReview: true,
          classSession: {
            include: {
              waitlists: { where: { status: { in: ["WAITING", "NOTIFIED"] } } },
            },
          },
        },
      },
    },
  })
  const keep = payment?.bookings.find((booking) => booking.id === expected.keepBookingId) || null
  const cancel = payment?.bookings.find((booking) => booking.id === expected.cancelBookingId) || null
  const detachedCancel = !cancel
    ? await db.booking.findUnique({
        where: { id: expected.cancelBookingId },
        include: {
          refunds: true,
          creditLedger: true,
          automationJobs: true,
          teacherReview: true,
          classSession: {
            include: {
              waitlists: { where: { status: { in: ["WAITING", "NOTIFIED"] } } },
            },
          },
        },
      })
    : null
  const exactResolved = Boolean(
    keep && detachedCancel &&
      detachedCancel.status === "CANCELLED" &&
      detachedCancel.paymentId === null &&
      detachedCancel.paidAmount === 0 &&
      detachedCancel.cancellationReason === DUPLICATE_REASON
  )
  requireCondition(errors, Boolean(payment && keep && (cancel || detachedCancel)), "exact duplicate pair is incomplete")
  if (payment) {
    requireCondition(errors, payment.studioId === REFORMED.studioId, "Payment studio changed")
    requireCondition(errors, payment.amount === expected.amountMinor && payment.currency.toLowerCase() === expected.currency, "Payment amount/currency changed")
    requireCondition(errors, payment.status === "SUCCEEDED", "Payment is not SUCCEEDED")
    requireCondition(errors, payment.stripeProcessor === "PRIMARY" && payment.stripeConnectedAccountId === expected.accountScopeId, "Payment processor/account changed")
    requireCondition(errors, payment.stripePaymentIntentId === expected.paymentIntentId && payment.stripeChargeId === expected.chargeId, "Payment provider IDs changed")
    requireCondition(errors, payment.refunds.length === 0, "Payment has local refunds")
    requireCondition(errors, payment.bookings.length === (exactResolved ? 1 : 2), "Payment does not have the exact expected linked booking count")
  }
  if (keep) {
    requireCondition(errors, keep.status === expected.keepStatus, "kept booking status changed")
    requireCondition(errors, iso(keep.createdAt) === expected.keepCreatedAt, "kept booking timestamp changed")
    requireCondition(errors, keep.paymentId === expected.paymentId, "kept booking Payment changed")
    requireCondition(errors, keep.isPrimarySeat && keep.seatNumber === 1 && keep.bookingGroupId === null, "kept row is not primary seat 1")
    requireCondition(errors, keep.attendeeName === null && keep.attendeeEmail === null, "kept row has guest details")
    requireCondition(errors, keep.paidAmount === expected.amountMinor / 100 && keep.cashPaidAmountMinor === null, "kept row cash fingerprint changed")
  }
  const rowToCheck = cancel || detachedCancel
  if (rowToCheck) {
    requireCondition(errors, iso(rowToCheck.createdAt) === expected.cancelCreatedAt, "duplicate timestamp changed")
    requireCondition(errors, rowToCheck.classSessionId === keep?.classSessionId && rowToCheck.clientId === keep?.clientId, "duplicate class/client changed")
    requireCondition(errors, rowToCheck.isPrimarySeat && rowToCheck.seatNumber === 1 && rowToCheck.bookingGroupId === null, "duplicate is not primary seat 1")
    requireCondition(errors, rowToCheck.attendeeName === null && rowToCheck.attendeeEmail === null, "duplicate has guest details")
    requireCondition(errors, rowToCheck.refunds.length === 0 && rowToCheck.creditLedger.length === 0 && rowToCheck.automationJobs.length === 0 && !rowToCheck.teacherReview, "duplicate has downstream relations")
    if (!exactResolved) {
      requireCondition(errors, rowToCheck.status === expected.cancelStatus, "duplicate status changed")
      requireCondition(errors, rowToCheck.paymentId === expected.paymentId, "duplicate Payment changed")
      requireCondition(errors, rowToCheck.paidAmount === expected.amountMinor / 100 && rowToCheck.cashPaidAmountMinor === null, "duplicate cash fingerprint changed")
      requireCondition(errors, rowToCheck.cancelledAt === null && rowToCheck.cancellationReason === null, "duplicate already has cancellation data")
      requireCondition(errors, rowToCheck.classSession.waitlists.length === 0, "class has active WAITING/NOTIFIED waitlist")
    }
  }
  return makeAction(expected.key, "cancel_and_detach_proven_duplicate_row", {
    payment,
    detachedCancel,
    provider: proof?.evidence || null,
  }, errors, exactResolved)
}

async function collectSnapshot(
  db: RepairReader,
  phase: ReconciliationPhase,
  proofs: ProviderProof[],
  exactEntitlement?: ExactCreditEntitlementValidator
): Promise<RepairSnapshot> {
  const actions: SnapshotAction[] = []
  if (phase === "predeploy-marker") {
    actions.push(await inspectHannah(db, proofByKey(proofs, "hannah:marker"), phase))
    for (const expected of LEGACY_CREDIT_PURCHASE_TRANSITIONS) {
      actions.push(
        await inspectLegacyPendingCreditPurchase(
          db,
          expected,
          proofByKey(proofs, `legacy-credit-plan:${expected.paymentId}`)
        )
      )
    }
  } else if (phase === "postdeploy-legacy-sweep") {
    if (!exactEntitlement) {
      throw new Error("Legacy sweep requires the shared exact-entitlement validator")
    }
    for (const expected of LEGACY_CREDIT_PURCHASE_TRANSITIONS) {
      actions.push(
        await inspectLegacyCreditPurchaseSweep(
          db,
          expected,
          proofByKey(proofs, `legacy-credit-sweep:${expected.paymentId}`),
          exactEntitlement
        )
      )
    }
  } else {
    actions.push(await inspectHannah(db, proofByKey(proofs, "hannah:finalize"), phase))
    for (const grantId of FINAL_DELTA_GRANT_IDS) {
      actions.push(await inspectFinalDeltaGrant(db, grantId))
    }
    for (const cancellation of CANCELLATIONS) {
      actions.push(await inspectCancellation(db, cancellation))
    }
    for (const duplicate of DUPLICATES) {
      actions.push(await inspectDuplicate(db, duplicate, proofByKey(proofs, duplicate.key)))
    }
  }
  actions.sort((left, right) => left.key.localeCompare(right.key))
  const payload = {
    version: LIVE_INTEGRITY_REPAIR_VERSION,
    phase,
    actions,
    intentionallyUntouched: INTENTIONALLY_UNTOUCHED,
  }
  return {
    hash: snapshotHash(payload),
    payload,
    plannedCount: actions.filter((action) => action.status === "PLANNED").length,
    blockedCount: actions.filter((action) => action.status === "BLOCKED").length,
  }
}

function assertExpectedSnapshot(
  snapshot: RepairSnapshot,
  expectedCount: number,
  expectedHash: string,
  label: string
) {
  if (snapshot.plannedCount !== expectedCount) {
    throw new Error(
      `Refusing to apply: ${label} planned count changed from ${expectedCount} to ${snapshot.plannedCount}`
    )
  }
  if (snapshot.hash !== expectedHash) {
    throw new Error(
      `Refusing to apply: ${label} fingerprint changed from ${expectedHash} to ${snapshot.hash}`
    )
  }
}

function assertNoBlockedActions(snapshot: RepairSnapshot, label: string) {
  if (snapshot.blockedCount > 0) {
    const blocked = snapshot.payload.actions
      .filter((action) => action.status === "BLOCKED")
      .map((action) => action.key)
    throw new Error(
      `Refusing to apply: ${label} contains blocked actions: ${blocked.join(", ")}`
    )
  }
}

function unique(values: Array<string | null | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort()
}

async function lockIds(
  tx: Prisma.TransactionClient,
  table: string,
  ids: string[]
) {
  if (ids.length === 0) return
  const allowed = new Set([
    "Payment",
    "ClientCreditGrant",
    "Client",
    "ClientBookingPlan",
    "ClassSession",
    "Booking",
    "ClientCreditLedger",
  ])
  if (!allowed.has(table)) throw new Error(`Unsafe lock table ${table}`)
  await tx.$queryRawUnsafe(
    `SELECT id FROM "${table}" WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`,
    ids
  )
}

async function lockRepairRows(
  tx: Prisma.TransactionClient,
  phase: ReconciliationPhase
) {
  const grantIds = phase === "predeploy-marker"
    ? [HANNAH.grantId]
    : [...FINAL_DELTA_GRANT_IDS, HANNAH.grantId, ...CANCELLATIONS.map((item) => item.grantId)]
  const grantRows = await tx.clientCreditGrant.findMany({
    where: { id: { in: unique(grantIds) } },
    select: { id: true, paymentId: true, clientId: true, clientBookingPlanId: true },
  })
  const knownPaymentIds = phase === "predeploy-marker"
    ? [HANNAH.paymentId, ...LEGACY_CREDIT_PURCHASE_TRANSITIONS.map((item) => item.paymentId)]
    : [HANNAH.paymentId, ...DUPLICATES.map((item) => item.paymentId)]
  const knownBookingIds = phase === "predeploy-marker"
    ? [...HANNAH.bookingIds]
    : [...HANNAH.bookingIds, ...CANCELLATIONS.map((item) => item.bookingId), ...DUPLICATES.flatMap((item) => [item.keepBookingId, item.cancelBookingId])]
  const bookingRows = await tx.booking.findMany({
    where: { id: { in: unique(knownBookingIds) } },
    select: { id: true, clientId: true, classSessionId: true },
  })
  const ledgerIds = phase === "predeploy-marker"
    ? [HANNAH.issuanceLedgerId, ...HANNAH.debitLedgerIds]
    : [HANNAH.issuanceLedgerId, ...HANNAH.debitLedgerIds, ...CANCELLATIONS.map((item) => item.debitLedgerId)]

  // Global order follows payment/credit code: Payment -> Grant -> Client ->
  // Plan -> Class -> Booking -> Ledger. Re-acquiring inside canonical helpers
  // is safe and prevents a mixed reconciliation/refund deadlock.
  await lockIds(tx, "Payment", unique([...knownPaymentIds, ...grantRows.map((row) => row.paymentId)]))
  await lockIds(tx, "ClientCreditGrant", unique(grantIds))
  await lockIds(tx, "Client", unique([
    HANNAH.clientId,
    ...(phase === "predeploy-marker"
      ? LEGACY_CREDIT_PURCHASE_TRANSITIONS.map((item) => item.clientId)
      : []),
    ...CANCELLATIONS.map((item) => item.clientId),
    ...grantRows.map((row) => row.clientId),
    ...bookingRows.map((row) => row.clientId),
  ]))
  await lockIds(tx, "ClientBookingPlan", unique(grantRows.map((row) => row.clientBookingPlanId)))
  await lockIds(tx, "ClassSession", unique(bookingRows.map((row) => row.classSessionId)))
  await lockIds(tx, "Booking", unique(knownBookingIds))
  await lockIds(tx, "ClientCreditLedger", unique(ledgerIds))
}

async function applyPredeployMarker(
  tx: Prisma.TransactionClient,
  action: SnapshotAction
) {
  const evidence = action.evidence as Awaited<ReturnType<typeof hannahEvidence>> & {
    intendedPlan: ReturnType<typeof buildHistoricalBackupBookingResolutionPlan>
    intendedPlanHash: string
  }
  const updated = await tx.payment.updateMany({
    where: {
      id: HANNAH.paymentId,
      studioId: RIVERFLOW.studioId,
      clientId: HANNAH.clientId,
      status: "PENDING",
      amount: HANNAH.amountMinor,
      currency: HANNAH.currency,
      stripePaymentIntentId: HANNAH.paymentIntentId,
      stripeChargeId: null,
      stripeProcessor: "BACKUP",
      stripeConnectedAccountId: evidence.payment?.stripeConnectedAccountId || "__missing__",
      bookingSettlementPlan: { equals: Prisma.DbNull },
      bookingSettlementPlanHash: null,
    },
    data: {
      bookingSettlementPlan: evidence.intendedPlan,
      bookingSettlementPlanHash: evidence.intendedPlanHash,
    },
  })
  if (updated.count !== 1) throw new Error("Hannah Payment drifted before marker write")
}

async function applyLegacyPendingCreditPurchasePlan(
  tx: Prisma.TransactionClient,
  expected: LegacyPendingCreditPurchase,
  action: SnapshotAction
) {
  const evidence = action.evidence as {
    intendedPlan: LegacyCreditPurchaseSettlementPlanV1
    intendedPlanHash: string
  }
  const rebuilt = buildLegacyPendingCreditPurchasePlan(expected)
  const rebuiltHash = hashCreditPurchaseStoredSettlementPlan(rebuilt)
  if (
    canonicalJson(evidence.intendedPlan) !== canonicalJson(rebuilt) ||
    evidence.intendedPlanHash !== rebuiltHash
  ) {
    throw new Error(`${expected.paymentId} legacy plan evidence changed before apply`)
  }
  const updated = await tx.payment.updateMany({
    where: {
      id: expected.paymentId,
      studioId: RIVERFLOW.studioId,
      clientId: expected.clientId,
      amount: expected.amountMinor,
      currency: expected.currency,
      status: initialLegacyPaymentStatus(expected),
      origin: "BOOKING",
      collectionMethod: "ONLINE",
      cardPresent: false,
      createdAt: new Date(expected.paymentCreatedAt),
      stripePaymentIntentId: expected.paymentIntentId,
      stripeChargeId: expectedLegacyLocalChargeId(expected),
      stripeRefundId: null,
      stripeFee: null,
      applicationFee: null,
      netAmount: expectedLegacyLocalNetAmount(expected),
      receiptUrl: null,
      failureMessage: expectedLegacyFailureMessage(expected),
      refundedAmount: null,
      refundedAt: null,
      stripeProcessor: expected.processor,
      stripeConnectedAccountId: expected.accountScopeId,
      backupSettlementBatchReference: null,
      backupSettledAt: null,
      backupSettlementPaidAmountMinor: null,
      backupSettlementApprovedBy: null,
      bookingSettlementPlan: { equals: Prisma.DbNull },
      bookingSettlementPlanHash: null,
    },
    data: {
      bookingSettlementPlan: rebuilt,
      bookingSettlementPlanHash: rebuiltHash,
    },
  })
  if (updated.count !== 1) {
    throw new Error(`${expected.paymentId} drifted before legacy plan backfill`)
  }
}

async function applyHannahFinalize(
  tx: Prisma.TransactionClient,
  action: SnapshotAction
) {
  const evidence = action.evidence as {
    provider: ProviderProof["evidence"]
    intendedPlan: ReturnType<typeof buildHistoricalBackupBookingResolutionPlan>
    intendedPlanHash: string
  }
  const updated = await tx.payment.updateMany({
    where: {
      id: HANNAH.paymentId,
      studioId: RIVERFLOW.studioId,
      clientId: HANNAH.clientId,
      status: "PENDING",
      amount: HANNAH.amountMinor,
      currency: HANNAH.currency,
      stripePaymentIntentId: HANNAH.paymentIntentId,
      stripeChargeId: null,
      stripeProcessor: "BACKUP",
      bookingSettlementPlanHash: evidence.intendedPlanHash,
      bookingSettlementPlan: { equals: evidence.intendedPlan },
    },
    data: {
      status: "SUCCEEDED",
      stripeChargeId: HANNAH.chargeId,
      netAmount: HANNAH.amountMinor,
      receiptUrl: evidence.provider.receiptUrl,
      failureMessage: null,
    },
  })
  if (updated.count !== 1) throw new Error("Hannah Payment drifted before finalization")
}

async function applyFinalDeltaGrant(
  tx: Prisma.TransactionClient,
  grantId: string,
  action: SnapshotAction
) {
  const evidence = action.evidence as { originalPaymentId: string; grant: { metadata: unknown } }
  const metadata = asRecord(evidence.grant.metadata) || {}
  const updated = await tx.clientCreditGrant.updateMany({
    where: {
      id: grantId,
      studioId: REFORMED.studioId,
      kind: "PACK",
      status: "ACTIVE",
      remainingCredits: { gt: 0 },
      source: "legitfit",
      sourceFile: FINAL_DELTA_SOURCE_FILE,
      paymentId: evidence.originalPaymentId,
    },
    data: {
      paymentId: null,
      metadata: {
        ...metadata,
        [FINAL_DELTA_METADATA_KEY]: {
          version: LIVE_INTEGRITY_REPAIR_VERSION,
          action: "detach_refunded_legitfit_final_delta_payment",
          originalSyntheticPaymentId: evidence.originalPaymentId,
        },
      },
    },
  })
  if (updated.count !== 1) throw new Error(`Final-delta grant ${grantId} drifted before detach`)
}

async function applyCancellation(
  tx: Prisma.TransactionClient,
  expected: (typeof CANCELLATIONS)[number]
) {
  const studio = await tx.studio.findUniqueOrThrow({
    where: { id: REFORMED.studioId },
    select: { id: true, locationScopedCreditsEnabled: true },
  })
  const result = await reverseClientCreditDebitForBooking(tx, {
    studio,
    studioId: REFORMED.studioId,
    clientId: expected.clientId,
    bookingId: expected.bookingId,
    source: LIVE_INTEGRITY_REPAIR_SOURCE,
    metadata: {
      repairVersion: LIVE_INTEGRITY_REPAIR_VERSION,
      auditActionKey: expected.key,
      restoredExactDebitLedgerId: expected.debitLedgerId,
    },
  })
  if (result.kind !== "REVERSED" || result.restoredAmount !== 1 || result.grantId !== expected.grantId) {
    throw new Error(`${expected.key} did not restore the exact original credit`)
  }
}

async function applyDuplicate(
  tx: Prisma.TransactionClient,
  expected: (typeof DUPLICATES)[number]
) {
  const updated = await tx.booking.updateMany({
    where: {
      id: expected.cancelBookingId,
      studioId: REFORMED.studioId,
      status: expected.cancelStatus,
      paymentId: expected.paymentId,
      paidAmount: expected.amountMinor / 100,
      cashPaidAmountMinor: null,
      bookingGroupId: null,
      seatNumber: 1,
      isPrimarySeat: true,
      attendeeName: null,
      attendeeEmail: null,
      cancelledAt: null,
      cancellationReason: null,
      creditLedger: { none: {} },
      refunds: { none: {} },
      automationJobs: { none: {} },
      teacherReview: null,
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancellationReason: DUPLICATE_REASON,
      paymentId: null,
      paidAmount: 0,
    },
  })
  if (updated.count !== 1) throw new Error(`${expected.key} drifted before duplicate normalization`)
}

async function verifyPostconditions(
  tx: Prisma.TransactionClient,
  phase: ReconciliationPhase,
  plannedKeys: Set<string>
) {
  if (plannedKeys.has("hannah:marker") || plannedKeys.has("hannah:finalize")) {
    const evidence = await hannahEvidence(tx)
    const plan = buildHannahPlan(evidence)
    const hash = plan ? hashCreditPurchaseStoredSettlementPlan(plan) : null
    if (!evidence.payment || !plan || evidence.payment.bookingSettlementPlanHash !== hash || canonicalJson(evidence.payment.bookingSettlementPlan) !== canonicalJson(plan)) {
      throw new Error("Hannah historical resolution marker failed postcondition")
    }
    if (phase === "predeploy-marker") {
      if (evidence.payment.status !== "PENDING" || evidence.payment.stripeChargeId !== null) {
        throw new Error("Predeploy marker changed Hannah payment value/state")
      }
    } else if (evidence.payment.status !== "SUCCEEDED" || evidence.payment.stripeChargeId !== HANNAH.chargeId) {
      throw new Error("Hannah payment finalization failed postcondition")
    }
  }
  for (const expected of LEGACY_CREDIT_PURCHASE_TRANSITIONS) {
    const key = `legacy-credit-plan:${expected.paymentId}`
    if (!plannedKeys.has(key)) continue
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: expected.paymentId },
      include: {
        refunds: { select: { id: true } },
        bookings: { select: { id: true } },
        creditGrants: { select: { id: true } },
        creditLedger: { select: { id: true } },
      },
    })
    const plan = buildLegacyPendingCreditPurchasePlan(expected)
    const planHash = hashCreditPurchaseStoredSettlementPlan(plan)
    if (
      canonicalJson(payment.bookingSettlementPlan) !== canonicalJson(plan) ||
      payment.bookingSettlementPlanHash !== planHash ||
      payment.status !== initialLegacyPaymentStatus(expected) ||
      payment.amount !== expected.amountMinor ||
      payment.currency.toLowerCase() !== expected.currency ||
      payment.stripePaymentIntentId !== expected.paymentIntentId ||
      payment.stripeChargeId !== expectedLegacyLocalChargeId(expected) ||
      payment.netAmount !== expectedLegacyLocalNetAmount(expected) ||
      payment.receiptUrl !== null ||
      payment.failureMessage !== expectedLegacyFailureMessage(expected) ||
      payment.refunds.length !== 0 ||
      payment.bookings.length !== 0 ||
      payment.creditGrants.length !== 0 ||
      payment.creditLedger.length !== 0
    ) {
      throw new Error(`${expected.paymentId} legacy plan backfill changed value/state`)
    }
  }
  for (const grantId of FINAL_DELTA_GRANT_IDS) {
    if (!plannedKeys.has(`final-delta:${grantId}`)) continue
    const grant = await tx.clientCreditGrant.findUniqueOrThrow({ where: { id: grantId } })
    if (grant.paymentId !== null || asRecord(grant.metadata)?.[FINAL_DELTA_METADATA_KEY] === undefined) {
      throw new Error(`${grantId} detach failed postcondition`)
    }
  }
  for (const cancellation of CANCELLATIONS) {
    if (!plannedKeys.has(cancellation.key)) continue
    const reversals = await tx.clientCreditLedger.findMany({
      where: { bookingId: cancellation.bookingId, reason: BOOKING_CREDIT_DEBIT_REVERSAL_REASON },
    })
    if (reversals.length !== 1 || reversals[0].delta !== 1 || reversals[0].clientCreditGrantId !== cancellation.grantId) {
      throw new Error(`${cancellation.key} reversal failed postcondition`)
    }
  }
  for (const duplicate of DUPLICATES) {
    if (!plannedKeys.has(duplicate.key)) continue
    const [later, linked] = await Promise.all([
      tx.booking.findUniqueOrThrow({ where: { id: duplicate.cancelBookingId } }),
      tx.booking.findMany({ where: { paymentId: duplicate.paymentId }, select: { id: true } }),
    ])
    if (later.status !== "CANCELLED" || later.paymentId !== null || later.paidAmount !== 0 || later.cancellationReason !== DUPLICATE_REASON) {
      throw new Error(`${duplicate.key} normalized row failed postcondition`)
    }
    if (linked.length !== 1 || linked[0].id !== duplicate.keepBookingId) {
      throw new Error(`${duplicate.key} Payment is not linked to only the kept row`)
    }
  }
}

async function applySnapshot(
  db: {
    $transaction<T>(
      operation: (tx: Prisma.TransactionClient) => Promise<T>,
      options: { isolationLevel: Prisma.TransactionIsolationLevel; maxWait: number; timeout: number }
    ): Promise<T>
  },
  phase: ReconciliationPhase,
  proofs: ProviderProof[],
  expectedCount: number,
  expectedHash: string
) {
  return db.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ locked: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtext(${ADVISORY_LOCK_KEY})) AS locked`
    )
    if (lock.length !== 1 || lock[0].locked !== true) {
      throw new Error("Another live integrity reconciliation is already running")
    }
    await lockRepairRows(tx, phase)
    const locked = await collectSnapshot(tx, phase, proofs)
    assertExpectedSnapshot(locked, expectedCount, expectedHash, "locked re-read")
    assertNoBlockedActions(locked, "locked re-read")
    const planned = locked.payload.actions.filter((action) => action.status === "PLANNED")
    const plannedKeys = new Set(planned.map((action) => action.key))

    if (phase === "predeploy-marker") {
      const marker = planned.find((action) => action.key === "hannah:marker")
      if (marker) await applyPredeployMarker(tx, marker)
      for (const expected of LEGACY_CREDIT_PURCHASE_TRANSITIONS) {
        const action = planned.find(
          (candidate) =>
            candidate.key === `legacy-credit-plan:${expected.paymentId}`
        )
        if (action) {
          await applyLegacyPendingCreditPurchasePlan(tx, expected, action)
        }
      }
    } else {
      const hannah = planned.find((action) => action.key === "hannah:finalize")
      if (hannah) await applyHannahFinalize(tx, hannah)
      for (const grantId of FINAL_DELTA_GRANT_IDS) {
        const action = planned.find((candidate) => candidate.key === `final-delta:${grantId}`)
        if (action) await applyFinalDeltaGrant(tx, grantId, action)
      }
      // All five share the same preflight snapshot; Gayle's two reversals run
      // sequentially in this one transaction (remaining 1 -> 2 -> 3).
      for (const cancellation of CANCELLATIONS) {
        if (plannedKeys.has(cancellation.key)) await applyCancellation(tx, cancellation)
      }
      for (const duplicate of DUPLICATES) {
        if (plannedKeys.has(duplicate.key)) await applyDuplicate(tx, duplicate)
      }
    }
    await verifyPostconditions(tx, phase, plannedKeys)
    return { appliedActionKeys: [...plannedKeys].sort() }
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    maxWait: 15_000,
    timeout: 60_000,
  })
}

type LegacySettlementModule =
  typeof import("../src/lib/credit-purchase-settlement")

async function applyLegacyCreditSweep(
  db: RepairReader,
  snapshot: RepairSnapshot,
  proofs: ProviderProof[],
  settlement: LegacySettlementModule
) {
  const planned = snapshot.payload.actions.filter(
    (action) => action.status === "PLANNED"
  )
  const appliedActionKeys: string[] = []
  let settlementFailure: Error | null = null

  for (const action of planned) {
    const expected = LEGACY_CREDIT_PURCHASE_TRANSITIONS.find(
      (candidate) =>
        action.key === `legacy-credit-sweep:${candidate.paymentId}`
    )
    const proof = expected ? proofByKey(proofs, action.key) : null
    if (
      !expected ||
      !proof?.ok ||
      !proof.paymentIntent ||
      proof.evidence.status !== "succeeded"
    ) {
      settlementFailure = new Error(
        `${action.key} lost its exact succeeded provider proof before settlement`
      )
      break
    }
    const result = await settlement.settleSucceededCreditPurchase({
      paymentIntent: proof.paymentIntent,
      paymentId: expected.paymentId,
      expectedStudioId: RIVERFLOW.studioId,
      expectedClientId: expected.clientId,
      processor: expected.processor,
      accountScopeId: expected.accountScopeId,
      followUpFailureMode: "log",
      manualReviewMode: "return",
    })
    if (result.kind !== "GRANTED" && result.kind !== "ALREADY_GRANTED") {
      settlementFailure = new Error(
        `${action.key} returned read-only safety outcome ${result.kind}${
          result.kind === "MANUAL_REVIEW" ? `:${result.reason}` : ""
        }`
      )
      break
    }
    appliedActionKeys.push(action.key)
  }

  // Always perform a complete fresh GET-only provider proof and DB re-read,
  // including when a helper stopped on a no-write manual-review outcome.
  const postProofs = await retrieveProviderProofs("postdeploy-legacy-sweep")
  const postSnapshot = await collectSnapshot(
    db,
    "postdeploy-legacy-sweep",
    postProofs,
    settlement.exactCreditPurchaseGrantAndLedger
  )
  if (settlementFailure) {
    throw new Error(
      `${settlementFailure.message}; postverify planned=${postSnapshot.plannedCount} blocked=${postSnapshot.blockedCount}`
    )
  }
  assertNoBlockedActions(postSnapshot, "full read-only legacy sweep postverify")
  if (
    postSnapshot.plannedCount !== 0 ||
    postSnapshot.payload.actions.length !==
      LEGACY_CREDIT_PURCHASE_TRANSITIONS.length ||
    postSnapshot.payload.actions.some(
      (action) => action.status !== "ALREADY_RESOLVED"
    )
  ) {
    throw new Error(
      "Legacy sweep postverify did not classify all 20 transitions as protected or canonically resolved"
    )
  }
  return {
    appliedActionKeys: appliedActionKeys.sort(),
    postverify: {
      plannedCount: postSnapshot.plannedCount,
      blockedCount: postSnapshot.blockedCount,
      alreadyResolvedCount: postSnapshot.payload.actions.length,
      snapshotHash: postSnapshot.hash,
    },
  }
}

function configureDatabaseTarget(target: ReconciliationTarget) {
  loadLocalEnv()
  const url = target === "production"
    ? process.env.SUPABASE_PROD_DIRECT_URL || process.env.SUPABASE_PROD_DATABASE_URL
    : process.env.SUPABASE_STAGING_DIRECT_URL || process.env.SUPABASE_STAGING_DATABASE_URL
  if (!url) throw new Error(`Missing explicit ${target} direct database URL`)
  process.env.DATABASE_URL = url
  process.env.DIRECT_URL = url
}

async function main() {
  const args = parseArguments(process.argv.slice(2))
  configureDatabaseTarget(args.target)
  const { db } = await import("../src/lib/db")
  try {
    const settlement = args.phase === "postdeploy-legacy-sweep"
      ? await import("../src/lib/credit-purchase-settlement")
      : null
    const proofs = await retrieveProviderProofs(args.phase)
    const snapshot = await collectSnapshot(
      db,
      args.phase,
      proofs,
      settlement?.exactCreditPurchaseGrantAndLedger
    )
    const report = {
      mode: args.apply ? "apply" : "dry-run",
      target: args.target,
      phase: args.phase,
      plannedCount: snapshot.plannedCount,
      blockedCount: snapshot.blockedCount,
      alreadyResolvedCount: snapshot.payload.actions.filter((action) => action.status === "ALREADY_RESOLVED").length,
      snapshotHash: snapshot.hash,
      requiredConfirmation: confirmationPhrase(args.target, args.phase),
      actions: snapshot.payload.actions.map((action) => ({
        key: action.key,
        kind: action.kind,
        status: action.status,
        errors: action.errors,
      })),
      intentionallyUntouched: INTENTIONALLY_UNTOUCHED,
    }
    if (!args.apply) {
      console.log(JSON.stringify(report, null, 2))
      return
    }
    if (args.expectedCount === null || !args.expectedSnapshot) {
      throw new Error("Apply confirmations unexpectedly missing")
    }
    assertExpectedSnapshot(snapshot, args.expectedCount, args.expectedSnapshot, "initial preflight")
    assertNoBlockedActions(snapshot, "initial preflight")
    if (
      snapshot.plannedCount === 0 &&
      args.phase !== "postdeploy-legacy-sweep"
    ) {
      throw new Error("Refusing to apply an empty repair")
    }

    // Re-read Stripe with GET-only credentials immediately before the locked
    // transaction. This is intentionally the final external operation.
    const freshProofs = await retrieveProviderProofs(args.phase)
    const freshSnapshot = await collectSnapshot(
      db,
      args.phase,
      freshProofs,
      settlement?.exactCreditPurchaseGrantAndLedger
    )
    assertExpectedSnapshot(freshSnapshot, args.expectedCount, args.expectedSnapshot, "fresh provider/DB preflight")
    assertNoBlockedActions(freshSnapshot, "fresh provider/DB preflight")
    const result = args.phase === "postdeploy-legacy-sweep"
      ? await applyLegacyCreditSweep(
          db,
          freshSnapshot,
          freshProofs,
          settlement!
        )
      : await applySnapshot(
          db,
          args.phase,
          freshProofs,
          args.expectedCount,
          args.expectedSnapshot
        )
    console.log(JSON.stringify({ ...report, result }, null, 2))
  } finally {
    await db.$disconnect()
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
