// Season layer: schedule, day-by-day sim, injuries, goalie rotation, playoffs,
// standings and stat totals. Pure data in / data out, so a Season is plain JSON
// that the web app can save and the CLI can drive.

import { updateForm } from "./form.js";
import { applyTuning } from "./tuning.js";
import { Rng } from "./rng.js";
import { simulateGame } from "./gameSim.js";
import { autoLineup, generateLeague, makePlayer, repairLineup } from "./generate.js";
import { assignInitialContracts, askingSalary, capFor, leagueAverages, type Market } from "./players.js";
import { makeStaffPool } from "./staff.js";
import { DEFAULT_LEAGUE_SETTINGS, REAL_CAPS, useCapTable, type CapTable, type LeagueSettings } from "./league.js";
import { updateGameRecords, type GameRecord } from "./records.js";
import { computeAwards } from "./awards.js";
import { overall } from "./ratings.js";
import { elcYears } from "./rules.js";
import { aiClause, clauseActive, makeElc } from "./clauses.js";
import { computeMarket, initialFame } from "./market.js";
import type { DraftPick, GameEvent, GameResult, Player, Position, Staff, Team, TeamBox } from "./types.js";

// ------------------------------------------------------------------- types

export interface ScheduledGame { id: string; day: number; home: string; away: string }

/** A finished game, trimmed for storage (only scoring/penalty/shootout events kept). */
export interface StoredGame {
  id: string; day: number; playoff?: boolean; seriesId?: string;
  home: TeamBox; away: TeamBox;
  winner: string; decidedIn: GameResult["decidedIn"];
  events: GameEvent[];
}

export interface Injury { playerId: string; teamId: string; kind: string; daysLeft: number; total: number }

export interface Series {
  id: string; round: number; conference: string; // "Final" for the last round
  high: string; low: string; // high = home-ice team
  highSeed: string; lowSeed: string; // labels like "M1", "WC2"
  highWins: number; lowWins: number;
  games: string[]; winner?: string;
}

export type Phase = "regular" | "playoffs" | "done" | "draft" | "resign" | "freeagency" | "preseason";

export interface Award { award: string; playerId?: string; teamId: string; name: string; value: string }

/** A finished season, kept forever (box scores are not; see the store). */
export interface SeasonArchive {
  year: number;
  /** An imported real NHL season (not simulated). */
  real?: boolean;
  champion: string; finalist: string;
  standings: { teamId: string; name: string; abbrev: string; gp: number; w: number; l: number; otl: number; pts: number; gf: number; ga: number; result: string }[];
  awards: Award[];
  skaters: ArchivedSkater[];
  goalies: ArchivedGoalie[];
}
export interface ArchivedSkater {
  playerId: string; name: string; pos: Position; teamId: string; age: number;
  gp: number; g: number; a: number; pts: number; pm: number; pim: number; sog: number; ppg: number; shg: number; gwg: number;
  hits: number; blocks: number; toi: number;
  /** Offensive and defensive value (see market.ts). */
  off?: number; def?: number;
  po?: { gp: number; g: number; a: number; pts: number };
}
export interface ArchivedGoalie {
  playerId: string; name: string; teamId: string; age: number;
  gp: number; gs: number; w: number; l: number; otl: number; sa: number; sv: number; ga: number; so: number; toi: number;
  xga?: number; gsax?: number;
  po?: { gp: number; w: number; sa: number; sv: number; ga: number; so: number };
}

export interface DraftSlot { pick: number; round: number; teamId: string; originalTeamId: string; playerId?: string }
export interface DraftState {
  year: number;
  order: DraftSlot[];
  current: number;          // index into order of the next pick
  prospects: Player[];      // undrafted players in this class
  lottery: { teamId: string; from: number; to: number }[];
}

export interface OfferSheet { playerId: string; fromTeamId: string; teamId: string; salary: number; years: number; comp: { round: number; count: number }[] }
export interface TradeOffer {
  id: string; teamId: string;
  /** What they send you / what they want from you. */
  give: ({ kind: "player"; id: string } | { kind: "pick"; pick: DraftPick })[];
  get: ({ kind: "player"; id: string } | { kind: "pick"; pick: DraftPick })[];
  expires: number; note: string;
}

export interface NewsItem { year: number; day: number; text: string; teamId?: string; off?: boolean; kind?: "trade" | "signing" | "record" | "award" | "injury" | "draft" | "retire" | "staff" }

