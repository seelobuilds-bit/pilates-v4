export function resolveLeaderboardEntryOrderBy(higherIsBetter: boolean) {
  return [
    { rank: { sort: "asc" as const, nulls: "last" as const } },
    { score: higherIsBetter ? "desc" as const : "asc" as const },
    { id: "asc" as const },
  ]
}
