// Season layer: schedule, results, standings and stat aggregation.
// Pure data in / data out so it can be saved as JSON and shared by CLI + web.

import { Rng } from "./rng.js";
import { simulateGame } from "./gameSim.js";
import { generateLeague } from "./generate.js";
import type { GameEvent, GameResult, Team, TeamBox } from "./types.js";

export interface ScheduledGame { id: string; day: number; home: string; away: string }

/** A finished game, trimmed for storage (only scoring/penalty/shootout events kept). */
export interface StoredGame {
  id: string; day: number;
  home: TeamBox; away: TeamBox;
  winner: string; decidedIn: GameResult["decidedIn"];
  events: GameEvent[];
}

export interface Season {
  version: 1;
  seed: number;
  year: number;
  teams: Team[];
  userTeamId: string;
  schedule: ScheduledGame[];
  dayCount: number;
  currentDay: number; // next day to be played (0-based)
  results: Record<string, StoredGame>;
}

export const GAMES_PER_TEAM = 82;

export function newSeason(seed: number, userTeamId?: string, year = 2027): Season {
  const teams = generateLeague(seed);
  const schedule = buildSchedule(teams, new Rng(seed + 1));
  const dayCount = Math.max(...schedule.map((g) => g.day)) + 1;
  return {
    version: 1, seed, year, teams,
    userTeamId: userTeamId ?? teams[0]!.id,
    schedule, dayCount, currentDay: 0, results: {},
  };
}

/** Balanced home/away schedule, packed into days where nobody plays twice. */
export function buildSchedule(teams: Team[], rng: Rng): ScheduledGame[] {
  const pairs: [string, string][] = [];
  for (let round = 0; round < 6; round++)
    for (let i = 0; i < teams.length; i++)
      for (let j = i + 1; j < teams.length; j++)
        pairs.push(round % 2 ? [teams[i]!.id, teams[j]!.id] : [teams[j]!.id, teams[i]!.id]);
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [pairs[i], pairs[j]] = [pairs[j]!, pairs[i]!];
  }
  const count = new Map(teams.map((t) => [t.id, 0]));
  const take = ([h, a]: [string, string]) => {
    if (count.get(h)! >= GAMES_PER_TEAM || count.get(a)! >= GAMES_PER_TEAM) return false;
    count.set(h, count.get(h)! + 1); count.set(a, count.get(a)! + 1);
    return true;
  };
  const kept = pairs.filter(take);
  // greedy trimming can leave a few teams short of 82: pair short teams up,
  // or give a lone short team two games carved out of one between full teams
  const add = (h: string, a: string) => { kept.push([h, a]); count.set(h, count.get(h)! + 1); count.set(a, count.get(a)! + 1); };
  for (let guard = 0; guard < 500; guard++) {
    const short = teams.map((t) => t.id).filter((id) => count.get(id)! < GAMES_PER_TEAM);
    if (!short.length) break;
    const x = short[0]!;
    if (short.length >= 2) { add(x, short[1]!); continue; }
    const idx = kept.findIndex(([h, a]) => h !== x && a !== x);
    const [h, a] = kept.splice(idx, 1)[0]!;
    count.set(h, count.get(h)! - 1); count.set(a, count.get(a)! - 1);
    add(x, h); add(a, x);
  }

  // pack into days: each game goes on the first day where neither team plays
  // and that is not right after a day both played back-to-back too often (kept simple)
  const busy: Set<string>[] = [];
  const out: ScheduledGame[] = [];
  kept.forEach(([home, away], n) => {
    let d = 0;
    while (busy[d]?.has(home) || busy[d]?.has(away)) d++;
    (busy[d] ??= new Set()).add(home).add(away);
    out.push({ id: `g${n + 1}`, day: d, home, away });
  });
  return out.sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
}

const KEEP_EVENTS = new Set(["goal", "penalty", "shootout", "period_end"]);

/** Simulate every game on the current day. Returns the stored results. */
export function simDay(season: Season): StoredGame[] {
  if (season.currentDay >= season.dayCount) return [];
  const teams = new Map(season.teams.map((t) => [t.id, t]));
  const played: StoredGame[] = [];
  for (const g of season.schedule.filter((x) => x.day === season.currentDay)) {
    if (season.results[g.id]) continue;
    const seed = (season.seed * 1_000_003 + Number(g.id.slice(1)) * 7919) >>> 0;
    const r = simulateGame(teams.get(g.home)!, teams.get(g.away)!, { seed });
    const stored: StoredGame = {
      id: g.id, day: g.day, home: r.home, away: r.away, winner: r.winner, decidedIn: r.decidedIn,
      events: r.events.filter((e) => KEEP_EVENTS.has(e.type)),
    };
    season.results[g.id] = stored;
    played.push(stored);
  }
  season.currentDay++;
  return played;
}