export interface Season {
  version: 5;
  seed: number;
  year: number;
  teams: Team[];
  userTeamId: string;
  schedule: ScheduledGame[];
  dayCount: number;   // regular-season days
  currentDay: number; // next day to be played (0-based, keeps counting through playoffs)
  phase: Phase;
  results: Record<string, StoredGame>;
  injuries: Record<string, Injury>;
  /** Day each goalie last played, for back-to-back rotation. */
  goalieLastDay: Record<string, number>;
  playoffs: Series[][];
  champion?: string;
  callups: number;
  /** Past seasons (persisted in their own store, loaded into memory). */
  history: SeasonArchive[];
  /** Top-10 single-game record lists, all-time. */
  gameRecords: Record<string, GameRecord[]>;
  freeAgents: Player[];
  retired: Player[];
  news: NewsItem[];
  staffPool: Staff[];
  awards?: Award[];
  draft?: DraftState;
  /** Training-camp rating changes, shown during the preseason. */
  camp?: { playerId: string; name: string; teamId: string; delta: number; ovr: number }[];
  /** Restricted free agents this off-season: whose rights, qualifying offer, and whether it was extended. */
  rfa?: Record<string, { teamId: string; qo: number; qualified: boolean }>;
  /** Contract talks: lowball count by "team:player:phase". */
  talks?: Record<string, number>;
  /** Offer sheets signed by your RFAs, waiting for you to match or take the picks. */
  offerSheets?: OfferSheet[];
  /** Trade offers AI GMs have sent you. */
  offers?: TradeOffer[];
  /** Days each player has spent injured this season. */
  irDays?: Record<string, number>;
  /** Bonuses paid at the end of last season, by team. */
  bonusReport?: { teamId: string; earned: number; overage: number; payouts: { playerId: string; name: string; teamId: string; earned: number; items: string[] }[] }[];
  /** Long-term injury relief in use, by player. */
  ltir: Record<string, { teamId: string; relief: number; full: boolean; healed?: boolean }>;
  /** Other leagues (AHL, CHL, NCAA, USHL, Europe). */
  leagues?: Record<string, import("./leagues.js").LeagueState>;
  /** Players in those leagues who don't belong to an NHL team. */
  pool?: Player[];
  /** Defunct or relocated franchises that appear in imported history (id -> name, abbreviation). */
  oldTeams?: Record<string, { name: string; abbrev: string }>;
  /** Started from the real NHL. */
  real?: boolean;
  /** Save-slot id (older saves use the seed). */
  saveId?: string;
  /** Main-menu database edits this save has received (managed by the web app). */
  dbApplied?: Record<string, unknown>;
  dbTeams?: Record<string, { name: string; abbrev: string }>;
  /** The sliders. */
  settings: LeagueSettings;
  /** Salary cap by season end-year (real for 2026-27 and 2027-28, drawn each off-season after). */
  caps: CapTable;
  /** League-average overall (active skaters, active goalies) at creation; development is re-centred on these each summer. */
  ratingTargets: { skater: number; goalie: number; skaterSd: number; goalieSd: number };
  /** Salary pricing calibrated to the founding league's payrolls; every contract uses it. */
  market: Market;
  /** Rating drift removed at the last training camp (diagnostics). */
  drift?: { skater: number; goalie: number };
  /** Last day trades are allowed in the regular season. */
  tradeDeadlineDay: number;
  /** false for leagues created on the old 82-game calendar (they switch at their next season). */
  games84?: boolean;
  nextId: number;
}

/** First season of a new league (the league's first year ends in `year`). */
export const FIRST_YEAR = 2027;

export const GAMES_PER_TEAM = 84;
/** About the first Friday of March. */
export const TRADE_DEADLINE_DAY = 157;
export const REGULAR_SEASON_DAYS = 194; // Sept. 29 to April 10 (2026 CBA calendar)
export const ROUND_NAMES = ["First round", "Second round", "Conference final", "Final"];

// ------------------------------------------------------------------- setup

export function newSeason(seed: number, userTeamId?: string, year = FIRST_YEAR, settings: LeagueSettings = DEFAULT_LEAGUE_SETTINGS): Season {
  const rng = new Rng(seed + 7);
  const caps: CapTable = { ...REAL_CAPS };
  useCapTable(caps);
  const teams = generateLeague(seed);
  const market = assignInitialContracts(teams, year, rng);
  for (const t of teams) {
    // NHL limit is 23 active: the weakest extra forward starts in the minors
    while (t.players.length > 23) {
      const f = t.players.filter((p) => p.skater && p.position !== "D").sort((a, b) => overall(a) - overall(b))[0]!;
      t.players.splice(t.players.indexOf(f), 1);
      (t.reserves ??= []).push(f);
    }
    for (const p of t.reserves ?? []) p.contract ??= { salary: 0.85, years: rng.int(1, 2), elc: p.age <= 22 };
    t.picks = [];
    for (let y = year; y < year + 3; y++) for (let r = 1; r <= 7; r++) t.picks.push({ year: y, round: r, originalTeamId: t.id });
  }
  // a pool of unsigned veterans and depth players
  const freeAgents: Player[] = [];
  let n = 0;
  const positions: Position[] = ["C", "LW", "RW", "D", "D", "G"];
  for (let i = 0; i < 48; i++) {
    const p = makePlayer(rng, positions[i % positions.length]!, 40 + rng.normal(0, 6), `fa${++n}`, rng.int(22, 35));
    p.contract = { salary: askingSalary(p, year, market), years: 1 };
    freeAgents.push(p);
  }
  // when each founding player signed his first NHL contract (for waiver exemption)
  for (const p of [...teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]), ...freeAgents]) {
    p.signedAge = Math.min(p.age, Math.max(18, p.age - rng.int(0, 2) - Math.max(0, p.age - 21)));
    p.signedYear = year - (p.age - p.signedAge);
  }
  initialFame([...teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]), ...freeAgents]);
  const schedule = buildSchedule(teams, new Rng(seed + 1), `${year}-`);
  const season: Season = {
    version: 5, seed, year, teams,
    userTeamId: userTeamId ?? teams[0]!.id,
    schedule, dayCount: Math.max(...schedule.map((g) => g.day)) + 1,
    currentDay: 0, phase: "regular", results: {}, injuries: {}, goalieLastDay: {},
    playoffs: [], callups: 0,
    history: [], gameRecords: {}, freeAgents, retired: [], news: [],
    staffPool: makeStaffPool(rng, year), tradeDeadlineDay: TRADE_DEADLINE_DAY, games84: true, nextId: 1,
    ratingTargets: leagueAverages(teams),
    market,
    settings: { ...settings },
    caps,
    ltir: {},
  };
  // veterans' existing deals: movement clauses for many of the established players
  for (const t of teams) for (const p of t.players) {
    if (!p.contract || p.contract.elc) continue;
    const cl = aiClause(season, p, p.contract.years + 2, teams.map((x) => x.id).filter((id) => id !== t.id), 7);
    if (cl) p.contract.clause = cl;
  }
  computeMarket(season);
  return season;
}

export { leagueAverages };

/** New unique player id. */
export const newId = (s: Season, prefix = "p") => `${prefix}${s.year}-${s.nextId++}`;

