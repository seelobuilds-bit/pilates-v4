import assert from "node:assert/strict"
import {
  buildBackupMembershipCardInviteEmail,
  matchBackupPlanToCatalogue,
} from "../../src/lib/memberships/backup-membership-card-invites"

const item = (over: Record<string, unknown>) => ({
  key: "k", offerId: "subscription-weekly", offerLabel: "4 Class Membership", offerDescription: "",
  locationId: "loc", locationName: "Riverflow", classTypeId: "ct-mixed", classTypeName: "Mixed Level Reformer",
  currency: "eur", amountMinor: 8000, creditsPerInterval: 4, billingInterval: "month" as const, billingIntervalCount: 1,
  ...over,
})
const catalogue = [
  item({ key: "mixed-4" }),
  item({ key: "beginner-4", classTypeId: "ct-beg", classTypeName: "Beginner Reformer" }),
  item({ key: "mixed-unl", offerId: "subscription-9e2abdc5", offerLabel: "Unlimited Membership", amountMinor: 24000, creditsPerInterval: 30 }),
  item({ key: "mixed-6", offerId: "subscription-a55ffd9f", offerLabel: "6 Class Membership", amountMinor: 11500, creditsPerInterval: 6 }),
]
const plan = (over: Record<string, unknown>) => ({
  locationId: "loc", classTypeName: "Mixed Level Reformer", creditsPerInterval: 4, billingInterval: "month",
  billingIntervalCount: 1, title: "4 Class Membership", metadata: { offerId: "subscription-weekly" }, ...over,
})

// Offer id + class type picks exactly one, whatever the member last paid.
assert.equal(matchBackupPlanToCatalogue(plan({}), catalogue)?.key, "mixed-4")
assert.equal(matchBackupPlanToCatalogue(plan({ classTypeName: "Beginner Reformer " }), catalogue)?.key, "beginner-4")
// No offer id recorded: the membership name decides.
assert.equal(matchBackupPlanToCatalogue(plan({ metadata: null, title: "Unlimited Membership", creditsPerInterval: 30 }), catalogue)?.key, "mixed-unl")
assert.equal(matchBackupPlanToCatalogue(plan({ metadata: {}, title: "6 Class Membership", creditsPerInterval: 6 }), catalogue)?.key, "mixed-6")
// Nothing or several: left to staff.
assert.equal(matchBackupPlanToCatalogue(plan({ creditsPerInterval: 8, title: "8 Class Membership", metadata: null }), catalogue), null)
assert.equal(matchBackupPlanToCatalogue(plan({ locationId: "other" }), catalogue), null)
assert.equal(matchBackupPlanToCatalogue(plan({}), [...catalogue, item({ key: "dup" })]), null)

const first = buildBackupMembershipCardInviteEmail({
  firstName: "Grace", studioName: "Riverflow", membershipName: "4 Class Membership", priceLabel: "€80.00", intervalLabel: "month",
  dueDateLabel: "28 November", url: "https://www.thecurrent.app/membership/arrangement/abc", reminder: false, branding: null,
})
assert.equal(first.subject, "Your Riverflow membership is due: please add your card")
assert.match(first.text, /\(€80\.00 a month\) is due today/)
assert.match(first.text, /renews automatically each month/)
assert.match(first.text, /https:\/\/www\.thecurrent\.app\/membership\/arrangement\/abc/)
assert.match(first.html, /Add my card/)
assert.match(first.html, /href="https:\/\/www\.thecurrent\.app\/membership\/arrangement\/abc"/)
assert.doesNotMatch(first.html + first.text + first.subject, /\{\{|undefined|null/)
const reminder = buildBackupMembershipCardInviteEmail({
  firstName: "Grace", studioName: "Riverflow", membershipName: "4 Class Membership", priceLabel: "€80.00", intervalLabel: "month",
  dueDateLabel: "28 November", url: "https://x.test/l", reminder: true, branding: null,
})
assert.match(reminder.subject, /^Reminder:/)
assert.match(reminder.text, /was due on 28 November/)
const weekly = buildBackupMembershipCardInviteEmail({
  firstName: "Test", studioName: "Riverflow", membershipName: "Weekly", priceLabel: "€2.00", intervalLabel: "week",
  dueDateLabel: "27 November", url: "https://x.test/l", reminder: false, branding: null,
})
assert.match(weekly.text, /\(€2\.00 a week\)/)
assert.match(weekly.text, /renews automatically each week/)
console.log("Backup membership card invite logic passed")
