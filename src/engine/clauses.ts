// Contract clauses (NMC / NTC / modified NTC) and performance bonuses, following the
// 2026 NHL CBA:
//
// - Movement clauses: only for players eligible for unrestricted free agency (27+ or
//   7 accrued seasons). A no-trade clause means he must agree to any trade; a modified
//   NTC lets him block a list of teams; a no-movement clause also stops you sending him
//   to the minors or putting him on waivers. Clauses stay in force after a trade.
// - Performance bonuses: only for entry-level contracts, players 35+ when signing, and
//   players under 35 who spent 100+ days on injured reserve last season (one-year deals).
//   ELC "Schedule A" bonuses (individual stats) max $850k in total ($212.5k each);
//   "Schedule B" bonuses (trophies) up to $2M. Bonuses aren't in the cap hit when signed,
//   but teams may only exceed the cap with them up to a 7.5% cushion. Earned bonuses
//   count against this season's cap at the end of the year, and whatever pushes a team
//   over the ceiling becomes a "bonus overage" charge on next season's cap.

import type { Contract, Player, Team } from "./types.js";
import type { Season } from "./season.js";
import { overall } from "./ratings.js";
import { capFor } from "./league.js";
import { elcYears, isUFA, proSeasons } from "./rules.js";
import { hash01 } from "./players.js";

export type ClauseKind = "NMC" | "NTC" | "MNTC";
export interface Clause {
  kind: ClauseKind;
  /** M-NTC: teams he may refuse a trade to. */
  list?: string[];
  /** First season (end year) the clause is in force: an RFA's clause starts in his first UFA-eligible season. */
  from?: number;
}

export type BonusKind = "goals" | "assists" | "points" | "gp" | "pm" | "blocks" | "wins" | "svpct" | "shutouts" | "award" | "cup";
export interface Bonus { kind: BonusKind; target: number; amount: number }

export const BONUS_LABEL: Record<BonusKind, string> = {
  goals: "Goals", assists: "Assists", points: "Points", gp: "Games played", pm: "Plus/minus", blocks: "Blocked shots",
  wins: "Goalie wins", svpct: "Save % (×1000)", shutouts: "Shutouts", award: "Wins a major trophy", cup: "Wins the Stanley Cup",
};
/** Schedule B (trophies) vs Schedule A (individual stats) vs team success. */
export const isScheduleB = (k: BonusKind) => k === "award";
export const SCHEDULE_A_MAX = 0.85, SCHEDULE_A_EACH = 0.2125, SCHEDULE_B_MAX = 2.0;
export const BONUS_CUSHION = 0.075;
export const CLAUSE_LABEL: Record<ClauseKind, string> = { NMC: "No-movement clause", NTC: "No-trade clause", MNTC: "Modified NTC" };
/** How much salary a player gives up for each clause (share of his ask). */
export const CLAUSE_VALUE: Record<ClauseKind, number> = { NMC: 0.05, NTC: 0.035, MNTC: 0.02 };
export const MNTC_TEAMS = 10;
export const MAJOR_AWARDS = ["Hart Trophy", "Art Ross Trophy", "Rocket Richard Trophy", "Vezina Trophy", "Norris Trophy", "Calder Trophy", "Conn Smythe Trophy", "Selke Trophy"];

export type BonusEligibility = "elc" | "35+" | "injury" | null;

/** Which bonus rules apply to a new (non-entry-level) contract for this player, if any. */
export function bonusEligibility(p: Player, years: number): BonusEligibility {
  if (p.age >= 35) return "35+";
  if ((p.lastIrDays ?? 0) >= 100 && years === 1) return "injury";
  return null;
}

/** Problems with a bonus package, or null. */
export function checkBonuses(kind: BonusEligibility, bonuses: Bonus[], p: Player): string | null {
  if (!bonuses.length) return null;
  if (!kind) return `${p.name} can't have performance bonuses: only entry-level deals, players 35+, and one-year deals after 100+ days on injured reserve can.`;
  for (const b of bonuses) {
    if (!(b.amount > 0)) return "Each bonus needs an amount.";
    if (p.goalie && ["goals", "assists", "points", "pm", "blocks"].includes(b.kind)) return "That bonus is for skaters.";
    if (!p.goalie && ["wins", "svpct", "shutouts"].includes(b.kind)) return "That bonus is for goalies.";
  }
  if (kind === "elc") {
    const a = bonuses.filter((b) => !isScheduleB(b.kind) && b.kind !== "cup");
    if (a.some((b) => b.amount > SCHEDULE_A_EACH + 1e-9)) return `Entry-level Schedule A bonuses are capped at $${(SCHEDULE_A_EACH * 1000).toFixed(1)}k each.`;
    if (sum(a) > SCHEDULE_A_MAX + 1e-9) return `Entry-level Schedule A bonuses are capped at $${SCHEDULE_A_MAX.toFixed(2)}M in total.`;
    if (sum(bonuses.filter((b) => isScheduleB(b.kind))) > SCHEDULE_B_MAX + 1e-9) return "Schedule B (trophy) bonuses are capped at $2M.";
  } else if (sum(bonuses) > 4 + 1e-9) return "Keep bonuses to $4M or less in total.";
  return null;
}