/** Cap figures for the current season. */
export const cap = (s: Season) => capFor(s.year);

/** Team payroll counted against the cap: active roster salaries plus dead money. */
export function payroll(t: Team): number {
  const live = t.players.reduce((sum, p) => sum + (p.contract?.salary ?? 0), 0);
  const dead = (t.deadCap ?? []).reduce((sum, d) => sum + d.amount, 0);
  return Math.round((live + dead) * 100) / 100;
}

export function addNews(s: Season, text: string, kind?: NewsItem["kind"], teamId?: string) {
  const off = s.phase !== "regular" && s.phase !== "playoffs";
  s.news.push({ year: s.year, day: s.currentDay, text, kind, teamId, ...(off ? { off: true } : {}) });
  if (s.news.length > 400) s.news.splice(0, s.news.length - 400);
}

/** Draft picks a team owns, for display: "2028 R1 (own)", "2028 R2 (HAL)". */
export function pickLabel(p: DraftPick, ownerId: string, abbrev: (id: string) => string) {
  return `${p.year} round ${p.round}${p.originalTeamId === ownerId ? "" : ` (${abbrev(p.originalTeamId)})`}`;
}

/**
 * NHL 84-game schedule (2026 CBA):
 *  - other conference: 2 games (home and away)            16 x 2 = 32
 *  - own conference, other division: 3 games              8 x 3 = 24
 *  - own division: 4 games (2 home, 2 away)                7 x 4 = 28
 * Games are spread over the season with no team playing 3 days in a row.
 */
export function buildSchedule(teams: Team[], rng: Rng, idPrefix = ""): ScheduledGame[] {
  const pairs: [string, string][] = [];
  const divIndex = new Map<string, number>();
  for (const div of new Set(teams.map((t) => t.division))) {
    teams.filter((t) => t.division === div).forEach((t, i) => divIndex.set(t.id, i));
  }
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      const a = teams[i]!, b = teams[j]!;
      const flip = (i + j) % 2 === 0;
      const [x, y] = flip ? [a.id, b.id] : [b.id, a.id]; // x gets the extra home game
      let n: number;
      if (a.conference !== b.conference) n = 2;
      else if (a.division !== b.division) n = 3;
      else n = 4; // 2026 CBA: every division rival four times (2 home, 2 away)
      for (let k = 0; k < n; k++) pairs.push(k % 2 === 0 ? [x, y] : [y, x]);
    }
  }
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [pairs[i], pairs[j]] = [pairs[j]!, pairs[i]!];
  }

  const days = REGULAR_SEASON_DAYS;
  const busy = Array.from({ length: days + 60 }, () => new Set<string>());
  const ok = (d: number, t: string) =>
    !busy[d]!.has(t) &&
    !(d >= 2 && busy[d - 1]!.has(t) && busy[d - 2]!.has(t)) &&
    !(d >= 1 && busy[d - 1]!.has(t) && busy[d + 1]!.has(t)) &&
    !(busy[d + 1]!.has(t) && busy[d + 2]!.has(t));
  const out: ScheduledGame[] = [];
  pairs.forEach(([home, away], n) => {
    let day = -1;
    for (let tries = 0; tries < 300 && day < 0; tries++) {
      const d = rng.int(0, days - 1);
      if (ok(d, home) && ok(d, away)) day = d;
    }
    for (let d = 0; day < 0; d++) if (!busy[d]!.has(home) && !busy[d]!.has(away)) day = d;
    busy[day]!.add(home).add(away);
    out.push({ id: `${idPrefix}g${n + 1}`, day, home, away });
  });
  return out.sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
}

/** Calendar label for a season day. Day 0 is the second Tuesday of October. */
export function dayDate(season: Season, day: number): string {
  return dayToDate(season, day).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

/** Opening night: Sept. 29 under the 84-game calendar; Oct. 7 for leagues started on the old 82-game one. */
const opening = (season: Season) => (season.games84 === false ? [9, 7] : [8, 29]) as [number, number];

/** Local calendar date of a season day (day 0 = opening night). */
export function dayToDate(season: Season, day: number): Date {
  const [m, d] = opening(season);
  return new Date(season.year - 1, m, d + day);
}

/** Season day index of a calendar date (may be negative or past the season). */
export function dateToDay(season: Season, d: Date): number {
  const [m, dd] = opening(season);
  const start = new Date(season.year - 1, m, dd);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - start.getTime()) / 86400000);
}

// ----------------------------------------------------------------- game prep

const INJURY_KINDS = ["Upper body", "Lower body", "Knee", "Ankle", "Shoulder", "Hand", "Groin", "Concussion", "Back"];

/** Players who can't dress: injured, or healed but still on LTIR until the team is cap compliant. */
function injuredSet(season: Season): Set<string> {
  return new Set([...Object.keys(season.injuries), ...Object.keys(season.ltir ?? {})]);
}

/** Average salary of active-roster players (the new-CBA cap on LTIR relief). */
export function leagueAverageSalary(s: Season) {
  const sal = s.teams.flatMap((t) => t.players.map((p) => p.contract?.salary ?? 0));
  return sal.reduce((a, b) => a + b, 0) / Math.max(1, sal.length);
}

/**
 * Long-term injured reserve. A player expected to miss 10+ games and 24+ days goes on LTIR
 * and his team may exceed the cap. New CBA: relief is capped at the league-average salary
 * unless he's out for the rest of the season and playoffs. Relief = (capped) cap hit minus
 * whatever cap space the team had when he was placed.
 */
