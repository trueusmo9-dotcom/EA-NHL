// Other leagues: the AHL, the three CHL leagues and the NCAA are simulated game by game
// alongside the NHL (same engine, ratings shifted to each league's level); the USHL and the
// European leagues are season-level (stat lines from ratings at the end of the year).
// NHL teams' signed minor-leaguers play for their AHL affiliate; drafted juniors, college
// and European players stay with their clubs. Every summer real players turning draft age
// form the draft class and a new wave of 16-year-olds enters junior hockey.

import type { Lineup, Player, Position, Team, TeamSettings } from "./types.js";
import { dailyHooks, type Season } from "./season.js";
import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import { autoLineup, makePlayer, randomName } from "./generate.js";
import { simulateGame } from "./gameSim.js";
import { developPlayer, retireChance } from "./players.js";
import { resetRatingPot } from "./potentials.js";

export interface ClubTeam {
  id: string; name: string; abbrev: string; division?: string;
  /** AHL: the NHL team it's affiliated with. */
  affiliate?: string;
  /** Your affiliate's lines and tactics (others are set automatically). */
  lineup?: Lineup; settings?: TeamSettings;
}
export interface ClubGame { id: string; day: number; home: string; away: string }
export interface ClubResult { h: number; a: number; dec: "REG" | "OT" | "SO" }
export interface ClubLine { team: string; gp: number; g: number; a: number; pts: number; pm: number; pim: number; sog: number; toi: number }
export interface ClubGoalieLine { team: string; gp: number; w: number; l: number; otl: number; sa: number; ga: number; so: number; toi: number }
export interface ClubStanding { teamId: string; name: string; abbrev: string; gp: number; w: number; l: number; otl: number; pts: number; gf: number; ga: number }
export interface LeagueSeason {
  year: number; champion?: string;
  standings: ClubStanding[];
  leaders: { playerId: string; name: string; team: string; gp: number; g: number; a: number; pts: number }[];
}
export interface LeagueState {
  id: string; name: string; short: string; level: "sim" | "lite"; country: string;
  /** NHL-scale overall of an average regular, and the spread. */
  strength: { mean: number; sd: number };
  teams: ClubTeam[];
  gamesPerTeam: number;
  schedule: ClubGame[];
  results: Record<string, ClubResult>;
  skaters: Record<string, ClubLine>;
  goalies: Record<string, ClubGoalieLine>;
  history: LeagueSeason[];
}
/** One season of a player's career outside the NHL. */
export interface ClubCareerLine { year: number; league: string; team: string; gp: number; g: number; a: number; pts: number; pim: number; sv?: number; gaa?: number; real?: boolean }

export const GAMES: Record<string, number> = { ahl: 72, ohl: 68, whl: 68, qmjhl: 64, ncaa: 34, ushl: 62, khl: 68, shl: 52, liiga: 60, nl: 52, del: 52, czech: 52 };
export const CHL = new Set(["ohl", "whl", "qmjhl"]);
const MIN_ROSTER = { F: 13, D: 7, G: 2 };
const LITE_ROSTER = { F: 13, D: 7, G: 2 };

const grp = (p: Player) => (p.goalie ? "G" : p.position === "D" ? "D" : "F");

// --------------------------------------------------------------------- rosters

/** Players on a club's roster: unowned players (season.pool) and NHL teams' prospects/minor-leaguers placed there. */
export function clubRosters(s: Season): Map<string, Player[]> {
  const m = new Map<string, Player[]>();
  const add = (p: Player) => { if (p.club) (m.get(p.club.team) ?? m.set(p.club.team, []).get(p.club.team)!).push(p); };
  for (const p of s.pool ?? []) add(p);
  for (const t of s.teams) for (const p of t.reserves ?? []) add(p);
  return m;
}

/** Which club an NHL team's signed minor-leaguer belongs to (AHL affiliate, or back to junior if under 20). */
export function affiliateOf(s: Season, nhlTeamId: string): ClubTeam | undefined {
  return s.leagues?.ahl?.teams.find((t) => t.affiliate === nhlTeamId);
}

