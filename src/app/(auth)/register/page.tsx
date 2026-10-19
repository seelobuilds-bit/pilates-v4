import Link from "next/link"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"

// Public owner sign-up is closed: the CURRENT team sets up each studio and sends the owner a setup link.
export default function RegisterPage() {
  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-1">
        <CardTitle className="text-2xl font-bold text-center">
          Bring your studio to CURRENT
        </CardTitle>
        <CardDescription className="text-center">
          New studios are set up by the CURRENT team
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-muted-foreground">
        <p>
          Email{" "}
          <a href="mailto:support@thecurrent.app" className="text-violet-600 hover:underline">
            support@thecurrent.app
          </a>{" "}
          and we&apos;ll set up your studio and send you a link to choose your password.
        </p>
        <p>Teachers are invited by their studio. Customers book through their studio&apos;s booking page.</p>
      </CardContent>
      <CardFooter>
        <p className="text-sm text-muted-foreground text-center w-full">
          Already have an account?{" "}
          <Link href="/login" className="text-violet-600 hover:underline">
            Sign in
          </Link>
        </p>
      </CardFooter>
    </Card>
  )
}
