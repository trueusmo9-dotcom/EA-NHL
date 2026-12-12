// Real NHL league: builds a Season from the data files made by scripts/build_real_league.py
// (teams, players, ratings, contracts) and scripts/build_history.py (every NHL season since
// 1917-18 as season archives).

import type { Player, Position, SkaterRatings, GoalieRatings, Team } from "./types.js";
import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import { autoLineup } from "./generate.js";
import { makeTeamStaff, makeStaffPool } from "./staff.js";
import { askingSalary, leagueAverages, type Market } from "./players.js";
import { capFor, REAL_CAPS, useCapTable, DEFAULT_LEAGUE_SETTINGS, type CapTable, type LeagueSettings } from "./league.js";
import { aiClause, makeElc } from "./clauses.js";
import { resetRatingPot } from "./potentials.js";
import { computeMarket, initialFame, updateFame } from "./market.js";
import { buildSchedule, TRADE_DEADLINE_DAY, type Season, type SeasonArchive } from "./season.js";
import { ensureDressable, trimActive } from "./offseason.js";
import { GAMES, startLeagueSeason } from "./leagues.js";

export interface RealPlayer {
  id: string; name: string; pos: Position; age: number; birth?: string;
  team: string | null; slot: "active" | "minors" | "prospect" | "fa";
  ratings: Record<string, number>; potential: number;
  tend?: { shoot: number; pass: number; block: number; defense: number };
  contract?: { salary: number; years: number; elc?: boolean; next?: { salary: number; years: number } };
  draft?: { year: number; round: number; pick: number; teamId: string };
}
export interface RealLeagueData {
  year: number;
  teams: { id: string; abbrev: string; name: string; conference: string; division: string }[];
  players: RealPlayer[];
}
export interface RealLeaguesData {
  leagues: { id: string; name: string; short: string; level: "sim" | "lite"; country: string; teams: { id: string; name: string; abbrev: string; division?: string; affiliate?: string }[] }[];
  strength: Record<string, { mean: number; sd: number }>;
  players: {
    id: string; name?: string; pos?: Position; age?: number; birth?: string; league: string; team: string;
    ratings?: Record<string, number>; potential?: number; link?: string; keepNhl?: boolean; nat?: string;
    rights?: { teamId: string; year: number; round: number; pick: number };
    stat?: { gp: number; g?: number; a?: number; pts?: number; pim?: number; pm?: number; sog?: number; sa?: number; ga?: number; mins?: number };
  }[];
}
export interface RealHistoryData {
  seasons: SeasonArchive[];
  /** Defunct and relocated franchises that appear in history. */
  teams: Record<string, { name: string; abbrev: string }>;
}

function toPlayer(r: RealPlayer): Player {
  const p: Player = { id: r.id, name: r.name, position: r.pos, age: r.age, potential: r.potential };
  if (r.pos === "G") p.goalie = r.ratings as unknown as GoalieRatings;
  else p.skater = r.ratings as unknown as SkaterRatings;
  if (r.tend) p.tend = { ...r.tend };
  if (r.draft) p.draft = { year: r.draft.year, round: r.draft.round, pick: r.draft.pick, teamId: r.draft.teamId };
  // first NHL contract (for waiver exemption): the year after he was drafted, else age 20
  const signedAge = r.draft ? Math.min(r.age, Math.max(18, r.age - Math.max(0, 2027 - (r.draft.year + 1)))) : Math.min(r.age, 20);
  p.signedAge = signedAge;
  p.signedYear = 2027 - (r.age - signedAge);
  resetRatingPot(p);
  return p;
}

