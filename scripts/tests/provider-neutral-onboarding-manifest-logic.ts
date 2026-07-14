import assert from "node:assert/strict"
import { buildStudioOnboardingManifest } from "../../src/lib/studio-onboarding-manifest"

const baseStudio = {
  id: "studio_manifest",
  name: "Manifest Studio",
  subdomain: "manifest-studio",
  country: "IE",
  primaryColor: null,
  logoUrl: null,
  logoScale: 100,
  stripeCurrency: "usd",
}

const readyRyftAccount = {
  id: "pa_default",
  provider: "RYFT" as const,
  providerAccountId: "ac_sandbox_default1234",
  label: "Any location EUR",
  currency: "eur",
  country: "IE",
  businessName: "Manifest Studio",
  isDefault: true,
  status: "ACTIVE",
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  onboardingComplete: true,
  disabledAt: null,
  locationId: null,
  location: null,
}

const ryftManifest = buildStudioOnboardingManifest({
  appBaseUrl: "https://preview.current.test/",
  studio: {
    ...baseStudio,
    paymentProvider: "RYFT",
    multiStripeAccountsAllowed: true,
    multiStripeAccountsEnabled: true,
    paymentAccounts: [readyRyftAccount],
  },
})

assert.equal(ryftManifest.studio.paymentProvider, "RYFT")
assert.equal(ryftManifest.studio.currency, "eur")
assert.equal(ryftManifest.payments.provider, "RYFT")
assert.equal(ryftManifest.payments.defaultCurrency, "eur")
assert.equal(ryftManifest.payments.ready, true)
assert.equal(ryftManifest.payments.accounts[0].provider, "RYFT")
assert.equal(ryftManifest.payments.accounts[0].ready, true)
assert.equal(ryftManifest.payments.accounts[0].providerAccountIdLast4, "1234")
assert.equal(
  ryftManifest.payments.accounts[0].accountIdLast4,
  "1234",
  "the legacy account suffix alias must remain available to existing consumers"
)
assert.equal(
  ryftManifest.payments.multiStripeAccountsEnabled,
  true,
  "legacy Stripe access fields remain serialized but must not drive Ryft readiness"
)

const incompleteLocationManifest = buildStudioOnboardingManifest({
  appBaseUrl: "https://preview.current.test",
  studio: {
    ...baseStudio,
    paymentProvider: "RYFT",
    paymentAccounts: [
      readyRyftAccount,
      {
        ...readyRyftAccount,
        id: "pa_location",
        providerAccountId: "ac_sandbox_location5678",
        label: "Dublin EUR",
        isDefault: false,
        payoutsEnabled: false,
        locationId: "location_dublin",
        location: { id: "location_dublin", name: "Dublin" },
      },
    ],
  },
})

assert.equal(incompleteLocationManifest.payments.multiAccountRoutingEnabled, true)
assert.equal(
  incompleteLocationManifest.payments.ready,
  false,
  "an unready location route must prevent the Ryft payment manifest from claiming readiness"
)
assert.equal(incompleteLocationManifest.payments.accounts[1].ready, false)

const stripeManifest = buildStudioOnboardingManifest({
  appBaseUrl: "https://preview.current.test",
  studio: {
    ...baseStudio,
    paymentProvider: "STRIPE",
    multiStripeAccountsAllowed: true,
    multiStripeAccountsEnabled: true,
    stripeAccounts: [
      {
        id: "stripe_default",
        label: "Legacy Stripe",
        stripeAccountId: "acct_legacy9999",
        currency: "usd",
        country: "US",
        businessName: "Manifest Studio",
        isDefault: true,
        status: "ACTIVE",
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
        onboardingComplete: true,
        locationId: null,
        location: null,
      },
    ],
  },
})

assert.equal(stripeManifest.payments.provider, "STRIPE")
assert.equal(stripeManifest.payments.defaultCurrency, "usd")
assert.equal(stripeManifest.payments.ready, true)
assert.equal(stripeManifest.payments.accounts[0].providerAccountIdLast4, "9999")
assert.equal(stripeManifest.payments.multiAccountRoutingEnabled, true)

console.log("Provider-neutral onboarding manifest checks passed")
