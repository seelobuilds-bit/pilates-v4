import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatLocalDate } from "@/lib/date-locale"

// GET - Get booking details from a checkout session
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string; sessionId: string }> }
) {
  try {
    const { subdomain, sessionId } = await params
    const studio = await db.studio.findUnique({
      where: { subdomain },
      select: { id: true },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Find the payment by checkout session ID
    const payment = await db.payment.findFirst({
      where: {
        stripeCheckoutSessionId: sessionId,
        studioId: studio.id,
      },
      include: {
        client: true,
        bookings: {
          where: { studioId: studio.id },
          include: {
            classSession: {
              include: {
                classType: true,
                teacher: { include: { user: true } },
                location: true,
              }
            }
          }
        }
      }
    })

    if (!payment) {
      // Payment might still be processing, return generic success
      return NextResponse.json({
        className: "Your Class",
        date: formatLocalDate(new Date(), { weekday: "long", month: "long", day: "numeric" }),
        time: "Check your email for details",
        location: "See confirmation email",
        teacher: "Assigned instructor",
        price: 0
      })
    }

    const booking = payment.bookings[0]
    if (!booking) {
      return NextResponse.json({
        className: "Your Class",
        date: formatLocalDate(new Date(), { weekday: "long", month: "long", day: "numeric" }),
        time: "Check your email for details",
        location: "See confirmation email", 
        teacher: "Assigned instructor",
        price: toMajorCurrencyAmount(payment.amount, payment.currency)
      })
    }

    const session = booking.classSession

    return NextResponse.json({
      className: session.classType.name,
      date: formatLocalDate(new Date(session.startTime), { 
        weekday: "long", 
        month: "long", 
        day: "numeric",
        year: "numeric"
      }),
      time: new Date(session.startTime).toLocaleTimeString("en-US", { 
        hour: "numeric", 
        minute: "2-digit" 
      }),
      location: session.location.name,
      teacher: `${session.teacher.user.firstName} ${session.teacher.user.lastName}`,
      price: toMajorCurrencyAmount(payment.amount, payment.currency)
    })
  } catch (error) {
    console.error("Error fetching session details:", error)
    return NextResponse.json({ error: "Failed to fetch booking details" }, { status: 500 })
  }
}