/** NHL teams' signed players in the minors play for the AHL affiliate (CHL players under 20 stay in junior). */
export function assignAffiliates(s: Season) {
  if (!s.leagues?.ahl) return;
  for (const t of s.teams) {
    const aff = affiliateOf(s, t.id);
    for (const p of t.players) if (p.club) p.club = undefined;
    for (const p of t.reserves ?? []) {
      if (!p.contract) continue;   // unsigned rights: he stays where he plays
      const junior = p.club && CHL.has(p.club.league) && p.age < 20;
      if (junior || !aff) continue;
      if (p.club?.team !== aff.id) p.club = { league: "ahl", team: aff.id };
    }
  }
}

/** Generated depth so every club can dress a full team. */
function fillRosters(s: Season, rng: Rng) {
  const rosters = clubRosters(s);
  for (const lg of Object.values(s.leagues ?? {})) {
    const need = lg.level === "sim" ? MIN_ROSTER : LITE_ROSTER;
    for (const t of lg.teams) {
      const r = rosters.get(t.id) ?? [];
      for (const g of ["G", "D", "F"] as const) {
        let have = r.filter((p) => grp(p) === g).length;
        while (have < need[g]) {
          const pos: Position = g === "G" ? "G" : g === "D" ? "D" : rng.pick(["C", "LW", "RW"]);
          const p = youth(s, rng, lg, pos, lg.id === "ncaa" ? rng.int(19, 23) : CHL.has(lg.id) || lg.id === "ushl" ? rng.int(16, 20) : rng.int(21, 32), -0.6);
          p.club = { league: lg.id, team: t.id };
          (s.pool ??= []).push(p);
          r.push(p);
          have++;
        }
      }
    }
  }
}

/** A generated player for a league, at its level (z = how good relative to its regulars). */
function youth(s: Season, rng: Rng, lg: LeagueState, pos: Position, age: number, z: number, elite = false): Player {
  const level = lg.strength.mean + lg.strength.sd * (z + rng.normal(0, 0.8));
  const p = makePlayer(rng, pos, level, `${lg.id}g${s.year}-${s.nextId++}`, age);
  if (age <= 18) {
    // a few are future stars, most never make the NHL (same curve as the draft classes)
    const pot = Math.round(30 + 48 * rng.next() ** (elite ? 2.2 : 3.6) + rng.normal(0, 2));
    p.potential = Math.max(overall(p) + 3, Math.min(95, pot));
    resetRatingPot(p);
  }
  const y = s.year - age;
  p.birth = `${y - 1}-${String(rng.int(10, 12)).padStart(2, "0")}-${String(rng.int(1, 28)).padStart(2, "0")}`;
  if (rng.chance(0.5)) p.birth = `${y}-${String(rng.int(1, 9)).padStart(2, "0")}-${String(rng.int(1, 28)).padStart(2, "0")}`;
  return p;
}

// -------------------------------------------------------------------- schedule

/** Balanced schedule: every team plays `n` games, spread over the NHL calendar. */
export function buildClubSchedule(lg: LeagueState, days: number, rng: Rng, prefix: string): ClubGame[] {
  const ids = lg.teams.map((t) => t.id);
  const n = lg.gamesPerTeam;
  const pairs: [string, string][] = [];
  const count = new Map(ids.map((id) => [id, 0]));
  // circle-method round robins until everyone has n games
  const list = ids.length % 2 ? [...ids, ""] : [...ids];
  for (let round = 0; [...count.values()].some((c) => c < n) && round < 400; round++) {
    const r = round % (list.length - 1);
    const rot = [list[0]!, ...list.slice(1).slice(r), ...list.slice(1).slice(0, r)];
    for (let k = 0; k < rot.length / 2; k++) {
      const a = rot[k]!, b = rot[rot.length - 1 - k]!;
      if (!a || !b || count.get(a)! >= n || count.get(b)! >= n) continue;
      pairs.push(round % 2 ? [a, b] : [b, a]);
      count.set(a, count.get(a)! + 1);
      count.set(b, count.get(b)! + 1);
    }
  }
  for (let k = pairs.length - 1; k > 0; k--) { const j = rng.int(0, k); [pairs[k], pairs[j]] = [pairs[j]!, pairs[k]!]; }
  const busy = Array.from({ length: days + 30 }, () => new Set<string>());
  const ok = (d: number, t: string) => !busy[d]!.has(t) && !(d >= 1 && busy[d - 1]!.has(t) && d >= 2 && busy[d - 2]!.has(t));
  return pairs.map(([home, away], k) => {
    let day = -1;
    for (let tries = 0; tries < 200 && day < 0; tries++) { const d = rng.int(0, days - 1); if (ok(d, home) && ok(d, away)) day = d; }
    for (let d = 0; day < 0; d++) if (!busy[d]!.has(home) && !busy[d]!.has(away)) day = d;
    busy[day]!.add(home).add(away);
    return { id: `${prefix}${k + 1}`, day, home, away };
  }).sort((a, b) => a.day - b.day);
}

