import type { Metadata } from "next"
import { DM_Sans, Instrument_Serif } from "next/font/google"
import Script from "next/script"
import "./globals.css"
import { Providers } from "@/components/providers"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  style: ["normal", "italic"],
  variable: "--font-body",
})

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-display",
})

export const metadata: Metadata = {
  title: "CURRENT - Studio Management",
  description: "Complete studio management platform for Pilates, Yoga, and Fitness studios",
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getServerSession(authOptions)
  const shouldLoadClarity = process.env.NODE_ENV === "production"

  return (
    <html lang="en">
      <body className={`${dmSans.variable} ${instrumentSerif.variable} app-brand-scope`}>
        {shouldLoadClarity ? (
          <Script id="microsoft-clarity" strategy="afterInteractive">
            {`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", "w4af4j7le3");`}
          </Script>
        ) : null}
        <Providers session={session}>{children}</Providers>
      </body>
    </html>
  )
}
