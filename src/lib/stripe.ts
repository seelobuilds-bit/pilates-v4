import Stripe from "stripe"

export const STRIPE_API_VERSION = "2025-12-15.clover" as const

// Only initialize Stripe if key is available
let stripeInstance: Stripe | null = null
let backupStripeInstance: Stripe | null = null

export function getStripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is not configured")
  }
  
  if (!stripeInstance) {
    stripeInstance = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
    })
  }
  
  return stripeInstance
}

export function getBackupStripe(): Stripe {
  if (!process.env.STRIPE_BACKUP_SECRET_KEY) {
    throw new Error("STRIPE_BACKUP_SECRET_KEY is not configured")
  }

  if (!backupStripeInstance) {
    backupStripeInstance = new Stripe(process.env.STRIPE_BACKUP_SECRET_KEY, {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
    })
  }

  return backupStripeInstance
}

// Check if Stripe is configured
export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY
}

export function isBackupStripeKeyConfigured(): boolean {
  return !!process.env.STRIPE_BACKUP_SECRET_KEY
}