// ------------------------------------------------------------------ simulation

const shiftR = (r: Record<string, number>, d: number) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.max(1, Math.min(99, v + d))]));

/** A club as a Team the game engine can play, with ratings shifted to the engine's NHL-level center. */
function clubTeam(lg: LeagueState, ct: ClubTeam, roster: Player[], rng: Rng): Team | null {
  const d = Math.round(50 - lg.strength.mean);
  const goalies = roster.filter((p) => p.goalie).sort((a, b) => overall(b) - overall(a));
  if (goalies.length < 2 || roster.filter((p) => !p.goalie).length < 18) return null;
  // the backup starts about a third of the time
  const starter = rng.chance(0.67) ? goalies[0]! : goalies[1]!;
  const players = roster.map((p) => ({
    ...p,
    skater: p.skater ? shiftR(p.skater as unknown as Record<string, number>, d) as unknown as Player["skater"] : undefined,
    goalie: p.goalie ? shiftR(p.goalie as unknown as Record<string, number>, d) as unknown as Player["goalie"] : undefined,
  } as Player));
  let lineup = autoLineup(players);
  if (ct.lineup && ct.settings?.autoLines === false) {
    const ids = new Set(roster.map((p) => p.id));
    const all = [...ct.lineup.forwardLines.flat(), ...ct.lineup.defencePairs.flat(), ct.lineup.startingGoalie, ct.lineup.backupGoalie];
    if (all.every((id) => ids.has(id))) lineup = ct.lineup;
  }
  if (!ct.lineup && lineup.backupGoalie === starter.id) lineup = { ...lineup, startingGoalie: starter.id, backupGoalie: lineup.startingGoalie };
  return { id: ct.id, name: ct.name, abbrev: ct.abbrev, conference: "", division: ct.division ?? "", players, lineup, ...(ct.settings ? { settings: ct.settings } : {}) } as Team;
}

/** Plays today's AHL, CHL and NCAA games. */
export function simLeaguesDay(s: Season, rng: Rng) {
  if (!s.leagues || s.phase !== "regular") return;
  assignAffiliates(s);
  if (s.settings?.simLeagues === false) return;
  let rosters: Map<string, Player[]> | null = null;
  for (const lg of Object.values(s.leagues)) {
    if (lg.level !== "sim") continue;
    const today = lg.schedule.filter((g) => g.day === s.currentDay && !lg.results[g.id]);
    if (!today.length) continue;
    rosters ??= clubRosters(s);
    const byId = new Map(lg.teams.map((t) => [t.id, t]));
    for (const g of today) {
      const home = clubTeam(lg, byId.get(g.home)!, rosters.get(g.home) ?? [], rng);
      const away = clubTeam(lg, byId.get(g.away)!, rosters.get(g.away) ?? [], rng);
      if (!home || !away) continue;
      const r = simulateGame(home, away, { seed: rng.int(0, 2 ** 31) });
      lg.results[g.id] = { h: r.home.goals, a: r.away.goals, dec: r.decidedIn };
      for (const box of [r.home, r.away]) {
        const won = r.winner === box.teamId;
        for (const x of Object.values(box.skaters)) {
          const l = (lg.skaters[x.playerId] ??= { team: box.teamId, gp: 0, g: 0, a: 0, pts: 0, pm: 0, pim: 0, sog: 0, toi: 0 });
          l.team = box.teamId; l.gp++; l.g += x.goals; l.a += x.assists; l.pts += x.goals + x.assists; l.pm += x.plusMinus; l.pim += x.pim; l.sog += x.shots; l.toi += x.toi;
        }
        const gs = Object.values(box.goalies).filter((x) => x.toi > 0).sort((a, b) => b.toi - a.toi);
        gs.forEach((x, k) => {
          const l = (lg.goalies[x.playerId] ??= { team: box.teamId, gp: 0, w: 0, l: 0, otl: 0, sa: 0, ga: 0, so: 0, toi: 0 });
          l.team = box.teamId; l.gp++; l.sa += x.shotsAgainst; l.ga += x.goalsAgainst; l.toi += x.toi;
          if (k === 0) {
            if (won) l.w++; else if (r.decidedIn === "REG") l.l++; else l.otl++;
            if (x.goalsAgainst === 0 && won) l.so++;
          }
        });
      }
    }
  }
}

