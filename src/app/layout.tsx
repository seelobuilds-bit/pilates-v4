import type { Metadata } from "next"
import Script from "next/script"
import { clarityLoaderScript } from "@/lib/clarity-privacy"
import "./globals.css"
import { Providers } from "@/components/providers"
import { getSession } from "@/lib/session"

export const metadata: Metadata = {
  title: "CURRENT - Studio Management",
  description: "Complete studio management platform for Pilates, Yoga, and Fitness studios",
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()
  const shouldLoadClarity = process.env.NODE_ENV === "production"

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,wght@0,300..500;1,300..500&family=Instrument+Serif:ital@0;1&family=Urbanist:wght@200..700&display=swap"
        />
      </head>
      <body className="app-brand-scope">
        {shouldLoadClarity ? (
          <Script id="microsoft-clarity" strategy="afterInteractive">
            {/* Never on pages whose address works like a password: see src/lib/clarity-privacy.ts. */}
            {clarityLoaderScript("w4af4j7le3")}
          </Script>
        ) : null}
        <Providers session={session}>{children}</Providers>
      </body>
    </html>
  )
}
