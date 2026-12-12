// League-wide settings (the sliders) and the salary-cap table.
//
// The cap for each season lives in the league's own table: 2026-27 and 2027-28 use the
// real NHL figures, and every later season is drawn when its off-season begins, using
// the "cap growth" and "cap randomness" sliders. capFor() reads the active league's
// table, which is registered with useCapTable() whenever a league is created or loaded.

import { Rng } from "./rng.js";

export interface LeagueSettings {
  /** 0 = steady growth near the average every year; 100 = wild swings (rare declines, +20%+ jumps). */
  capVolatility: number;
  /** Average yearly cap growth, percent. */
  capGrowth: number;
  /** Injury frequency multiplier (1 = NHL-like). */
  injuryRate: number;
  /** How often AI teams trade with each other (1 = NHL-like, ~2 trades a week, busier near the deadline). */
  aiTradeRate: number;
  /** How often AI teams send you trade offers (1 = about one a week in season). */
  aiOfferRate: number;
  /** Play the AHL, CHL and NCAA game by game (off: their stats are estimated at season's end). */
  simLeagues?: boolean;
  // ---- sim tuning (multipliers, 1 = calibrated to the NHL) ----
  /** Chance a shot on goal goes in. */
  tScoring?: number;
  /** Shot attempts per game. */
  tShots?: number;
  /** How much goalie quality matters. */
  tGoalies?: number;
  /** Penalties per game. */
  tPenalties?: number;
  /** Hits per game. */
  tHits?: number;
  /** How fast young players develop. */
  tGrowth?: number;
  /** How fast veterans decline. */
  tDecline?: number;
}

export const DEFAULT_LEAGUE_SETTINGS: LeagueSettings = {
  capVolatility: 25, capGrowth: 5, injuryRate: 1, aiTradeRate: 1, aiOfferRate: 1,
};

export interface CapYear { ceiling: number; floor: number; growth: number }
export type CapTable = Record<number, CapYear>;

/** Real NHL figures: 2025-26 $95.5M, 2026-27 $104M / $76.9M floor, 2027-28 $113.5M / $83.9M floor. */
export const REAL_CAPS: CapTable = {
  2026: { ceiling: 95.5, floor: 70.6, growth: 7.9 },
  2027: { ceiling: 104, floor: 76.9, growth: 8.9 },
  2028: { ceiling: 113.5, floor: 83.9, growth: 9.1 },
};

/** CBA minimum salary schedule (2026-27 through 2029-30); after that it rises with the cap. */
const MIN_SALARY: Record<number, number> = { 2026: 0.775, 2027: 0.85, 2028: 0.9, 2029: 0.95, 2030: 1.0 };

let active: CapTable = { ...REAL_CAPS };
export function useCapTable(t: CapTable) { active = t; }

export interface CapInfo { ceiling: number; floor: number; min: number; max: number; elc: number; growth: number }

export function capFor(year: number, table: CapTable = active): CapInfo {
  const known = Object.keys(table).map(Number).sort((a, b) => a - b);
  let row = table[year];
  if (!row) {
    // a season beyond the table: project at 5% a year from the last known one
    const last = known.filter((y) => y < year).pop() ?? 2027;
    const base = table[last] ?? REAL_CAPS[2027]!;
    const ceiling = Math.round(base.ceiling * 1.05 ** (year - last) * 10) / 10;
    row = { ceiling, floor: Math.round(ceiling * 0.74 * 10) / 10, growth: 5 };
  }
  const minKnown = MIN_SALARY[year];
  const min = minKnown ?? Math.round(Math.max(1, (1.0 * row.ceiling) / capFor(2030, table).ceiling) * 40) / 40;
  return {
    ceiling: row.ceiling, floor: row.floor, growth: row.growth,
    min, max: Math.round(row.ceiling * 0.2 * 10) / 10,
    // entry-level max: league minimum + $175k from the 2027 draft on
    elc: Math.round((min + (year >= 2028 ? 0.175 : 0.125)) * 1000) / 1000,
  };
}

/**
 * Draws next season's cap. Low randomness: close to the average growth every year.
 * High randomness: usually -5% to +20%, occasionally more, and very rarely a decline
 * (downside swings are kept much smaller than upside ones, like real revenue shocks).
 */
export function drawCap(prev: CapYear, settings: LeagueSettings, rng: Rng): CapYear {
  const r = Math.max(0, Math.min(100, settings.capVolatility)) / 100;
  const mean = settings.capGrowth;
  const z = rng.normal(0, 1);
  let g = mean + (z >= 0 ? z * (0.6 + 9 * r) : z * (0.4 + 2.6 * r));
  // rare shocks at high randomness: a boom or a bust
  if (rng.chance(0.06 * r)) g += rng.chance(0.75) ? rng.int(8, 18) : -rng.int(6, 14);
  g = Math.max(-25, Math.min(45, g));
  const ceiling = Math.round(prev.ceiling * (1 + g / 100) * 10) / 10;
  return { ceiling, floor: Math.round(ceiling * 0.74 * 10) / 10, growth: Math.round(g * 10) / 10 };
}