/** Standings of a simulated league from its results. */
export function clubStandings(lg: LeagueState): ClubStanding[] {
  const rows = new Map(lg.teams.map((t) => [t.id, { teamId: t.id, name: t.name, abbrev: t.abbrev, gp: 0, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0 }]));
  for (const g of lg.schedule) {
    const r = lg.results[g.id];
    if (!r) continue;
    const h = rows.get(g.home)!, a = rows.get(g.away)!;
    h.gp++; a.gp++; h.gf += r.h; h.ga += r.a; a.gf += r.a; a.ga += r.h;
    const [w, l] = r.h > r.a ? [h, a] : [a, h];
    w.w++; w.pts += 2;
    if (r.dec === "REG") l.l++; else { l.otl++; l.pts++; }
  }
  return [...rows.values()].sort((x, y) => y.pts - x.pts || (y.w - x.w) || (y.gf - y.ga) - (x.gf - x.ga));
}

/** Season-level leagues: stat lines from each player's rating and role on his club. */
function liteSeason(s: Season, lg: LeagueState, rosters: Map<string, Player[]>, rng: Rng) {
  const games = lg.gamesPerTeam;
  for (const t of lg.teams) {
    const r = rosters.get(t.id) ?? [];
    const sk = r.filter((p) => !p.goalie).sort((a, b) => overall(b) - overall(a));
    sk.forEach((p, k) => {
      const z = (overall(p) - lg.strength.mean) / lg.strength.sd;
      const role = k < 12 ? 1 : k < 18 ? 0.7 : 0.3;
      const gp = Math.max(0, Math.round(games * Math.min(1, role + rng.normal(0, 0.1))));
      const ppg = Math.max(0.03, (p.position === "D" ? 0.3 : 0.5) + 0.22 * z) * (k < 6 ? 1.2 : k < 12 ? 1 : 0.6);
      const pts = Math.max(0, Math.round(gp * ppg * (0.85 + rng.next() * 0.3)));
      const g = Math.round(pts * (p.position === "D" ? 0.25 : 0.42) * (0.8 + rng.next() * 0.4));
      lg.skaters[p.id] = { team: t.id, gp, g, a: pts - g, pts, pm: Math.round(z * 4 + rng.normal(0, 5)), pim: Math.round(gp * (0.2 + rng.next() * 0.6)), sog: Math.round(gp * (1 + z * 0.4 + 1.2)), toi: 0 };
    });
    const gl = r.filter((p) => p.goalie).sort((a, b) => overall(b) - overall(a));
    gl.forEach((p, k) => {
      const gp = k === 0 ? Math.round(games * 0.7) : k === 1 ? Math.round(games * 0.3) : 0;
      const sv = 0.905 + 0.004 * ((overall(p) - lg.strength.mean) / lg.strength.sd) + rng.normal(0, 0.004);
      const sa = gp * 28;
      lg.goalies[p.id] = { team: t.id, gp, w: Math.round(gp * (0.5 + rng.normal(0, 0.08))), l: 0, otl: 0, sa, ga: Math.round(sa * (1 - sv)), so: rng.int(0, 4), toi: gp * 3600 };
    });
  }
}

// ---------------------------------------------------------------- season turnover

