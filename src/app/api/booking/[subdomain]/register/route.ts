import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { sendSystemTemplateEmail } from "@/lib/email"
import { createClientToken } from "@/lib/client-auth"
import { scheduleAutomationJobsForClientSignup } from "@/lib/automation-jobs"
import { marketingConsentCreateData } from "@/lib/marketing/consent"
import {
  clientCreditResponseFields,
  createClientCreditSnapshot,
} from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { extractFormAuditRequestMeta } from "@/lib/client-form-audit"
import {
  getActiveStudioWaiver,
  loadStudioWaiverSettings,
  parseWaiverAcceptanceInput,
  publicWaiverPayload,
  recordWaiverAcceptance,
  waiverSignatureFromAccount,
} from "@/lib/studio-waiver"
import { getAppBaseUrl } from "@/lib/studio-links"
import { qrAttributionCookieName } from "@/lib/qr-code-logic"
import { recordQrCodeSignup } from "@/lib/qr-codes"
import { referralCookieName } from "@/lib/referral-logic"
import { recordReferralSignup } from "@/lib/referrals"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    
    const studio = await db.studio.findUnique({
      where: { subdomain },
      include: {
        locations: {
          where: { isActive: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const body = await request.json()
    const { email, password, firstName, lastName, phone, healthIssues, classNotes } = body

    if (!email || !password || !firstName || !lastName) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }
    if (isRetiredDefaultClientPassword(String(password))) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }

    const parsedEmail = String(email).trim().toLowerCase()
    const parsedFirstName = String(firstName).trim()
    const parsedLastName = String(lastName).trim()
    const parsedPhone = typeof phone === "string" ? phone.trim() : null
    const parsedHealthIssues = typeof healthIssues === "string" ? healthIssues.trim() : null
    const parsedClassNotes = typeof classNotes === "string" ? classNotes.trim() : null

    if (!parsedEmail || !parsedFirstName || !parsedLastName) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }

    const existingClient = await db.client.findFirst({
      where: {
        studioId: studio.id,
        email: {
          equals: parsedEmail,
          mode: "insensitive"
        }
      }
    })

    if (existingClient) {
      return NextResponse.json({ error: "An account with this email already exists" }, { status: 400 })
    }

    // Terms and waiver "when creating an account": new customers agree before the account exists.
    const waiverSettings = await loadStudioWaiverSettings(studio.id)
    const waiver = waiverSettings.mode === "off" ? null : await getActiveStudioWaiver(db, studio.id)
    const waiverAcceptance = waiver ? parseWaiverAcceptanceInput(body?.waiverAcceptance) : null
    const waiverAcceptedCurrentWording = Boolean(
      waiver &&
        waiverAcceptance &&
        waiverAcceptance.templateId === waiver.id &&
        waiverAcceptance.versionHash === waiver.versionHash
    )
    if (waiver && waiverSettings.mode === "signup" && !waiverAcceptedCurrentWording) {
      const changed = Boolean(waiverAcceptance && waiverAcceptance.versionHash !== waiver.versionHash)
      return NextResponse.json(
        {
          error: changed
            ? "The waiver has just been updated. Please read the new wording and agree again."
            : "Please tick the box to agree to the Terms & Conditions and Waiver to create your account.",
          code: changed ? "WAIVER_CHANGED" : "WAIVER_REQUIRED",
          waiver: publicWaiverPayload(waiver),
        },
        { status: changed ? 409 : 400 }
      )
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    const client = await db.client.create({
      data: {
        email: parsedEmail,
        password: hashedPassword,
        firstName: parsedFirstName,
        lastName: parsedLastName,
        phone: parsedPhone || null,
        healthIssues: parsedHealthIssues || null,
        classNotes: parsedClassNotes || null,
        ...marketingConsentCreateData({
          emailOptIn: body.marketingEmailOptIn,
          smsOptIn: body.marketingSmsOptIn,
          phone: parsedPhone,
          source: "CLIENT_SIGNUP",
        }),
        studioId: studio.id
      }
    })

    if (waiver && waiverAcceptedCurrentWording) {
      const { ipAddress, userAgent } = extractFormAuditRequestMeta(request)
      // If saving the agreement fails, the account still exists and the customer is asked again
      // before their first booking.
      await recordWaiverAcceptance({
        studio: { id: studio.id, name: studio.name, subdomain: studio.subdomain },
        client,
        waiver,
        // Signed with the name on the new account.
        signatureName: waiverSignatureFromAccount({ firstName: parsedFirstName, lastName: parsedLastName, email: parsedEmail }),
        source: "booking_signup",
        ipAddress,
        userAgent,
      }).catch((waiverError) => {
        console.error("Failed to record waiver agreement at sign-up:", waiverError)
      })
    }

    const token = createClientToken({ clientId: client.id, studioId: studio.id, email: client.email })
    if (!token) {
      return NextResponse.json(
        { error: "Authentication system misconfigured" },
        { status: 500 }
      )
    }

    const cookieStore = await cookies()
    cookieStore.set(`client_token_${subdomain}`, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7
    })

    // Send welcome email
    const baseUrl = getAppBaseUrl()
    const bookingUrl = `${baseUrl}/${subdomain}/book`
    
    await sendSystemTemplateEmail({
      studioId: studio.id,
      templateType: "CLIENT_WELCOME",
      to: parsedEmail,
      variables: {
        firstName: parsedFirstName,
        lastName: parsedLastName,
        studioName: studio.name,
        bookingUrl
      }
    }).catch(err => {
      console.error("Failed to send welcome email:", err)
      // Don't fail registration if email fails
    })

    // Counted for the QR code they scanned in the last 30 days, if any. It never fails the sign-up.
    const qrCookieName = qrAttributionCookieName(studio.id)
    const qrCookie = cookieStore.get(qrCookieName)?.value
    if (qrCookie) {
      await recordQrCodeSignup({
        studio: { id: studio.id, name: studio.name, subdomain: studio.subdomain },
        client: { id: client.id, email: client.email, firstName: client.firstName },
        cookieValue: qrCookie,
      })
      cookieStore.delete(qrCookieName)
    }

    // Counted for the member whose invite link they opened in the last 30 days, if any. It never
    // fails the sign-up.
    const referralCookie = cookieStore.get(referralCookieName(studio.id))?.value
    if (referralCookie) {
      await recordReferralSignup({
        studio: { id: studio.id, name: studio.name, subdomain: studio.subdomain },
        client: { id: client.id, email: client.email, firstName: client.firstName },
        cookieValue: referralCookie,
      })
      cookieStore.delete(referralCookieName(studio.id))
    }

    void scheduleAutomationJobsForClientSignup(client.id).catch((automationError) => {
      console.error("Failed to schedule signup automations:", automationError)
    })

    const creditSnapshot = createClientCreditSnapshot({
      locationScoped: studio.locationScopedCreditsEnabled,
      total: 0,
      balances: studio.locationScopedCreditsEnabled
        ? studio.locations.map((location) => ({
            locationId: location.id,
            locationName: location.name,
            credits: 0,
          }))
        : [],
    })

    return privateJson({
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      phone: client.phone,
      marketingEmailOptIn: client.marketingEmailOptIn,
      marketingSmsOptIn: client.marketingSmsOptIn,
      ...clientCreditResponseFields(creditSnapshot),
      activeMemberships: [],
      token,
    })
  } catch (error) {
    console.error("Registration error:", error)
    return NextResponse.json({ error: "Failed to register" }, { status: 500 })
  }
}
