import MembershipArrangementClient from "./membership-arrangement-client"

export const metadata = {
  title: "Secure membership payment",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
}

export const dynamic = "force-dynamic"

export default async function MembershipArrangementPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  return <MembershipArrangementClient token={token} />
}
