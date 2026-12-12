// Playing tendencies (shoot-first, pass-first, shot blocking, defensive effort).
// Real NHL players get theirs from their stats (see scripts/build_real_league.py); everyone
// else gets a default from his ratings, with a little variety, the first time it's needed.

import type { Player, Tendencies } from "./types.js";
import { hash01 } from "./players.js";

export const TENDENCY_KEYS = ["shoot", "pass", "block", "defense"] as const;
export const TENDENCY_LABEL: Record<keyof Tendencies, string> = {
  shoot: "Shoot-first", pass: "Pass-first", block: "Shot blocking", defense: "Defensive effort",
};
export const TENDENCY_HELP: Record<keyof Tendencies, string> = {
  shoot: "Higher: takes a bigger share of his line's shots (think Caufield, Matthews).",
  pass: "Higher: looks for linemates first (think McDavid): more assists, fewer of his own shots.",
  block: "Higher: more willing to get in front of shots.",
  defense: "Higher: plays responsibly away from the puck: fewer shots against, slightly less offence.",
};

const clamp = (x: number) => Math.max(1, Math.min(99, Math.round(x)));
const jitter = (id: string, k: string) => (hash01(`${id}:t:${k}`) - 0.5) * 20;

/** A player's tendencies (sets defaults from his ratings if he has none yet). */
export function tendOf(p: Player): Tendencies {
  if (p.tend) return p.tend;
  const r = p.skater;
  if (!r) return (p.tend = { shoot: 50, pass: 50, block: 50, defense: 50 });
  const isD = p.position === "D";
  p.tend = {
    shoot: clamp(50 + (r.shooting - r.passing) * 1.2 + jitter(p.id, "s")),
    pass: clamp(50 + (r.passing - r.shooting) * 1.2 + jitter(p.id, "p")),
    block: clamp(50 + (r.defense - 50) * 0.5 + (isD ? 8 : -4) + jitter(p.id, "b")),
    defense: clamp(50 + (r.defense - (r.shooting + r.passing) / 2) * 0.6 + jitter(p.id, "d")),
  };
  return p.tend;
}

/** Multiplier for a tendency: 2x at 100, 0.5x at 0, 1x at 50 (or steeper/gentler with span). */
export const tmul = (t: number, span = 50) => Math.pow(2, (t - 50) / span);
