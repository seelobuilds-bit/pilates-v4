import { NextResponse } from "next/server"
import { db } from "@/lib/db"

function isValidEmail(value: unknown) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

function buildNotes(input: {
  software?: string | null
  monthlyCost?: string | null
  monthlyRevenue?: string | null
}) {
  const parts = ["[Price Comparison Calculator]"]
  if (input.software) parts.push(`Software: ${input.software}`)
  if (input.monthlyCost) parts.push(`Monthly software cost: ${input.monthlyCost}`)
  if (input.monthlyRevenue) parts.push(`Monthly revenue: ${input.monthlyRevenue}`)
  return parts.join("\n")
}

export async function POST(request: Request) {
  try {
    const data = await request.json().catch(() => ({}))
    const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : ""

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "Valid email is required" }, { status: 400 })
    }

    const software = typeof data.software === "string" ? data.software.trim() || null : null
    const monthlyCost = typeof data.monthlyCost === "string" ? data.monthlyCost.trim() || null : null
    const monthlyRevenue = typeof data.monthlyRevenue === "string" ? data.monthlyRevenue.trim() || null : null

    const notes = buildNotes({ software, monthlyCost, monthlyRevenue })

    const existingLead = await db.lead.findFirst({
      where: { contactEmail: email },
      select: { id: true },
    })

    let lead
    if (existingLead) {
      lead = await db.lead.update({
        where: { id: existingLead.id },
        data: {
          source: "INBOUND_WEBSITE",
          currentSoftware: software,
          monthlyRevenue,
          notes,
        },
      })

      await db.leadActivity.create({
        data: {
          leadId: lead.id,
          type: "SYSTEM",
          content: "Price comparison calculator details updated",
        },
      })
    } else {
      lead = await db.lead.create({
        data: {
          studioName: "Price Comparison Lead",
          contactName: "Price Comparison Lead",
          contactEmail: email,
          source: "INBOUND_WEBSITE",
          status: "NEW",
          currentSoftware: software,
          monthlyRevenue,
          notes,
        },
      })

      await db.leadActivity.create({
        data: {
          leadId: lead.id,
          type: "SYSTEM",
          content: "Lead created from price comparison calculator",
        },
      })
    }

    return NextResponse.json({ ok: true, leadId: lead.id })
  } catch (error) {
    console.error("Failed to capture price comparison lead:", error)
    return NextResponse.json({ error: "Failed to capture lead" }, { status: 500 })
  }
}
