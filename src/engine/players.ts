// Player economics and careers: value, contracts, development, aging, retirement, scouting.

import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import type { Player, SkaterRatings } from "./types.js";

/** Salary-cap figures by season end-year. 2027 and 2028 are the real NHL numbers; later years grow ~5%. */
export function capFor(year: number): { ceiling: number; floor: number; min: number; max: number; elc: number } {
  let ceiling = year <= 2027 ? 104 : year === 2028 ? 113.5 : 113.5 * 1.05 ** (year - 2028);
  ceiling = Math.round(ceiling * 10) / 10;
  const floor = year <= 2027 ? 76.9 : year === 2028 ? 83.9 : Math.round(ceiling * 0.74 * 10) / 10;
  // league minimum rises with the cap; entry-level deals sit just above it
  const min = Math.round(0.85 * Math.max(1, ceiling / 104) * 40) / 40;
  return { ceiling, floor, min, max: Math.round(ceiling * 0.2 * 10) / 10, elc: Math.round((min + 0.1) * 40) / 40 };
}

const clampR = (x: number) => Math.round(Math.max(20, Math.min(99, x)));

/** Deterministic 0..1 hash for per-player noise that shouldn't change between renders. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}
const hashNormal = (s: string) => {
  const u = Math.max(1e-6, hash01(s + "a")), v = hash01(s + "b");
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

/** Potential as a team's scouts see it: the truth plus noise that shrinks with scout quality. */
export function scoutedPotential(p: Player, teamId: string, scoutRating: number): number {
  const truth = p.potential ?? overall(p);
  const sd = Math.max(1, (100 - scoutRating) / 7);
  // older players are known quantities
  const certainty = p.age >= 25 ? 0.25 : p.age >= 22 ? 0.6 : 1;
  return clampR(truth + hashNormal(p.id + teamId) * sd * certainty);
}

/** How much a player is worth to a team, in rough "rating points above replacement". */
export function playerValue(p: Player, potentialView?: number): number {
  const ovr = overall(p);
  const pot = Math.max(ovr, potentialView ?? p.potential ?? ovr);
  const now = Math.max(0, ovr - 40);
  const upside = Math.max(0, pot - ovr) * (p.age <= 21 ? 0.75 : p.age <= 24 ? 0.5 : p.age <= 26 ? 0.25 : 0);
  const agePenalty = p.age >= 31 ? (p.age - 30) * 1.6 : 0;
  const goalieAdj = p.goalie ? 1.05 : 1;
  return Math.max(0, (now ** 1.35 / 3 + upside) * goalieAdj - agePenalty);
}

/** League rating distribution that salaries are priced against. */
export interface Market { scale: number; ref: { skater: number; goalie: number; skaterSd: number; goalieSd: number } }
const DEFAULT_MARKET: Market = { scale: 1, ref: { skater: 49, goalie: 50, skaterSd: 8, goalieSd: 8 } };

/** Mean and spread of active skaters' and goalies' overall ratings. */
export function leagueAverages(teams: { players: Player[] }[]) {
  const sk = teams.flatMap((t) => t.players.filter((p) => p.skater)).map(overall);
  const gl = teams.flatMap((t) => t.players.filter((p) => p.goalie)).map(overall);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) || 8; };
  return { skater: mean(sk), goalie: mean(gl), skaterSd: sd(sk), goalieSd: sd(gl) };
}

/**
 * Market salary (millions). Priced by how a player ranks against the league, not his raw
 * rating: a top-5 player asks ~16% of the cap, a top-50 player ~8%, an average regular
 * a bit over the minimum. Older players take less; young risers ask a little more.
 */
export function askingSalary(p: Player, year: number, market: Market = DEFAULT_MARKET): number {
  const { min, max, ceiling } = capFor(year);
  const ovr = overall(p);
  const z = p.goalie ? (ovr - market.ref.goalie) / market.ref.goalieSd : (ovr - market.ref.skater) / market.ref.skaterSd;
  let excess = 0.16 * ceiling * Math.max(0, Math.min(1, (z + 0.8) / 3.6)) ** 1.6 * market.scale;
  if (p.age >= 33) excess *= 0.75; else if (p.age >= 31) excess *= 0.9;
  if (p.age <= 23 && (p.potential ?? ovr) > ovr + 5) excess *= 1.08;
  return Math.round(Math.min(max, min + excess) * 20) / 20;
}

/** Contract length a player wants: younger stars want term, veterans take what they can. */
export function askingYears(p: Player): number {
  const ovr = overall(p);
  if (p.age >= 35) return 1;
  if (p.age >= 32) return ovr >= 65 ? 2 : 1;
  if (ovr >= 70) return p.age <= 27 ? 7 : 5;
  if (ovr >= 58) return 3 + (p.age <= 26 ? 1 : 0);
  return 1 + (ovr >= 50 ? 1 : 0);
}

/**
 * Gives every player in a fresh league a contract, scaled so payrolls sit near real NHL
 * levels. Returns that scale, which all later contracts use so payrolls stay there.
 */