/** End of season: stat lines for season-level leagues, then every league's season is archived. */
export function archiveLeagues(s: Season) {
  if (!s.leagues) return;
  const rng = new Rng((s.seed * 13 + s.year * 7) >>> 0);
  const rosters = clubRosters(s);
  const all = new Map([...(s.pool ?? []), ...s.teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])])].map((p) => [p.id, p]));
  for (const lg of Object.values(s.leagues)) {
    // season-level leagues (and simulated ones when that's switched off) get stat lines from ratings
    if (lg.level === "lite" || Object.keys(lg.results).length === 0) liteSeason(s, lg, rosters, rng);
    const standings = lg.level === "sim" ? clubStandings(lg) : [];
    const leaders = Object.entries(lg.skaters).map(([id, l]) => ({ playerId: id, name: all.get(id)?.name ?? "?", team: l.team, gp: l.gp, g: l.g, a: l.a, pts: l.pts }))
      .sort((a, b) => b.pts - a.pts).slice(0, 10);
    lg.history.push({ year: s.year, champion: standings[0]?.teamId, standings, leaders });
    if (lg.history.length > 30) lg.history.shift();
    for (const [id, l] of Object.entries(lg.skaters)) {
      const p = all.get(id);
      if (p && l.gp > 0) (p.clubCareer ??= []).push({ year: s.year, league: lg.id, team: l.team, gp: l.gp, g: l.g, a: l.a, pts: l.pts, pim: l.pim });
    }
    for (const [id, l] of Object.entries(lg.goalies)) {
      const p = all.get(id);
      if (p && l.gp > 0) (p.clubCareer ??= []).push({ year: s.year, league: lg.id, team: l.team, gp: l.gp, g: 0, a: 0, pts: 0, pim: 0, sv: l.sa ? 1 - l.ga / l.sa : undefined, gaa: l.toi ? (l.ga * 3600) / l.toi : undefined });
    }
    lg.results = {}; lg.skaters = {}; lg.goalies = {}; lg.schedule = [];
  }
}

/** Summer movement between leagues: aging out of junior, college graduates, retirements, new junior players. */
export function leagueOffseason(s: Season) {
  if (!s.leagues) return;
  const rng = new Rng((s.seed * 31 + s.year * 17) >>> 0);
  const pool = s.pool ?? [];
  const ahlTeams = s.leagues.ahl?.teams ?? [];
  const ncaaTeams = s.leagues.ncaa?.teams ?? [];
  const keep: Player[] = [];
  for (const p of pool) {
    const lg = p.club?.league;
    if (rng.chance(retireChance(p) + (p.age >= 30 && overall(p) < 35 ? 0.3 : 0))) continue;   // retires / leaves pro hockey
    if (lg && CHL.has(lg) && p.age >= 21) {
      // junior graduates: the better ones turn pro in the AHL or go to US college, the rest leave
      if (overall(p) >= 34 && ahlTeams.length && rng.chance(0.6)) p.club = { league: "ahl", team: rng.pick(ahlTeams).id };
      else if (ncaaTeams.length && rng.chance(0.35)) p.club = { league: "ncaa", team: rng.pick(ncaaTeams).id };
      else continue;
    } else if (lg === "ushl" && p.age >= 21) {
      if (ncaaTeams.length && rng.chance(0.75)) p.club = { league: "ncaa", team: rng.pick(ncaaTeams).id };
      else continue;
    } else if (lg === "ncaa" && p.age >= 24) {
      if (overall(p) >= 38 && ahlTeams.length && rng.chance(0.5)) p.club = { league: "ahl", team: rng.pick(ahlTeams).id };
      else continue;
    }
    keep.push(p);
  }
  // NHL teams' unsigned junior/college rights: graduates who weren't signed become free agents
  for (const t of s.teams) {
    t.reserves = (t.reserves ?? []).filter((p) => {
      if (p.contract) return true;
      const lg = p.club?.league;
      const done = (lg && CHL.has(lg) && p.age >= 21) || (lg === "ncaa" && p.age >= 24);
      if (done) { p.club = undefined; p.draft && (p.lastTeamId = t.id); s.freeAgents.push(p); return false; }
      return true;
    });
  }
  s.pool = keep;
  // new 16-year-olds (CHL, USHL) and 17-year-olds in Europe: next drafts' prospects
  const rosters = clubRosters(s);
  for (const lg of Object.values(s.leagues)) {
    const junior = CHL.has(lg.id) || lg.id === "ushl";
    const euro = ["khl", "shl", "liiga", "nl", "del", "czech"].includes(lg.id);
    if (!junior && !euro && lg.id !== "ncaa") continue;
    for (const t of lg.teams) {
      const r = rosters.get(t.id) ?? [];
      const target = junior ? 25 : lg.id === "ncaa" ? 26 : 0;
      let n = junior ? Math.max(3, target - r.length) : lg.id === "ncaa" ? Math.max(4, target - r.length) : rng.int(0, 2);
      for (; n > 0; n--) {
        const pos: Position = rng.chance(0.1) ? "G" : rng.chance(0.35) ? "D" : rng.pick(["C", "LW", "RW"]);
        const age = junior ? (rng.chance(0.8) ? 16 : 17) : lg.id === "ncaa" ? 18 + rng.int(0, 1) : 17;
        const p = youth(s, rng, lg, pos, age, junior ? -1.3 : -1.6, euro);
        p.club = { league: lg.id, team: t.id };
        (s.pool ??= []).push(p);
      }
    }
  }
  fillRosters(s, rng);
}

