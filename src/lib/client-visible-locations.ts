type ClientLocation = {
  id: string
  name: string
}

type ClientCreditLocation = {
  locationId: string
  locationName: string
  credits: number
}

type ClientPlanLocation = {
  status: string
  locationId: string | null
  locationName: string | null
}

type ClientSourceLocation = {
  id: string
  name: string
}

const VISIBLE_PLAN_STATUSES = new Set(["active", "pending_payment", "ending"])

export function buildClientVisibleLocations(input: {
  bookingLocations: ClientLocation[]
  creditBalances: ClientCreditLocation[]
  bookingPlans: ClientPlanLocation[]
  sourceLocations: ClientSourceLocation[]
}) {
  const locations = new Map<string, ClientLocation>()

  for (const location of input.bookingLocations) {
    locations.set(location.id, location)
  }

  // The credit projection includes a zero row for every active studio
  // location. Only positive rows are evidence of a client association.
  for (const balance of input.creditBalances) {
    if (balance.credits <= 0) continue
    locations.set(balance.locationId, {
      id: balance.locationId,
      name: balance.locationName,
    })
  }

  // Cancelled and other historical plans stay visible on the client profile,
  // but no longer act as current client-list location associations.
  for (const plan of input.bookingPlans) {
    if (!VISIBLE_PLAN_STATUSES.has(plan.status.trim().toLowerCase())) continue
    if (!plan.locationId || !plan.locationName) continue
    locations.set(plan.locationId, {
      id: plan.locationId,
      name: plan.locationName,
    })
  }

  // Preserve a single unambiguous migrated home-location marker when no
  // stronger evidence exists. Conflicting zero-credit markers must not label a
  // client with both locations; they remain internal until activity resolves
  // the ambiguity.
  if (locations.size === 0) {
    if (input.sourceLocations.length === 1) {
      const [fallback] = input.sourceLocations
      locations.set(fallback.id, fallback)
    }
  }

  return Array.from(locations.values()).sort((a, b) => a.name.localeCompare(b.name))
}