function updateLtir(s: Season) {
  s.ltir ??= {};
  if (s.phase !== "regular") return;
  const daysLeft = s.dayCount - s.currentDay;
  if (daysLeft < 24) return; // LTIR can't be used in the last 24 days
  const avg = leagueAverageSalary(s);
  const ceiling = capFor(s.year).ceiling;
  for (const inj of Object.values(s.injuries)) {
    if (s.ltir[inj.playerId] || inj.daysLeft < 24) continue;
    const t = s.teams.find((x) => x.id === inj.teamId)!;
    if (t.id === s.userTeamId) continue;   // the user places his own players on LTIR
    const p = t.players.find((x) => x.id === inj.playerId);
    if (!p?.contract) continue;
    const full = inj.daysLeft >= daysLeft + 30;
    const hit = full ? p.contract.salary : Math.min(p.contract.salary, avg);
    const relief0 = Object.values(s.ltir).filter((x) => x.teamId === t.id).reduce((a, x) => a + x.relief, 0);
    const space = Math.max(0, ceiling + relief0 - payroll(t));
    s.ltir[p.id] = { teamId: t.id, relief: Math.round(Math.max(0, hit - space) * 100) / 100, full };
    if (t.id === s.userTeamId) addNews(s, `${t.abbrev} place ${p.name} on LTIR (${s.ltir[p.id]!.relief > 0 ? `$${s.ltir[p.id]!.relief.toFixed(2)}M of cap relief` : "no relief needed"})`, "injury", t.id);
  }
}

/**
 * A healed LTIR player can only come off once his team is back under the cap without his
 * relief. AI teams make room right away; the user's player waits until the user does.
 */
export function tryActivateLtir(s: Season) {
  const ceiling = capFor(s.year).ceiling;
  for (const [id, x] of Object.entries(s.ltir ?? {})) {
    if (s.injuries[id]) continue;
    const t = s.teams.find((tt) => tt.id === x.teamId);
    if (!t || !t.players.some((p) => p.id === id)) { delete s.ltir[id]; continue; }
    if (t.id === s.userTeamId) { x.healed = true; continue; }   // the user activates his own players
    const others = Object.entries(s.ltir).filter(([k, v]) => k !== id && v.teamId === t.id).reduce((a, [, v]) => a + v.relief, 0);
    if (t.id !== s.userTeamId) makeCapRoom(s, t, ceiling + others);
    if (payroll(t) <= ceiling + others + 0.001) {
      delete s.ltir[id];
      if (t.id === s.userTeamId) addNews(s, `${t.players.find((p) => p.id === id)!.name} is activated off LTIR`, "injury", t.id);
    } else x.healed = true;
  }
}

/** Whether a player can go on LTIR now, and the cap relief it would give. */
export function ltirInfo(s: Season, playerId: string): { ok: boolean; why?: string; relief: number; full: boolean } {
  const inj = s.injuries[playerId];
  const t = s.teams.find((x) => x.players.some((p) => p.id === playerId));
  const p = t?.players.find((x) => x.id === playerId);
  if (!t || !p) return { ok: false, why: "Not on an active roster.", relief: 0, full: false };
  if (s.ltir?.[playerId]) return { ok: false, why: "Already on LTIR.", relief: s.ltir[playerId]!.relief, full: s.ltir[playerId]!.full };
  if (s.phase !== "regular") return { ok: false, why: "LTIR is used during the regular season.", relief: 0, full: false };
  if (!inj) return { ok: false, why: "Only injured players can go on LTIR.", relief: 0, full: false };
  if (!p.contract) return { ok: false, why: "He has no contract.", relief: 0, full: false };
  const daysLeft = s.dayCount - s.currentDay;
  if (daysLeft < 24) return { ok: false, why: "LTIR can't be used in the last 24 days of the season.", relief: 0, full: false };
  if (inj.daysLeft < 24) return { ok: false, why: `He's expected back in ${inj.daysLeft} days; LTIR needs 24+ days (and 10+ games).`, relief: 0, full: false };
  const full = inj.daysLeft >= daysLeft + 30;
  const hit = full ? p.contract.salary : Math.min(p.contract.salary, leagueAverageSalary(s));
  const ceiling = capFor(s.year).ceiling;
  const relief0 = Object.values(s.ltir ?? {}).filter((x) => x.teamId === t.id).reduce((a, x) => a + x.relief, 0);
  const space = Math.max(0, ceiling + relief0 - payroll(t));
  return { ok: true, relief: Math.round(Math.max(0, hit - space) * 100) / 100, full };
}

/** The user puts an injured player on LTIR. */
export function placeOnLtir(s: Season, playerId: string): string | null {
  const info = ltirInfo(s, playerId);
  if (!info.ok) return info.why ?? "Not eligible.";
  const t = s.teams.find((x) => x.players.some((p) => p.id === playerId))!;
  (s.ltir ??= {})[playerId] = { teamId: t.id, relief: info.relief, full: info.full };
  addNews(s, `${t.abbrev} place ${t.players.find((p) => p.id === playerId)!.name} on LTIR (${info.relief > 0 ? `$${info.relief.toFixed(2)}M of cap relief` : "no relief needed right now"})`, "injury", t.id);
  return null;
}

/** The user brings a healthy player back from LTIR (the team must be cap compliant without his relief). */
export function activateFromLtir(s: Season, playerId: string): string | null {
  const x = s.ltir?.[playerId];
  if (!x) return "He isn't on LTIR.";
  if (s.injuries[playerId]) return "He's still injured.";
  const t = s.teams.find((tt) => tt.id === x.teamId)!;
  const ceiling = capFor(s.year).ceiling;
  const others = Object.entries(s.ltir!).filter(([k, v]) => k !== playerId && v.teamId === t.id).reduce((a, [, v]) => a + v.relief, 0);
  const over = payroll(t) - (ceiling + others);
  if (over > 0.001) return `You need to clear $${over.toFixed(2)}M of cap space first (send someone down, waive or trade).`;
  delete s.ltir![playerId];
  addNews(s, `${t.players.find((p) => p.id === playerId)!.name} is activated off LTIR`, "injury", t.id);
  return null;
}

