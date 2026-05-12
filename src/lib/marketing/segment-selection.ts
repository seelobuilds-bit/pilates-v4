export function normalizeMarketingSegmentIds(input: {
  segmentId?: unknown
  segmentIds?: unknown
}) {
  const rawIds = Array.isArray(input.segmentIds)
    ? input.segmentIds
    : typeof input.segmentId === "string"
      ? [input.segmentId]
      : []

  const ids: string[] = []
  for (const rawId of rawIds) {
    if (typeof rawId !== "string") continue
    const id = rawId.trim()
    if (!id || ids.includes(id)) continue
    ids.push(id)
  }
  return ids
}

export function resolveTargetAllForSegmentSelection(input: {
  explicitTargetAll?: unknown
  segmentIds: string[]
  defaultWhenNoSegments?: boolean
}) {
  if (input.segmentIds.length > 0) return false
  if (typeof input.explicitTargetAll === "boolean") return input.explicitTargetAll
  return input.defaultWhenNoSegments ?? true
}
