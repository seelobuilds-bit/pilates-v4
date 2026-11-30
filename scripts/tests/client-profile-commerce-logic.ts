import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const pagePath = join(
  process.cwd(),
  "src/app/(dashboard)/studio/clients/[clientId]/page.tsx",
)
const pageSource = readFileSync(pagePath, "utf8")

const publicAccountPath = join(
  process.cwd(),
  "src/app/(booking)/[subdomain]/account/page.tsx",
)
const publicAccountSource = readFileSync(publicAccountPath, "utf8")

const publicOrdersPath = join(
  process.cwd(),
  "src/app/api/booking/[subdomain]/my-orders/route.ts",
)
const publicOrdersSource = readFileSync(publicOrdersPath, "utf8")

const loaderPath = join(process.cwd(), "src/lib/reporting/entity-loaders.ts")
const loaderSource = readFileSync(loaderPath, "utf8")

// "Recent Bookings" and the separate Activity tab were replaced by one customer
// activity stream at the top of Bookings & payments (bookings, how they were paid
// for, where credits came from, cancellations and purchases, with exact times).
assert.match(
  pageSource,
  /<TabsContent value="commerce"[^>]*>\s*<ClientActivityStream\s+endpoint=\{`\/api\/studio\/clients\/\$\{resolvedParams\.clientId\}\/activity`\}/,
  "the customer activity stream should be the first thing on the Bookings & payments tab",
)
assert.doesNotMatch(
  pageSource,
  /Recent Bookings|<TabsTrigger value="activity"/,
  "the old Recent Bookings card and Activity tab should stay removed now the activity stream covers them",
)

assert.match(
  pageSource,
  /const visibleSubscriptionItems = showAllSubscriptions \? subscriptionItems : subscriptionItems\.slice\(0, 4\)/,
  "client profile should collapse subscriptions and rebilling rows to four items",
)

assert.match(
  pageSource,
  /const visiblePaymentItems = showAllPayments \? paymentItems : paymentItems\.slice\(0, 4\)/,
  "client profile should collapse purchases and payment history rows to four items",
)

assert.match(
  pageSource,
  /subscriptionItems\.length > 4[\s\S]*setShowAllSubscriptions\(\(current\) => !current\)[\s\S]*Show \$\{subscriptionItems\.length - 4\} more/,
  "subscriptions should expose a show-more/less control only when there are more than four rows",
)

assert.match(
  pageSource,
  /paymentItems\.length > 4[\s\S]*setShowAllPayments\(\(current\) => !current\)[\s\S]*Show \$\{paymentItems\.length - 4\} more/,
  "purchases and payment history should expose a show-more/less control only when there are more than four rows",
)