/** AI cap compliance: send waiver-exempt players down first, then waive the least valuable salary. */
function makeCapRoom(s: Season, t: Team, limit: number) {
  for (let guard = 0; guard < 6 && payroll(t) > limit; guard++) {
    const cands = t.players.filter((p) => p.contract && clauseActive(s, p)?.kind !== "NMC" && !s.injuries[p.id] && !s.ltir[p.id] && p.contract.salary > capFor(s.year).min)
      .sort((a, b) => overall(a) - overall(b));
    const p = cands[0];
    if (!p) return;
    t.players.splice(t.players.indexOf(p), 1);
    (t.reserves ??= []).push(p);
  }
}

/**
 * When injuries leave a team short, call up its best healthy minor-leaguer at the
 * position; if the farm is empty too, sign a replacement-level emergency player.
 */
function ensureHealthyRoster(season: Season, team: Team, rng: Rng) {
  const out = injuredSet(season);
  const healthy = team.players.filter((p) => !out.has(p.id));
  const need: [number, Player["position"][]][] = [[2, ["G"]], [6, ["D"]], [12, ["C", "LW", "RW"]]];
  for (const [n, positions] of need) {
    let have = healthy.filter((p) => positions.includes(p.position)).length;
    team.reserves ??= [];
    while (have < n) {
      const farm = team.reserves.filter((p) => positions.includes(p.position) && !out.has(p.id))
        .sort((a, b) => overall(b) - overall(a))[0];
      if (!farm) break;
      team.reserves.splice(team.reserves.indexOf(farm), 1);
      farm.contract ??= makeElc(season, farm, season.year); // signing a draft pick to call him up
      team.players.push(farm);
      if (team.id === season.userTeamId) addNews(season, `${team.abbrev} call up ${farm.name} (${farm.position}) from the minors`, "signing", team.id);
      have++;
    }
    while (have < n) {
      const pos = positions.length === 1 ? positions[0]! : rng.pick(positions);
      const p = makePlayer(rng, pos, 40, `${team.id}-cu${season.year}-${++season.callups}`);
      p.callup = true;
      p.contract = { salary: capFor(season.year).min, years: 1 };
      team.players.push(p);
      have++;
    }
  }
}

/** Sets tonight's lineup: healthy players only, plus goalie rotation. */
function prepareTeam(season: Season, team: Team, day: number, playoff: boolean, rng: Rng) {
  ensureHealthyRoster(season, team, rng);
  const out = injuredSet(season);
  const auto = team.settings?.autoLines ?? true;
  // injured players come out of the lines (onto injured reserve) and the best healthy extra takes
  // the slot; when they heal they wait on the bench until the GM (or the auto coach) uses them
  team.lineup = auto ? autoLineup(team.players, out) : repairLineup(team.lineup, team.players, out);
  const lu = team.lineup;
  // starter rests on the second night of a back-to-back, plus the occasional rest day
  const playedYesterday = season.goalieLastDay[lu.startingGoalie] === day - 1;
  const rotate = (team.settings?.goalies ?? "rotate") === "rotate";
  const rest = playoff || !rotate ? false : playedYesterday ? rng.chance(0.85) : rng.chance(0.08);
  team.tonight = rest ? { ...lu, startingGoalie: lu.backupGoalie, backupGoalie: lu.startingGoalie } : lu;
}

function rollInjuries(season: Season, team: Team, box: TeamBox, rng: Rng) {
  const byId = new Map(team.players.map((p) => [p.id, p]));
  const dressed = [...Object.keys(box.skaters), ...Object.values(box.goalies).filter((g) => g.toi > 0).map((g) => g.playerId)];
  for (const id of dressed) {
    const p = byId.get(id)!;
    const base = (p.goalie ? 0.0018 : 0.0055) * (season.settings?.injuryRate ?? 1);
    const toughness = p.skater ? 1 + (50 - p.skater.physical) / 200 : 1;
    if (!rng.chance(base * toughness)) continue;
    const r = rng.next();
    const days = r < 0.55 ? rng.int(2, 8) : r < 0.85 ? rng.int(10, 25) : r < 0.97 ? rng.int(30, 60) : rng.int(70, 120);
    season.injuries[id] = { playerId: id, teamId: team.id, kind: rng.pick(INJURY_KINDS), daysLeft: days, total: days };
    if (team.id === season.userTeamId) {
      const auto = team.settings?.autoLines ?? true;
      try { team.lineup = auto ? autoLineup(team.players, injuredSet(season)) : repairLineup(team.lineup, team.players, injuredSet(season)); } catch { /* short-handed: fixed before the next game */ }
      if (days >= 10) addNews(season, `${p.name} goes on injured reserve (${season.injuries[id]!.kind.toLowerCase()}, about ${days} days)${days >= 24 && p.contract ? ". He's eligible for LTIR if you need the cap space (Team > Lines)." : ""}`, "injury", team.id);
    }
    if (days >= 30) addNews(season, `${team.abbrev}'s ${p.name} is out about ${Math.round(days / 7)} weeks (${season.injuries[id]!.kind.toLowerCase()})`, "injury", team.id);
  }
}

