import assert from "node:assert/strict"
import { buildMobileReportContext } from "../../src/lib/reporting/mobile-report-context"

const context = buildMobileReportContext(
  {
    ok: true,
    token: "token",
    decoded: { role: "OWNER", sub: "user_1" },
    studio: {
      id: "studio_1",
      name: "Test Studio",
      subdomain: "test",
      primaryColor: "#000",
      stripeCurrency: "usd",
      paymentProvider: "STRIPE",
    } as never,
  } as never,
  { days: "30", startDate: null, endDate: null }
)

assert.equal(context.decoded.role, "OWNER")
assert.equal(context.studioSummary.subdomain, "test")
assert.equal(context.studioSummary.currency, "usd")
assert.equal(context.periodDays, 30)

const ryftContext = buildMobileReportContext(
  {
    ok: true,
    token: "token",
    decoded: { role: "OWNER", sub: "user_1" },
    studio: {
      id: "studio_ryft",
      name: "Ryft Studio",
      subdomain: "ryft",
      primaryColor: "#000",
      stripeCurrency: "usd",
      paymentProvider: "RYFT",
      country: "GB",
      paymentAccounts: [
        {
          currency: "eur",
          locationId: null,
          isDefault: true,
          status: "ACTIVE",
          chargesEnabled: true,
          payoutsEnabled: true,
          onboardingComplete: true,
          disabledAt: null,
        },
        {
          currency: "usd",
          locationId: "location_us",
          isDefault: false,
          status: "ACTIVE",
          chargesEnabled: true,
          payoutsEnabled: true,
          onboardingComplete: true,
          disabledAt: null,
        },
      ],
    } as never,
  } as never,
  { days: "30", startDate: null, endDate: null }
)

assert.equal(
  ryftContext.studioSummary.currency,
  "eur",
  "mobile reporting should use the ready global Ryft account instead of stripeCurrency or a location account"
)

console.log("Reporting mobile context logic passed")
