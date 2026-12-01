/**
 * How the owner's home page lays its cards out.
 *
 * Cards come in three widths: "full" (across the page), "wide" (two thirds) and "narrow" (one
 * third). A run of wide and narrow cards is shown as two columns that each pack their own cards
 * close together: wide ones down the left, narrow ones down the right. Before, they shared one
 * grid, so a tall card on the left (a busy day's classes) pushed the cards on the right apart and
 * left a large empty gap between them.
 *
 * Pure and free of imports, so the same grouping is used on the server and in the browser.
 */

export type HomeCardWidth = "full" | "wide" | "narrow"

export type HomeLayoutRow<T> =
  | { kind: "full"; card: T }
  /** `order` is each card's place in the person's own order, used to keep that order on a phone. */
  | { kind: "columns"; wide: T[]; narrow: T[]; order: T[] }

export function groupHomeCards<T>(cards: readonly T[], widthOf: (card: T) => HomeCardWidth): HomeLayoutRow<T>[] {
  const rows: HomeLayoutRow<T>[] = []
  let run: { kind: "columns"; wide: T[]; narrow: T[]; order: T[] } | null = null
  for (const card of cards) {
    const width = widthOf(card)
    if (width === "full") {
      run = null
      rows.push({ kind: "full", card })
      continue
    }
    if (!run) {
      run = { kind: "columns", wide: [], narrow: [], order: [] }
      rows.push(run)
    }
    run.order.push(card)
    if (width === "wide") run.wide.push(card)
    else run.narrow.push(card)
  }
  return rows
}