/** The current NHL as a new league, with real history behind it. */
export function newRealSeason(data: RealLeagueData, history: RealHistoryData, userTeamId?: string,
  settings: LeagueSettings = DEFAULT_LEAGUE_SETTINGS, seed = Math.floor(Math.random() * 1e9), leagues?: RealLeaguesData): Season {
  const year = data.year;
  const rng = new Rng(seed + 7);
  const caps: CapTable = { ...REAL_CAPS };
  useCapTable(caps);

  const teams: Team[] = data.teams.map((t) => ({
    id: t.id, name: t.name, abbrev: t.abbrev, conference: t.conference, division: t.division,
    players: [], reserves: [], lineup: undefined as unknown as Team["lineup"], staff: makeTeamStaff(rng, t.id), picks: [],
  }));
  const byId = new Map(teams.map((t) => [t.id, t]));
  const freeAgents: Player[] = [];
  const unsignedActive: Player[] = [];
  for (const r of data.players) {
    const p = toPlayer(r);
    if (r.birth) p.birth = r.birth.slice(0, 10);
    if (r.contract && r.slot !== "fa") {
      p.contract = { salary: r.contract.salary, years: r.contract.years };
      if (r.contract.elc) {
        // keep the real cap hit and term, add the entry-level bonuses a pick in his slot gets
        const elc = makeElc({ year: year - 1, phase: "regular", history: [] } as unknown as Season, p, year);
        p.contract = { salary: r.contract.salary, years: r.contract.years, elc: true, ...(elc.bonuses ? { bonuses: elc.bonuses } : {}) };
      }
      if (r.contract.next) p.contract.next = { salary: r.contract.next.salary, years: r.contract.next.years };
    }
    const t = r.team ? byId.get(r.team) : undefined;
    if (r.slot === "fa" || !t) { freeAgents.push(p); continue; }
    if (r.slot === "active") { t.players.push(p); if (!p.contract) unsignedActive.push(p); }
    else t.reserves!.push(p);   // minors (signed) and prospects (unsigned rights)
  }

  // asking prices calibrated to the real contracts: same curve the game uses, scaled to match
  const ref = leagueAverages(teams);
  const { min } = capFor(year);
  let realExcess = 0, modelExcess = 0;
  for (const t of teams) for (const p of t.players) {
    if (!p.contract || p.contract.elc) continue;
    realExcess += Math.max(0, p.contract.salary - min);
    modelExcess += Math.max(0, askingSalary(p, year, { scale: 1, ref }) - min);
  }
  const market: Market = { scale: modelExcess > 0 ? realExcess / modelExcess : 1, ref };
  for (const p of unsignedActive) p.contract = { salary: askingSalary(p, year, market), years: 1 };
  for (const p of freeAgents) p.contract = { salary: askingSalary(p, year, market), years: 1 };

  const schedule = buildSchedule(teams, new Rng(seed + 1), `${year}-`);
  const season: Season = {
    version: 5, seed, year, teams,
    userTeamId: userTeamId && byId.has(userTeamId) ? userTeamId : "tor",
    schedule, dayCount: Math.max(...schedule.map((g) => g.day)) + 1,
    currentDay: 0, phase: "regular", results: {}, injuries: {}, goalieLastDay: {},
    playoffs: [], callups: 0,
    history: history.seasons, gameRecords: {}, freeAgents, retired: [], news: [],
    staffPool: makeStaffPool(rng, year), tradeDeadlineDay: TRADE_DEADLINE_DAY, games84: true, nextId: 1,
    ratingTargets: ref,
    market,
    settings: { ...settings },
    caps,
    ltir: {},
    oldTeams: history.teams,
    real: true,
  };

  for (const t of teams) {
    trimActive(t);
    ensureDressable(season, t);
    t.lineup = autoLineup(t.players);
    for (let y = year; y < year + 3; y++) for (let r = 1; r <= 7; r++) t.picks!.push({ year: y, round: r, originalTeamId: t.id });
    for (const p of t.players) {
      if (!p.contract || p.contract.elc) continue;
      const cl = aiClause(season, p, p.contract.years + 2, teams.map((x) => x.id).filter((id) => id !== t.id), 7);
      if (cl) p.contract.clause = cl;
    }
  }
  if (leagues) addLeagues(season, leagues);
  season.ratingTargets = leagueAverages(teams);
  initialFame([...teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]), ...freeAgents]);
  updateFame(season);   // last real season's performance and trophies
  computeMarket(season);
  return season;
}

/** Junior, college, AHL and European leagues: clubs, rosters, NHL teams' prospects placed with their clubs. */
function addLeagues(s: Season, data: RealLeaguesData) {
  s.leagues = {};
  for (const l of data.leagues) {
    s.leagues[l.id] = {
      id: l.id, name: l.name, short: l.short, level: l.level, country: l.country,
      strength: data.strength[l.id] ?? { mean: 40, sd: 6 }, teams: l.teams.map((t) => ({ ...t })),
      gamesPerTeam: GAMES[l.id] ?? 60, schedule: [], results: {}, skaters: {}, goalies: {}, history: [],
    };
  }
  const nhlPlayers = new Map<string, Player>();
  for (const t of s.teams) for (const p of [...t.players, ...(t.reserves ?? [])]) nhlPlayers.set(p.id, p);
  const fa = new Map(s.freeAgents.map((p) => [p.id, p]));
  s.pool = [];
  for (const r of data.players) {
    const lid = r.league;
    if (!s.leagues[lid]) continue;
    if (r.link) {
      const p = nhlPlayers.get(r.link) ?? fa.get(r.link);
      if (!p) continue;
      if (!r.keepNhl && r.ratings) {
        // no NHL sample: rate him from this league instead (keep the better ceiling)
        // no NHL sample: blend the draft-slot ceiling with how he's played since
        const pot = Math.round(((p.potential ?? r.potential ?? 0) + (r.potential ?? p.potential ?? 0)) / 2);
        if (p.goalie) p.goalie = r.ratings as unknown as GoalieRatings; else p.skater = { ...p.skater!, ...(r.ratings as unknown as SkaterRatings) };
        p.potential = pot;
        resetRatingPot(p);
      }
      if (r.birth && !p.birth) p.birth = r.birth;
      if (fa.has(p.id)) { s.freeAgents = s.freeAgents.filter((x) => x.id !== p.id); p.contract = undefined; s.pool.push(p); }
      // only players in the minors (or with rights only) play for a club
      if (s.freeAgents.includes(p)) continue;
      if (!s.teams.some((t) => t.players.includes(p))) p.club = { league: lid, team: r.team };
      continue;
    }
    if (!r.ratings || !r.pos || !r.name || (r.pos === "G" && !r.ratings.goaltending)) continue;
    const p: Player = { id: r.id, name: r.name, position: r.pos, age: r.age ?? 22, potential: r.potential };
    if (r.pos === "G") p.goalie = r.ratings as unknown as GoalieRatings; else p.skater = r.ratings as unknown as SkaterRatings;
    if (r.birth) p.birth = r.birth;
    p.club = { league: lid, team: r.team };
    resetRatingPot(p);
    const owner = r.rights && s.teams.find((t) => t.id === r.rights!.teamId);
    if (owner) {
      // drafted, unsigned: his NHL team holds his rights while he plays for his club
      p.draft = { year: r.rights!.year, round: r.rights!.round, pick: r.rights!.pick, teamId: owner.id };
      (owner.reserves ??= []).push(p);
      continue;
    }
    s.pool.push(p);
  }
  startLeagueSeason(s);
}

/** Overall for display in reports (re-exported for scripts). */
export const realOverall = overall;
