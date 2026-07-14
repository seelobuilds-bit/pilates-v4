import type { RyftMetadata } from "./types"

export class RyftMetadataValidationError extends Error {
  readonly code = "RYFT_METADATA_INVALID"

  constructor(message: string) {
    super(message)
    this.name = "RyftMetadataValidationError"
  }
}

export function assertRyftMetadata(
  metadata: RyftMetadata | null | undefined,
  options: { maxEntries?: number; maxKeyLength?: number; maxValueLength?: number } = {}
): void {
  if (metadata == null) return

  const maxEntries = options.maxEntries ?? 10
  const maxKeyLength = options.maxKeyLength ?? 30
  const maxValueLength = options.maxValueLength ?? 250
  const entries = Object.entries(metadata)

  if (entries.length > maxEntries) {
    throw new RyftMetadataValidationError(
      `Ryft metadata cannot contain more than ${maxEntries} entries`
    )
  }

  for (const [key, value] of entries) {
    if (key.length < 1 || key.length > maxKeyLength) {
      throw new RyftMetadataValidationError(
        `Ryft metadata keys must be 1-${maxKeyLength} characters`
      )
    }
    if (typeof value !== "string" || value.length < 1 || value.length > maxValueLength) {
      throw new RyftMetadataValidationError(
        `Ryft metadata values must be non-empty strings up to ${maxValueLength} characters`
      )
    }
  }
}