export const seasonDone = (s: Season) => s.currentDay >= s.dayCount;

// ------------------------------------------------------------- aggregation

export interface StandingRow {
  team: Team; gp: number; w: number; l: number; otl: number; pts: number;
  gf: number; ga: number; sf: number; sa: number; ppg: number; ppo: number; pkga: number; pko: number;
  rw: number; streak: string; last10: string;
}

export function standings(season: Season): StandingRow[] {
  const rows = new Map<string, StandingRow & { log: ("W" | "L" | "O")[] }>(
    season.teams.map((t) => [t.id, {
      team: t, gp: 0, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0, sf: 0, sa: 0,
      ppg: 0, ppo: 0, pkga: 0, pko: 0, rw: 0, streak: "-", last10: "-", log: [],
    }]),
  );
  const games = Object.values(season.results).sort((a, b) => a.day - b.day);
  for (const g of games) {
    for (const [box, opp] of [[g.home, g.away], [g.away, g.home]] as const) {
      const r = rows.get(box.teamId)!;
      r.gp++; r.gf += box.goals; r.ga += opp.goals; r.sf += box.shots; r.sa += opp.shots;
      r.ppg += box.ppGoals; r.ppo += box.ppOpportunities; r.pkga += opp.ppGoals; r.pko += opp.ppOpportunities;
      if (g.winner === box.teamId) { r.w++; r.pts += 2; r.log.push("W"); if (g.decidedIn === "REG") r.rw++; }
      else if (g.decidedIn === "REG") { r.l++; r.log.push("L"); }
      else { r.otl++; r.pts++; r.log.push("O"); }
    }
  }
  for (const r of rows.values()) {
    const last = r.log.slice(-10);
    if (last.length) r.last10 = `${last.filter((x) => x === "W").length}-${last.filter((x) => x === "L").length}-${last.filter((x) => x === "O").length}`;
    if (r.log.length) {
      const kind = r.log[r.log.length - 1]!;
      let n = 0;
      for (let i = r.log.length - 1; i >= 0 && r.log[i] === kind; i--) n++;
      r.streak = `${kind === "O" ? "OT" : kind}${n}`;
    }
  }
  return [...rows.values()].sort((a, b) =>
    b.pts - a.pts || a.gp - b.gp || b.rw - a.rw || (b.gf - b.ga) - (a.gf - a.ga));
}

export interface SkaterSeason {
  playerId: string; teamId: string; gp: number; g: number; a: number; pts: number;
  pm: number; pim: number; sog: number; ppg: number; toi: number;
}
export interface GoalieSeason {
  playerId: string; teamId: string; gp: number; w: number; l: number; otl: number;
  sa: number; sv: number; ga: number; so: number; toi: number;
}

export function playerStats(season: Season) {
  const sk = new Map<string, SkaterSeason>();
  const gl = new Map<string, GoalieSeason>();
  for (const g of Object.values(season.results)) {
    for (const box of [g.home, g.away]) {
      for (const s of Object.values(box.skaters)) {
        const r = sk.get(s.playerId) ?? { playerId: s.playerId, teamId: box.teamId, gp: 0, g: 0, a: 0, pts: 0, pm: 0, pim: 0, sog: 0, ppg: 0, toi: 0 };
        r.gp++; r.g += s.goals; r.a += s.assists; r.pts += s.goals + s.assists; r.pm += s.plusMinus;
        r.pim += s.pim; r.sog += s.shots; r.ppg += s.ppg; r.toi += s.toi;
        sk.set(s.playerId, r);
      }
      // goalie of record = the one with the most ice time
      const goalies = Object.values(box.goalies).filter((x) => x.toi > 0);
      const main = goalies.sort((a, b) => b.toi - a.toi)[0];
      for (const x of goalies) {
        const r = gl.get(x.playerId) ?? { playerId: x.playerId, teamId: box.teamId, gp: 0, w: 0, l: 0, otl: 0, sa: 0, sv: 0, ga: 0, so: 0, toi: 0 };
        r.gp++; r.sa += x.shotsAgainst; r.sv += x.saves; r.ga += x.goalsAgainst; r.toi += x.toi;
        if (x === main) {
          if (g.winner === box.teamId) r.w++; else if (g.decidedIn === "REG") r.l++; else r.otl++;
          if (x.goalsAgainst === 0 && x.toi >= 3600) r.so++;
        }
        gl.set(x.playerId, r);
      }
    }
  }
  return { skaters: sk, goalies: gl };
}
