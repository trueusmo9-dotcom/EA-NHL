// Composite ratings derived from individual attributes.
// Keeping these formulas in one place makes it easy to rebalance what matters.

import type { Player, SkaterRatings } from "./types.js";

/** How much a skater drives offence (puck possession + chance creation). */
export function offenceRating(r: SkaterRatings): number {
  return 0.3 * r.skating + 0.3 * r.passing + 0.25 * r.shooting + 0.15 * r.physical;
}

/** How much a skater suppresses the opponent. */
export function defenceRating(r: SkaterRatings): number {
  return 0.45 * r.defense + 0.25 * r.skating + 0.2 * r.physical + 0.1 * r.passing;
}

/** Simple overall for display and depth-chart sorting. */
export function overall(p: Player): number {
  if (p.goalie) return Math.round(0.8 * p.goalie.goaltending + 0.2 * p.goalie.rebound);
  const r = p.skater!;
  if (p.position === "D") {
    return Math.round(0.55 * defenceRating(r) + 0.45 * offenceRating(r));
  }
  return Math.round(0.7 * offenceRating(r) + 0.3 * defenceRating(r));
}
