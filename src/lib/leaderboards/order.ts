export function resolveLeaderboardEntryOrderBy(higherIsBetter: boolean) {
  return [{ rank: "asc" as const }, { score: higherIsBetter ? "desc" as const : "asc" as const }]
}