assert.match(
  pageSource,
  /const merchPaymentIds = new Set\([\s\S]*commerce\?\.merchOrders\.map\(\(order\) => order\.paymentId\)/,
  "store order payment ids should be collected before building the generic payment history",
)

assert.match(
  pageSource,
  /\.filter\(\(payment\) => !merchPaymentIds\.has\(payment\.id\)\)/,
  "store order payments should not appear a second time as generic payment rows",
)

assert.match(
  loaderSource,
  /OR: \[[\s\S]*\{ status: \{ not: "PENDING" \} \}[\s\S]*\{ origin: \{ not: "BOOKING" \} \}[\s\S]*\{ bookings: \{ some: \{\} \} \}[\s\S]*\{ stripePaymentIntentId: \{ not: null \} \}[\s\S]*\]/,
  "client commerce history should include unsettled Stripe-backed attempts without exposing empty local placeholders",
)

assert.match(
  loaderSource,
  /stripePaymentIntentId: true[\s\S]*stripeProcessor: true[\s\S]*stripeConnectedAccountId: true/,
  "client commerce history should expose scoped provider references for safe Stripe review links",
)

assert.match(
  pageSource,
  /\{ value: "commerce", label: "Bookings & payments"/,
  "booking and commerce history should live in one consolidated tab",
)

assert.equal(
  /<TabsTrigger value="bookings"|\{ value: "bookings", label:/.test(pageSource),
  false,
  "client profile should not reintroduce a separate bookings tab that duplicates commerce history",
)

assert.match(
  pageSource,
  /storeEnabled \? \([\s\S]*<ClientStorePurchasePanel[\s\S]*onPurchaseCreated=\{\(\) => void fetchClient\(\)\}/,
  "profile store purchase panel should stay store-gated and refresh the compact commerce feed after purchase",
)

assert.match(
  loaderSource,
  /course: \{[\s\S]*select: \{[\s\S]*currency: true[\s\S]*studioId: true/,
  "vault enrollment commerce payload should include the course currency",
)

assert.match(
  pageSource,
  /formatCurrency\(enrollment\.paidAmount, enrollment\.course\.currency \|\| currency\)/,
  "vault course purchase rows should format paid amounts with the course currency",
)

assert.match(
  loaderSource,
  /payment: \{[\s\S]*select: \{[\s\S]*currency: true[\s\S]*\}/,
  "store order commerce payload should include the related payment currency when present",
)

assert.match(
  pageSource,
  /const orderCurrency = order\.payment\?\.currency \|\| currency[\s\S]*formatCurrency\(order\.total, orderCurrency\)/,
  "store order totals should prefer the payment currency before falling back to studio currency",
)

assert.match(
  pageSource,
  /formatCurrency\(orderItem\.totalPrice, orderCurrency\)/,
  "store order item rows should use the same resolved order currency as the order total",
)

assert.match(
  publicOrdersSource,
  /payment: \{[\s\S]*select: \{[\s\S]*currency: true/,
  "public account order history should include the payment currency when present",
)

assert.match(
  publicOrdersSource,
  /currency: order\.payment\?\.currency \|\| studio\.stripeCurrency \|\| "usd"/,
  "public account order history should fall back to the studio currency before usd",
)

assert.match(
  publicAccountSource,
  /formatCurrency\(order\.totalAmount, order\.currency \|\| studio\.stripeCurrency \|\| "usd"\)/,
  "public account order totals should use the resolved order currency instead of a hardcoded symbol",
)

assert.match(
  publicAccountSource,
  /order\.items\.map\(\(item, index\) => \([\s\S]*item\.product\.name[\s\S]*x\{item\.quantity\}/,
  "public account order history should render line-item names and quantities, not only item counts",
)

assert.match(
  pageSource,
  /href=\{`\/studio\/store\?tab=orders&orderId=\$\{order\.id\}`\}/,
  "store order rows should link to the order detail surface",
)

assert.match(
  pageSource,
  /href=\{`\/studio\/payments\?paymentId=\$\{order\.paymentId\}`\}/,
  "store order rows should link to the payment record when available",
)

assert.match(
  pageSource,
  /payment\.receiptUrl \? "Stripe receipt"/,
  "generic payment rows should still link Stripe's own receipt when one is stored",
)

assert.match(
  pageSource,
  /<ClientPaymentReceiptActions[\s\S]*paymentId=\{payment\.id\}/,
  "every payment row should offer CURRENT's own View receipt and Email receipt actions",
)

assert.match(
  pageSource,
  /value === "ONLINE"\) return "Online checkout"/,
  "online checkout attempts must not be labelled as paid before Stripe confirms them",
)

assert.match(
  pageSource,
  /value === "EXTERNAL"\) return "External payment"/,
  "external payments must identify their collection channel rather than appearing uncollected",
)

assert.match(
  pageSource,
  /Stripe says this payment is: \$\{describeStatus\("payment", providerState\.displayStatus\)\.toLowerCase\(\)\}\. No booking or credits were added\./,
  "incomplete Stripe attempts must display provider truth without looking like purchases",
)

assert.match(
  pageSource,
  /Stripe says this payment went through[\s\S]*Review in Stripe[\s\S]*Refund full amount/,
  "unsettled payment attempts should show provider truth and the guarded owner refund action",
)

console.log("client profile commerce checks passed")