const sum = (bs: Bonus[]) => bs.reduce((a, b) => a + b.amount, 0);
export const maxBonuses = (c?: Contract) => (c?.bonuses ?? []).reduce((a, b) => a + b.amount, 0);

/** Seasons until he's eligible for unrestricted free agency (27, or 7 accrued seasons). */
export function yearsToUfa(s: Season, p: Player): number {
  if (isUFA(s, p)) return 0;
  return Math.max(1, Math.min(27 - p.age, 7 - proSeasons(s, p.id)));
}

/** Contract year (season end-year) a new deal starts in. */
const startYear = (s: Season) => (s.phase === "regular" || s.phase === "playoffs" ? s.year : s.year + 1);

/**
 * Season a clause on a new deal would start: now for UFA-eligible players; for younger
 * players, the first season he'd have been UFA-eligible, so the deal must run that long.
 */
export function clauseStart(s: Season, p: Player, years: number): number | null {
  const y = yearsToUfa(s, p);
  return years > y ? startYear(s) + y : null;
}

/** Is a clause allowed on a deal of this length? */
export const clauseEligible = (s: Season, p: Player, years = 8) => clauseStart(s, p, years) !== null;

/** Is his clause in force right now (for trades, minors and waivers)? */
export function clauseActive(s: Season, p: Player): Clause | undefined {
  const c = p.contract?.clause;
  if (!c) return undefined;
  return c.from === undefined || startYear(s) >= c.from ? c : undefined;
}

// ------------------------------------------------------------------ projection

interface Proj { gp: number; goals: number; assists: number; points: number; pm: number; blocks: number; wins: number; svpct: number; shutouts: number }

/** A rough projection of a player's next season, from last season if he played enough, else from his rating. */
export function project(s: Season, p: Player): Proj {
  const last = s.history[s.history.length - 1];
  const age = p.age >= 35 ? 0.88 : p.age >= 32 ? 0.95 : 1;
  const sk = last?.skaters.find((x) => x.playerId === p.id);
  const gl = last?.goalies.find((x) => x.playerId === p.id);
  const ovr = overall(p);
  const health = (p.lastIrDays ?? 0) >= 60 ? 0.85 : 1;
  if (p.goalie) {
    if (gl && gl.gp >= 15) {
      const k = (Math.min(65, gl.gp * 82 / Math.max(40, gl.gp)) / Math.max(1, gl.gp)) * health;
      return { gp: gl.gp * k, goals: 0, assists: 0, points: 0, pm: 0, blocks: 0, wins: gl.w * k * age, svpct: gl.sa ? (1000 * gl.sv) / gl.sa - (1 - age) * 10 : 900, shutouts: gl.so * k * age };
    }
    const starter = ovr >= 55 ? 1 : 0.5;
    return { gp: 55 * starter * health, goals: 0, assists: 0, points: 0, pm: 0, blocks: 0, wins: 28 * starter * (0.7 + (ovr - 45) / 50), svpct: 895 + (ovr - 50) * 0.8, shutouts: 2.5 * starter };
  }
  if (sk && sk.gp >= 20) {
    const k = (82 / Math.max(sk.gp, 50)) * health * age;
    const gp = Math.min(82, sk.gp * 82 / Math.max(sk.gp, 60)) * health;
    return { gp, goals: sk.g * k, assists: sk.a * k, points: sk.pts * k, pm: sk.pm * k, blocks: sk.blocks * k, wins: 0, svpct: 0, shutouts: 0 };
  }
  const d = p.position === "D";
  const pts = Math.max(2, (ovr - 32) * (d ? 1.1 : 1.6)) * age;
  return { gp: 72 * health, goals: pts * (d ? 0.22 : 0.42), assists: pts * (d ? 0.78 : 0.58), points: pts, pm: (ovr - 50) / 2, blocks: d ? 100 : 30, wins: 0, svpct: 0, shutouts: 0 };
}

/** Chance he reaches a bonus target, from the projection (logistic around it). */
export function bonusChance(s: Season, p: Player, b: Bonus, teamId?: string): number {
  if (b.kind === "cup") {
    const t = teamId ? s.teams.find((x) => x.id === teamId) : undefined;
    const strength = t ? t.players.reduce((a, x) => a + overall(x), 0) / Math.max(1, t.players.length) : 50;
    return Math.min(0.3, Math.max(0.01, 0.03 + (strength - 50) * 0.012));
  }
  if (b.kind === "award") return Math.min(0.5, Math.max(0.005, Math.exp((overall(p) - 74) / 4) * 0.12));
  const pr = project(s, p)[b.kind as keyof Proj];
  const spread = b.kind === "svpct" ? 6 : b.kind === "pm" ? 8 : 0.2 * Math.abs(b.target) + 2;
  return 1 / (1 + Math.exp(-(pr - b.target) / spread));
}