function playGame(season: Season, id: string, day: number, homeId: string, awayId: string,
                  rng: Rng, playoff?: { seriesId: string }): StoredGame {
  const teams = new Map(season.teams.map((t) => [t.id, t]));
  const home = teams.get(homeId)!, away = teams.get(awayId)!;
  prepareTeam(season, home, day, !!playoff, rng);
  prepareTeam(season, away, day, !!playoff, rng);
  const seed = (season.seed * 1_000_003 + day * 7919 + Number(id.replace(/\D/g, "")) * 104729) >>> 0;
  const r = simulateGame({ ...home, lineup: home.tonight! }, { ...away, lineup: away.tonight! }, { seed, playoff: !!playoff });
  const stored: StoredGame = {
    id, day, home: r.home, away: r.away, winner: r.winner, decidedIn: r.decidedIn,
    events: r.events.filter((e) => KEEP_EVENTS.has(e.type)),
    ...(playoff ? { playoff: true, seriesId: playoff.seriesId } : {}),
  };
  season.results[id] = stored;
  for (const line of updateGameRecords(season, stored)) addNews(season, line, "record");
  for (const [t, box] of [[home, r.home], [away, r.away]] as const) {
    updateForm(t, t.tonight!, box, (pid) => !!season.injuries[pid], rng);
    for (const g of Object.values(box.goalies)) if (g.toi > 0) season.goalieLastDay[g.playerId] = day;
    rollInjuries(season, t, box, rng);
  }
  return stored;
}

const KEEP_EVENTS = new Set(["goal", "penalty", "shootout", "period_end"]);

// --------------------------------------------------------------- day loop

/** Simulates the next day (regular season or playoffs). Returns the games played. */
export function simDay(season: Season): StoredGame[] {
  if (season.phase !== "regular" && season.phase !== "playoffs") return [];
  const day = season.currentDay;
  applyTuning(season.settings);
  const rng = new Rng((season.seed ^ (day * 2654435761)) >>> 0);

  // heal injuries (one day passes)
  for (const [id, inj] of Object.entries(season.injuries)) {
    (season.irDays ??= {})[id] = (season.irDays[id] ?? 0) + 1;
    if (--inj.daysLeft <= 0) {
      delete season.injuries[id];
      if (inj.teamId === season.userTeamId && season.ltir?.[id]) {
        const p = season.teams.find((t) => t.id === inj.teamId)?.players.find((x) => x.id === id);
        if (p) addNews(season, `${p.name} is healthy. He stays on LTIR until you activate him (Team > Lines), which needs the cap space for his contract.`, "injury", inj.teamId);
      } else if (inj.teamId === season.userTeamId) {
        const p = season.teams.find((t) => t.id === inj.teamId)?.players.find((x) => x.id === id);
        if (p) addNews(season, `${p.name} is healthy again${(season.teams.find((t) => t.id === inj.teamId)!.settings?.autoLines ?? true) ? "" : " and back on your bench: put him back in your lines when you're ready"}`, "injury", inj.teamId);
      }
    }
  }
  tryActivateLtir(season);
  dailyHooks.forEach((h) => h(season, rng));

  const played: StoredGame[] = [];
  if (season.phase === "regular") {
    for (const g of season.schedule) {
      if (g.day !== day || season.results[g.id]) continue;
      played.push(playGame(season, g.id, day, g.home, g.away, rng));
    }
    updateLtir(season);
    season.currentDay++;
    if (season.currentDay >= season.dayCount) startPlayoffs(season);
  } else {
    const round = season.playoffs[season.playoffs.length - 1]!;
    for (const s of round) {
      if (s.winner) continue;
      const n = s.games.length + 1;
      const highHome = [1, 2, 5, 7].includes(n);
      const id = `${season.year}-p${round[0]!.round}-${s.id}-${n}`;
      const g = playGame(season, id, day, highHome ? s.high : s.low, highHome ? s.low : s.high, rng, { seriesId: s.id });
      s.games.push(id);
      if (g.winner === s.high) s.highWins++; else s.lowWins++;
      if (s.highWins === 4 || s.lowWins === 4) s.winner = s.highWins === 4 ? s.high : s.low;
      played.push(g);
    }
    season.currentDay++;
    if (round.every((s) => s.winner)) advancePlayoffs(season);
  }
  return played;
}

export const seasonDone = (s: Season) => s.phase === "done";

/** Extra daily logic registered by other modules (AI trades), run before each day's games. */
export const dailyHooks: ((s: Season, rng: Rng) => void)[] = [];
export const regularSeasonDone = (s: Season) => s.phase !== "regular";

// ----------------------------------------------------------------- playoffs

export interface Seed { teamId: string; seed: string; division?: string; place: number }

/** NHL format: top 3 in each division + 2 wild cards per conference. */
export function playoffSeeds(season: Season): Record<string, Seed[]> {
  const table = standings(season);
  const out: Record<string, Seed[]> = {};
  for (const conf of [...new Set(season.teams.map((t) => t.conference))].sort()) {
    const confRows = table.filter((r) => r.team.conference === conf);
    const divs = [...new Set(confRows.map((r) => r.team.division))].sort();
    const seeds: Seed[] = [];
    for (const d of divs) {
      confRows.filter((r) => r.team.division === d).slice(0, 3).forEach((r, k) =>
        seeds.push({ teamId: r.team.id, seed: `${d.slice(0, 3).toUpperCase()}${k + 1}`, division: d, place: k + 1 }));
    }
    const inIds = new Set(seeds.map((x) => x.teamId));
    confRows.filter((r) => !inIds.has(r.team.id)).slice(0, 2).forEach((r, k) =>
      seeds.push({ teamId: r.team.id, seed: `WC${k + 1}`, place: k + 1 }));
    out[conf] = seeds;
  }
  return out;
}

function startPlayoffs(season: Season) {
  season.phase = "playoffs";
  const rank = new Map(standings(season).map((r, i) => [r.team.id, i]));
  const round: Series[] = [];
  for (const [conf, list] of Object.entries(playoffSeeds(season))) {
    const wc = list.filter((s) => !s.division);
    const divs = [...new Set(list.filter((s) => s.division).map((s) => s.division!))];
    const winners = divs.map((d) => list.find((s) => s.division === d && s.place === 1)!)
      .sort((a, b) => rank.get(a.teamId)! - rank.get(b.teamId)!);
    // the better division winner plays WC2, the other plays WC1
    const opp = new Map([[winners[0]!.division!, wc[1]!], [winners[1]!.division!, wc[0]!]]);
    for (const d of divs) {
      const at = (k: number) => list.find((x) => x.division === d && x.place === k)!;
      round.push(makeSeries(`${conf}-${d}-a`, 1, conf, at(1), opp.get(d)!));
      round.push(makeSeries(`${conf}-${d}-b`, 1, conf, at(2), at(3)));
    }
  }
  season.playoffs = [round];
}