/** Summer development for everyone outside the NHL (ice time helps young players). */
export function developPool(s: Season, rng: Rng) {
  for (const p of s.pool ?? []) {
    developPlayer(p, rng, 50, 50);
    p.age++;
  }
}

/** New season: fresh schedules for the simulated leagues. */
export function startLeagueSeason(s: Season) {
  if (!s.leagues) return;
  const rng = new Rng((s.seed * 101 + s.year) >>> 0);
  for (const lg of Object.values(s.leagues)) {
    lg.results = {}; lg.skaters = {}; lg.goalies = {};
    lg.schedule = lg.level === "sim" ? buildClubSchedule(lg, Math.min(186, s.dayCount - 4), rng, `${lg.id}${s.year}-`) : [];
  }
  fillRosters(s, rng);
  assignAffiliates(s);
}

// ------------------------------------------------------------------------- draft

/** First-time draft-eligible: 18 by Sept. 15 of the draft year (or 19 and passed over once). */
export function draftEligible(p: Player, draftYear: number) {
  if (p.draft || p.contract) return false;
  if (p.birth) {
    const cut = `${draftYear - 18}-09-15`, first = `${draftYear - 19}-09-16`;
    return p.birth <= cut && p.birth >= `${draftYear - 21}-01-01` && (p.birth >= first || p.age <= 20);
  }
  return p.age === 18 || p.age === 19;
}

/** Takes this year's eligible real prospects out of the pool for the draft. */
export function poolDraftClass(s: Season, max: number): Player[] {
  const eligible = (s.pool ?? []).filter((p) => p.club && draftEligible(p, s.year))
    .sort((a, b) => (b.potential ?? 0) * 0.8 + overall(b) * 0.2 - ((a.potential ?? 0) * 0.8 + overall(a) * 0.2)).slice(0, max);
  const taken = new Set(eligible);
  s.pool = (s.pool ?? []).filter((p) => !taken.has(p));
  return eligible;
}

/** After the draft: undrafted prospects who have a club go back to it. */
export function returnUndrafted(s: Season) {
  const left = s.draft?.prospects ?? [];
  for (const p of left) if (p.club) (s.pool ??= []).push(p);
}

/** Display name for a club. */
export const clubName = (s: Season, teamId?: string) => {
  if (!teamId) return "";
  for (const lg of Object.values(s.leagues ?? {})) {
    const t = lg.teams.find((x) => x.id === teamId);
    if (t) return t.name;
  }
  return teamId;
};

export { randomName };

// other leagues play on the same days as the NHL, with their own random stream
dailyHooks.push((s) => simLeaguesDay(s, new Rng(((s.seed + 99991) ^ Math.imul(s.currentDay + 1, 2246822519)) >>> 0)));
