import { ClientPlans } from "@/src/components/client-plans"
import { MemberShop } from "@/src/components/member/member-shop"
import { isMemberNewLook } from "@/src/components/member/member-theme"
import { useAuth } from "@/src/context/auth-context"

export default function PlansScreen() {
  const { user, bootstrap } = useAuth()
  // The new member look's Shop; otherwise the plans screen exactly as before.
  if (isMemberNewLook(user?.role, bootstrap)) return <MemberShop />
  return <ClientPlans />
}
