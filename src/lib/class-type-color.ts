// A steady colour for each class type, so the same class always shows the same colour dot on the
// Classes page (and anywhere else that wants to match it). Class types have no colour of their own
// in the database, so it comes from the id: no setting, nothing stored.

export const CLASS_TYPE_COLORS = [
  "#7c3aed", // violet
  "#0ea5e9", // sky
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ef4444", // red
  "#ec4899", // pink
  "#14b8a6", // teal
  "#6366f1", // indigo
  "#84cc16", // lime
  "#f97316", // orange
] as const

export function classTypeColor(classTypeId: string) {
  let hash = 0
  for (let index = 0; index < classTypeId.length; index += 1) {
    hash = (hash * 31 + classTypeId.charCodeAt(index)) >>> 0
  }
  return CLASS_TYPE_COLORS[hash % CLASS_TYPE_COLORS.length]
}
