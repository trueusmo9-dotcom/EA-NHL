// Per-rating potential: every rating has its own ceiling. A prospect can have elite shooting
// upside but little room to grow defensively. The ceilings combine into his overall
// potential, and development pushes each rating toward its own ceiling.

import type { Player } from "./types.js";
import { overall } from "./ratings.js";

export const SK_KEYS = ["shooting", "passing", "skating", "defense", "physical", "faceoffs", "discipline", "endurance"] as const;
export const G_KEYS = ["goaltending", "rebound", "endurance"] as const;
export type RatingKey = (typeof SK_KEYS)[number] | (typeof G_KEYS)[number];

export const RATING_LABEL: Record<string, string> = {
  shooting: "Shooting", passing: "Passing", skating: "Skating", defense: "Defence", physical: "Physical",
  faceoffs: "Faceoffs", discipline: "Discipline", endurance: "Endurance", goaltending: "Goaltending", rebound: "Rebound control",
};

/** How much each rating tends to grow in a young player (relative). */
const GROW: Record<string, number> = {
  shooting: 1, passing: 1, skating: 1, defense: 1, physical: 0.9, faceoffs: 0.8, discipline: 0.5, endurance: 0.8,
  goaltending: 1, rebound: 0.9,
};

export const ratingKeys = (p: Player): readonly RatingKey[] => (p.goalie ? G_KEYS : SK_KEYS);
export const ratingsOf = (p: Player) => (p.goalie ?? p.skater) as unknown as Record<string, number>;
const clampR = (x: number) => Math.round(Math.max(20, Math.min(99, x)));

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
/** Deterministic standard-normal-ish number from a string. */
export const hashNormal = (s: string) => (hash(s) + hash(s + "#") + hash(s + "!") - 1.5) * 2;

/** Overall he'd have with these ratings in place of his current ones. */
export function overallWith(p: Player, r: Record<string, number>): number {
  return overall({
    ...p,
    skater: p.skater ? { ...p.skater, ...r } : undefined,
    goalie: p.goalie ? { ...p.goalie, ...r } : undefined,
  } as Player);
}

/**
 * His per-rating ceilings, built (once) to match his overall potential. The shape is
 * random per player, so two 80-potential prospects can be very different players.
 */
export function ensureRatingPot(p: Player): Record<string, number> {
  const cur = ratingsOf(p);
  const keys = ratingKeys(p);
  if (p.ratingPot && keys.every((k) => p.ratingPot![k] !== undefined)) return p.ratingPot;
  const target = Math.max(overall(p), p.potential ?? overall(p));
  // big gaps (young prospects) grow more evenly, so no single rating runs away to the cap
  const spread = target - overall(p) > 15 ? 0.3 : 0.55;
  const shape: Record<string, number> = {};
  for (const k of keys) shape[k] = (GROW[k] ?? 0.8) * Math.max(0.1, Math.min(2.2, 1 + spread * hashNormal(`${p.id}:${k}`)));
  const capR = (x: number) => Math.round(Math.max(20, Math.min(95, x)));
  const at = (m: number) => Object.fromEntries(keys.map((k) => [k, Math.max(cur[k]!, capR(cur[k]! + m * shape[k]!))]));
  let lo = 0, hi = 60;
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (overallWith(p, at(mid)) < target) lo = mid; else hi = mid; }
  const caps = at(hi);
  for (const k of keys) caps[k] = Math.max(caps[k]!, cur[k]!);
  p.ratingPot = caps;
  p.potential = Math.max(overall(p), overallWith(p, caps));
  return caps;
}

/** Rebuild the ceilings from scratch (after his overall potential was changed). */
export function resetRatingPot(p: Player) {
  p.ratingPot = undefined;
  return ensureRatingPot(p);
}

/** Ceilings never sit below current ratings; overall potential follows the ceilings. */
export function syncPotential(p: Player) {
  const caps = ensureRatingPot(p), cur = ratingsOf(p);
  for (const k of ratingKeys(p)) caps[k] = Math.max(caps[k]!, cur[k]!);
  p.potential = Math.max(overall(p), overallWith(p, caps));
}

/** Room left in one rating. */
export const roomIn = (p: Player, k: string) => Math.max(0, (ensureRatingPot(p)[k] ?? 0) - (ratingsOf(p)[k] ?? 0));

/**
 * What your scouts think each ceiling is. Error shrinks with a better scout and an older
 * player, and never shows a ceiling below the current rating.
 */
export function scoutedRatingPot(p: Player, teamId: string, scoutRating: number): Record<string, number> {
  const caps = ensureRatingPot(p), cur = ratingsOf(p);
  // mostly one shared misjudgment of the player (over- or under-rating him), plus a little per rating;
  // a 50 scout is off by ~3.5 overall, an 80 by ~1.5
  const sd = Math.max(0.5, (100 - scoutRating) / 12);
  const certainty = p.age >= 25 ? 0.25 : p.age >= 22 ? 0.6 : 1;
  const common = hashNormal(`${p.id}${teamId}`);
  const out: Record<string, number> = {};
  for (const k of ratingKeys(p)) out[k] = Math.max(cur[k]!, clampR(caps[k]! + (0.8 * common + 0.6 * hashNormal(`${p.id}${teamId}${k}`)) * sd * certainty));
  return out;
}

/** Overall potential as your scouts see it (consistent with their per-rating view). */
export const scoutedOverallPot = (p: Player, teamId: string, scoutRating: number) =>
  Math.max(overall(p), overallWith(p, scoutedRatingPot(p, teamId, scoutRating)));
