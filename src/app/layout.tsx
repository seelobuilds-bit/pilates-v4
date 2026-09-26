import type { Metadata } from "next"
import Script from "next/script"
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
            {/* Not on special offer pages, or password pages leading back to one: their address holds the offer's private link token. */}
            {`if(!/[?&]offer=|[?&]returnTo=[^&]*(%2F|\\/)offer(%2F|\\/)/i.test(window.location.search)){(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", "w4af4j7le3");}`}
          </Script>
        ) : null}
        <Providers session={session}>{children}</Providers>
      </body>
    </html>
  )
}