export function expectedBonus(s: Season, p: Player, bonuses: Bonus[], teamId?: string) {
  return bonuses.reduce((a, b) => a + b.amount * bonusChance(s, p, b, teamId), 0);
}

/** Salary a player gives up for bonuses (risk-discounted) and a clause. */
export function concessions(s: Season, p: Player, ask: number, bonuses: Bonus[], clause: ClauseKind | null, teamId?: string, years = 1) {
  // a clause that only starts in his UFA years is worth proportionally less
  const share = clause ? Math.max(0, years - yearsToUfa(s, p)) / Math.max(1, years) : 0;
  return 0.85 * expectedBonus(s, p, bonuses, teamId) + (clause ? CLAUSE_VALUE[clause] * ask * share : 0);
}

// -------------------------------------------------------------- AI contract terms

/** The clause an AI team would give a player, by quality and term (over half of eligible veterans have one). */
export function aiClause(s: Season, p: Player, years: number, teamIds: string[], salt = 0): Clause | undefined {
  const from = clauseStart(s, p, years);
  if (from === null || years < 2) return undefined;
  const ovr = overall(p);
  // young players only get one on long deals that buy UFA years, and only if they're good
  if (from > startYear(s) && ovr < 62) return undefined;
  const chance = Math.min(0.92, Math.max(0, (ovr - 43) / 15)) * (years >= 4 ? 1 : years === 3 ? 0.8 : 0.45);
  const r = hash01(`${p.id}:${s.year}:${salt}:cl`);
  if (r >= chance) return undefined;
  const kind: ClauseKind = ovr >= 68 && years >= 4 ? "NMC" : ovr >= 62 ? "NTC" : "MNTC";
  const extra = from > startYear(s) ? { from } : {};
  return kind === "MNTC" ? { kind, list: pickList(p, teamIds, s.year), ...extra } : { kind, ...extra };
}

/** A modified NTC's list: the teams he'd refuse (chosen at signing). */
export function pickList(p: Player, teamIds: string[], year: number) {
  return [...teamIds].sort((a, b) => hash01(`${p.id}:${year}:${a}`) - hash01(`${p.id}:${year}:${b}`)).slice(0, MNTC_TEAMS);
}

/** Games-played bonuses AI teams give 35+ veterans, lowering the cap hit by about their expected value. */
export function aiVeteranBonuses(s: Season, p: Player, salary: number): { salary: number; bonuses?: Bonus[] } {
  if (p.age < 35 || salary < 1.2) return { salary };
  const amt = Math.round(Math.min(2.5, salary * 0.35) * 20) / 20;
  const bonuses: Bonus[] = p.goalie
    ? [{ kind: "gp", target: 20, amount: amt / 2 }, { kind: "wins", target: 15, amount: amt / 2 }]
    : [{ kind: "gp", target: 30, amount: amt / 2 }, { kind: "gp", target: 55, amount: amt / 2 }];
  const ev = expectedBonus(s, p, bonuses);
  const { min } = capFor(s.year + 1);
  return { salary: Math.max(min, Math.round((salary - ev * 0.85) * 20) / 20), bonuses };
}

/** Entry-level contract, with Schedule A/B bonuses by draft position (top picks get the max). */
export function makeElc(s: Season, p: Player, year: number): Contract {
  const c: Contract = { salary: capFor(year).elc, years: elcYears(p.age), elc: true };
  const pick = p.draft ? (p.draft.round - 1) * 32 + p.draft.pick : 999;
  const a = pick <= 15 ? SCHEDULE_A_MAX : pick <= 32 ? 0.425 : pick <= 64 ? 0.2125 : 0;
  if (a > 0) {
    const each = a / 4;
    c.bonuses = p.goalie
      ? [{ kind: "gp", target: 25, amount: each }, { kind: "wins", target: 15, amount: each }, { kind: "svpct", target: 910, amount: each }, { kind: "shutouts", target: 3, amount: each }]
      : [{ kind: "goals", target: p.position === "D" ? 10 : 20, amount: each }, { kind: "assists", target: p.position === "D" ? 25 : 35, amount: each },
        { kind: "points", target: p.position === "D" ? 40 : 60, amount: each }, { kind: "gp", target: 42, amount: each }];
    if (pick <= 5) c.bonuses.push({ kind: "award", target: 1, amount: SCHEDULE_B_MAX });
  }
  if (p.signedYear === undefined) { p.signedAge = p.age; p.signedYear = year; }
  return c;
}

