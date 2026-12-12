// NHL roster rules: waivers, the 50-contract limit, entry-level contract length,
// and UFA/RFA status. Figures follow the current CBA.

import type { Season } from "./season.js";
import type { Player, Team } from "./types.js";

export const CONTRACT_LIMIT = 50;

/** Signed contracts a team holds (active roster + minors; unsigned draft picks don't count). */
export const contractCount = (t: Team) => [...t.players, ...(t.reserves ?? [])].filter((p) => p.contract).length;

/** Entry-level contract length by age at signing: 18–21 three years, 22–23 two, 24 one. */
export const elcYears = (age: number) => (age <= 21 ? 3 : age <= 23 ? 2 : 1);

/** Career NHL games (archived seasons plus the season in progress). */
export function careerGames(s: Season, id: string, current?: number): number {
  let n = current ?? 0;
  for (const h of s.history) {
    n += h.skaters.find((x) => x.playerId === id)?.gp ?? 0;
    n += h.goalies.find((x) => x.playerId === id)?.gp ?? 0;
  }
  return n;
}

/** NHL seasons played (archived seasons with at least one game). */
export const proSeasons = (s: Season, id: string) =>
  s.history.filter((h) => h.skaters.some((x) => x.playerId === id && x.gp > 0) || h.goalies.some((x) => x.playerId === id && x.gp > 0)).length;

// CBA 13.4 waiver exemption: [years since first contract, NHL games] by age at signing
const SKATER_EXEMPT: Record<number, [number, number]> = { 18: [5, 160], 19: [4, 160], 20: [3, 160], 21: [3, 80], 22: [3, 70], 23: [3, 60], 24: [2, 60] };
const GOALIE_EXEMPT: Record<number, [number, number]> = { 18: [6, 80], 19: [5, 80], 20: [4, 80], 21: [4, 60], 22: [4, 60], 23: [3, 60], 24: [2, 60] };

/** True if he can be sent to the minors without passing through waivers. */
export function waiverExempt(s: Season, p: Player, currentGp = 0): boolean {
  if (!p.contract) return true;
  const age = p.signedAge ?? 25;
  const table = p.goalie ? GOALIE_EXEMPT : SKATER_EXEMPT;
  const [years, gp] = table[Math.max(18, Math.min(24, age))] ?? [1, Infinity];
  const limitYears = age >= 25 ? 1 : years;
  const since = s.year - (p.signedYear ?? s.year) + (s.phase === "regular" || s.phase === "playoffs" ? 0 : 1);
  if (since >= limitYears) return false;
  return age >= 25 || careerGames(s, p.id, currentGp) < gp;
}

/** UFA at 27 or after 7 NHL seasons; otherwise a restricted free agent. */
export const isUFA = (s: Season, p: Player) => p.age >= 27 || proSeasons(s, p.id) >= 7;

/** Arbitration eligibility (simplified from the CBA's age/experience table). */
export const arbitrationEligible = (s: Season, p: Player) => proSeasons(s, p.id) >= 3 || p.age >= 23;

/** CBA qualifying offer: 110% of last salary up to $1.25M, 105% up to $1.75M, 100% above. */
export function qualifyingOffer(p: Player, min: number): number {
  const last = p.contract?.salary ?? min;
  const qo = last <= 1.25 ? last * 1.1 : last <= 1.75 ? last * 1.05 : last;
  return Math.round(Math.max(min, qo) * 1000) / 1000;
}

/**
 * Offer-sheet compensation (own picks only), by AAV. Tiers follow the 2026 NHL table
 * and rise each year with the cap.
 */
export function offerSheetComp(aav: number, ceiling: number): { round: number; count: number }[] {
  const k = ceiling / 104;
  const t = [1.576, 2.388, 4.776, 7.164, 9.552, 11.939].map((x) => x * k);
  if (aav <= t[0]!) return [];
  if (aav <= t[1]!) return [{ round: 3, count: 1 }];
  if (aav <= t[2]!) return [{ round: 2, count: 1 }];
  if (aav <= t[3]!) return [{ round: 1, count: 1 }, { round: 3, count: 1 }];
  if (aav <= t[4]!) return [{ round: 1, count: 1 }, { round: 2, count: 1 }, { round: 3, count: 1 }];
  if (aav <= t[5]!) return [{ round: 1, count: 2 }, { round: 2, count: 1 }, { round: 3, count: 1 }];
  return [{ round: 1, count: 4 }];
}

export const compLabel = (c: { round: number; count: number }[]) =>
  c.length ? c.map((x) => `${x.count > 1 ? `${x.count}× ` : ""}${["1st", "2nd", "3rd"][x.round - 1]}`).join(" + ") : "no compensation";