function makeSeries(id: string, round: number, conference: string,
                    a: { teamId: string; seed: string }, b: { teamId: string; seed: string }): Series {
  return { id, round, conference, high: a.teamId, low: b.teamId, highSeed: a.seed, lowSeed: b.seed, highWins: 0, lowWins: 0, games: [] };
}

function advancePlayoffs(season: Season) {
  const last = season.playoffs[season.playoffs.length - 1]!;
  if (last.length === 1) {
    season.champion = last[0]!.winner;
    season.phase = "done";
    const champ = season.teams.find((t) => t.id === season.champion)!;
    addNews(season, `${champ.name} win the ${season.year} championship!`, "award", champ.id);
    season.awards = computeAwards(season);
    return;
  }
  const table = standings(season);
  const rank = new Map(table.map((r, i) => [r.team.id, i]));
  const seedOf = (s: Series) => (s.winner === s.high ? s.highSeed : s.lowSeed);
  const next: Series[] = [];
  const roundNo = last[0]!.round + 1;
  for (let i = 0; i < last.length; i += 2) {
    const s1 = last[i]!, s2 = last[i + 1]!;
    const a = { teamId: s1.winner!, seed: seedOf(s1) }, b = { teamId: s2.winner!, seed: seedOf(s2) };
    const [hi, lo] = rank.get(a.teamId)! <= rank.get(b.teamId)! ? [a, b] : [b, a];
    const conf = roundNo === 4 ? "Final" : s1.conference;
    next.push(makeSeries(`${conf}-r${roundNo}-${i / 2}`, roundNo, conf, hi, lo));
  }
  season.playoffs.push(next);
}

// ------------------------------------------------------------- aggregation

export interface StandingRow {
  team: Team; gp: number; w: number; l: number; otl: number; pts: number;
  gf: number; ga: number; sf: number; sa: number; ppg: number; ppo: number; pkga: number; pko: number;
  rw: number; row: number; home: string; away: string; streak: string; last10: string;
}

export function standings(season: Season): StandingRow[] {
  type Acc = StandingRow & { log: ("W" | "L" | "O")[]; hw: number[]; aw: number[] };
  const rows = new Map<string, Acc>(season.teams.map((t) => [t.id, {
    team: t, gp: 0, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0, sf: 0, sa: 0,
    ppg: 0, ppo: 0, pkga: 0, pko: 0, rw: 0, row: 0, home: "", away: "", streak: "-", last10: "-",
    log: [], hw: [0, 0, 0], aw: [0, 0, 0],
  }]));
  const games = Object.values(season.results).filter((g) => !g.playoff).sort((a, b) => a.day - b.day);
  for (const g of games) {
    for (const [box, opp, isHome] of [[g.home, g.away, true], [g.away, g.home, false]] as const) {
      const r = rows.get(box.teamId)!;
      const split = isHome ? r.hw : r.aw;
      r.gp++; r.gf += box.goals; r.ga += opp.goals; r.sf += box.shots; r.sa += opp.shots;
      r.ppg += box.ppGoals; r.ppo += box.ppOpportunities; r.pkga += opp.ppGoals; r.pko += opp.ppOpportunities;
      if (g.winner === box.teamId) {
        r.w++; r.pts += 2; r.log.push("W"); split[0]!++;
        if (g.decidedIn === "REG") r.rw++;
        if (g.decidedIn !== "SO") r.row++;
      } else if (g.decidedIn === "REG") { r.l++; r.log.push("L"); split[1]!++; }
      else { r.otl++; r.pts++; r.log.push("O"); split[2]!++; }
    }
  }
  for (const r of rows.values()) {
    r.home = r.hw.join("-"); r.away = r.aw.join("-");
    const last = r.log.slice(-10);
    if (last.length) r.last10 = `${last.filter((x) => x === "W").length}-${last.filter((x) => x === "L").length}-${last.filter((x) => x === "O").length}`;
    if (r.log.length) {
      const kind = r.log[r.log.length - 1]!;
      let n = 0;
      for (let i = r.log.length - 1; i >= 0 && r.log[i] === kind; i--) n++;
      r.streak = `${kind === "O" ? "OT" : kind}${n}`;
    }
  }
  // NHL tiebreakers (simplified): points, games played (fewer), regulation wins, ROW, goal differential
  return [...rows.values()].sort((a, b) =>
    b.pts - a.pts || a.gp - b.gp || b.rw - a.rw || b.row - a.row || (b.gf - b.ga) - (a.gf - a.ga));
}

const SKATER_SUMS = [
  "ppa", "shg", "sha", "eng", "missed", "blockedShots", "blocks", "hits", "takeaways", "giveaways",
  "fow", "fol", "cf", "ca", "ixg", "evToi", "ppToi", "shToi", "shifts",
] as const;
type SkaterSum = (typeof SKATER_SUMS)[number];

export type SkaterSeason = {
  playerId: string; teamId: string; gp: number; g: number; a: number; pts: number;
  pm: number; pim: number; sog: number; ppg: number; gwg: number; toi: number;
} & Record<SkaterSum, number>;

const GOALIE_SUMS = ["xga", "evSa", "evSv", "ppSa", "ppSv", "shSa", "shSv"] as const;
type GoalieSum = (typeof GOALIE_SUMS)[number];

export type GoalieSeason = {
  playerId: string; teamId: string; gp: number; gs: number; w: number; l: number; otl: number;
  sa: number; sv: number; ga: number; so: number; toi: number;
} & Record<GoalieSum, number>;