// ----------------------------------------------------------- end-of-season payout

export interface BonusPayout { playerId: string; name: string; teamId: string; earned: number; items: string[] }

/** What a player earned from his bonuses this season. */
export function earnedBonuses(s: Season, p: Player, teamId: string, champion?: string): BonusPayout | null {
  const bs = p.contract?.bonuses;
  if (!bs?.length) return null;
  const last = s.history[s.history.length - 1];
  const sk = last?.skaters.find((x) => x.playerId === p.id);
  const gl = last?.goalies.find((x) => x.playerId === p.id);
  const val: Record<string, number> = {
    goals: sk?.g ?? 0, assists: sk?.a ?? 0, points: sk?.pts ?? 0, gp: sk?.gp ?? gl?.gp ?? 0, pm: sk?.pm ?? -99, blocks: sk?.blocks ?? 0,
    wins: gl?.w ?? 0, svpct: gl && gl.sa > 0 && gl.gp >= 25 ? (1000 * gl.sv) / gl.sa : 0, shutouts: gl?.so ?? 0,
  };
  let earned = 0; const items: string[] = [];
  for (const b of bs) {
    const hit = b.kind === "cup" ? champion === teamId
      : b.kind === "award" ? (last?.awards ?? []).some((a) => a.playerId === p.id && MAJOR_AWARDS.includes(a.award))
      : (val[b.kind] ?? 0) >= b.target;
    if (hit) { earned += b.amount; items.push(bonusText(b)); }
  }
  return earned > 0 ? { playerId: p.id, name: p.name, teamId, earned: Math.round(earned * 10000) / 10000, items } : null;
}

export const bonusText = (b: Bonus) =>
  `${b.kind === "cup" || b.kind === "award" ? BONUS_LABEL[b.kind] : `${b.kind === "svpct" ? `.${b.target}` : b.target}${b.kind === "pm" ? "+" : ""} ${BONUS_LABEL[b.kind].replace(" (×1000)", "").toLowerCase()}`}: $${fmtK(b.amount)}`;
export const fmtK = (m: number) => (m < 1 ? `${Math.round(m * 1000 * 10) / 10}k` : `${m.toFixed(2)}M`);

/**
 * At season's end: earned bonuses are added to each team's cap hit; anything over the
 * ceiling becomes next season's bonus overage (a one-year dead-cap charge).
 */
export function settleBonuses(s: Season, payroll: (t: Team) => number) {
  const last = s.history[s.history.length - 1];
  const { ceiling } = capFor(s.year);
  const out: { teamId: string; earned: number; overage: number; payouts: BonusPayout[] }[] = [];
  for (const t of s.teams) {
    const payouts = [...t.players, ...(t.reserves ?? [])].map((p) => earnedBonuses(s, p, t.id, last?.champion)).filter((x): x is BonusPayout => !!x);
    for (const x of payouts) {
      const p = [...t.players, ...(t.reserves ?? [])].find((q) => q.id === x.playerId)!;
      p.contract!.earned = x.earned;
      p.careerBonuses = Math.round(((p.careerBonuses ?? 0) + x.earned) * 10000) / 10000;
    }
    const earned = payouts.reduce((a, x) => a + x.earned, 0);
    // only bonuses paid to players on the NHL roster count; the final cap hit is the roster payroll
    const overage = Math.max(0, Math.round(Math.min(earned, payroll(t) + earned - ceiling) * 1000) / 1000);
    if (overage > 0) (t.deadCap ??= []).push({ playerName: "Bonus overage", amount: overage, years: 2 });
    out.push({ teamId: t.id, earned, overage, payouts });
  }
  return out;
}

/** Will he agree to a trade to this team? Deterministic for a given week so asking again doesn't re-roll. */
export function consentsToTrade(s: Season, p: Player, fromTeamId: string, toTeamId: string, contender: (id: string) => boolean): boolean {
  const c = clauseActive(s, p);
  if (!c) return true;
  if (c.kind === "MNTC" && !(c.list ?? []).includes(toTeamId)) return true;
  let chance = c.kind === "MNTC" ? 0.45 : 0.3;
  if (contender(toTeamId)) chance += 0.3;
  if (contender(fromTeamId)) chance -= 0.15;
  if (p.age >= 33) chance += 0.1;
  if (c.kind === "NMC") chance -= 0.1;
  return hash01(`${p.id}:${toTeamId}:${s.year}:${Math.floor(s.currentDay / 7)}:waive`) < chance;
}

export const clauseText = (c?: Clause) =>
  (c ? `${c.kind === "MNTC" ? `M-NTC (${c.list?.length ?? MNTC_TEAMS}-team list)` : c.kind}${c.from ? ` from ${c.from - 1}-${String(c.from).slice(2)}` : ""}` : "");