export function assignInitialContracts(teams: { players: Player[] }[], year: number, rng: Rng): Market {
  const { ceiling, max: maxSalary } = capFor(year);
  const ref = leagueAverages(teams);
  for (const t of teams) for (const p of t.players) {
    const ask = askingSalary(p, year, { scale: 1, ref });
    const elc = p.age <= 21;
    p.contract = elc
      ? { salary: 0.95, years: rng.int(1, 3), elc: true }
      : { salary: Math.round(ask * (0.8 + rng.next() * 0.45) * 20) / 20, years: rng.int(1, Math.max(1, askingYears(p))) };
  }
  // scale the amount above the minimum so the average payroll is ~88% of the cap, then trim anyone over
  const { min } = capFor(year);
  const payroll = (t: { players: Player[] }) => t.players.reduce((s, p) => s + (p.contract?.salary ?? 0), 0);
  const all = teams.flatMap((t) => t.players);
  const elc = all.filter((p) => p.contract!.elc), vets = all.filter((p) => !p.contract!.elc);
  const target = ceiling * 0.88 * teams.length - elc.reduce((s, p) => s + p.contract!.salary, 0) - vets.length * min;
  const excess = vets.reduce((s, p) => s + Math.max(0, p.contract!.salary - min), 0);
  const k = target / Math.max(1, excess);
  for (const t of teams) {
    for (const p of t.players) if (!p.contract!.elc) p.contract!.salary = Math.min(maxSalary, Math.round((min + Math.max(0, p.contract!.salary - min) * k) * 20) / 20);
    // teams must reach the floor: under-spenders overpaid somebody
    const { floor } = capFor(year);
    const short = floor + 2 - payroll(t);
    if (short > 0) {
      const vets = t.players.filter((p) => !p.contract!.elc).sort((a, b) => b.contract!.salary - a.contract!.salary).slice(0, 8);
      const tot = vets.reduce((s, p) => s + p.contract!.salary, 0);
      for (const p of vets) p.contract!.salary = Math.min(maxSalary, Math.round(p.contract!.salary * (1 + short / tot) * 20) / 20);
    }
    const over = payroll(t) - ceiling * 0.97;
    if (over > 0) {
      const big = t.players.filter((p) => !p.contract!.elc);
      const tot = big.reduce((s, p) => s + p.contract!.salary, 0);
      for (const p of big) p.contract!.salary = Math.max(0.85, Math.round(p.contract!.salary * (1 - over / tot) * 20) / 20);
    }
  }
  // new deals in a rising-cap league run ~10% richer than the founding contracts
  return { scale: k * 1.25, ref };
}

// ------------------------------------------------------------- development

/** Mean yearly rating change by age (skaters). Goalies develop and decline about two years later. */
function ageCurve(age: number, goalie: boolean): number {
  const a = goalie ? age - 2 : age;
  const curve: [number, number][] = [
    [19, 3.4], [20, 3.0], [21, 2.6], [22, 2.1], [23, 1.5], [24, 0.9], [25, 0.5], [26, 0.2], [28, 0],
    [29, -0.8], [30, -1.4], [31, -2.0], [32, -2.6], [33, -3.2], [34, -3.8], [99, -4.8],
  ];
  return curve.find(([upTo]) => a <= upTo)![1];
}

/**
 * One summer of development. Young players move toward their potential (faster with a
 * good development coach), veterans decline, with skating/physical going first.
 * Returns the overall change.
 */
export function developPlayer(p: Player, rng: Rng, devCoach = 50, goalieCoach = 50): number {
  const before = overall(p);
  const pot = p.potential ?? before;
  const base = ageCurve(p.age, !!p.goalie);
  const coach = ((p.goalie ? goalieCoach : devCoach) - 50) / 50; // -1..1
  // growth slows near the ceiling; decline isn't affected by potential
  const room = pot - before;
  const growth = base > 0 ? base * Math.max(0.1, Math.min(1.3, 0.3 + room / 12)) * (1 + 0.35 * coach) : base * (1 - 0.15 * coach);
  const bust = base > 0 && rng.chance(0.06) ? -rng.int(1, 3) : 0; // the odd lost season
  const step = (x: number, weight = 1) => clampR(x + growth * weight + bust + rng.normal(0, 1.6));

  if (p.goalie) {
    const g = p.goalie;
    g.goaltending = step(g.goaltending);
    g.rebound = step(g.rebound, 0.9);
    g.endurance = step(g.endurance, growth < 0 ? 1.2 : 0.6);
  } else {
    const r = p.skater!;
    const w: Record<keyof SkaterRatings, number> = growth < 0
      ? { shooting: 0.7, passing: 0.5, skating: 1.4, defense: 0.8, physical: 1.2, faceoffs: 0.3, discipline: -0.3, endurance: 1.3 }
      : { shooting: 1, passing: 1, skating: 1, defense: 1, physical: 0.9, faceoffs: 0.8, discipline: 0.3, endurance: 0.8 };
    for (const k of Object.keys(w) as (keyof SkaterRatings)[]) r[k] = step(r[k], w[k]);
  }
  // potential drifts toward reality once a player is established
  if (p.age >= 24) p.potential = Math.max(overall(p), Math.round(((p.potential ?? before) + overall(p)) / 2));
  return overall(p) - before;
}

/** Chance a player retires this summer. */
export function retireChance(p: Player): number {
  const ovr = overall(p);
  const a = p.goalie ? p.age - 1 : p.age;
  let c = a < 31 ? 0 : a < 33 ? 0.04 : a < 35 ? 0.15 : a < 37 ? 0.35 : a < 39 ? 0.6 : a < 41 ? 0.85 : 1;
  if (a >= 30 && ovr < 45) c += 0.25;
  if (ovr >= 72) c *= 0.6;
  return Math.min(1, c);
}