const zeros = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** Season totals. `playoff` selects regular-season (false) or playoff (true) games. */
export function playerStats(season: Season, playoff = false) {
  const sk = new Map<string, SkaterSeason>();
  const gl = new Map<string, GoalieSeason>();
  for (const g of Object.values(season.results)) {
    if (!!g.playoff !== playoff) continue;
    const gwgId = gameWinningGoal(g);
    for (const box of [g.home, g.away]) {
      for (const s of Object.values(box.skaters)) {
        const r = sk.get(s.playerId) ?? {
          playerId: s.playerId, teamId: box.teamId, gp: 0, g: 0, a: 0, pts: 0, pm: 0, pim: 0, sog: 0, ppg: 0, gwg: 0, toi: 0,
          ...zeros(SKATER_SUMS),
        };
        r.teamId = box.teamId; // most recent team (players can be traded)
        r.gp++; r.g += s.goals; r.a += s.assists; r.pts += s.goals + s.assists; r.pm += s.plusMinus;
        r.pim += s.pim; r.sog += s.shots; r.ppg += s.ppg; r.toi += s.toi;
        for (const k of SKATER_SUMS) r[k] += s[k] ?? 0;
        if (gwgId === s.playerId) r.gwg++;
        sk.set(s.playerId, r);
      }
      const goalies = Object.values(box.goalies).filter((x) => x.toi > 0).sort((a, b) => b.toi - a.toi);
      goalies.forEach((x, i) => {
        const r = gl.get(x.playerId) ?? {
          playerId: x.playerId, teamId: box.teamId, gp: 0, gs: 0, w: 0, l: 0, otl: 0, sa: 0, sv: 0, ga: 0, so: 0, toi: 0,
          ...zeros(GOALIE_SUMS),
        };
        r.teamId = box.teamId;
        r.gp++; r.sa += x.shotsAgainst; r.sv += x.saves; r.ga += x.goalsAgainst; r.toi += x.toi;
        for (const k of GOALIE_SUMS) r[k] += x[k] ?? 0;
        if (i === 0) {
          r.gs++;
          if (g.winner === box.teamId) r.w++; else if (g.decidedIn === "REG" || g.playoff) r.l++; else r.otl++;
          if (x.goalsAgainst === 0 && goalies.length === 1) r.so++;
        }
        gl.set(x.playerId, r);
      });
    }
  }
  return { skaters: sk, goalies: gl };
}

export interface TeamTotals {
  teamId: string; gp: number;
  gf: number; ga: number; sf: number; sa: number; cf: number; ca: number; xgf: number; xga: number;
  hits: number; hitsAgainst: number; blocks: number; takeaways: number; giveaways: number;
  fow: number; fol: number; ppg: number; ppo: number; pkga: number; pko: number; ppToi: number; pim: number;
}

/** Team-level totals for and against (regular season or playoffs). */
export function teamTotals(season: Season, playoff = false): Map<string, TeamTotals> {
  const m = new Map<string, TeamTotals>(season.teams.map((t) => [t.id, {
    teamId: t.id, gp: 0, gf: 0, ga: 0, sf: 0, sa: 0, cf: 0, ca: 0, xgf: 0, xga: 0, hits: 0, hitsAgainst: 0,
    blocks: 0, takeaways: 0, giveaways: 0, fow: 0, fol: 0, ppg: 0, ppo: 0, pkga: 0, pko: 0, ppToi: 0, pim: 0,
  }]));
  for (const g of Object.values(season.results)) {
    if (!!g.playoff !== playoff) continue;
    for (const [b, o] of [[g.home, g.away], [g.away, g.home]] as const) {
      const r = m.get(b.teamId)!;
      r.gp++; r.gf += b.goals; r.ga += o.goals; r.sf += b.shots; r.sa += o.shots;
      r.cf += b.attempts ?? 0; r.ca += o.attempts ?? 0; r.xgf += b.xg ?? 0; r.xga += o.xg ?? 0;
      r.hits += b.hits ?? 0; r.hitsAgainst += o.hits ?? 0; r.blocks += b.blocks ?? 0;
      r.takeaways += b.takeaways ?? 0; r.giveaways += b.giveaways ?? 0; r.fow += b.fow ?? 0; r.fol += o.fow ?? 0;
      r.ppg += b.ppGoals; r.ppo += b.ppOpportunities; r.pkga += o.ppGoals; r.pko += o.ppOpportunities;
      r.ppToi += b.ppToi ?? 0; r.pim += b.pim;
    }
  }
  return m;
}

/** Every game a player appeared in, oldest first, with his line from that game. */
export function gameLog(season: Season, playerId: string) {
  const out: { game: StoredGame; teamId: string; oppId: string; home: boolean;
    skater?: TeamBox["skaters"][string]; goalie?: TeamBox["goalies"][string] }[] = [];
  for (const g of Object.values(season.results)) {
    for (const [b, o, home] of [[g.home, g.away, true], [g.away, g.home, false]] as const) {
      const sk = b.skaters[playerId], gl = b.goalies[playerId];
      if (sk || (gl && gl.toi > 0)) out.push({ game: g, teamId: b.teamId, oppId: o.teamId, home, skater: sk, goalie: gl });
    }
  }
  return out.sort((a, b) => a.game.day - b.game.day);
}

/** Scorer of the goal that put the winner ahead for good (none for shootouts). */
function gameWinningGoal(g: StoredGame): string | undefined {
  if (g.decidedIn === "SO") return undefined;
  const loserGoals = g.winner === g.home.teamId ? g.away.goals : g.home.goals;
  const winnerGoals = g.events.filter((e) => e.type === "goal" && e.team === g.winner);
  return winnerGoals[loserGoals]?.playerId;
}
