import { invalidReferralInvitePage } from "@/lib/referral-invite-page"

// "thecurrent.app/r" with the member's code cut off: say what to do instead of a bare 404.
export const dynamic = "force-dynamic"

export function GET() {
  return invalidReferralInvitePage()
}
